import { App, FileSystemAdapter, MarkdownView, Modal, Notice, Platform, Plugin, Setting, TFile, TFolder, getLanguage, normalizePath } from "obsidian";
import { CHANGES_DIR, ChangeIO, Changeset, agentName, parseChangeset } from "./agent/changes";
import { setLanguage, t } from "./i18n";
import { LANGUAGES, languageForFence, normaliseFenceLanguage } from "./languages";
import { PredictRun } from "./predict/compare";
import { predictRunOf } from "./predict/flow";
import { ScoreStore, dropScore, moveScore, readScoreStore, scoreOf } from "./predict/walk";
import { BlockContext, canRun, startRun } from "./run/runner";
import { seedSql } from "./run/pdo";
import { dirOf, fileReader, inlineAssets, locateBlock, pickPage, runsInPage, siteBlocks, siteFiles, usesWebRoot } from "./run/site";
import { runPageHidden } from "./ui/pageFrame";
import { SiteRegistry } from "./run/webroot";
import { RunSession, SessionStore } from "./run/session";
import { startTrace } from "./trace/runTrace";
import { canTrace, parseNValues, traceConfirmCode, validCall } from "./trace/trace";
import { moveNotebook, readTrustStore, revokeNotebook } from "./notebook/trust";
import { CoderSettings, DEFAULT_SETTINGS, claimsNotebooks, mergeOpenExtensions, parseExtensionList } from "./settings";
import { AgentChangesView, VIEW_TYPE_AGENT } from "./ui/agentView";
import { CodeView, VIEW_TYPE_CODE } from "./ui/codeView";
import { livePreviewExtension, refreshEffect } from "./ui/livePreview";
import { PredictModal } from "./ui/predictModal";
import { NotebookView, VIEW_TYPE_NOTEBOOK } from "./ui/notebookView";
import { readingViewProcessor } from "./ui/readingView";
import { mountRunBar } from "./ui/runBar";
import { mountReadingGutter } from "./ui/traceGutter";
import { CoderSettingTab } from "./ui/settingsTab";
import { blockAtLine, blockKeys, findFencedBlocks, parseFenceInfo, safeWebPath } from "./util/fence";
import { inFolders, parseFolders } from "./util/folders";

export interface BlockTarget {
	key: string;
	/** Vault path of the note. */
	path: string;
	/** Language token from the fence (may be empty). */
	fence: string;
	/** Full info string (for title / norun). */
	info: string;
	code: string;
}

export interface RunRequest {
	session: RunSession;
	lang: (typeof LANGUAGES)[number];
	code: string;
	filePath?: string;
	cwd?: string;
	isBlock: boolean;
	block?: BlockContext;
}

/** The plugin's ID before it was renamed to Brief Coder; its settings are imported once. */
const OLD_ID = "coder-studio";

export default class CoderPlugin extends Plugin {
	settings: CoderSettings = { ...DEFAULT_SETTINGS };
	store = new SessionStore(() => this.settings.maxOutputKB * 1024);
	/** One web root (and, for PHP, one server on 127.0.0.1) per note that has run something. */
	sites = new SiteRegistry();
	codeExtensions = new Set<string>();
	/** Unmount functions of every bar on screen. */
	private mounted = new Set<() => void>();
	/** Sessions whose Run was clicked and are waiting for confirmation. */
	private starting = new Set<RunSession>();
	private warmed = false;
	private canSpawn: boolean | undefined;
	/** Held changesets already announced, so each proposal gets one notice. */
	private announced = new Set<string>();
	/** A Live Preview redraw is waiting, after Trace counts came or went. */
	private traceRedraw = 0;

	/**
	 * True when programs can be started on this device: Obsidian for desktop, where Node's
	 * child_process exists. False on phones and tablets (and in Obsidian's mobile emulation).
	 */
	get desktop(): boolean {
		if (this.canSpawn === undefined) this.canSpawn = Platform.isDesktopApp && !Platform.isMobile;
		return this.canSpawn;
	}

	async onload(): Promise<void> {
		setLanguage(getLanguage());
		await this.loadSettings();
		this.store.onTrace = () => this.redrawTraceGutters();

		this.registerView(VIEW_TYPE_CODE, (leaf) => new CodeView(leaf, this));
		this.registerView(VIEW_TYPE_AGENT, (leaf) => new AgentChangesView(leaf, this));
		this.registerView(VIEW_TYPE_NOTEBOOK, (leaf) => new NotebookView(leaf, this));
		this.registerCodeExtensions();
		this.registerMarkdownPostProcessor(readingViewProcessor(this));
		this.registerEditorExtension(livePreviewExtension(this));
		this.addSettingTab(new CoderSettingTab(this.app, this));
		this.registerCommands();
		this.registerNotebookTrustEvents();
		this.app.workspace.onLayoutReady(() => {
			this.registerNotebookExtension();
			void this.writeBridgeConfig();
			void this.checkAgentChanges();
		});
		// New proposals are noticed when you come back to Obsidian: no timers or watchers while idle.
		this.registerDomEvent(window, "focus", () => void this.checkAgentChanges());
		// Servers end with Obsidian too: on quit, and when the window goes away.
		this.registerEvent(this.app.workspace.on("quit", () => void this.sites.stopAll()));
		this.registerDomEvent(window, "beforeunload", () => void this.sites.stopAll());
	}

	onunload(): void {
		void this.sites.stopAll();
		this.store.onTrace = undefined;
		window.clearTimeout(this.traceRedraw);
		this.store.dispose();
		for (const unmount of Array.from(this.mounted)) unmount();
	}

	// ---------- settings ----------

	async loadSettings(): Promise<void> {
		let data = (await this.loadData()) as Partial<CoderSettings> | null;
		if (!data) data = await this.importOldSettings();
		const merged = mergeOpenExtensions(data);
		this.settings = { ...DEFAULT_SETTINGS, ...(data ?? {}), ...merged, commands: { ...(data?.commands ?? {}) }, trustedNotebooks: readTrustStore(data?.trustedNotebooks), predictScores: readScoreStore(data?.predictScores) };
		if (merged.openExtensions !== undefined) await this.saveData(this.settings);
	}

	/** Brings over settings from the plugin's earlier ID (coder-studio), once. */
	private async importOldSettings(): Promise<Partial<CoderSettings> | null> {
		const path = normalizePath(`${this.app.vault.configDir}/plugins/${OLD_ID}/data.json`);
		try {
			if (!(await this.app.vault.adapter.exists(path))) return null;
			const data = JSON.parse(await this.app.vault.adapter.read(path)) as Partial<CoderSettings>;
			await this.saveData({ ...DEFAULT_SETTINGS, ...data });
			new Notice(t("Settings from Coder Studio were imported. You can remove the old coder-studio plugin."), 10000);
			return data;
		} catch {
			return null;
		}
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		await this.writeBridgeConfig();
	}

	applySettingsSideEffects(refreshEditors: boolean, refreshCodeViews: boolean): void {
		if (refreshEditors) {
			this.app.workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (view instanceof MarkdownView) {
					const cm = (view.editor as unknown as { cm?: { dispatch: (t: object) => void } }).cm;
					cm?.dispatch({ effects: refreshEffect.of(null) });
					if (view.getMode() === "preview") view.previewMode.rerender(true);
				}
			});
		}
		if (refreshCodeViews) {
			this.app.workspace.getLeavesOfType(VIEW_TYPE_CODE).forEach((leaf) => (leaf.view as CodeView).refreshOptions());
		}
	}

	/**
	 * Registers all code file extensions in one call: every registration makes Obsidian refresh the
	 * file list, so 70 single calls would mean 70 refreshes at startup. Extensions another plugin
	 * (or Obsidian) already handles are left alone.
	 */
	private registerCodeExtensions(): void {
		const wanted = parseExtensionList(this.settings.openExtensions);
		const free = wanted.filter((ext) => !this.extensionTaken(ext));
		try {
			if (free.length) this.registerExtensions(free, VIEW_TYPE_CODE);
			for (const ext of free) this.codeExtensions.add(ext);
		} catch {
			// Something claimed an extension in between: fall back to one at a time.
			for (const ext of free) {
				try {
					this.registerExtensions([ext], VIEW_TYPE_CODE);
					this.codeExtensions.add(ext);
				} catch {
					/* left to the other viewer */
				}
			}
		}
	}

	private extensionTaken(ext: string): boolean {
		const registry = (this.app as unknown as { viewRegistry?: { isExtensionRegistered?: (ext: string) => boolean } }).viewRegistry;
		return registry?.isExtensionRegistered?.(ext) ?? false;
	}

	/**
	 * Waits for the layout, by when other plugins have loaded: a notebook plugin that registers .ipynb
	 * keeps it, and doesn't hit an "already registered" error because Brief Coder got there first.
	 */
	private registerNotebookExtension(): void {
		if (!claimsNotebooks(this.codeExtensions, (ext) => this.extensionTaken(ext))) return;
		try {
			this.registerExtensions(["ipynb"], VIEW_TYPE_NOTEBOOK);
		} catch {
			/* left to the other viewer */
		}
	}

	/** Trust and Predict scores follow a note that moves, and end with one that's deleted. Saved once per event. */
	private registerNotebookTrustEvents(): void {
		const update = (trusted: Record<string, string>, scores: ScoreStore) => {
			if (trusted === this.settings.trustedNotebooks && scores === this.settings.predictScores) return;
			this.settings.trustedNotebooks = trusted;
			this.settings.predictScores = scores;
			void this.saveSettings();
		};
		this.registerEvent(
			this.app.vault.on("rename", (file, from) => {
				update(moveNotebook(this.settings.trustedNotebooks, from, file.path), moveScore(this.settings.predictScores, from, file.path));
			}),
		);
		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				const trusted = file.path in this.settings.trustedNotebooks ? revokeNotebook(this.settings.trustedNotebooks, file.path) : this.settings.trustedNotebooks;
				update(trusted, dropScore(this.settings.predictScores, file.path));
			}),
		);
	}

	/** Every open notebook draws again, after trust changed. */
	refreshNotebooks(): void {
		this.app.workspace.getLeavesOfType(VIEW_TYPE_NOTEBOOK).forEach((leaf) => {
			// A tab not yet shown since startup holds a placeholder, and draws fresh when it's opened.
			if (leaf.view instanceof NotebookView) leaf.view.refresh();
		});
	}

	resetDetection(): void {
		if (!this.desktop) return;
		this.warmed = false;
		void import("./run/process").then((m) => m.resetDetection());
	}

	/**
	 * Finds the user's tools (PATH from the login shell) ahead of the first run. Called only when a
	 * run is likely (pointer over Run, or a code file opened), never at startup.
	 */
	warmUp(): void {
		if (!this.desktop || this.warmed) return;
		this.warmed = true;
		void import("./run/process").then((m) => m.runEnv()).catch(() => (this.warmed = false));
	}

	/**
	 * Which command would run each language on this computer (settings → Check).
	 * Returns a map of language id → resolved command, or null when not found.
	 */
	async detectLanguages(): Promise<Map<string, string | null>> {
		const { detect, resetDetection } = await import("./run/process");
		resetDetection();
		this.warmed = false;
		const result = new Map<string, string | null>();
		for (const lang of LANGUAGES) if (lang.process) result.set(lang.id, await detect(lang, this.settings));
		return result;
	}

	/** Whether the PHP that runs blocks has pdo_sqlite, which a `mysql:` PDO falls back to (settings → Check). null: PHP wasn't found or didn't answer. */
	async phpHasPdoSqlite(): Promise<boolean | null> {
		const php = LANGUAGES.find((l) => l.id === "php");
		if (!php) return null;
		const { candidates, resolveCommand, runEnv } = await import("./run/process");
		const env = await runEnv();
		const cmd = resolveCommand(candidates(php, this.settings, "run"), env);
		if (!cmd) return null;
		const { phpHasPdoSqlite } = await import("./run/pdo");
		return phpHasPdoSqlite(cmd.exe, cmd.pre, env);
	}

	// ---------- running ----------

	/** Code from notes outside the trusted folders (or every run, with "Ask before running") is shown before it runs. */
	needsConfirm(path: string): boolean {
		return this.settings.confirmBeforeRun || !inFolders(path, parseFolders(this.settings.trustedFolders));
	}

	/** Asks before a run when needed. `code` is shown in the dialog (code blocks; a code file is already on screen). */
	async confirmRun(name: string, path: string, code?: string, otherFiles: readonly string[] = []): Promise<boolean> {
		if (!this.needsConfirm(path)) return true;
		let text = t("From {path}. It runs on your computer with your permissions. Only run code you trust.", { path });
		// The note's other file= blocks go into the web root too, and a page or include can run them.
		if (otherFiles.length) text += ` ${t("The note's other file= blocks are written to its web root and can run too: {files}", { files: otherFiles.join(", ") })}`;
		return ask(this.app, t("Run this {lang} code?", { lang: name }), text, t("Run"), code);
	}

	/** The note's `file=` blocks other than this one, for the dialog that asks before a run. */
	private async otherFiles(target: BlockTarget): Promise<string[]> {
		const text = await this.noteText(target.path);
		if (text === null) return [];
		const own = parseFenceInfo(target.info).file;
		const mine = own ? safeWebPath(own) : null;
		return siteFiles(siteBlocks(text)).files.map((f) => f.path).filter((p) => p !== mine);
	}

	async run(req: RunRequest): Promise<void> {
		await startRun({ ...req, settings: this.settings, desktop: this.desktop });
	}

	private blockCwd(notePath: string): string | undefined {
		if (!this.desktop || this.settings.blockWorkingDir !== "note") return undefined;
		const adapter = this.app.vault.adapter;
		if (!(adapter instanceof FileSystemAdapter)) return undefined;
		const folder = notePath.includes("/") ? notePath.slice(0, notePath.lastIndexOf("/")) : "";
		return folder ? adapter.getFullPath(normalizePath(folder)) : adapter.getBasePath();
	}

	async runBlock(target: BlockTarget, confirmed = false): Promise<void> {
		const lang = languageForFence(target.fence);
		if (!lang) {
			new Notice(t('Brief Coder can\'t run "{lang}" code blocks.', { lang: target.fence || "plain" }));
			return;
		}
		if (!canRun(lang, this.desktop)) {
			new Notice(t("{lang} runs on Obsidian for desktop.", { lang: lang.name }));
			return;
		}
		const session = this.store.get(target.key);
		// A second click while the first is still being confirmed or prepared is ignored; a live page gives way to the new run.
		if ((session.running && !session.handle?.live) || this.starting.has(session)) return;
		const info = parseFenceInfo(target.info);
		if (!confirmed) {
			this.starting.add(session);
			try {
				const others = usesWebRoot(lang, info, target.code) ? await this.otherFiles(target) : [];
				confirmed = await this.confirmRun(lang.name, target.path, target.code, others);
			} finally {
				this.starting.delete(session);
			}
			if (!confirmed) return;
		}
		if (info.file !== undefined && !safeWebPath(info.file)) {
			new Notice(t('"{file}" isn\'t a path inside the note\'s web root: no "..", and no absolute paths.', { file: info.file }));
			return;
		}
		const block = await this.blockContext(target, lang.inApp === "js" && runsInPage(info, target.code));
		// The bar may have been redrawn while the user confirmed: run in the session it shows now.
		await this.run({ session: this.store.get(target.key), lang, code: target.code, cwd: this.blockCwd(target.path), isBlock: true, block });
	}

	/** The text of a note as it is now, unsaved edits included. */
	private async noteText(path: string): Promise<string | null> {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (view instanceof MarkdownView && view.file?.path === path) return view.getViewData();
		}
		const file = this.app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? this.app.vault.cachedRead(file) : null;
	}

	/** What a block needs to know about its note: the web files, its own file, and the page DOM JavaScript works on. */
	private async blockContext(target: BlockTarget, needsPage: boolean): Promise<BlockContext | undefined> {
		const text = await this.noteText(target.path);
		if (text === null) return undefined;
		const blocks = siteBlocks(text);
		const { files, refused } = siteFiles(blocks);
		const info = parseFenceInfo(target.info);
		// PHP files get their opening tag when a snippet has none, the way a lone PHP block does.
		const prepared = files.map((f) => (f.lang === "php" ? { ...f, code: languageForFence("php")?.prepare?.(f.code) ?? f.code } : f));
		let pageHtml = "";
		if (needsPage) {
			const page = pickPage(blocks, locateBlock(blocks, target), info.page);
			const dir = (page?.info.file && safeWebPath(page.info.file)) || "";
			pageHtml = page ? (await inlineAssets(page.code, dirOf(dir), fileReader(files))).html : "";
		}
		if (refused.length) new Notice(t('Not files of the web root (no "..", no absolute paths): {files}', { files: refused.join(", ") }));
		return {
			noteKey: target.path,
			registry: this.sites,
			files: prepared,
			file: info.file ? safeWebPath(info.file) ?? undefined : undefined,
			info,
			pageHtml,
			sql: seedSql(blocks),
			askInstall: (names, folder) => this.askInstall(names, folder),
		};
	}

	/** The one prompt before Brief Coder installs packages a Node block needs: it names them and the folder. */
	private askInstall(names: string[], folder: string): Promise<boolean> {
		return ask(
			this.app,
			names.length === 1 ? t("Install the npm package {name}?", { name: names[0] }) : t("Install {n} npm packages?", { n: names.length }),
			t("The block uses packages that aren't installed: {names}. Brief Coder can install them with npm into its cache folder ({folder}) and reuse them in later runs. Packages run on your computer with your permissions.", {
				names: names.join(", "),
				folder,
			}),
			t("Install"),
		);
	}

	// ---------- trace ----------

	/** Trace: runs the block (once per n= value) and shows how many times each line ran, beside its lines. */
	async traceBlock(target: BlockTarget): Promise<void> {
		const lang = languageForFence(target.fence);
		if (!lang || !canTrace(lang, this.desktop)) return;
		const session = this.store.get(target.key);
		if (session.running || this.starting.has(session)) return;
		const info = parseFenceInfo(target.info);
		const values = parseNValues(info.n);
		if (!values) {
			new Notice(t('n= takes up to 8 whole numbers, such as n="1,10,100".'));
			return;
		}
		if (info.call !== undefined && !validCall(info.call)) {
			new Notice(t('call= takes one plain call, such as call="sum_to(n)": a name, then names, numbers or strings in parentheses.'));
			return;
		}
		this.starting.add(session);
		try {
			// The dialog shows all that runs: the block, and the call and n values added to it.
			if (!(await this.confirmRun(lang.name, target.path, traceConfirmCode(lang.id, target.code, info.call, values)))) return;
		} finally {
			this.starting.delete(session);
		}
		await startTrace({ session: this.store.get(target.key), lang, code: target.code, values, call: info.call, cwd: this.blockCwd(target.path), settings: this.settings });
	}

	/** Live Preview draws Trace counts as decorations: editors redraw (once) when counts come or go. */
	private redrawTraceGutters(): void {
		if (this.traceRedraw) return;
		this.traceRedraw = window.setTimeout(() => {
			this.traceRedraw = 0;
			this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
				const cm = (leaf.view as unknown as { editor?: { cm?: { dispatch: (t: object) => void } } }).editor?.cm;
				cm?.dispatch({ effects: refreshEffect.of(null) });
			});
		}, 0);
	}

	// ---------- predict ----------

	/**
	 * Runs a block in a private session for Predict, so the note's own output panel stays as it was.
	 * The block knows its note the way Run does (file= includes, PHP pages, the page DOM JavaScript works
	 * on). There is no input box, so a command-line program's stdin is closed. A JavaScript page runs in a
	 * hidden frame until it has loaded. null: it didn't run (see predictRunOf).
	 */
	private runForPredict(target: BlockTarget): Promise<PredictRun | null> {
		const lang = languageForFence(target.fence);
		if (!lang || !canRun(lang, this.desktop)) return Promise.resolve(null);
		return this.store.runPrivate(`predict|${target.key}`, async (session) => {
			const info = parseFenceInfo(target.info);
			const block = info.file !== undefined && !safeWebPath(info.file) ? undefined : await this.blockContext(target, lang.inApp === "js" && runsInPage(info, target.code));
			await startRun({ session, lang, code: target.code, cwd: this.blockCwd(target.path), isBlock: true, settings: this.settings, desktop: this.desktop, closeStdin: true, freshSession: true, block });
			const live = session.running ? session.handle : null;
			if (live?.live && session.html !== null) {
				await runPageHidden(activeDocument, session.html, (kind, text) => session.write(kind, text));
				live.finish?.();
				await live.done;
			}
			return predictRunOf(session);
		});
	}

	/** Predict for one block, or for every runnable block of the note in order. Asks first, like Run all. */
	async predict(targets: BlockTarget[], all: boolean): Promise<void> {
		if (!targets.length) return;
		const path = targets[0].path;
		if (all) {
			const code = this.needsConfirm(path) ? targets.map((x) => x.code).join("\n\n────────\n\n") : undefined;
			const ok = await ask(
				this.app,
				t("Predict {n} code blocks in this note?", { n: targets.length }),
				t("Guess each block's output before it runs. The outputs stay hidden until you answer, and nothing is written to the note."),
				t("Start"),
				code,
			);
			if (!ok) return;
		} else {
			const lang = languageForFence(targets[0].fence);
			if (!lang || !(await this.confirmRun(lang.name, path, targets[0].code))) return;
		}
		new PredictModal(this.app, {
			targets,
			all,
			run: (target) => this.runForPredict(target),
			lastScore: this.settings.predictScores[path],
			onFinished: (score) => {
				this.settings.predictScores[path] = scoreOf(score, Date.now());
				void this.saveSettings();
			},
			conceal: (target, hidden) => this.store.peek(target.key)?.conceal(hidden),
			onClose: () => this.store.stopPrivate(),
		}).open();
	}

	/**
	 * Builds the bar + output for one code block (reading view or Live Preview). Returns an unmount
	 * function; the plugin also calls it when it is disabled, so no bar outlives the plugin.
	 */
	mountBlock(host: HTMLElement, target: BlockTarget, afterUnmount?: () => void, pre?: HTMLElement): () => void {
		const lang = languageForFence(target.fence);
		const info = parseFenceInfo(target.info);
		const runnable = !info.noRun && canRun(lang, this.desktop);
		const session = this.store.get(target.key);
		const cleanup = mountRunBar(host, {
			label: lang?.name ?? (normaliseFenceLanguage(target.fence) || "Code"),
			title: info.title,
			file: info.file,
			runnable,
			getCode: () => target.code,
			session,
			onRun: () => void this.runBlock(target),
			onStop: () => session.stop(),
			onClear: () => session.clear(),
			onPredict: () => void this.predict([target], false),
			onTrace: canTrace(lang, this.desktop) ? () => void this.traceBlock(target) : undefined,
			onWarm: () => this.warmUp(),
		});
		// Reading view: Trace's counts go in a column beside the rendered lines (Live Preview draws its own).
		const ungutter = pre ? mountReadingGutter(pre, session, target.code.split("\n").length) : null;
		let mounted = true;
		const unmount = () => {
			if (!mounted) return;
			mounted = false;
			this.mounted.delete(unmount);
			ungutter?.();
			cleanup();
			afterUnmount?.();
		};
		this.mounted.add(unmount);
		return unmount;
	}

	// ---------- agent bridge ----------

	/**
	 * Writes bridge.json next to the plugin, which coder-bridge.mjs reads on every request.
	 * Written only when it changes; with the bridge off it says so, and the server refuses every call.
	 */
	async writeBridgeConfig(): Promise<void> {
		const s = this.settings;
		const list = (text: string) => {
			const f = parseFolders(text);
			return f.includes("") ? [] : f;
		};
		const config = {
			enabled: s.bridgeEnabled,
			folders: list(s.bridgeFolders),
			exclude: parseFolders(s.bridgeExclude).filter(Boolean),
			allowProposals: s.bridgeProposals,
		};
		const path = normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/bridge.json`);
		const text = JSON.stringify(config, null, "\t");
		const adapter = this.app.vault.adapter;
		try {
			if ((await adapter.exists(path)) && (await adapter.read(path)) === text) return;
			if (!s.bridgeEnabled && !(await adapter.exists(path))) return;
			await adapter.write(path, text);
		} catch (e) {
			console.error("[Brief Coder] bridge.json", e);
		}
	}

	/** Every changeset agents proposed, newest first. */
	async loadChangesets(): Promise<Changeset[]> {
		const adapter = this.app.vault.adapter;
		if (!(await adapter.exists(CHANGES_DIR))) return [];
		const files = (await adapter.list(CHANGES_DIR)).files.filter((f) => f.endsWith(".json"));
		const out: Changeset[] = [];
		for (const f of files) {
			const c = parseChangeset(await adapter.read(f).catch(() => ""));
			if (c) out.push(c);
		}
		return out.sort((a, b) => (a.id < b.id ? 1 : -1));
	}

	async saveChangeset(c: Changeset): Promise<void> {
		if (!/^[\w-]+$/.test(c.id)) throw new Error(`Bad changeset id: ${c.id}`);
		await this.app.vault.adapter.write(`${CHANGES_DIR}/${c.id}.json`, JSON.stringify(c, null, 2));
	}

	/**
	 * Whether an accepted change may touch this path now: the bridge is on, the path is inside its
	 * folders and outside the private ones and the config folder. Compared without case, as the
	 * bridge does on Windows and macOS.
	 */
	agentMayChange(path: string): boolean {
		const s = this.settings;
		const p = path.normalize("NFC").toLowerCase();
		const lower = (text: string) => parseFolders(text).map((f) => f.normalize("NFC").toLowerCase());
		const configDir = this.app.vault.configDir.toLowerCase();
		return s.bridgeEnabled && inFolders(p, lower(s.bridgeFolders)) && !inFolders(p, lower(s.bridgeExclude).filter(Boolean)) && !inFolders(p, [configDir]);
	}

	/** Notes as the changeset code sees them: written through the vault, deletions go to the trash. */
	vaultIO(): ChangeIO {
		const vault = this.app.vault;
		// Only paths already in Obsidian's form get here (isSafePath), so the path checked is the path written.
		const exact = (p: string) => {
			if (normalizePath(p) !== p) throw new Error(`Not a plain vault path: ${p}`);
			return p;
		};
		const fileAt = (p: string) => {
			const f = vault.getAbstractFileByPath(exact(p));
			return f instanceof TFile ? f : null;
		};
		return {
			read: async (p) => {
				const f = fileAt(p);
				return f ? vault.read(f) : null;
			},
			write: async (p, text) => {
				const f = fileAt(p);
				if (f) {
					await vault.process(f, () => text);
					return;
				}
				const path = exact(p);
				const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
				if (parent && !vault.getAbstractFileByPath(parent)) await vault.createFolder(parent);
				await vault.create(path, text);
			},
			remove: async (p) => {
				const f = fileAt(p);
				// Follows the user's "Deleted files" setting (system trash, .trash, or delete).
				if (f) await this.app.fileManager.trashFile(f);
			},
		};
	}

	/** One notice per new held changeset, which opens Agent changes when clicked. */
	async checkAgentChanges(): Promise<void> {
		if (!this.settings.bridgeEnabled) return;
		const fresh = (await this.loadChangesets()).filter((c) => c.status === "held" && !this.announced.has(c.id));
		for (const c of fresh) {
			this.announced.add(c.id);
			const notice = new Notice(t("{agent} proposed {n} changes. Review them in Agent changes.", { agent: agentName(c.actor), n: c.entries.length }), 10000);
			// The whole notice, not just its text (noticeEl), opens the view.
			notice.containerEl.addEventListener("click", () => void this.openAgentChanges());
		}
		this.app.workspace.getLeavesOfType(VIEW_TYPE_AGENT).forEach((l) => void (l.view as AgentChangesView).refresh());
	}

	async openAgentChanges(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_AGENT)[0];
		const leaf = existing ?? this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
		if (!existing) await leaf.setViewState({ type: VIEW_TYPE_AGENT, active: true });
		await this.app.workspace.revealLeaf(leaf);
	}

	// ---------- commands ----------

	private blocksIn(text: string, view: MarkdownView) {
		const path = view.file?.path ?? "";
		const blocks = findFencedBlocks(text.split("\n"));
		const keys = blockKeys(path, blocks);
		return blocks.map((b, i) => {
			const target: BlockTarget = { key: keys[i], path, fence: b.lang, info: b.info, code: b.code };
			return { block: b, target };
		});
	}

	/** The closed, runnable code blocks of the open note, in order: what Run all and Predict all walk through. */
	private runnableBlocks(view: MarkdownView): BlockTarget[] {
		return this.blocksIn(view.getViewData(), view)
			.filter((x) => x.block.closed && !parseFenceInfo(x.block.info).noRun && canRun(languageForFence(x.block.lang), this.desktop))
			.map((x) => x.target);
	}

	private registerCommands(): void {
		this.addCommand({
			id: "run-code-block",
			name: t("Run code block at cursor"),
			icon: "play",
			editorCheckCallback: (checking, editor, view) => {
				if (!(view instanceof MarkdownView)) return false;
				const line = editor.getCursor().line;
				const hit = this.blocksIn(editor.getValue(), view).find((x) => line >= x.block.startLine && line <= x.block.endLine);
				const lang = hit ? languageForFence(hit.block.lang) : undefined;
				if (!hit || !canRun(lang, this.desktop)) return false;
				if (!checking) void this.runBlock(hit.target);
				return true;
			},
		});

		this.addCommand({
			id: "copy-code-block",
			name: t("Copy code block at cursor"),
			icon: "copy",
			editorCheckCallback: (checking, editor, view) => {
				if (!(view instanceof MarkdownView)) return false;
				const block = blockAtLine(findFencedBlocks(editor.getValue().split("\n")), editor.getCursor().line);
				if (!block) return false;
				if (!checking) void navigator.clipboard.writeText(block.code).then(() => new Notice(t("Code copied")));
				return true;
			},
		});

		this.addCommand({
			id: "run-all-code-blocks",
			name: t("Run all code blocks in this note"),
			icon: "play-circle",
			checkCallback: (checking) => {
				// Reading view too: the note's text, not the editor's (#43).
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view) return false;
				const runnable = this.runnableBlocks(view);
				if (!runnable.length) return false;
				if (!checking) void this.runAll(runnable);
				return true;
			},
		});

		this.addCommand({
			id: "predict-all",
			name: t("Predict all in this note"),
			icon: "target",
			checkCallback: (checking) => {
				// Reading view too: the note's text, not the editor's (#43).
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view) return false;
				const runnable = this.runnableBlocks(view);
				if (!runnable.length) return false;
				if (!checking) void this.predict(runnable, true);
				return true;
			},
		});

		this.addCommand({
			id: "clear-outputs",
			name: t("Clear all outputs in this note"),
			icon: "eraser",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking) this.store.clearPath(file.path);
				return true;
			},
		});

		this.addCommand({
			id: "stop-all",
			name: t("Stop all running code"),
			icon: "square",
			callback: () => {
				this.store.stopAll();
				void this.sites.stopAll(); // PHP servers end too
			},
		});

		this.addCommand({
			id: "new-code-file",
			name: t("Create new code file"),
			icon: "file-code",
			callback: () => new NewCodeFileModal(this.app, this).open(),
		});

		this.addCommand({
			id: "run-code-file",
			name: t("Run current code file"),
			icon: "play",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(CodeView);
				if (!view) return false;
				if (!checking) void view.toggleRun();
				return true;
			},
		});

		this.addCommand({
			id: "review-agent-changes",
			name: t("Review agent changes"),
			icon: "bot",
			callback: () => void this.openAgentChanges(),
		});
	}

	/** "Run all" always asks once, naming what will run; untrusted notes also show every block's code. */
	private async runAll(targets: BlockTarget[]): Promise<void> {
		const counts = new Map<string, number>();
		for (const x of targets) {
			const name = languageForFence(x.fence)?.name ?? x.fence;
			counts.set(name, (counts.get(name) ?? 0) + 1);
		}
		const list = Array.from(counts, ([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(", ");
		const path = targets[0].path;
		const code = this.needsConfirm(path) ? targets.map((x) => x.code).join("\n\n────────\n\n") : undefined;
		const ok = await ask(
			this.app,
			t("Run {n} code blocks in this note?", { n: targets.length }),
			t("They run one after another: {list}. Stop all running code ends the sequence.", { list }),
			t("Run all"),
			code,
		);
		if (!ok) return;
		const generation = this.store.stopGeneration;
		for (const x of targets) {
			// "Stop all running code", or disabling the plugin, ends the whole sequence.
			if (this.store.stopGeneration !== generation) break;
			await this.runBlock(x, true);
		}
	}
}

function ask(app: App, title: string, text: string, action: string, code?: string): Promise<boolean> {
	return new Promise((resolve) => new ConfirmRunModal(app, title, text, action, code, resolve).open());
}

class ConfirmRunModal extends Modal {
	private answered = false;

	constructor(
		app: App,
		private title: string,
		private text: string,
		private action: string,
		private code: string | undefined,
		private resolve: (ok: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.title);
		this.contentEl.createEl("p", { text: this.text });
		if (this.code !== undefined) {
			const shown = this.code.length > 20000 ? `${this.code.slice(0, 20000)}\n…` : this.code;
			this.contentEl.createEl("pre", { cls: "coder-confirm-code", text: shown });
		}
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText(t("Cancel")).onClick(() => this.answer(false)))
			.addButton((b) => b.setButtonText(this.action).setCta().onClick(() => this.answer(true)));
		this.scope.register([], "Enter", () => {
			this.answer(true);
			return false;
		});
	}

	private answer(ok: boolean): void {
		this.answered = true;
		this.resolve(ok);
		this.close();
	}

	onClose(): void {
		if (!this.answered) this.resolve(false);
		this.contentEl.empty();
	}
}

class NewCodeFileModal extends Modal {
	constructor(app: App, private plugin: CoderPlugin) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(t("New code file"));
		let name = "";
		const create = async () => {
			const trimmed = name.trim();
			if (!/\.[A-Za-z0-9+_-]+$/.test(trimmed)) {
				new Notice(t("Add an extension, e.g. script.py or app.js"));
				return;
			}
			const ext = trimmed.split(".").pop()!.toLowerCase();
			if (!this.plugin.codeExtensions.has(ext)) {
				new Notice(t(".{ext} files aren't opened by Brief Coder. Add it in Settings → Brief Coder → Code files.", { ext }));
				return;
			}
			const active = this.app.workspace.getActiveFile();
			const folder = active?.parent ?? this.app.vault.getRoot();
			const base = folder instanceof TFolder && !folder.isRoot() ? `${folder.path}/` : "";
			const path = normalizePath(base + trimmed);
			if (this.app.vault.getAbstractFileByPath(path)) {
				new Notice(t("{path} already exists.", { path }));
				return;
			}
			try {
				const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
				if (parent && !this.app.vault.getAbstractFileByPath(parent)) await this.app.vault.createFolder(parent);
				const file = await this.app.vault.create(path, "");
				await this.app.workspace.getLeaf(true).openFile(file);
				this.close();
			} catch (e) {
				new Notice(t("Couldn't create {path}: {error}", { path, error: e instanceof Error ? e.message : String(e) }));
			}
		};
		new Setting(this.contentEl)
			.setName(t("File name"))
			.setDesc(t("Created next to the current note. Include a folder to put it elsewhere, e.g. scripts/tool.py."))
			.addText((tx) => {
				tx.setPlaceholder("script.py");
				tx.onChange((v) => (name = v));
				tx.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						void create();
					}
				});
				window.setTimeout(() => tx.inputEl.focus(), 0);
			})
			.addButton((b) => b.setButtonText(t("Create")).setCta().onClick(() => void create()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
