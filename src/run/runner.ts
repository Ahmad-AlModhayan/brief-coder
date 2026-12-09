/** Chooses the right runner for a language and drives a RunSession through one run. */
import type { LanguageDef } from "../languages";
import { t } from "../i18n";
import type { CoderSettings } from "../settings";
import { FenceInfo, hashString } from "../util/fence";
import { startWorkerJs } from "./inapp";
import { isPhpPage, pageWithScript, runsInPage } from "./site";
import type { SiteFile } from "./site";
import type { RunExit, RunHandle, RunSession } from "./session";
import type { SiteRegistry } from "./webroot";

/** What a code block of a note knows about the rest of the note: its web files, its fence options, the page a script works on. */
export interface BlockContext {
	/** The note, for its web root. */
	noteKey: string;
	registry: SiteRegistry;
	/** Every block of the note marked `file=`. */
	files: SiteFile[];
	/** This block's own file in the web root, when it is marked. */
	file?: string;
	info: FenceInfo;
	/** The page DOM JavaScript works on, with its relative files already in it; empty for a blank page. */
	pageHtml: string;
}

export interface StartRunOptions {
	session: RunSession;
	lang: LanguageDef;
	/** Source text (code blocks, or a code file's current text). */
	code: string;
	/** Absolute path when running a code file in place (desktop). */
	filePath?: string;
	/** Absolute working directory for code blocks (desktop). */
	cwd?: string;
	settings: CoderSettings;
	/** Code blocks get boilerplate added (e.g. `main`); files run exactly as written. */
	isBlock: boolean;
	/** Running in the Electron desktop app (child processes available). */
	desktop: boolean;
	/** The run has no input box (Predict): the program's stdin is closed at once, so a read ends instead of waiting. */
	closeStdin?: boolean;
	/** Set for code blocks in a note. */
	block?: BlockContext;
}

/** Whether Coder can run this language on this device at all (controls the Run button). */
export function canRun(lang: LanguageDef | undefined, desktop: boolean): boolean {
	if (!lang) return false;
	if (lang.inApp) return true;
	return desktop && !!lang.process && (!lang.process.platforms || lang.process.platforms.includes(process.platform as "win32" | "darwin" | "linux"));
}

export async function startRun(o: StartRunOptions): Promise<void> {
	const { session, lang, settings } = o;
	if (session.running) return;
	session.buffer.maxChars = Math.max(16, settings.maxOutputKB) * 1024; // settings apply to the next run
	session.begin(lang.name);
	const source = o.isBlock && lang.prepare ? lang.prepare(o.code) : o.code;
	const stoppedEarly = (): boolean => {
		if (!session.cancelled) return false;
		session.finish({ code: null, signal: "SIGTERM" }, true);
		return true;
	};
	let timer: number | undefined;
	let release: (() => void) | undefined;
	let kept = false; // a live page keeps the timer and the web root until it is stopped
	try {
		if (lang.inApp === "html") {
			session.html = source;
			session.finish({ code: 0 });
			return;
		}
		// The time limit counts from the click, including finding and starting the tool.
		if (settings.timeoutSeconds > 0) {
			timer = window.setTimeout(() => {
				session.write("info", `\n${t("Stopped after {n} s (time limit in settings).", { n: settings.timeoutSeconds })}\n`);
				session.stop();
			}, settings.timeoutSeconds * 1000);
		}
		let handle: RunHandle;
		const pageJs = lang.inApp === "js" && o.block && runsInPage(o.block.info, o.code);
		const phpPage = lang.id === "php" && o.desktop && o.block && isPhpPage(o.code);
		if (pageJs && o.block) {
			session.command = "page frame (sandboxed)";
			handle = startPageJs(session, pageWithScript(o.block.pageHtml, o.code));
		} else if (phpPage && o.block) {
			const { startPhpPage } = await import("./phpPage");
			const b = o.block;
			const path = b.file ?? `__block_${hashString(o.code)}.php`;
			const files = [...b.files.filter((f) => f.path !== b.file), { path, lang: "php", code: source }];
			const site = await b.registry.open(b.noteKey, files);
			release = () => b.registry.release(site);
			if (stoppedEarly()) return;
			session.command = "php -S 127.0.0.1 (this note only)";
			handle = await startPhpPage({ session, registry: b.registry, site, lang, settings, path });
		} else if (lang.inApp === "js" && (await useWorker(o))) {
			if (stoppedEarly()) return;
			session.command = "in-app (sandboxed worker)";
			handle = startWorkerJs(source, session);
		} else if (lang.process && o.desktop) {
			const { startProcessRun, loadNode } = await import("./process");
			if (stoppedEarly()) return;
			let filePath = o.filePath;
			let cwd = o.cwd;
			// A block marked file= runs from the note's web root, so include, require and relative paths find the other files.
			if (o.block?.file) {
				const b = o.block;
				const files = b.files.map((f) => (f.path === b.file ? { ...f, code: source } : f));
				const site = await b.registry.open(b.noteKey, files);
				release = () => b.registry.release(site);
				const { path } = await loadNode();
				filePath = path.join(site.root, ...o.block.file.split("/"));
				cwd = path.dirname(filePath);
				if (stoppedEarly()) return;
			}
			handle = await startProcessRun({
				lang,
				settings,
				source,
				filePath,
				cwd,
				cacheKey: session.key,
				closeStdin: o.closeStdin,
				sink: session,
				isCancelled: () => session.cancelled,
				onCommand: (c) => (session.command = c),
			});
		} else {
			session.finish({
				code: null,
				error: o.desktop
					? t("Brief Coder can't run {lang} yet.", { lang: lang.name })
					: t("{lang} runs on Obsidian for desktop. On mobile, Brief Coder runs JavaScript and HTML.", { lang: lang.name }),
			});
			return;
		}
		session.handle = handle;
		if (session.cancelled) handle.stop(); // Stop arrived while the runner was starting
		const end = (exit: RunExit): void => {
			session.finish(exit, session.stoppedByUser);
			if (timer) window.clearTimeout(timer);
			release?.();
		};
		if (handle.live) {
			// A page waiting for clicks: Run-all moves on, and the page ends with Stop (or the time limit).
			kept = true;
			void handle.done.then(end);
			return;
		}
		end(await handle.done);
		kept = true;
	} catch (e) {
		session.finish({ code: null, error: e instanceof Error ? e.message : String(e) });
	} finally {
		if (!kept) {
			if (timer) window.clearTimeout(timer);
			release?.();
		}
	}
}

/** DOM JavaScript: the page (with the script at the end of its body) is shown in the output panel's sandboxed frame, which stays live until Stop. */
function startPageJs(session: RunSession, html: string): RunHandle {
	let finish!: (exit: RunExit) => void;
	const done = new Promise<RunExit>((resolve) => (finish = resolve));
	session.setPage(html);
	return { live: true, stop: () => finish({ code: null, signal: "SIGTERM" }), done };
}

async function useWorker(o: StartRunOptions): Promise<boolean> {
	if (!o.desktop || !o.lang.process) return true;
	if (o.settings.jsRuntime === "in-app") return true;
	if (o.settings.jsRuntime === "node") return false;
	// auto: Node.js when installed, otherwise the in-app worker.
	const { detect } = await import("./process");
	return (await detect(o.lang, o.settings)) === null;
}
