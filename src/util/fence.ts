/**
 * Pure helpers for finding fenced code blocks in Markdown text.
 * Shared by reading view, Live Preview and commands so every surface agrees on block identity.
 */

export interface FencedBlock {
	/** 0-based line of the opening fence. */
	startLine: number;
	/** 0-based line of the closing fence (last line of the document when unclosed). */
	endLine: number;
	closed: boolean;
	/** Language token as written (may be empty). */
	lang: string;
	/** Full info string after the fence characters. */
	info: string;
	/** Code between the fences, with the fence's indentation removed. */
	code: string;
}

export interface FenceInfo {
	lang: string;
	title?: string;
	noRun: boolean;
	/** `file="save.php"`: the path this block has in the note's web root (not yet checked: see safeWebPath). */
	file?: string;
	/** `page="index.html"` (or a bare `page`): JavaScript runs in a page frame; the value names the HTML block to use. */
	page?: string;
	/** `page` or `worker` in the fence overrides the guess about where JavaScript runs. */
	mode?: "page" | "worker";
	/** Trace: `call="fun(5)"`, a call run after the block, its value printed (C needs no `main` then). */
	call?: string;
	/** Trace: `n="1,10,100"`, values the block runs once each with (see parseNValues). */
	n?: string;
}

const OPEN_RE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
/** Like OPEN_RE, with any blockquote/callout markers (`> `) in front. */
const QUOTED_OPEN_RE = /^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})(.*)$/;
const QUOTE_MARK = /^[ \t]*>[ \t]?/;

/**
 * Finds top-level (or list-nested) fenced code blocks. Blocks inside blockquotes/callouts are skipped,
 * unless `quoted` is set (used to collect a note's web files, which may sit in a callout).
 */
export function findFencedBlocks(input: readonly string[], quoted = false): FencedBlock[] {
	// A note saved with Windows line endings splits on "\n" with a "\r" left on each line.
	const lines = input.map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
	const blocks: FencedBlock[] = [];
	let i = 0;
	while (i < lines.length) {
		const m = (quoted ? QUOTED_OPEN_RE : OPEN_RE).exec(lines[i]);
		if (!m) {
			i++;
			continue;
		}
		const [, prefix, fence, rest] = m;
		const depth = (prefix.match(/>/g) ?? []).length;
		const indent = prefix.replace(/>[ \t]?/g, "");
		const unquote = (l: string): string => {
			let out = l;
			for (let d = 0; d < depth; d++) out = out.replace(QUOTE_MARK, "");
			return out;
		};
		const fenceChar = fence[0];
		if (fenceChar === "`" && rest.includes("`")) {
			// Not a valid backtick fence (inline code like ```foo```).
			i++;
			continue;
		}
		const info = rest.trim();
		const lang = info.split(/\s+/)[0] ?? "";
		const closeRe = new RegExp(`^[ \\t]*${fenceChar === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`);
		let j = i + 1;
		while (j < lines.length && !closeRe.test(unquote(lines[j]))) j++;
		const closed = j < lines.length;
		const body = lines.slice(i + 1, closed ? j : lines.length);
		const code = body.map((l) => stripIndent(unquote(l), indent)).join("\n");
		blocks.push({ startLine: i, endLine: closed ? j : lines.length - 1, closed, lang, info, code });
		i = closed ? j + 1 : lines.length;
	}
	return blocks;
}

function stripIndent(line: string, indent: string): string {
	if (!indent) return line;
	if (line.startsWith(indent)) return line.slice(indent.length);
	// Fall back to removing as much leading whitespace as the fence had.
	let k = 0;
	while (k < indent.length && k < line.length && (line[k] === " " || line[k] === "\t")) k++;
	return line.slice(k);
}

/** Parses `python title="Demo" norun` / `{python norun}` style info strings. */
export function parseFenceInfo(info: string): FenceInfo {
	const cleaned = info.trim().replace(/^\{/, "").replace(/\}$/, "");
	const lang = (cleaned.split(/\s+/)[0] ?? "").replace(/^\./, "");
	const titleMatch = /\btitle\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(cleaned);
	const noRun = /(^|\s)(no-?run|norun=true)(\s|$)/i.test(cleaned);
	const attrs = fenceAttributes(cleaned);
	const page = attrs.get("page");
	const result: FenceInfo = { lang, title: titleMatch ? titleMatch[1] ?? titleMatch[2] ?? titleMatch[3] : undefined, noRun };
	if (attrs.get("file")) result.file = attrs.get("file");
	if (page) result.page = page;
	if (page !== undefined) result.mode = "page";
	else if (attrs.has("worker")) result.mode = "worker";
	if (attrs.get("call")) result.call = attrs.get("call");
	if (attrs.get("n")) result.n = attrs.get("n");
	return result;
}

/** `key=value`, `key="a b"` and bare words after the language, as written. Quoted values keep their spaces. */
function fenceAttributes(cleaned: string): Map<string, string> {
	const out = new Map<string, string>();
	const rest = cleaned.replace(/^\S+\s*/, "");
	for (const m of rest.matchAll(/([A-Za-z][\w-]*)(?:\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g)) {
		const key = m[1].toLowerCase();
		if (!out.has(key)) out.set(key, m[2] ?? m[3] ?? m[4] ?? "");
	}
	return out;
}

/**
 * A file path inside a note's web root, or null when it isn't safe: absolute (`/etc`, `C:\x`), going
 * up (`..`), empty, or with characters no file name can hold. Always forward slashes.
 */
export function safeWebPath(raw: string): string | null {
	const p = raw.trim().replace(/\\/g, "/");
	if (!p || p.length > 200 || /[\0-\x1f<>:"|?*]/.test(p) || p.startsWith("/") || p.endsWith("/")) return null;
	const parts = p.split("/").filter((s) => s !== "" && s !== ".");
	if (!parts.length || parts.some((s) => s === ".." || /[. ]$/.test(s))) return null;
	return parts.join("/");
}

/** 32-bit FNV-1a hash as hex; fast and stable for block identity. */
export function hashString(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, "0");
}

/** A block's key without its order number: note, language and a hash of the code. */
export function keyBase(path: string, lang: string, code: string): string {
	return `${path}|${lang.toLowerCase()}|${hashString(code)}`;
}

/**
 * Stable identity for a block inside a note: survives edits elsewhere in the note,
 * and distinguishes identical blocks by their order.
 */
export function blockKeys(path: string, blocks: readonly FencedBlock[]): string[] {
	const seen = new Map<string, number>();
	return blocks.map((b) => {
		const base = keyBase(path, b.lang, b.code);
		const n = seen.get(base) ?? 0;
		seen.set(base, n + 1);
		return `${base}|${n}`;
	});
}

/** Returns the block containing the given 0-based line, if any. */
export function blockAtLine(blocks: readonly FencedBlock[], line: number): FencedBlock | undefined {
	return blocks.find((b) => line >= b.startLine && line <= b.endLine);
}

/**
 * The one block of a note with this language and code: how a rendered block finds its source when
 * Obsidian gives no section for it, so its fence attributes (`file=`, `call=`, `n=`) still apply.
 * Two blocks with the same code are left unmatched rather than guessed.
 */
export function blockByCode<T extends FencedBlock>(blocks: readonly T[], lang: string, code: string): T | undefined {
	const text = code.replace(/\n$/, "");
	const hits = blocks.filter((b) => b.code === text && b.lang.toLowerCase() === lang.toLowerCase());
	return hits.length === 1 ? hits[0] : undefined;
}
