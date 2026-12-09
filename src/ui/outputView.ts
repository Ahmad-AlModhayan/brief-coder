import { setIcon } from "obsidian";
import { t } from "../i18n";
import { DrawState, drawIncrementally } from "../run/output";
import { PagedText } from "./pagedText";
import type { RunSession } from "../run/session";
import type { PageControl } from "../run/session";
import type { RequestSpec } from "../run/php";
import { PageFrame, waitingHint } from "./pageFrame";
import { dirOf } from "../run/site";
import { formatDuration } from "../util/text";

interface Parts {
	el: HTMLElement;
	statusEl: HTMLElement;
	bodyEl: HTMLElement;
	noticeEl: HTMLElement;
	preEl: HTMLElement;
	stdinRow: HTMLElement;
}

/**
 * Renders a RunSession: status line, streamed output (incremental, capped), stdin box while
 * running, and a sandboxed preview for HTML. Shared by code blocks and the code file view.
 *
 * Cheap by design: nothing is built until the block has output (a note with 50 code blocks adds
 * no hidden panels), and layout is never read while rendering, so many blocks can't cause reflows.
 */
export class OutputView {
	private parts: Parts | null = null;
	private previewWrap: HTMLElement | null = null;
	private previewSeq = -1;
	private previewSource = false;
	private frame: PageFrame | null = null;
	/** The page on screen while the next one loads out of sight (#43: no white flash on Send or a link). */
	private outgoing: { wrap: HTMLElement; frame: PageFrame; timer: number } | null = null;
	/** PHP pages: show the server's HTML text instead of the rendered page. */
	private showSource = false;
	private sourceBtn: HTMLElement | null = null;
	private stdinInput: HTMLInputElement | null = null;
	private panelEl: HTMLElement | null = null;
	private panelFor: PageControl | null = null;
	private panelRequest: RequestSpec | null = null;
	private panelInputs: { method: HTMLSelectElement; path: HTMLInputElement; query: HTMLInputElement; fields: HTMLTextAreaElement; cookies: HTMLInputElement; toggle: () => void } | null = null;
	/** Waits for a preview's panel to come on screen before loading the page. */
	private previewObserver: IntersectionObserver | null = null;
	private unsubscribe: () => void;
	private ticker = 0;
	private drawState = new DrawState();
	private text: PagedText | null = null;
	/** Adaptive throttle: a costly redraw (huge output) postpones the next one, so floods can't hog Obsidian. */
	private nextDrawAt = 0;
	private drawTimer = 0;
	private lastStatus = "";
	/** Follow new output unless the user scrolled up to read. Updated only on scroll. */
	private stickToBottom = true;

	constructor(private parent: HTMLElement, private session: RunSession, private hooks: { onClear: () => void }) {
		this.unsubscribe = session.subscribe(() => this.update());
		this.update();
	}

	destroy(): void {
		this.unsubscribe();
		this.stopTicker();
		window.clearTimeout(this.drawTimer);
		this.drawTimer = 0;
		this.removePreview();
		this.parts?.el.remove();
		this.parts = null;
	}

	private build(): Parts {
		const el = this.parent.createDiv({ cls: "coder-output" });
		const header = el.createDiv({ cls: "coder-output-header" });
		const statusEl = header.createDiv({ cls: "coder-output-status", attr: { role: "status", "aria-live": "polite" } });
		const actionsEl = header.createDiv({ cls: "coder-output-actions" });
		this.iconButton(actionsEl, "copy", t("Copy output"), () => void navigator.clipboard.writeText(this.session.buffer.toString()));
		const sourceBtn = (this.sourceBtn = actionsEl.createEl("button", { cls: "coder-btn coder-source-btn is-hidden", text: t("Source"), attr: { type: "button" } }));
		sourceBtn.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.showSource = !this.showSource;
			sourceBtn.setText(this.showSource ? t("Page") : t("Source"));
			if (this.parts) this.renderPreview(this.parts);
		});
		this.iconButton(actionsEl, "x", t("Clear output"), () => this.hooks.onClear());
		const bodyEl = el.createDiv({ cls: "coder-output-body" });
		bodyEl.addEventListener(
			"scroll",
			() => (this.stickToBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 24),
			{ passive: true },
		);
		const noticeEl = bodyEl.createDiv({ cls: "coder-output-trimmed is-hidden" });
		const preEl = bodyEl.createEl("pre", { cls: "coder-output-text" });
		const stdinRow = el.createDiv({ cls: "coder-stdin is-hidden" });
		const stdinInput = stdinRow.createEl("input", {
			cls: "coder-stdin-input",
			attr: { type: "text", placeholder: t("Type input for the program, then press Enter"), "aria-label": t("Input for the program"), spellcheck: "false", dir: "auto" },
		});
		this.stdinInput = stdinInput;
		stdinInput.addEventListener("keydown", (e) => {
			if (e.key !== "Enter") return;
			e.preventDefault();
			const text = stdinInput.value;
			stdinInput.value = "";
			if (this.frame?.waiting) {
				this.frame.answer(text); // the page runs again with this answer, and prints it itself
				return;
			}
			this.session.write("info", text + "\n");
			this.session.handle?.writeStdin?.(text + "\n");
		});
		return { el, statusEl, bodyEl, noticeEl, preEl, stdinRow };
	}

	private iconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void): void {
		const b = parent.createEl("button", { cls: "coder-icon-btn clickable-icon", attr: { "aria-label": label, type: "button" } });
		setIcon(b, icon);
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			onClick();
		});
	}

	update(): void {
		const s = this.session;
		if (!this.parts) {
			if (!s.hasContent) return; // never ran: no DOM at all
			this.parts = this.build();
		}
		const p = this.parts;
		p.el.toggleClass("is-hidden", !s.hasContent || s.concealed);
		p.el.toggleClass("is-running", s.running);
		p.el.toggleClass("is-failed", s.status === "failed");
		this.renderStatus(p);
		if (s.running) this.startTicker();
		else this.stopTicker();
		this.renderOutput(p);
		this.renderPreview(p);
		this.syncInput();
	}

	private renderStatus(p: Parts): void {
		const s = this.session;
		let text: string;
		let cls: string;
		switch (s.status) {
			case "running":
				// A JavaScript page (#34) or a Node server's page (#36) stays live until Stop: say so, rather than count seconds that mean nothing.
				text = (s.scriptPage || s.page) && s.html !== null ? t("{name} page is live", { name: s.label }) : t("Running {name}… {time}", { name: s.label, time: formatDuration(Date.now() - s.startedAt) });
				cls = "running";
				break;
			case "done":
				text = s.html !== null || s.page ? t("{name} preview", { name: s.label }) : t("Finished · {time}", { time: formatDuration(s.durationMs) });
				cls = "done";
				break;
			case "stopped":
				text = t("Stopped · {time}", { time: formatDuration(s.durationMs) });
				cls = "stopped";
				break;
			case "failed":
				text =
					s.exit?.error && s.exit.code === null
						? t("Couldn't run")
						: t("Exit code {code} · {time}", { code: String(s.exit?.code ?? s.exit?.signal ?? "?"), time: formatDuration(s.durationMs) });
				cls = "failed";
				break;
			default:
				text = "";
				cls = "idle";
		}
		const key = `${cls}|${text}`;
		if (key === this.lastStatus) return;
		this.lastStatus = key;
		p.statusEl.empty();
		p.statusEl.createSpan({ cls: `coder-dot is-${cls}`, attr: { "aria-hidden": "true" } });
		p.statusEl.createSpan({ text });
		if (s.command) p.statusEl.setAttr("aria-label", s.command);
	}

	/** Draws only what changed since the last frame (see drawIncrementally and PagedText). */
	private renderOutput(p: Parts): void {
		const now = performance.now();
		if (this.session.running && now < this.nextDrawAt) {
			if (!this.drawTimer) {
				this.drawTimer = window.setTimeout(() => {
					this.drawTimer = 0;
					if (this.parts) this.renderOutput(this.parts);
				}, this.nextDrawAt - now);
			}
			return;
		}
		const buf = this.session.buffer;
		this.text ??= new PagedText(p.preEl);
		const changed = drawIncrementally(buf, this.drawState, this.text);
		if (!changed) return;
		p.noticeEl.setText(buf.trimmed ? t("… {n} earlier characters dropped (output limit in settings)", { n: buf.trimmed.toLocaleString() }) : "");
		p.noticeEl.toggleClass("is-hidden", !buf.trimmed);
		p.preEl.toggleClass("is-hidden", buf.size === 0);
		if (buf.size === 0) this.stickToBottom = true;
		else if (this.stickToBottom) p.bodyEl.scrollTop = p.bodyEl.scrollHeight;
		const cost = performance.now() - now;
		this.nextDrawAt = cost > 8 ? performance.now() + Math.min(500, cost * 4) : 0;
	}

	private renderPreview(p: Parts): void {
		const s = this.session;
		this.renderRequestPanel(p);
		this.sourceBtn?.toggleClass("is-hidden", s.source === null);
		if (s.pageSeq === this.previewSeq && this.previewSource === this.showSource) return;
		const html = s.html;
		// A page on screen that gives way to another rendered page stays until the new one has loaded.
		// Only in a panel that is showing (a hidden view's page waits to be seen, so it doesn't load and log twice);
		// while a page is already waiting to take over, the one on screen stays and the waiting one is dropped.
		let keep: { wrap: HTMLElement; frame: PageFrame } | null = null;
		if (html !== null && !this.showSource) {
			if (this.outgoing) {
				(this.outgoing.wrap.ownerDocument.defaultView ?? window).clearTimeout(this.outgoing.timer);
				keep = { wrap: this.outgoing.wrap, frame: this.outgoing.frame };
				this.outgoing = null;
			} else if (this.frame && this.previewWrap && !this.previewObserver && this.previewWrap.offsetParent !== null) {
				keep = { wrap: this.previewWrap, frame: this.frame };
				this.frame = null;
				this.previewWrap = null;
			}
		}
		this.removePreview();
		this.previewSeq = s.pageSeq;
		this.previewSource = this.showSource;
		if (html === null) return;
		const wrap = (this.previewWrap = p.el.createDiv({ cls: "coder-preview" }));
		if (this.showSource && s.source !== null) {
			wrap.addClass("is-source");
			wrap.createEl("pre", { cls: "coder-source", text: s.source });
			return;
		}
		if (keep) {
			wrap.addClass("is-pending");
			wrap.setCssProps({ "--coder-preview-height": keep.wrap.style.getPropertyValue("--coder-preview-height") });
			const swap = (): void => {
				if (this.outgoing?.wrap !== keep.wrap) return;
				this.dropOutgoing();
				wrap.removeClass("is-pending");
			};
			const win = wrap.ownerDocument.defaultView ?? window;
			this.outgoing = { ...keep, timer: win.setTimeout(swap, 3000) }; // a page that never says it loaded still shows
			this.loadPreview(wrap, html, swap);
			return;
		}
		// The page loads once its panel is on screen. A note's Reading view and its hidden editor both
		// show this output; without this, the page would load (and log) twice.
		const win = wrap.ownerDocument.defaultView ?? window;
		const observer = (this.previewObserver = new win.IntersectionObserver((entries) => {
			if (!entries.some((e) => e.isIntersecting) || this.previewWrap !== wrap) return;
			observer.disconnect();
			this.previewObserver = null;
			this.loadPreview(wrap, html);
		}));
		observer.observe(wrap);
	}

	/** `onLoaded`: the page replaces one still on screen, so it loads at once, out of sight, and says when it's ready. */
	private loadPreview(wrap: HTMLElement, html: string, onLoaded?: () => void): void {
		const s = this.session;
		const control = s.page;
		// Only the current page speaks: a page on its way out sends no output and follows no links.
		const frame: PageFrame = (this.frame = new PageFrame({
			wrap,
			title: control ? (control.label ?? t("PHP page")) : t("HTML preview"),
			html,
			scripts: true,
			// A PHP page's links and forms go to the note's server, and its relative files load from there.
			// Only a JavaScript block's page answers prompt/confirm from the input box; other pages keep the frame's own dialogs.
			bridge: { replay: s.scriptPage, ...(control ? { navigate: true, base: `http://127.0.0.1:${control.port}/${folderOf(control.request.path)}` } : {}) },
			autoHeight: true,
			eager: !!onLoaded,
			onLoaded,
			onOutput: (kind, text) => this.frame === frame && s.write(kind, text),
			onNav: control ? (nav) => void (this.frame === frame && control.navigate(nav.url, nav.method, nav.fields)) : undefined,
			onWaiting: () => this.syncInput(),
			onReplay: () => {
				s.buffer.clear();
				s.notifyNow();
			},
		}));
	}

	private dropOutgoing(): void {
		if (!this.outgoing) return;
		(this.outgoing.wrap.ownerDocument.defaultView ?? window).clearTimeout(this.outgoing.timer);
		this.outgoing.frame.destroy();
		this.outgoing.wrap.remove();
		this.outgoing = null;
	}

	private removePreview(): void {
		this.dropOutgoing();
		this.previewObserver?.disconnect();
		this.previewObserver = null;
		this.frame?.destroy();
		this.frame = null;
		this.previewWrap?.remove();
		this.previewWrap = null;
		this.previewSeq = -1;
		this.syncInput();
	}

	/** The input box: for a running program, or for a page waiting for an answer. */
	private syncInput(): void {
		const p = this.parts;
		if (!p) return;
		const waiting = this.frame?.waiting ?? null;
		const s = this.session;
		p.stdinRow.toggleClass("is-hidden", !((s.running && !!s.handle?.writeStdin) || waiting));
		this.stdinInput?.setAttr("placeholder", waiting ? waitingHint(waiting) : t("Type input for the program, then press Enter"));
	}

	/** Method, address, query, POST fields and cookies of a PHP page, with Send, Reset session and Stop server. */
	private renderRequestPanel(p: Parts): void {
		const control = this.session.page;
		if (control !== this.panelFor) {
			this.panelEl?.remove();
			this.panelEl = null;
			this.panelFor = control;
			if (control) this.panelEl = this.buildRequestPanel(p, control);
		}
		if (control && this.panelEl && this.panelRequest !== control.request) this.fillRequestPanel(control);
	}

	private buildRequestPanel(p: Parts, control: PageControl): HTMLElement {
		// Built inside the panel, never with the global helpers, so it belongs to the panel's window (popouts too).
		const el = p.el.createDiv({ cls: "coder-request" });
		p.el.insertBefore(el, p.bodyEl);
		const details = el.createEl("details");
		details.createEl("summary", { text: t("Request") });
		const row = (label: string): HTMLElement => {
			const r = details.createDiv({ cls: "coder-request-row" });
			r.createEl("label", { text: label });
			return r;
		};
		const method = row(t("Method")).createEl("select", { attr: { "aria-label": t("Method") } });
		for (const m of ["GET", "POST"]) method.createEl("option", { text: m, value: m });
		const path = row(t("Page")).createEl("input", { attr: { type: "text", spellcheck: "false", dir: "ltr", "aria-label": t("Page") } });
		const query = row(t("Query string")).createEl("input", { attr: { type: "text", spellcheck: "false", dir: "ltr", placeholder: "q=0&name=", "aria-label": t("Query string") } });
		const fieldsRow = row(t("POST fields"));
		const fields = fieldsRow.createEl("textarea", { attr: { rows: "3", spellcheck: "false", dir: "ltr", placeholder: "name=value", "aria-label": t("POST fields") } });
		const cookies = row(t("Cookies")).createEl("input", { attr: { type: "text", spellcheck: "false", dir: "ltr", placeholder: "name=value; other=value", "aria-label": t("Cookies") } });
		const toggle = () => fieldsRow.toggleClass("is-hidden", method.value !== "POST");
		method.addEventListener("change", toggle);
		const actions = details.createDiv({ cls: "coder-request-actions" });
		const send = actions.createEl("button", { cls: "coder-btn", text: t("Send"), attr: { type: "button" } });
		const reset = actions.createEl("button", { cls: "coder-btn", text: t("Reset session"), attr: { type: "button" } });
		const stop = actions.createEl("button", { cls: "coder-btn", text: t("Stop server"), attr: { type: "button" } });
		actions.createSpan({ cls: "coder-request-server", text: `127.0.0.1:${control.port}` });
		send.addEventListener("click", () => {
			void control.send({ method: method.value === "POST" ? "POST" : "GET", path: path.value, query: query.value, fields: fields.value, cookies: cookies.value });
		});
		reset.addEventListener("click", () => control.resetSession());
		stop.addEventListener("click", () => control.stopServer());
		const enter = (e: KeyboardEvent) => {
			if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) send.click();
		};
		for (const input of [path, query, cookies]) input.addEventListener("keydown", enter);
		this.panelInputs = { method, path, query, fields, cookies, toggle };
		return el;
	}

	private fillRequestPanel(control: PageControl): void {
		const i = this.panelInputs;
		if (!i) return;
		this.panelRequest = control.request;
		i.method.value = control.request.method;
		i.path.value = control.request.path;
		i.query.value = control.request.query;
		i.fields.value = control.request.fields;
		i.cookies.value = control.request.cookies;
		i.toggle();
	}

	private startTicker(): void {
		if (this.ticker || !this.parts) return;
		const p = this.parts;
		this.ticker = window.setInterval(() => this.renderStatus(p), 250);
	}

	private stopTicker(): void {
		if (!this.ticker) return;
		window.clearInterval(this.ticker);
		this.ticker = 0;
	}
}

/** The folder of a page path with a closing slash ("shop/cart.php" gives "shop/"), encoded for the page's base address. */
function folderOf(path: string): string {
	const dir = dirOf(path);
	return dir ? `${dir.split("/").map((s) => encodeURIComponent(s)).join("/")}/` : "";
}
