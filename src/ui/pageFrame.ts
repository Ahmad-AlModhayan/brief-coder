import { t } from "../i18n";
import { BridgeOptions, previewDocument } from "../run/inapp";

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
	bridge?: Pick<BridgeOptions, "navigate" | "base">;
	/** The frame grows to fit the page (60–600 px) until the user drags the panel's edge. */
	autoHeight: boolean;
	/** Console output, errors and `alert`/`prompt`/`confirm` lines. */
	onOutput: (kind: "out" | "err", text: string) => void;
	onNav?: (nav: PageNav) => void;
	/** The page asked for an answer (`prompt`, `confirm`) and waits for it. */
	onWaiting?: (waiting: { kind: string; message: string } | null) => void;
	/** The page is about to load again with one more answer, so what it printed before is dropped. */
	onReplay?: () => void;
}

/**
 * The sandboxed page frame shared by HTML runs, PHP pages, DOM JavaScript and HTML files: no access to
 * the vault or to Obsidian (the frame has an opaque origin), console output sent back to the panel, and
 * `prompt`/`confirm` answered from typed input (the page loads again with the answers given so far).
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
			attr: { sandbox: this.o.scripts ? "allow-scripts allow-forms allow-modals" : "", title: this.o.title, loading: "lazy" },
		}));
		frame.srcdoc = this.o.scripts ? previewDocument(this.o.html, this.token, { ...this.o.bridge, answers: this.answers }) : this.o.html;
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
		const d = e.data as { __coder?: string; k?: string; b?: Array<[string, string]>; h?: number; t?: string; m?: string; u?: string; f?: string; [key: string]: unknown } | null;
		if (!d || d.__coder !== this.token || e.source !== this.frame?.contentWindow) return;
		if (d.k === "h") {
			if (this.autoHeight && typeof d.h === "number") {
				const wrap = this.o.wrap;
				const border = wrap.offsetHeight - wrap.clientHeight;
				wrap.setCssProps({ "--coder-preview-height": `${Math.min(600, Math.max(60, Math.round(d.h))) + border}px` });
			}
		} else if (d.k === "b" && Array.isArray(d.b)) {
			// Console output arrives in batches (see htmlBridgeScript).
			for (const [kind, text] of d.b) this.o.onOutput(kind === "err" ? "err" : "out", String(text));
		} else if (d.k === "need") {
			this.setWaiting({ kind: String(d.t ?? "prompt"), message: String(d.m ?? "") });
		} else if (d.k === "nav" && this.o.onNav) {
			this.o.onNav({ href: String(d.h ?? ""), url: String(d.u ?? ""), method: d.m === "POST" ? "POST" : "GET", fields: String(d.f ?? "") });
		}
	}

	destroy(): void {
		this.win.removeEventListener("message", this.handler);
		this.frame?.remove();
		this.frame = null;
	}
}

/** The line that tells the user what a waiting page asked, for the input box. */
export function waitingHint(w: { kind: string; message: string }): string {
	return w.kind === "confirm" ? t("{message} (type y or n, then press Enter)", { message: w.message }) : t("{message} (type your answer, then press Enter)", { message: w.message });
}
