import { t } from "../i18n";
import { BridgeOptions, FRAME_MESSAGE, previewDocument } from "../run/inapp";

/** A message from the frame's script (see FRAME_MESSAGE for what each kind carries). */
interface FrameMessage {
	__coder?: string;
	kind?: (typeof FRAME_MESSAGE)[keyof typeof FRAME_MESSAGE];
	batch?: Array<[string, string]>;
	height?: number;
	dialog?: string;
	message?: string;
	href?: string;
	url?: string;
	method?: string;
	fields?: string;
}

export interface PageNav {
	/** The link's or form's address as written in the page. */
	href: string;
	/** The same, made absolute against the page's base. */
	url: string;
	method: "GET" | "POST";
	/** Form fields of a POST, urlencoded. */
	fields: string;
}

export interface PageFrameOptions {
	/** The frame goes inside this element (it is given the preview height). */
	wrap: HTMLElement;
	title: string;
	html: string;
	/** Scripts in the page run. Off, the frame is a plain, inert document. */
	scripts: boolean;
	/** `replay` only for JavaScript blocks in page mode; everything else keeps the frame's own dialogs. */
	bridge?: Pick<BridgeOptions, "navigate" | "base" | "replay">;
	/** The frame grows to fit the page (60–600 px) until the user drags the panel's edge. */
	autoHeight: boolean;
	/** Load at once, even off screen (Predict runs the page where nobody sees it). */
	eager?: boolean;
	/** Console output, errors and `alert`/`prompt`/`confirm` lines. */
	onOutput: (kind: "out" | "err", text: string) => void;
	onNav?: (nav: PageNav) => void;
	/** The page asked for an answer (`prompt`, `confirm`) and waits for it. */
	onWaiting?: (waiting: { kind: string; message: string } | null) => void;
	/** The page is about to load again with one more answer, so what it printed before is dropped. */
	onReplay?: () => void;
	/** The page has loaded and sent its output so far. */
	onLoaded?: () => void;
}

/**
 * The sandboxed page frame shared by HTML runs, PHP pages, DOM JavaScript and HTML files: no access to
 * the vault or to Obsidian (the frame has an opaque origin), and console output sent back to the panel.
 * With `replay`, a `prompt`/`confirm` while the page loads is answered from typed input (the page loads
 * again with the answers given so far). A page that asks stops at once: the frame is removed until the
 * answer comes, so a page that catches the waiting error can't run on (its output was already dropped).
 */
export class PageFrame {
	private frame: HTMLIFrameElement | null = null;
	private token = "";
	private answers: string[] = [];
	private win: Window;
	private handler: (e: MessageEvent) => void;
	private autoHeight: boolean;
	waiting: { kind: string; message: string } | null = null;

	constructor(private o: PageFrameOptions) {
		this.autoHeight = o.autoHeight;
		this.win = o.wrap.ownerDocument.defaultView ?? window;
		this.handler = (e) => this.onMessage(e);
		this.win.addEventListener("message", this.handler);
		if (o.autoHeight) {
			o.wrap.addEventListener("pointerdown", (e) => {
				if (e.clientY > o.wrap.getBoundingClientRect().bottom - 18) this.autoHeight = false;
			});
		}
		this.load();
	}

	/** Loads the page (again): a new token, so output of an older load is ignored. */
	private load(): void {
		this.frame?.remove();
		this.token = Math.random().toString(36).slice(2);
		const frame = (this.frame = this.o.wrap.createEl("iframe", {
			cls: "coder-preview-frame",
			attr: { sandbox: this.o.scripts ? "allow-scripts allow-forms allow-modals" : "", title: this.o.title, loading: this.o.eager ? "eager" : "lazy" },
		}));
		frame.srcdoc = this.o.scripts ? previewDocument(this.o.html, this.token, { ...this.o.bridge, answers: this.answers }) : this.o.html;
	}

	/** Ends the page's scripts: the frame goes away (a new token ignores anything it still sends). */
	private halt(): void {
		this.token = "";
		this.frame?.remove();
		this.frame = null;
	}

	/** Gives the waiting page its answer; it runs again from the top. */
	answer(text: string): void {
		this.answers.push(text);
		this.setWaiting(null);
		this.o.onReplay?.();
		this.load();
	}

	private setWaiting(w: { kind: string; message: string } | null): void {
		this.waiting = w;
		this.o.onWaiting?.(w);
	}

	private onMessage(e: MessageEvent): void {
		const d = e.data as FrameMessage | null;
		if (!d || !this.token || d.__coder !== this.token || e.source !== this.frame?.contentWindow) return;
		switch (d.kind) {
			case FRAME_MESSAGE.height:
				if (this.autoHeight && typeof d.height === "number") {
					const wrap = this.o.wrap;
					const border = wrap.offsetHeight - wrap.clientHeight;
					wrap.setCssProps({ "--coder-preview-height": `${Math.min(600, Math.max(60, Math.round(d.height))) + border}px` });
				}
				break;
			case FRAME_MESSAGE.output:
				// Console output arrives in batches (see htmlBridgeScript).
				if (Array.isArray(d.batch)) for (const [kind, text] of d.batch) this.o.onOutput(kind === "err" ? "err" : "out", String(text));
				break;
			case FRAME_MESSAGE.needInput:
				this.halt();
				this.setWaiting({ kind: String(d.dialog ?? "prompt"), message: String(d.message ?? "") });
				break;
			case FRAME_MESSAGE.navigate:
				this.o.onNav?.({ href: String(d.href ?? ""), url: String(d.url ?? ""), method: d.method === "POST" ? "POST" : "GET", fields: String(d.fields ?? "") });
				break;
			case FRAME_MESSAGE.loaded:
				this.o.onLoaded?.();
				break;
		}
	}

	destroy(): void {
		this.win.removeEventListener("message", this.handler);
		this.frame?.remove();
		this.frame = null;
	}
}

/**
 * Runs a page where nobody sees it (Predict has no output panel on screen) and resolves once the page
 * has loaded and sent its output, once it asks for typed input (Predict has no input box), or after `ms`.
 */
export function runPageHidden(doc: Document, html: string, onOutput: PageFrameOptions["onOutput"], ms = 5000): Promise<void> {
	return new Promise((resolve) => {
		const wrap = doc.body.createDiv({ cls: "coder-hidden-frame" });
		let frame: PageFrame | null = null;
		let timer = 0;
		const end = (): void => {
			window.clearTimeout(timer);
			frame?.destroy();
			wrap.remove();
			resolve();
		};
		timer = window.setTimeout(end, ms);
		frame = new PageFrame({
			wrap,
			title: t("HTML preview"),
			html,
			scripts: true,
			bridge: { replay: true },
			autoHeight: false,
			eager: true,
			onOutput,
			onWaiting: (w) => w && end(),
			// Output sent after load (a timer the page set) has a moment to arrive.
			onLoaded: () => void window.setTimeout(end, 100),
		});
	});
}

/** The line that tells the user what a waiting page asked, for the input box. */
export function waitingHint(w: { kind: string; message: string }): string {
	return w.kind === "confirm" ? t("{message} (type y or n, then press Enter)", { message: w.message }) : t("{message} (type your answer, then press Enter)", { message: w.message });
}
