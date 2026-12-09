/** Runs a PHP block as a page: a request to the note's `php -S` server, shown rendered (or as plain text), with the request panel behind it. */
import type { LanguageDef } from "../languages";
import type { CoderSettings } from "../settings";
import { t } from "../i18n";
import { PageResult, RequestSpec, cutPaths, emptyRequest, looksLikeHtml, pagePath, styledPage, takeErrors } from "./php";
import type { PageControl, RunExit, RunHandle, RunSession } from "./session";
import type { Site, SiteRegistry } from "./webroot";

export interface PhpPageOptions {
	session: RunSession;
	registry: SiteRegistry;
	site: Site;
	lang: LanguageDef;
	settings: CoderSettings;
	/** Path of the page in the web root (the block's file, or its scratch file). */
	path: string;
	/** An HTML block's page: shown as it is, with its links and forms going to the note's server (no first request). */
	html?: string;
	/** Own cookies, starting empty (Predict): a page that counts visits counts from one, and Run's session is left alone. */
	freshSession?: boolean;
}

/** `POST /save.php → 302 → GET /thanks.php`, when the request was redirected. */
export function describeChain(r: PageResult): string {
	if (r.chain.length < 2) return "";
	const hops = r.chain.map((h) => `${h.method} ${h.url} → ${h.status}`);
	return `${hops.join(" → ")}\n`;
}

export async function startPhpPage(o: PhpPageOptions): Promise<RunHandle> {
	const { session, site } = o;
	const server = await o.registry.php(site, o.lang, o.settings);
	// The web root and the folder beside it (the PDO stand-in, the SQLite file) are both cut from what PHP prints.
	const hide = [site.root, site.base].flatMap((r) => [`${r}\\`, `${r}/`, `${r.replace(/\\/g, "/")}/`]);
	site.log = (text) => session.write("err", cutPaths(text, hide));
	site.info = (text) => session.write("info", text);
	let last = emptyRequest(o.path);
	const jar = o.freshSession ? new Map<string, string>() : undefined;
	/** The request on its way, so Stop can end it. */
	let inflight: AbortController | null = null;
	let stopping: Promise<void> | null = null;

	const fetchPage = async (spec: RequestSpec): Promise<PageResult> => {
		const ctl = (inflight = new AbortController());
		try {
			// A page bigger than the output panel holds is cut off rather than read whole.
			return await server.request(spec, { signal: ctl.signal, maxBytes: session.buffer.maxChars, jar });
		} finally {
			if (inflight === ctl) inflight = null;
		}
	};

	/** Counts pages, so one whose stylesheets come late can't replace a newer one. */
	let shown = 0;
	const show = async (r: PageResult): Promise<number> => {
		const seq = ++shown;
		const [where, query = ""] = r.url.split(/\?(.*)/s);
		last = { method: r.method, path: pagePath(where), query, fields: last.fields, cookies: "" };
		control.request = last;
		const { text, errors } = takeErrors(r.body, hide);
		const chain = describeChain(r);
		if (chain) session.write("info", chain);
		if (errors.length) session.write("err", `${errors.join("\n")}\n`);
		const html = looksLikeHtml(text, r.contentType);
		// Source shows the page as PHP sent it; the frame gets its stylesheets inline (Obsidian's style rule).
		if (html) {
			const styled = await styledPage(server, text, r.url, { maxBytes: session.buffer.maxChars, jar });
			if (seq === shown) session.setPage(styled, text);
		}
		else {
			session.setPage(null);
			if (text.trim()) session.write("out", text);
		}
		if (!text.trim() && !errors.length && r.status >= 400) session.write("err", `${t("HTTP {status}: {url}", { status: r.status, url: r.url })}\n`);
		return r.status;
	};

	const send = async (spec: RequestSpec): Promise<void> => {
		if (!server.alive) {
			session.write("err", `${t("The server is stopped. Run the block again to start it.")}\n`);
			return;
		}
		session.buffer.clear();
		last = spec;
		try {
			await show(await fetchPage(spec));
		} catch (e) {
			session.setPage(null);
			session.write("err", `${e instanceof Error ? e.message : String(e)}\n`);
		}
	};

	/** Stop, the time limit and Stop server: the request on its way ends, and so does the server. */
	const stop = (): Promise<void> => {
		inflight?.abort();
		return (stopping ??= o.registry.stop(site.key));
	};

	const control: PageControl = {
		port: server.port,
		request: last,
		send,
		navigate: async (url, method, fields) => {
			let u: URL;
			try {
				u = new URL(url);
			} catch {
				return;
			}
			if (u.hostname !== "127.0.0.1" || u.port !== String(server.port)) return; // only this note's own server
			await send({ method, path: pagePath(u.pathname), query: u.search.replace(/^\?/, ""), fields, cookies: "" });
		},
		resetSession: () => (jar ? jar.clear() : server.resetSession()),
		stopServer: () => void stop(),
		serverAlive: () => server.alive,
	};
	session.page = control;

	const done = (async (): Promise<RunExit> => {
		if (o.html !== undefined) {
			session.setPage(o.html);
			return { code: 0 };
		}
		try {
			const status = await show(await fetchPage(last));
			return { code: status >= 500 ? 1 : 0 };
		} catch (e) {
			if (stopping) {
				await stopping;
				return { code: null, signal: "SIGTERM" };
			}
			return { code: null, error: e instanceof Error ? e.message : String(e) };
		}
	})();
	return { stop: () => void stop(), done };
}
