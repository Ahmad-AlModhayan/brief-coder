/** Trace's counts beside a block's lines: a column in reading view, a widget at each line's start in Live Preview. */
import { WidgetType } from "@codemirror/view";
import type { RunSession } from "../run/session";
import { gutterCells } from "../trace/trace";

/** Live Preview: one code line's counts, in front of its text. Counts read left to right in any vault. */
export class TraceCountWidget extends WidgetType {
	constructor(readonly text: string) {
		super();
	}

	eq(other: TraceCountWidget): boolean {
		return other.text === this.text;
	}

	toDOM(): HTMLElement {
		return createSpan({ cls: "coder-trace-count", text: this.text, attr: { dir: "ltr", "aria-hidden": "true" } });
	}
}

/** Reading view: keeps a column of counts at the start of the rendered block while the session has a trace. */
export function mountReadingGutter(pre: HTMLElement, session: RunSession, lineCount: number): () => void {
	let shown: RunSession["trace"] = null;
	let gutter: HTMLElement | null = null;
	const draw = () => {
		if (session.trace === shown) return;
		shown = session.trace;
		gutter?.remove();
		gutter = null;
		pre.toggleClass("coder-traced", !!shown);
		if (!shown) return;
		// A <code> after the block's own, so it takes the code's font and line height, and the block's code stays first.
		gutter = pre.createEl("code", { cls: "coder-trace-gutter", text: gutterCells(shown.columns, lineCount).join("\n"), attr: { dir: "ltr", "aria-hidden": "true" } });
	};
	const unsubscribe = session.subscribe(draw);
	draw();
	return () => {
		unsubscribe();
		gutter?.remove();
		pre.removeClass("coder-traced");
	};
}
