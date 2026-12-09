/** Runs a PHP block as a page: a request to the note's `php -S` server, shown rendered (or as plain text), with the request panel behind it. */
import type { LanguageDef } from "../languages";
import type { CoderSettings } from "../settings";
import { t } from "../i18n";
import { PageResult, RequestSpec, emptyRequest, looksLikeHtml, takeErrors } from "./php";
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
	const hide = [`${site.root}\\`, `${site.root}/`, `${site.root.replace(/\\/g, "/")}/`];
	const tidy = (text: string): string => hide.reduce((acc, h) => acc.split(h).join(""), text);
	site.log = (text) => session.write("err", tidy(text));
	let last = emptyRequest(o.path);

	const show = (r: PageResult): number => {
		last = { method: r.method, path: decodeURIComponent(r.url.split("?")[0]).replace(/^\//, ""), query: r.url.includes("?") ? r.url.slice(r.url.indexOf("?") + 1) : "", fields: last.fields, cookies: "" };
		control.request = last;
		const { text, errors } = takeErrors(r.body, hide);
		const chain = describeChain(r);
		if (chain) session.write("info", chain);
		if (errors.length) session.write("err", `${errors.join("\n")}\n`);
		const html = looksLikeHtml(text, r.contentType);
		if (html) session.setPage(text, text);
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
			show(await server.request(spec));
		} catch (e) {
			session.setPage(null);
			session.write("err", `${e instanceof Error ? e.message : String(e)}\n`);
		}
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
			await send({ method, path: decodeURIComponent(u.pathname).replace(/^\//, ""), query: u.search.replace(/^\?/, ""), fields, cookies: "" });
		},
		resetSession: () => server.resetSession(),
		stopServer: () => void o.registry.stop(site.key),
		serverAlive: () => server.alive,
	};
	session.page = control;

	const done = (async (): Promise<RunExit> => {
		try {
			const status = show(await server.request(last));
			return { code: status >= 500 ? 1 : 0 };
		} catch (e) {
			return { code: null, error: e instanceof Error ? e.message : String(e) };
		}
	})();
	return { stop: () => undefined, done };
}
