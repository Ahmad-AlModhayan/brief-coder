/** Chooses the right runner for a language and drives a RunSession through one run. */
import { LanguageDef, languageById } from "../languages";
import { t } from "../i18n";
import type { CoderSettings } from "../settings";
import { FenceInfo, hashString } from "../util/fence";
import { startWorkerJs } from "./inapp";
import { dirOf, fileReader, inlineAssets, isPhpPage, pageWithScript, runsInPage } from "./site";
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
	/** PHP pages start with no cookies and keep their own (Predict), so the note's session is neither seen nor changed. */
	freshSession?: boolean;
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
	if (session.running) {
		// A live page (waiting for clicks) gives way to the new run; anything else is still working.
		const old = session.handle;
		if (!old?.live) return;
		session.stop();
		await old.done; // its own end() runs first, so the old run is finished before the new one begins
		if (session.running) return;
	}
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
	let kept = false; // a live page keeps the web root until it is stopped
	try {
		const b = o.block;
		const phpFiles = !!b && o.desktop && b.files.some((f) => /\.php$/i.test(f.path));
		if (lang.inApp === "html" && !phpFiles) {
			session.html = b ? await htmlWithFiles(source, b) : source;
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
		const pageJs = lang.inApp === "js" && b && runsInPage(b.info, o.code);
		const phpPage = lang.id === "php" && o.desktop && b && isPhpPage(o.code);
		if (pageJs && b) {
			session.command = "page frame (sandboxed)";
			handle = startPageJs(session, pageWithScript(b.pageHtml, o.code));
		} else if (lang.inApp === "html" && b) {
			// An HTML block in a note with PHP files: its links and forms go to the note's server (save.php).
			const html = await htmlWithFiles(source, b);
			try {
				const { startPhpPage } = await import("./phpPage");
				const site = await b.registry.open(b.noteKey, b.files.map((f) => (f.path === b.file ? { ...f, code: source } : f)));
				release = () => b.registry.release(site);
				if (stoppedEarly()) return;
				session.command = "php -S 127.0.0.1 (this note only)";
				handle = await startPhpPage({ session, registry: b.registry, site, lang: languageById("php") ?? lang, settings, path: b.file ?? "", html, freshSession: o.freshSession });
			} catch (e) {
				if (stoppedEarly()) return;
				// No PHP here: the page is shown as an HTML block is without PHP files (its links and forms aren't sent anywhere).
				const why = (e instanceof Error ? e.message : String(e)).split("\n")[0];
				session.write("info", `${t("Shown without the note's PHP server: {reason}", { reason: why })}\n`);
				session.html = html;
				session.finish({ code: 0 });
				return;
			}
		} else if (phpPage && b) {
			const { startPhpPage } = await import("./phpPage");
			// An unmarked block keeps one name across edits (from its place in the note); the next build of the root removes it.
			const path = b.file ?? `__block_${hashString(session.key)}.php`;
			const files = [...b.files.filter((f) => f.path !== b.file), { path, lang: "php", code: source }];
			const site = await b.registry.open(b.noteKey, files);
			release = () => b.registry.release(site);
			if (stoppedEarly()) return;
			session.command = "php -S 127.0.0.1 (this note only)";
			handle = await startPhpPage({ session, registry: b.registry, site, lang, settings, path, freshSession: o.freshSession });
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
			// A page waiting for clicks: Run-all moves on, and the page stays live until Stop or the next run.
			// The time limit is for programs that run on their own, so it doesn't cut a live page off.
			if (timer) window.clearTimeout(timer);
			timer = undefined;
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
	session.scriptPage = true;
	session.setPage(html);
	return { live: true, stop: () => finish({ code: null, signal: "SIGTERM" }), finish: () => finish({ code: 0 }), done };
}

/** An HTML block with the note's files in it: relative stylesheets, scripts and images of the web root are put inside the page. */
async function htmlWithFiles(html: string, b: BlockContext): Promise<string> {
	if (!b.files.length) return html;
	return (await inlineAssets(html, dirOf(b.file ?? ""), fileReader(b.files))).html;
}

async function useWorker(o: StartRunOptions): Promise<boolean> {
	if (!o.desktop || !o.lang.process) return true;
	if (o.settings.jsRuntime === "in-app") return true;
	if (o.settings.jsRuntime === "node") return false;
	// auto: Node.js when installed, otherwise the in-app worker.
	const { detect } = await import("./process");
	return (await detect(o.lang, o.settings)) === null;
}
