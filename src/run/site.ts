/**
 * A note as a site (pure, unit-tested): which blocks are files of the note's web root, which HTML a
 * JavaScript block works on, where JavaScript should run, and how a page's relative CSS, scripts and
 * images are found. No DOM, no Node, no Obsidian here.
 */
import { FenceInfo, findFencedBlocks, parseFenceInfo, safeWebPath } from "../util/fence";

export interface SiteBlock {
	/** Position among all blocks of the note, callouts included. */
	index: number;
	lang: string;
	info: FenceInfo;
	code: string;
}

/** Every fenced block of the note, also those in lists and callouts. */
export function siteBlocks(text: string): SiteBlock[] {
	return findFencedBlocks(text.split("\n"), true)
		.filter((b) => b.closed)
		.map((b, index) => ({ index, lang: b.lang.toLowerCase(), info: parseFenceInfo(b.info), code: b.code }));
}

export interface SiteFile {
	/** Safe path inside the web root. */
	path: string;
	lang: string;
	code: string;
}

/** The files of the web root: blocks marked `file=`. A later block with the same path replaces an earlier one. */
export function siteFiles(blocks: readonly SiteBlock[]): { files: SiteFile[]; refused: string[] } {
	const files = new Map<string, SiteFile>();
	const refused: string[] = [];
	for (const b of blocks) {
		if (b.info.file === undefined) continue;
		const path = safeWebPath(b.info.file);
		if (!path) refused.push(b.info.file);
		else files.set(path.toLowerCase(), { path, lang: b.lang, code: b.code });
	}
	return { files: Array.from(files.values()), refused };
}

/** The block a Run click belongs to. Identical blocks are told apart by the order number in the key, when it has one. */
export function locateBlock(blocks: readonly SiteBlock[], target: { fence: string; code: string; key?: string }): number {
	const same = blocks.filter((b) => b.lang === target.fence.toLowerCase().trim() && b.code === target.code);
	if (!same.length) return -1;
	const n = /\|(\d+)$/.exec(target.key ?? "");
	return (same[n ? Math.min(Number(n[1]), same.length - 1) : 0]).index;
}

const HTML_LANGS = new Set(["html", "htm"]);

/** The page a JavaScript block works on: the block `page="…"` names, else the nearest HTML block above, else none. */
export function pickPage(blocks: readonly SiteBlock[], index: number, name?: string): SiteBlock | undefined {
	const html = blocks.filter((b) => HTML_LANGS.has(b.lang));
	if (name) {
		const wanted = (safeWebPath(name) ?? name).toLowerCase();
		const hit = html.find((b) => (b.info.file && (safeWebPath(b.info.file) ?? b.info.file).toLowerCase() === wanted) || b.info.title?.toLowerCase() === wanted);
		if (hit) return hit;
	}
	return [...html].reverse().find((b) => b.index < index);
}

/** The code with comments and string contents blanked, so `"document"` in a message doesn't count. */
function stripped(code: string): string {
	return code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g, " ");
}

/** JavaScript that touches the page: it can't run in the worker, which has no `document`. */
export function usesDom(code: string): boolean {
	return /(?<![.\w$])(?:document|window|alert|prompt|confirm)\b/.test(stripped(code));
}

/** Where a JavaScript block runs: the fence's `page` / `worker` wins, otherwise by what the code uses. */
export function runsInPage(info: FenceInfo, code: string): boolean {
	return info.mode ? info.mode === "page" : usesDom(code);
}

/** PHP that waits for typed input or reads its command-line arguments is a command-line program, not a page. */
export function isPhpPage(code: string): boolean {
	// `$` isn't a word character, so the argument names get no `\b` in front.
	return !/\b(?:STDIN|readline)\b|\$(?:argv|argc)\b|\$(?:_SERVER|GLOBALS)\s*\[\s*['"]arg[cv]['"]|\bgetopt\s*\(|php:\/\/stdin/i.test(code);
}

/**
 * Whether running a block takes the note's other `file=` blocks in: a block marked `file=` (it runs
 * from the web root), a PHP page (the server serves them all), an HTML block and a JavaScript page
 * (their stylesheets and scripts are put in the page).
 */
export function usesWebRoot(lang: { id: string; inApp?: string }, info: FenceInfo, code: string): boolean {
	if (info.file !== undefined || lang.inApp === "html") return true;
	// PHP that connects with PDO runs from the web root (the stand-in is there), even on the command line.
	if (lang.id === "php") return isPhpPage(code) || /\bnew\s+\\?PDO\s*\(|\bextends\s+\\?PDO\b/i.test(code);
	// So do Node servers and blocks with packages. Any require or import counts here: listing the note's
	// other files in "Ask before running" when they might not load is the safe side.
	if (lang.id === "javascript" && /\.listen\s*\(|\brequire\s*\(|^\s*import\b|\bimport\s*\(/m.test(code)) return true;
	return lang.inApp === "js" && runsInPage(info, code);
}

// ---------- relative files in a page ----------

/** A path inside the root (web root or vault) that `href` points to from the folder `baseDir`, or null for URLs and paths that leave the root. */
export function resolveRelative(baseDir: string, href: string): string | null {
	const clean = href.trim().split(/[?#]/)[0].replace(/\\/g, "/");
	if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("//")) return null;
	const parts: string[] = clean.startsWith("/") ? [] : baseDir.split("/").filter(Boolean);
	for (const seg of clean.split("/")) {
		if (seg === "" || seg === ".") continue;
		if (seg === "..") {
			if (!parts.length) return null;
			parts.pop();
		} else parts.push(seg);
	}
	return parts.length ? parts.join("/") : null;
}

export type Asset = { text: string } | { data: string; mime: string };

const MIME: Record<string, string> = {
	png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
	ico: "image/x-icon", avif: "image/avif", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
};

export function mimeFor(path: string): string {
	return MIME[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

/** Reads the note's text files by path for `inlineAssets`: the case of the path doesn't matter (one rule for every caller). */
export function fileReader(files: readonly { path: string; code: string }[]): (path: string) => Promise<Asset | null> {
	const byPath = new Map<string, Asset>(files.map((f) => [f.path.toLowerCase(), { text: f.code }]));
	return async (p) => byPath.get(p.toLowerCase()) ?? null;
}

/** The folder of a path inside a root ("shop/cart.php" gives "shop", "a.php" gives ""). */
export const dirOf = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const attrRe = (name: string): RegExp => new RegExp(`(\\s${name}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
const attr = (tag: string, name: string): string | undefined => attrRe(name).exec(tag)?.slice(2).find((x) => x !== undefined);
/** The tag with one attribute's value replaced (only that attribute: the same text elsewhere in the tag stays). */
const setAttr = (tag: string, name: string, value: string): string => tag.replace(attrRe(name), (_m, pre: string) => `${pre}"${value.replace(/"/g, "&quot;")}"`);
const CSS_URL = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi;
const dataUrl = (a: { data: string; mime: string }): string => `data:${a.mime};base64,${a.data}`;
/** Text goes inside <style>/<script>, where `</style>` would end it early. */
const safeInline = (text: string, tag: string): string => text.replace(new RegExp(`</(${tag})`, "gi"), "<\\/$1");

/**
 * Puts a page's relative stylesheets, scripts and images inside the page, read through `read` (a path
 * inside the root → its content, or null when there is none). The page then needs no server and no
 * base address, and a file outside the root can't be named. Files a page links twice are read once.
 */
export async function inlineAssets(html: string, baseDir: string, read: (path: string) => Promise<Asset | null>): Promise<{ html: string; used: string[] }> {
	const used = new Set<string>();
	const cache = new Map<string, Promise<Asset | null>>();
	const get = (from: string, href: string): Promise<{ path: string; asset: Asset } | null> => {
		const path = resolveRelative(from, href);
		if (!path) return Promise.resolve(null);
		let p = cache.get(path);
		if (!p) cache.set(path, (p = read(path).catch(() => null)));
		return p.then((asset) => (asset ? (used.add(path), { path, asset }) : null));
	};
	/** Each `url(...)` of a stylesheet that names a file of the root becomes a data URL; nothing else in the text changes. */
	const css = async (text: string, from: string): Promise<string> => {
		const found = new Map<string, string>();
		for (const m of text.matchAll(CSS_URL)) {
			const u = m[1] ?? m[2] ?? m[3];
			if (found.has(u)) continue;
			const hit = await get(from, u);
			found.set(u, hit && "data" in hit.asset ? `url(${dataUrl(hit.asset)})` : "");
		}
		return text.replace(CSS_URL, (m: string, a?: string, b?: string, c?: string) => found.get(a ?? b ?? c ?? "") || m);
	};
	// Built piece by piece from the match positions, so a replacement is never searched for again.
	let out = "";
	let at = 0;
	for (const m of html.matchAll(/<link\b[^>]*>|<script\b[^>]*\bsrc\s*=[^>]*>\s*<\/script\s*>|<img\b[^>]*>/gi)) {
		const tag = m[0];
		const kind = tag.slice(1, 5).toLowerCase();
		let next: string | null = null;
		if (kind === "link") {
			const href = attr(tag, "href");
			const hit = href && /stylesheet/i.test(attr(tag, "rel") ?? "") ? await get(baseDir, href) : null;
			const media = attr(tag, "media");
			if (hit && "text" in hit.asset) next = `<style${media ? ` media="${media.replace(/"/g, "&quot;")}"` : ""}>${safeInline(await css(hit.asset.text, dirOf(hit.path)), "style")}</style>`;
		} else if (kind === "scri") {
			const src = attr(tag, "src");
			const hit = src ? await get(baseDir, src) : null;
			const open = /^<script\b[^>]*>/i.exec(tag)?.[0] ?? "<script>";
			if (hit && "text" in hit.asset) next = `${open.replace(/\s+src\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, "")}${safeInline(hit.asset.text, "script")}</script>`;
		} else {
			const src = attr(tag, "src");
			const hit = src ? await get(baseDir, src) : null;
			if (hit && "data" in hit.asset) next = setAttr(tag, "src", dataUrl(hit.asset));
		}
		if (next === null) continue;
		out += html.slice(at, m.index) + next;
		at = m.index + tag.length;
	}
	out += html.slice(at);
	return { html: out, used: Array.from(used) };
}

const CSS_IMPORT = /@import\s+(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)|"([^"]+)"|'([^']+)')([^;]*);/gi;

/**
 * A PHP or Node page with its stylesheets inside it. A page frame takes Obsidian's style rule, which
 * refuses stylesheets from 127.0.0.1 but allows inline styles, so each stylesheet the page links on its
 * own server is fetched through `get` (a server path such as `/css/site.css` → its text, or null) and put
 * in a <style>, `@import`s included. A relative `url()` in it points at the server from the stylesheet's
 * folder, where images and fonts still load. Scripts, images and links to other sites stay as they are.
 */
export async function inlineServerStyles(html: string, pageUrl: string, get: (path: string) => Promise<string | null>): Promise<string> {
	const cache = new Map<string, Promise<string | null>>();
	const fetchCss = (path: string): Promise<string | null> => {
		let p = cache.get(path);
		if (!p) cache.set(path, (p = get(`/${path}`).catch(() => null)));
		return p;
	};
	const sheet = async (path: string, depth: number): Promise<string | null> => {
		const text = await fetchCss(path);
		if (text === null) return null;
		const dir = dirOf(path);
		let out = "";
		let at = 0;
		for (const m of text.matchAll(CSS_IMPORT)) {
			const href = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
			const target = resolveRelative(dir, href);
			const inner = target && depth < 4 ? await sheet(target, depth + 1) : null;
			if (inner === null) continue;
			const media = m[6].trim();
			out += text.slice(at, m.index) + (media ? `@media ${media}{${inner}}` : inner);
			at = m.index + m[0].length;
		}
		out += text.slice(at);
		// An inner stylesheet's url()s are already absolute ("/…"), so they are left alone here.
		return out.replace(CSS_URL, (m: string, a?: string, b?: string, c?: string) => {
			const u = a ?? b ?? c ?? "";
			if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith("/") || u.startsWith("#")) return m;
			const target = resolveRelative(dir, u);
			return target ? `url("/${target}")` : m;
		});
	};
	const pageDir = dirOf(pageUrl.split(/[?#]/)[0].replace(/^\/+/, ""));
	let out = "";
	let at = 0;
	for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
		const tag = m[0];
		const href = attr(tag, "href");
		if (!href || !/stylesheet/i.test(attr(tag, "rel") ?? "")) continue;
		const path = resolveRelative(pageDir, href);
		const css = path ? await sheet(path, 0) : null;
		if (css === null) continue;
		const media = attr(tag, "media");
		out += html.slice(at, m.index) + `<style${media ? ` media="${media.replace(/"/g, "&quot;")}"` : ""}>${safeInline(css, "style")}</style>`;
		at = m.index + tag.length;
	}
	return out + html.slice(at);
}

/** The HTML a JavaScript block runs against: the page, with the block's code run as a script at the end of the body. */
export function pageWithScript(page: string, code: string): string {
	const script = `<script>\n${safeInline(code, "script")}\n</script>`;
	const body = /<\/body\s*>/i.exec(page);
	return body ? page.slice(0, body.index) + script + page.slice(body.index) : page + script;
}
