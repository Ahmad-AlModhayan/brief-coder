/**
 * Predict, the comparing half: turns a run into comparable text and diffs it against the guess.
 * No Obsidian imports, so it is unit-tested directly.
 */

/** What a run left behind: printed text, and the page for HTML (and, later, PHP pages). */
export interface PredictRun {
	text: string;
	html: string | null;
}

/** "text": what a reader sees (the page's text). "source": the raw HTML. */
export type CompareMode = "text" | "source";

export interface CompareOptions {
	/** Trim lines, collapse runs of spaces and ignore blank lines. */
	ignoreWhitespace: boolean;
	mode: CompareMode;
}

export type RowMark = "ok" | "missing" | "extra";

export interface DiffRow {
	/** ok: the line matches. missing: you expected it, the program didn't print it. extra: it printed it, you didn't expect it. */
	mark: RowMark;
	text: string;
}

export interface PredictDiff {
	match: boolean;
	rows: DiffRow[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Tags that end a line, as a reader sees it. Other tags run on, like inline text. */
const BREAK_TAG = new RegExp(
	"</?(?:p|div|h[1-6]|li|ul|ol|dt|dd|hr|br|pre|form|label|button|option|select|body|table|thead|tbody|tfoot|tr|nav|main|aside|section|article|header|footer)\\b[^>]*>",
	"gi",
);
/** Stands in for the tags around a table cell (and the space beside them) until a row's cells are joined by one space. */
const CELL = "\u0001";

/**
 * The page's visible text: no tags; the head, title, styles and scripts leave nothing behind;
 * block-level tags end a line, and the cells of a row are joined by a single space.
 */
function htmlToText(html: string): string {
	return html
		.replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/\s*<\/?(?:td|th)\b[^>]*>\s*/gi, CELL)
		.replace(BREAK_TAG, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(/\u0001+/g, " ")
		.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
			if (e[0] === "#") {
				const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
				return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
			}
			return ENTITIES[e.toLowerCase()] ?? m;
		});
}

/**
 * The one seam between a run and the comparison. Pages compare by their text, or by raw HTML in
 * "source" mode; everything else compares by what it printed.
 */
export function comparableText(run: PredictRun, mode: CompareMode): string {
	if (run.html === null) return run.text;
	if (mode === "source") return run.html;
	// Layout whitespace in a page isn't text a reader sees: one trimmed line per block of text.
	return htmlToText(run.html).split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

/** Lines the user sees (original text), paired with the key they are compared by. */
function keyed(text: string, tolerant: boolean): Array<{ key: string; text: string }> {
	let lines = text.replace(/\r\n?/g, "\n").split("\n");
	while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
	if (tolerant) lines = lines.filter((l) => l.trim() !== "");
	return lines.map((l) => ({ key: tolerant ? l.trim().replace(/[ \t]+/g, " ") : l, text: l }));
}

/** Line diff of the guess against the output, whitespace-tolerant on request. Rows show the original lines. */
export function diffLines(expected: string, actual: string, ignoreWhitespace: boolean): PredictDiff {
	const a = keyed(expected, ignoreWhitespace);
	const b = keyed(actual, ignoreWhitespace);
	const rows: DiffRow[] = [];
	let start = 0;
	while (start < a.length && start < b.length && a[start].key === b[start].key) {
		rows.push({ mark: "ok", text: b[start].text });
		start++;
	}
	let endA = a.length;
	let endB = b.length;
	const tail: DiffRow[] = [];
	while (endA > start && endB > start && a[endA - 1].key === b[endB - 1].key) {
		endA--;
		endB--;
		tail.unshift({ mark: "ok", text: b[endB].text });
	}
	const midA = a.slice(start, endA);
	const midB = b.slice(start, endB);
	if (midA.length * midB.length > 4_000_000) {
		for (const l of midA) rows.push({ mark: "missing", text: l.text });
		for (const l of midB) rows.push({ mark: "extra", text: l.text });
	} else {
		const n = midA.length;
		const m = midB.length;
		const w = m + 1;
		const dp = new Uint32Array((n + 1) * w);
		for (let i = n - 1; i >= 0; i--)
			for (let j = m - 1; j >= 0; j--)
				dp[i * w + j] = midA[i].key === midB[j].key ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
		let i = 0;
		let j = 0;
		while (i < n || j < m) {
			if (i < n && j < m && midA[i].key === midB[j].key) {
				rows.push({ mark: "ok", text: midB[j].text });
				i++;
				j++;
			} else if (i < n && (j === m || dp[(i + 1) * w + j] >= dp[i * w + j + 1])) rows.push({ mark: "missing", text: midA[i++].text });
			else rows.push({ mark: "extra", text: midB[j++].text });
		}
	}
	rows.push(...tail);
	return { match: rows.every((r) => r.mark === "ok"), rows };
}

/** The guess against one run. */
export function compareOutput(expected: string, run: PredictRun, o: CompareOptions): PredictDiff {
	return diffLines(expected, comparableText(run, o.mode), o.ignoreWhitespace);
}
