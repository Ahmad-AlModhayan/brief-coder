/**
 * PHP as pages: `php -S` on a free port of 127.0.0.1, with the note's web root as its document root.
 *
 * Requests are made from here, not by the preview frame: that way the request panel (method, query,
 * POST fields, cookies) and the cookie jar (so sessions last until the server stops) work the same
 * everywhere, and a redirect is followed and shown. Each request carries the server's secret, which
 * the router (see ROUTER) asks for before PHP runs. Desktop only; Node modules load through loadNode().
 */
import type { ChildProcess } from "child_process";
import { t } from "../i18n";
import { isWin, killTree, loadNode, node, spawnSmart } from "./process";
import { inlineServerStyles } from "./site";

export interface RequestSpec {
	method: "GET" | "POST";
	/** Path inside the web root, without a query string ("save.php", "shop/cart.php"). */
	path: string;
	/** Query string, as typed ("q=0&name="). */
	query: string;
	/** POST fields: `a=1&b=2`, or one `name=value` per line. */
	fields: string;
	/** Cookies to send on top of the ones the server set: `a=1; b=2`. */
	cookies: string;
}

export interface Hop {
	method: string;
	url: string;
	status: number;
	location?: string;
}

export interface PageResult {
	status: number;
	/** Where the page ended up (after redirects): path and query. */
	url: string;
	body: string;
	contentType: string;
	chain: Hop[];
	/** Final method, which a redirect may have turned into GET. */
	method: "GET" | "POST";
}

export function emptyRequest(path = ""): RequestSpec {
	return { method: "GET", path, query: "", fields: "", cookies: "" };
}

/** `a=1&b=2` or one `name=value` per line, as a form body. */
export function formBody(fields: string): string {
	const text = fields.trim();
	if (!text) return "";
	if (!text.includes("\n")) return text;
	return text
		.split(/\r?\n/)
		.filter((l) => l.trim())
		.map((l) => {
			const i = l.indexOf("=");
			return i < 0 ? `${encodeURIComponent(l.trim())}=` : `${encodeURIComponent(l.slice(0, i).trim())}=${encodeURIComponent(l.slice(i + 1))}`;
		})
		.join("&");
}

/** Cookies from `Set-Cookie` headers into the jar; an expired one removes the cookie. */
export function storeCookies(jar: Map<string, string>, setCookie: readonly string[] | undefined): void {
	for (const line of setCookie ?? []) {
		const [pair, ...attrs] = line.split(";");
		const i = pair.indexOf("=");
		if (i < 1) continue;
		const name = pair.slice(0, i).trim();
		const value = pair.slice(i + 1).trim();
		const gone =
			attrs.some((a) => /^\s*max-age\s*=\s*(?:0|-\d+)\s*$/i.test(a)) ||
			attrs.some((a) => /^\s*expires\s*=/i.test(a) && Date.parse(a.split("=").slice(1).join("=")) < Date.now());
		if (gone || value === "deleted") jar.delete(name);
		else jar.set(name, value);
	}
}

/** The Cookie header: the jar, with the panel's cookies on top. */
export function cookieHeader(jar: ReadonlyMap<string, string>, typed: string): string {
	const all = new Map(jar);
	for (const part of typed.split(/;|\n/)) {
		const i = part.indexOf("=");
		if (i > 0) all.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
	}
	return Array.from(all, ([k, v]) => `${k}=${v}`).join("; ");
}

/** A PHP notice, warning or error in the page text (display_errors with html_errors off), with the "Call Stack:" block Xdebug adds after it. */
const PHP_ERROR = /\n?(?:(?:PHP )?(?:Fatal error|Parse error): [\s\S]*?on line \d+|(?:PHP )?(?:Warning|Notice|Deprecated|Strict Standards): [^\n]*? on line \d+)(?:\n+Call Stack:\n(?:[ \t]+\d[^\n]*(?:\n|$))*)?\n?/g;

/** The server's own log lines (start-up, accepted/closed connections, each request), which aren't the program's output. */
const ACCESS_LOG = /^\[[^\]]*\] (?:PHP [\d.]+\S* Development Server .*|\S+:\d+ (?:Accepted|Closing|Closed .*|\[\d+\]: .*))$/;

/** The text with the temporary folders in `hide` cut out, so messages show `save.php`, not a path in the temp folder. */
export function cutPaths(text: string, hide: readonly string[]): string {
	return hide.reduce((acc, h) => acc.split(h).join(""), text);
}

/** Splits PHP's error text out of a page: the page without it, and the errors as lines (temporary folders in `hide` are cut from paths). */
export function takeErrors(body: string, hide: string[]): { text: string; errors: string[] } {
	const errors: string[] = [];
	const text = body.replace(PHP_ERROR, (m) => {
		errors.push(cutPaths(m.trim(), hide).replace(/^PHP /, ""));
		return "";
	});
	return { text, errors };
}

/** A query string as typed, made safe for the request line: spaces and other characters encoded, `%xx` kept, a stray `%` encoded. */
function encodeQuery(q: string): string {
	return q.replace(/%(?![0-9a-f]{2})/gi, "%25").replace(/[^A-Za-z0-9\-._~!$&'()*+,;=:@/?%]/gu, (c) => encodeURIComponent(c));
}

/** The request line's address for a page of the web root: every folder and file name encoded (so `?` and `#` in a name stay in the name), then the query. */
export function requestPath(path: string, query: string): string {
	const p = path.replace(/^\/+/, "").split("/").map((s) => encodeURIComponent(s)).join("/");
	const q = query.trim().replace(/^\?/, "");
	return `/${p}${q ? `?${encodeQuery(q)}` : ""}`;
}

/** The page path of an address's path part ("/my%20page.php" gives "my page.php"); a bad escape such as `%zz` is kept as written. */
export function pagePath(pathname: string): string {
	const raw = pathname.replace(/^\/+/, "");
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

/** The header that carries the server's secret: only the plugin knows it, so only the plugin can run the note's PHP. */
const SECRET_HEADER = "X-Brief-Coder";
/** Asked once the port answers, to be sure it is this server and not another program that took the port. */
const PING_PATH = "/__brief_coder_ping__";

/**
 * The router `php -S` runs before every request. With the secret (the plugin's own requests) the
 * request goes on as usual (`return false`). Without it, only the static asset types a page needs are
 * served (stylesheets, scripts, images, fonts); everything else gets 403, so another program, or a web
 * page in a browser, can neither run the note's code nor read its other files (`config.php.bak`, `seed.sql`). A browser can't add the header to a cross-site
 * request without a preflight, which this server never answers.
 */
export const ROUTER = `<?php
$secret = (string) getenv('BRIEF_CODER_SECRET');
$path = rawurldecode((string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH));
if ($secret !== '' && hash_equals($secret, (string) ($_SERVER['HTTP_X_BRIEF_CODER'] ?? ''))) {
	if ($path === '${PING_PATH}') {
		header('Content-Type: text/plain');
		echo getenv('BRIEF_CODER_ID');
		return true;
	}
	return false;
}
$root = realpath($_SERVER['DOCUMENT_ROOT']);
$file = realpath($_SERVER['DOCUMENT_ROOT'] . $path);
if ($root !== false && $file !== false && strpos($file, $root . DIRECTORY_SEPARATOR) === 0 && is_file($file) && preg_match('/\\.(css|m?js|map|png|jpe?g|gif|webp|avif|bmp|svg|ico|woff2?|ttf|otf)$/i', $file)) return false;
http_response_code(403);
header('Content-Type: text/plain');
echo 'Forbidden';
return true;
`;

export interface RequestOptions {
	/** Aborts the request (Stop). */
	signal?: AbortSignal;
	/** The most a response may hold; a larger one is cut off with an error. */
	maxBytes?: number;
	/** How long the whole request may take, redirects included. */
	timeoutMs?: number;
	/** The cookies to send and keep; the server's own jar when not given. */
	jar?: Map<string, string>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * A `-d name=value` setting for PHP with the value quoted. PHP reads the value as ini syntax, where `~`,
 * `!`, `|` and `&` are operators, so a Windows short path (C:\Users\RUNNER~1\…) broke unquoted.
 */
export function iniArg(name: string, value: string): string {
	return `${name}="${value.replace(/"/g, "")}"`;
}

/**
 * A page from `server` with its stylesheets put inside it (see inlineServerStyles), each one fetched from
 * the same server with the page's cookies. Only an answer that is CSS is used, within a few seconds.
 */
export function styledPage(server: Pick<PhpServer, "request">, html: string, url: string, opts: RequestOptions = {}): Promise<string> {
	// A `.css` path answered with HTML (a catch-all route) isn't a stylesheet. Whatever goes wrong, the page shows unstyled.
	return inlineServerStyles(html, url, async (path) => {
		const r = await server.request(emptyRequest(pagePath(path)), { ...opts, timeoutMs: 5000 });
		const css = /\bcss\b/i.test(r.contentType) || (/\.css$/i.test(path) && !/html/i.test(r.contentType));
		return r.status === 200 && css ? r.body : null;
	}).catch(() => html);
}

const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;

function randomHex(bytes: number): string {
	return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

const seconds = (ms: number): number => Math.round(ms / 100) / 10;

/** What a response shows: rendered when it has markup, plain output otherwise. */
export function looksLikeHtml(body: string, contentType: string): boolean {
	if (contentType && !/html/i.test(contentType)) return false;
	return /<(?:!doctype\b[^>]*|[a-z][a-z0-9-]*(?:\s[^>]*)?\/?|\/[a-z][a-z0-9]*\s*)>/i.test(body);
}

export class PhpServer {
	readonly jar = new Map<string, string>();
	private exited = false;
	private waiters: Array<() => void> = [];
	private exitListeners: Array<() => void> = [];

	private constructor(
		readonly port: number,
		private child: ChildProcess,
		/** Where this server keeps its session files. */
		readonly sessionDir: string,
		/** Sent with every request; the router refuses PHP requests without it. */
		private secret: string,
	) {
		child.on("exit", () => {
			this.exited = true;
			this.waiters.splice(0).forEach((w) => w());
			this.exitListeners.splice(0).forEach((w) => w());
		});
	}

	get alive(): boolean {
		return !this.exited;
	}

	/**
	 * A server another program started and that answers without the secret (a Node block that
	 * listens, see nodeServer.ts): requests, redirects, cookies and Stop work as for PHP.
	 */
	static adopt(port: number, child: ChildProcess): PhpServer {
		return new PhpServer(port, child, "", "");
	}

	/** Runs `fn` once the server process has ended, however it ended. */
	onExit(fn: () => void): void {
		if (this.exited) fn();
		else this.exitListeners.push(fn);
	}

	/** Starts `exe pre… -S 127.0.0.1:<free port> -t root router.php`, and waits until it answers as itself. */
	static async start(o: {
		exe: string;
		pre: string[];
		root: string;
		sessionDir: string;
		/** Where the router script is written (outside the web root). */
		router: string;
		env: NodeJS.ProcessEnv;
		/** Server output that isn't its access log. */
		onLog: (text: string) => void;
		/** A file PHP runs before every script (the PDO stand-in, see pdo.ts). */
		prepend?: string;
	}): Promise<PhpServer> {
		const { fs } = await loadNode();
		await fs.promises.writeFile(o.router, ROUTER, "utf8");
		let lastError = "";
		for (let attempt = 0; attempt < 3; attempt++) {
			const port = await freePort();
			const secret = randomHex(24);
			const id = randomHex(12);
			const args = [
				...o.pre,
				"-d", "display_errors=1", "-d", "html_errors=0", "-d", "log_errors=0", "-d", "error_reporting=-1",
				"-d", "xdebug.mode=off", // Xdebug would append a call stack (with temp paths) to every warning; php ignores the setting without the extension
				"-d", iniArg("session.save_path", o.sessionDir),
				...(o.prepend ? ["-d", iniArg("auto_prepend_file", o.prepend)] : []),
				"-S", `127.0.0.1:${port}`, "-t", o.root, o.router,
			];
			const env = { ...o.env, BRIEF_CODER_SECRET: secret, BRIEF_CODER_ID: id };
			const child = spawnSmart(o.exe, args, { cwd: o.root, env, windowsHide: true, detached: !isWin(), stdio: ["ignore", "pipe", "pipe"] });
			let log = "";
			const onData = (d: string) => {
				log += d;
				const rest = d.split(/\r?\n/).filter((l) => l.trim() && !ACCESS_LOG.test(l));
				if (rest.length) o.onLog(rest.join("\n") + "\n");
			};
			child.stdout?.setEncoding("utf8");
			child.stderr?.setEncoding("utf8");
			child.stdout?.on("data", onData);
			child.stderr?.on("data", onData);
			const server = new PhpServer(port, child, o.sessionDir, secret);
			const error = await new Promise<string>((resolve) => {
				child.on("error", (e) => resolve(e.message));
				child.on("exit", () => resolve(log.trim() || t("PHP stopped as soon as it started.")));
				void waitForPort(port, 8000).then(async (ok) => {
					if (!ok) return resolve(t("PHP didn't start in {n} s.", { n: 8 }));
					// Another program could have taken the port between freePort() and php's start: only ours knows the id.
					const answer = await server.once("GET", PING_PATH, "", "", { timeoutMs: 5000 }).catch(() => null);
					resolve(answer?.body === id ? "" : t("Another program answered on port {port}.", { port }));
				});
			});
			if (!error) return server;
			lastError = error;
			await server.stop();
		}
		throw new Error(lastError);
	}

	/** Makes the request, follows redirects (up to 10), and keeps the cookies the server sets. */
	async request(spec: RequestSpec, opts: RequestOptions = {}): Promise<PageResult> {
		const chain: Hop[] = [];
		let method: "GET" | "POST" = spec.method;
		let url = requestPath(spec.path, spec.query);
		let body = method === "POST" ? formBody(spec.fields) : "";
		let typed = spec.cookies;
		const deadline = Date.now() + (opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
		const jar = opts.jar ?? this.jar;
		for (let hop = 0; hop < 10; hop++) {
			const res = await this.once(method, url, body, cookieHeader(jar, typed), { ...opts, timeoutMs: Math.max(1, deadline - Date.now()), totalMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS });
			storeCookies(jar, res.setCookie);
			typed = ""; // typed cookies go with the first request; the rest use the jar
			chain.push({ method, url, status: res.status, location: res.location });
			if (res.status >= 300 && res.status < 400 && res.location) {
				let next: URL;
				try {
					next = new URL(res.location, `http://127.0.0.1:${this.port}${url}`);
				} catch {
					return { ...res, url, chain, method };
				}
				if (next.hostname !== "127.0.0.1" || next.port !== String(this.port)) return { ...res, url, chain, method };
				if (res.status !== 307 && res.status !== 308) {
					method = "GET";
					body = "";
				}
				url = next.pathname + next.search;
				continue;
			}
			return { ...res, url, chain, method };
		}
		throw new Error(t("Too many redirects ({n}).", { n: 10 }));
	}

	private once(
		method: string,
		path: string,
		body: string,
		cookie: string,
		opts: RequestOptions & { totalMs?: number },
	): Promise<{ status: number; body: string; contentType: string; location?: string; setCookie?: string[] }> {
		const { http } = node();
		const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
		const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		return new Promise((resolve, reject) => {
			let settled = false;
			let timer = 0;
			const fail = (e: Error): void => {
				if (settled) return;
				settled = true;
				window.clearTimeout(timer);
				opts.signal?.removeEventListener("abort", onAbort);
				req.destroy();
				reject(e);
			};
			const onAbort = (): void => fail(new Error(t("Stopped.")));
			if (opts.signal?.aborted) return reject(new Error(t("Stopped.")));
			const headers: Record<string, string | number> = { Connection: "close", "User-Agent": "Brief Coder" };
			if (this.secret) headers[SECRET_HEADER] = this.secret;
			if (cookie) headers.Cookie = cookie;
			if (method === "POST") {
				headers["Content-Type"] = "application/x-www-form-urlencoded";
				headers["Content-Length"] = Buffer.byteLength(body);
			}
			const req = http.request({ host: "127.0.0.1", port: this.port, path, method, headers, agent: false }, (res) => {
				const chunks: Buffer[] = [];
				let size = 0;
				res.on("data", (c: Buffer) => {
					size += c.length;
					if (size > maxBytes) {
						res.destroy();
						fail(new Error(t("The page is larger than {n} KB (the output limit in settings).", { n: Math.round(maxBytes / 1024) })));
					} else chunks.push(c);
				});
				res.on("end", () => {
					if (settled) return;
					settled = true;
					window.clearTimeout(timer);
					opts.signal?.removeEventListener("abort", onAbort);
					resolve({
						status: res.statusCode ?? 0,
						body: Buffer.concat(chunks).toString("utf8"),
						contentType: String(res.headers["content-type"] ?? ""),
						location: typeof res.headers.location === "string" ? res.headers.location : undefined,
						setCookie: res.headers["set-cookie"],
					});
				});
				res.on("error", (e) => fail(e));
			});
			req.on("error", (e) => fail(e));
			timer = window.setTimeout(() => fail(new Error(t("The PHP server didn't answer in {n} s.", { n: seconds(opts.totalMs ?? timeoutMs) }))), timeoutMs);
			opts.signal?.addEventListener("abort", onAbort, { once: true });
			if (method === "POST") req.write(body);
			req.end();
		});
	}

	/** Forgets cookies and, with them, every session. Session files are removed too. */
	resetSession(): void {
		this.jar.clear();
		const { fs, path } = node();
		try {
			for (const f of fs.readdirSync(this.sessionDir)) if (f.startsWith("sess_")) fs.rmSync(path.join(this.sessionDir, f), { force: true });
		} catch {
			/* the folder is already gone */
		}
	}

	/** Ends the server and waits for it to be gone. */
	stop(): Promise<void> {
		if (this.exited) return Promise.resolve();
		return new Promise((resolve) => {
			this.waiters.push(resolve);
			killTree(this.child);
			window.setTimeout(resolve, 3000); // never hang on a process that won't die
		});
	}
}

function freePort(): Promise<number> {
	const { net } = node();
	return new Promise((resolve, reject) => {
		const s = net.createServer();
		s.on("error", reject);
		s.listen(0, "127.0.0.1", () => {
			const port = (s.address() as import("net").AddressInfo).port;
			s.close(() => resolve(port));
		});
	});
}

function waitForPort(port: number, ms: number): Promise<boolean> {
	const { net } = node();
	const end = Date.now() + ms;
	return new Promise((resolve) => {
		const attempt = () => {
			const s = net.connect(port, "127.0.0.1");
			s.once("connect", () => {
				s.destroy();
				resolve(true);
			});
			s.once("error", () => {
				s.destroy();
				if (Date.now() > end) resolve(false);
				else window.setTimeout(attempt, 50);
			});
		};
		attempt();
	});
}
