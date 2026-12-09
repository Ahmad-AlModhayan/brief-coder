/** Runs a block for Trace (desktop): once per n value, reading each run's line counts. */
import { t } from "../i18n";
import type { LanguageDef } from "../languages";
import { candidates, loadNode, resolveCommand, runEnv, startProcessRun } from "../run/process";
import type { RunExit, RunSession } from "../run/session";
import type { CoderSettings } from "../settings";
import { TraceColumn, cTraceSource, gcovCandidates, jsDriver, jsLineCounts, parseGcov, pyLineCounts, pythonDriver, validCall } from "./trace";

export interface TraceOptions {
	session: RunSession;
	lang: LanguageDef;
	code: string;
	/** One run per value (see parseNValues). */
	values: Array<number | null>;
	call?: string;
	/** Working directory for Python and JavaScript (C runs in its build folder, where gcov finds its files). */
	cwd?: string;
	settings: CoderSettings;
}

interface Plan {
	lang: LanguageDef;
	source: string;
	cwd?: string;
	read(dir: string): Promise<Record<number, number> | null>;
}

async function readJson(dir: string): Promise<unknown> {
	const { fs, path } = await loadNode();
	const text = await fs.promises.readFile(path.join(dir, "bc-trace.json"), "utf8").catch(() => null);
	return text === null ? null : JSON.parse(text);
}

/** What to run for one value of n, and how to read its counts. */
function plan(o: TraceOptions, n: number | null): Plan {
	if (o.call !== undefined && !validCall(o.call)) throw new Error(t('call= takes one plain call, such as call="sum_to(n)": a name, then names, numbers or strings in parentheses.'));
	const recipe = o.lang.process;
	if (!recipe) throw new Error(t("Brief Coder can't run {lang} yet.", { lang: o.lang.name }));
	if (o.lang.id === "python") {
		return {
			lang: { ...o.lang, process: { ...recipe, fileName: "bc-trace.py", cache: false } },
			source: pythonDriver(o.code, n, o.call),
			cwd: o.cwd,
			read: async (dir) => {
				const data = (await readJson(dir)) as Parameters<typeof pyLineCounts>[0] | null;
				return data && pyLineCounts(data);
			},
		};
	}
	if (o.lang.id === "javascript") {
		// V8's coverage comes from Node's inspector: Node runs it, whatever runs JavaScript otherwise.
		const own = o.settings.commands.javascript?.trim();
		return {
			lang: { ...o.lang, id: "javascript-trace", process: { commands: [own && /node/i.test(own) ? own : "node"], args: ["{file}"], ext: "js", fileName: "bc-trace.js" } },
			source: jsDriver(o.code, n, o.call),
			cwd: o.cwd,
			read: async (dir) => {
				const functions = (await readJson(dir)) as Parameters<typeof jsLineCounts>[1] | null;
				return functions && jsLineCounts(o.code, functions);
			},
		};
	}
	const compile = recipe.compile;
	if (!compile) throw new Error(t("Brief Coder can't run {lang} yet.", { lang: o.lang.name }));
	return {
		// main.c by its plain name, from its own folder: the #line lines in the wrapper name it so.
		lang: { ...o.lang, process: { ...recipe, compile: { ...compile, args: ["--coverage", "-O0", "main.c", "-o", "{out}", "-lm"] } } },
		source: cTraceSource(o.code, o.call, n),
		read: (dir) => readGcov(dir, o),
	};
}

/** Runs gcov (the one matching the compiler) on what the program wrote, and reads main.c's counts. */
async function readGcov(dir: string, o: TraceOptions): Promise<Record<number, number> | null> {
	const { fs, cp } = await loadNode();
	const data = (await fs.promises.readdir(dir)).filter((f) => f.endsWith(".gcda"));
	if (!data.length) return null;
	const env = await runEnv();
	const compiler = resolveCommand(candidates(o.lang, o.settings, "compile"), env);
	const gcov = resolveCommand(gcovCandidates(compiler?.display ?? "gcc"), env);
	if (!gcov) throw new Error(t("Trace for C needs gcov (it comes with gcc) or llvm-cov (with clang)."));
	const text = await new Promise<string>((resolve, reject) =>
		cp.execFile(gcov.exe, [...gcov.pre, "-t", ...data], { cwd: dir, env, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) =>
			err && !stdout ? reject(new Error(`${gcov.display}: ${String(stderr || err.message).trim()}`)) : resolve(stdout),
		),
	);
	return parseGcov(text);
}

/**
 * Runs the block once per n value in the session, as Run would (same tools, input box, time limit
 * and Stop), and leaves the counts in `session.trace`. Nothing is written to the note.
 */
export async function startTrace(o: TraceOptions): Promise<void> {
	const { session, settings } = o;
	if (session.running) return;
	session.buffer.maxChars = Math.max(16, settings.maxOutputKB) * 1024;
	session.begin(`${o.lang.name} · ${t("Trace")}`);
	let timer: number | undefined;
	if (settings.timeoutSeconds > 0) {
		timer = window.setTimeout(() => {
			session.write("info", `\n${t("Stopped after {n} s (time limit in settings).", { n: settings.timeoutSeconds })}\n`);
			session.stop();
		}, settings.timeoutSeconds * 1000);
	}
	const columns: TraceColumn[] = [];
	let exit: RunExit = { code: 0 };
	let failed: RunExit | null = null;
	try {
		for (const n of o.values) {
			if (session.cancelled) break;
			if (o.values.length > 1) session.write("info", `${columns.length ? "\n" : ""}── n = ${n} ──\n`);
			const p = plan(o, n);
			let counts: Record<number, number> | null = null;
			const handle = await startProcessRun({
				lang: p.lang,
				settings,
				source: p.source,
				cwd: p.cwd,
				sink: session,
				isCancelled: () => session.cancelled,
				onCommand: (c) => (session.command = c),
				afterRun: async (dir) => {
					counts = await p.read(dir);
				},
			});
			session.handle = handle;
			if (session.cancelled) handle.stop();
			exit = await handle.done;
			session.handle = null;
			if (exit.code !== 0 && !failed) failed = exit;
			if (counts) columns.push({ n, counts });
			if (!counts || exit.error) break;
		}
	} catch (e) {
		exit = { code: null, error: e instanceof Error ? e.message : String(e) };
	} finally {
		if (timer) window.clearTimeout(timer);
	}
	session.setTrace(columns.length ? { columns } : null);
	if (columns.length) session.write("info", `\n${t("Each line's run count is in the block's gutter.")}${o.values.length > 1 ? ` (n = ${columns.map((c) => c.n).join(" · ")})` : ""}\n`);
	else if (!exit.error && !session.stoppedByUser && exit.code === 0) session.write("info", `\n${t("No line counts came back: the program ended before they were saved.")}\n`);
	session.finish(exit.error ? exit : failed ?? exit, session.stoppedByUser);
}
