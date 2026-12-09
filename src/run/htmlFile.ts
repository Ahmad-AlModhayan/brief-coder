/** Opening vault HTML files rendered: which view opens first, where a link goes, and how a page's files are read (pure, unit-tested). */
import { Asset, dirOf, mimeFor, resolveRelative } from "./site";

export type HtmlViewMode = "preview" | "source";

export function isHtmlFile(extension: string): boolean {
	return /^html?$/i.test(extension);
}

/** An HTML file opens in the view the setting names; every other file is plain source. */
export function initialMode(setting: HtmlViewMode, extension: string): HtmlViewMode {
	return isHtmlFile(extension) && setting === "preview" ? "preview" : "source";
}

export function otherMode(mode: HtmlViewMode): HtmlViewMode {
	return mode === "preview" ? "source" : "preview";
}

export { dirOf }; // one helper for every root (see site.ts)

export type LinkTarget = { kind: "vault"; path: string } | { kind: "web"; url: string };

/** Where a click in the page goes: another vault HTML file (opens in the same view), a web address (opens outside), or nowhere. */
export function linkTarget(fromPath: string, href: string): LinkTarget | null {
	if (/^https?:\/\//i.test(href)) return { kind: "web", url: href };
	const path = resolveRelative(dirOf(fromPath), href);
	return path && isHtmlFile(path.split(".").pop() ?? "") ? { kind: "vault", path } : null;
}

const TEXT_FILES = /\.(?:css|js|mjs)$/i;
/** Images and fonts bigger than this stay out of the page, so one large file can't make a preview that never opens. */
export const MAX_ASSET_BYTES = 5 * 1024 * 1024;

/**
 * Reads a page's relative files from the vault: stylesheets and scripts as text, anything else as data
 * for `src`/`url()`. `readText` and `readBinary` return null for a path that isn't a file in the vault;
 * `readBinary` may say "too-large" without reading the file. A file over MAX_ASSET_BYTES stays a link,
 * and `onSkip` hears about it so the view can say so.
 */
export function vaultReader(
	readText: (path: string) => Promise<string | null>,
	readBinary: (path: string) => Promise<ArrayBuffer | "too-large" | null>,
	toBase64: (data: ArrayBuffer) => string,
	onSkip: (path: string) => void = () => undefined,
): (path: string) => Promise<Asset | null> {
	return async (path) => {
		if (TEXT_FILES.test(path)) {
			const text = await readText(path);
			return text === null ? null : { text };
		}
		const data = await readBinary(path);
		if (data === "too-large" || (data && data.byteLength > MAX_ASSET_BYTES)) {
			onSkip(path);
			return null;
		}
		return data ? { data: toBase64(data), mime: mimeFor(path) } : null;
	};
}
