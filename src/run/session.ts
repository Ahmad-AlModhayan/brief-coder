import { OutputBuffer, StreamKind } from "./output";

export type RunStatus = "idle" | "running" | "done" | "failed" | "stopped";

export interface RunExit {
	code: number | null;
	signal?: string | null;
	/** Set when the program could not start or the runner failed. */
	error?: string;
}

export interface RunHandle {
	stop(): void;
	/** The run stays on screen after the program is up (a page frame, waiting for clicks) until Stop: the runner returns without waiting. */
	live?: boolean;
	/** Ends a live run as finished rather than stopped (Predict, once the page has loaded). */
	finish?(): void;
	/** A live run whose page comes later (a Node server): settles once the page is shown, or the program ended. */
	ready?: Promise<void>;
	/** Present when the program accepts typed input. */
	writeStdin?(text: string): void;
	done: Promise<RunExit>;
}

/** What the output panel offers for a PHP page: the request panel, a fresh session, and the server. */
export interface PageControl {
	port: number;
	/** The request the page was made by, for the request panel. */
	request: import("./php").RequestSpec;
	/** Makes a new request and shows the result in place of the page. */
	send(spec: import("./php").RequestSpec): Promise<void>;
	/** A link or a form in the page: the address is on the server, or nothing happens. */
	navigate(url: string, method: "GET" | "POST", fields: string): Promise<void>;
	/** Forgets cookies and session data. */
	resetSession(): void;
	stopServer(): void;
	serverAlive(): boolean;
	/** What the page frame is called for screen readers; "PHP page" when not given. */
	label?: string;
}

export interface RunSink {
	write(kind: StreamKind, text: string): void;
}

/**
 * One run target (a code block or a code file). Lives outside the DOM so output
 * survives scrolling, re-rendering and switching between reading view and Live Preview.
 */
export class RunSession implements RunSink {
	readonly buffer: OutputBuffer;
	status: RunStatus = "idle";
	label = "";
	command = "";
	startedAt = 0;
	durationMs = 0;
	exit: RunExit | null = null;
	/** HTML to show in a sandboxed preview (HTML blocks/files). */
	html: string | null = null;
	/** The page as the server sent it, for the Source toggle (PHP pages). */
	source: string | null = null;
	/** Changes with every page shown, so the same HTML shown again still reloads. */
	pageSeq = 0;
	/** Set for PHP pages, and for HTML blocks whose note has PHP files (links and forms go to its server). */
	page: PageControl | null = null;
	/** A JavaScript block's page (page mode): a `prompt` or `confirm` while it loads is answered in the input box. */
	scriptPage = false;
	handle: RunHandle | null = null;
	/** True when the current run was stopped from the UI (shown as "Stopped", not "Failed"). */
	stoppedByUser = false;
	/** Last time something showed this session or it finished a run (for pruning). */
	lastSeen = Date.now();
	/** True while the output stays out of sight (Predict hides a block's earlier output until it is answered). */
	concealed = false;
	/** Trace's line counts, shown in the block's gutter until the next run or Clear. */
	trace: import("../trace/trace").TraceResult | null = null;
	/** Told when the trace comes or goes (the store passes it on, so Live Preview redraws its gutters). */
	onTrace?: () => void;

	private listeners = new Set<() => void>();
	private frame = 0;

	/** `onUnused` runs when the last bar or view showing this session goes away. */
	constructor(readonly key: string, maxChars: number, private onUnused?: (s: RunSession) => void) {
		this.buffer = new OutputBuffer(maxChars);
	}

	get running(): boolean {
		return this.status === "running";
	}

	get hasContent(): boolean {
		return this.status !== "idle" || this.buffer.size > 0 || this.html !== null || this.page !== null;
	}

	/** True while a bar, output panel or code view is showing this session. */
	get inUse(): boolean {
		return this.listeners.size > 0;
	}

	/** Stop was pressed before the program had started; the runner checks this before spawning. */
	get cancelled(): boolean {
		return this.running && this.stoppedByUser;
	}

	subscribe(fn: () => void): () => void {
		this.listeners.add(fn);
		this.lastSeen = Date.now();
		return () => {
			if (!this.listeners.delete(fn)) return;
			this.lastSeen = Date.now();
			if (!this.listeners.size) this.onUnused?.(this);
		};
	}

	write(kind: StreamKind, text: string): void {
		this.buffer.append(kind, text);
		this.schedule();
	}

	/** Shows a page (or nothing) in the output panel. */
	setPage(html: string | null, source: string | null = null): void {
		this.html = html;
		this.source = source;
		this.pageSeq++;
		this.notifyNow();
	}

	begin(label: string): void {
		this.buffer.clear();
		this.html = null;
		this.source = null;
		this.page = null;
		this.scriptPage = false;
		this.setTrace(null);
		this.pageSeq++;
		this.exit = null;
		this.label = label;
		this.command = "";
		this.stoppedByUser = false;
		this.status = "running";
		this.startedAt = Date.now();
		this.durationMs = 0;
		this.notifyNow();
	}

	finish(exit: RunExit, stopped = false): void {
		this.exit = exit;
		this.durationMs = Date.now() - this.startedAt;
		this.handle = null;
		this.lastSeen = Date.now();
		if (exit.error) this.buffer.append("err", (this.buffer.size ? "\n" : "") + exit.error + "\n");
		this.status = stopped ? "stopped" : exit.error || (exit.code !== null && exit.code !== 0) || exit.signal ? "failed" : "done";
		this.notifyNow();
	}

	/** Stops the program, or makes sure it never starts if it's still being prepared. */
	stop(): void {
		if (!this.running) return;
		this.stoppedByUser = true;
		this.handle?.stop();
	}

	setTrace(trace: RunSession["trace"]): void {
		if (trace === this.trace) return;
		this.trace = trace;
		this.onTrace?.();
	}

	/** Hides or shows the output panel, without touching the output itself. */
	conceal(hidden: boolean): void {
		if (this.concealed === hidden) return;
		this.concealed = hidden;
		this.notifyNow();
	}

	clear(): void {
		if (this.running) return;
		this.buffer.clear();
		this.html = null;
		this.source = null;
		this.page = null;
		this.setTrace(null);
		this.pageSeq++;
		this.exit = null;
		this.status = "idle";
		this.notifyNow();
	}

	/** Coalesces output bursts into one UI update per animation frame. */
	private schedule(): void {
		if (this.frame) return;
		const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (cb: () => void) => window.setTimeout(cb, 16);
		this.frame = raf(() => {
			this.frame = 0;
			this.emit();
		});
	}

	notifyNow(): void {
		this.emit();
	}

	private emit(): void {
		for (const fn of Array.from(this.listeners)) {
			try {
				fn();
			} catch (e) {
				console.error("[Brief Coder]", e);
			}
		}
	}
}

/** Sessions nobody has shown for this long are dropped, with their output. */
const IDLE_MS = 10 * 60 * 1000;

export class SessionStore {
	private sessions = new Map<string, RunSession>();
	private lastPrune = Date.now();
	/** Runs for work no note shows, such as Predict. Not in `sessions`, so nothing lists or prunes them. */
	private privateRuns = new Set<RunSession>();
	/** Bumped by stopAll(), so "Run all" loops know to stop starting new blocks. */
	stopGeneration = 0;
	/** Called when a session's Trace counts come or go. */
	onTrace?: () => void;

	constructor(private maxChars: () => number) {}

	get(key: string): RunSession {
		let s = this.sessions.get(key);
		if (!s) {
			// Old output is dropped while Coder is being used, not by a timer: nothing runs while Obsidian is idle.
			const now = Date.now();
			if (now - this.lastPrune > 60_000) this.prune(now);
			s = new RunSession(key, this.maxChars(), (unused) => this.release(unused));
			s.onTrace = () => this.onTrace?.();
			this.sessions.set(key, s);
		}
		return s;
	}

	/** A session that never ran is dropped as soon as nothing shows it, so scrolling and typing don't pile them up. */
	private release(s: RunSession): void {
		if (!s.running && !s.hasContent && this.sessions.get(s.key) === s) this.sessions.delete(s.key);
	}

	peek(key: string): RunSession | undefined {
		return this.sessions.get(key);
	}

	/** Sessions for one note or file (keys start with the path). */
	forPath(path: string): RunSession[] {
		const prefix = `${path}|`;
		return Array.from(this.sessions.values()).filter((s) => s.key === path || s.key.startsWith(prefix));
	}

	/** Clears every output of a note. Sessions still on screen stay (empty) so their bars keep working. */
	clearPath(path: string): void {
		for (const s of this.forPath(path)) {
			if (s.running) continue;
			s.clear();
			if (!s.inUse) this.sessions.delete(s.key);
		}
	}

	/**
	 * Runs `work` with a session no note shows, for a run that isn't the note's own (Predict). It is
	 * never listed, pruned or cleared with the note, and stopAll() and stopPrivate() reach it while it runs.
	 */
	async runPrivate<T>(key: string, work: (session: RunSession) => Promise<T>): Promise<T> {
		const s = new RunSession(key, this.maxChars());
		this.privateRuns.add(s);
		try {
			return await work(s);
		} finally {
			this.privateRuns.delete(s);
		}
	}

	/** Stops the private runs only (Predict's dialog was closed). */
	stopPrivate(): void {
		for (const s of Array.from(this.privateRuns)) s.stop();
	}

	stopAll(): void {
		this.stopGeneration++;
		for (const s of this.sessions.values()) s.stop();
		this.stopPrivate();
	}

	/**
	 * Keeps memory flat over long sessions: drops sessions that nothing shows and that are not
	 * running — at once when they hold no output, after IDLE_MS when they do.
	 */
	prune(now = Date.now()): void {
		this.lastPrune = now;
		for (const [k, s] of this.sessions) {
			if (s.running || s.inUse) continue;
			if (!s.hasContent || now - s.lastSeen > IDLE_MS) this.sessions.delete(k);
		}
	}

	/** Stops every run and forgets all output (the plugin is being disabled). */
	dispose(): void {
		this.stopAll();
		this.sessions.clear();
	}

	get size(): number {
		return this.sessions.size;
	}
}
