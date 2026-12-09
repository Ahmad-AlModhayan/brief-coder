/**
 * PHP as pages: `php -S` on a free port of 127.0.0.1, with the note's web root as its document root.
 *
 * Requests are made from here, not by the preview frame: that way the request panel (method, query,
 * POST fields, cookies) and the cookie jar (so sessions last until the server stops) work the same
 * everywhere, and a redirect is followed and shown. Desktop only; Node modules load on first use.
 */
import type { ChildProcess } from "child_process";
import { killTree, node, spawnSmart } from "./process";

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

/** A PHP notice, warning or error in the page text (display_errors with html_errors off). */
const PHP_ERROR = /\n?(?:(?:PHP )?(?:Fatal error|Parse error): [\s\S]*?on line \d+|(?:PHP )?(?:Warning|Notice|Deprecated|Strict Standards): [^\n]*? on line \d+)\n?/g;

/** The server's own log lines (start-up, accepted/closed connections, each request), which aren't the program's output. */
const ACCESS_LOG = /^\[[^\]]*\] (?:PHP [\d.]+\S* Development Server .*|\S+:\d+ (?:Accepted|Closing|Closed .*|\[\d+\]: .*))$/;

/** Splits PHP's error text out of a page: the page without it, and the errors as lines (temporary folders in `hide` are cut from paths). */
export function takeErrors(body: string, hide: string[]): { text: string; errors: string[] } {
	const errors: string[] = [];
	const text = body.replace(PHP_ERROR, (m) => {
		errors.push(hide.reduce((acc, h) => acc.split(h).join(""), m.trim()).replace(/^PHP /, ""));
		return "";
	});
	return { text, errors };
}

/** What a response shows: rendered when it has markup, plain output otherwise. */
export function looksLikeHtml(body: string, contentType: string): boolean {
	if (contentType && !/html/i.test(contentType)) return false;
	return /<(?:!doctype\b[^>]*|[a-z][a-z0-9-]*(?:\s[^>]*)?\/?|\/[a-z][a-z0-9]*\s*)>/i.test(body);
}

export class PhpServer {
	readonly jar = new Map<string, string>();
	private exited = false;
	private waiters: Array<() => void> = [];

	private constructor(
		readonly port: number,
		private child: ChildProcess,
		/** Where this server keeps its session files. */
		readonly sessionDir: string,
	) {
		child.on("exit", () => {
			this.exited = true;
			this.waiters.splice(0).forEach((w) => w());
		});
	}

	get alive(): boolean {
		return !this.exited;
	}

	/** Starts `exe pre… -S 127.0.0.1:<free port> -t root`, and waits until it answers. */
	static async start(o: {
		exe: string;
		pre: string[];
		root: string;
		sessionDir: string;
		env: NodeJS.ProcessEnv;
		/** Server output that isn't its access log. */
		onLog: (text: string) => void;
	}): Promise<PhpServer> {
		let lastError = "";
		for (let attempt = 0; attempt < 3; attempt++) {
			const port = await freePort();
			const args = [
				...o.pre,
				"-d", "display_errors=1", "-d", "html_errors=0", "-d", "log_errors=0", "-d", "error_reporting=-1",
				"-d", `session.save_path=${o.sessionDir}`,
				"-S", `127.0.0.1:${port}`, "-t", o.root,
			];
			const child = spawnSmart(o.exe, args, { cwd: o.root, env: o.env, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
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
			const server = new PhpServer(port, child, o.sessionDir);
			const error = await new Promise<string>((resolve) => {
				child.on("error", (e) => resolve(e.message));
				child.on("exit", () => resolve(log.trim() || "php stopped at once"));
				void waitForPort(port, 8000).then((ok) => resolve(ok ? "" : "php didn't start in 8 s"));
			});
			if (!error) return server;
			lastError = error;
			await server.stop();
		}
		throw new Error(lastError);
	}

	/** Makes the request, follows redirects (up to 10), and keeps the cookies the server sets. */
	async request(spec: RequestSpec): Promise<PageResult> {
		const chain: Hop[] = [];
		let method: "GET" | "POST" = spec.method;
		let url = `/${spec.path.replace(/^\/+/, "")}${spec.query.trim() ? `?${spec.query.trim().replace(/^\?/, "")}` : ""}`;
		let body = method === "POST" ? formBody(spec.fields) : "";
		let typed = spec.cookies;
		for (let hop = 0; hop < 10; hop++) {
			const res = await this.once(method, url, body, cookieHeader(this.jar, typed));
			storeCookies(this.jar, res.setCookie);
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
		throw new Error("Too many redirects (10).");
	}

	private once(method: string, path: string, body: string, cookie: string): Promise<{ status: number; body: string; contentType: string; location?: string; setCookie?: string[] }> {
		// eslint-disable-next-line @typescript-eslint/no-require-imports -- desktop-only module, loaded on first request
		const http = require("http") as typeof import("http");
		return new Promise((resolve, reject) => {
			const headers: Record<string, string | number> = { Connection: "close", "User-Agent": "Brief Coder" };
			if (cookie) headers.Cookie = cookie;
			if (method === "POST") {
				headers["Content-Type"] = "application/x-www-form-urlencoded";
				headers["Content-Length"] = Buffer.byteLength(body);
			}
			const req = http.request({ host: "127.0.0.1", port: this.port, path, method, headers, agent: false }, (res) => {
				const chunks: Buffer[] = [];
				res.on("data", (c: Buffer) => chunks.push(c));
				res.on("end", () =>
					resolve({
						status: res.statusCode ?? 0,
						body: Buffer.concat(chunks).toString("utf8"),
						contentType: String(res.headers["content-type"] ?? ""),
						location: typeof res.headers.location === "string" ? res.headers.location : undefined,
						setCookie: res.headers["set-cookie"],
					}),
				);
				res.on("error", reject);
			});
			req.on("error", reject);
			req.setTimeout(30_000, () => req.destroy(new Error("The PHP server didn't answer in 30 s.")));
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
	// eslint-disable-next-line @typescript-eslint/no-require-imports -- desktop-only module, loaded on first request
	const net = require("net") as typeof import("net");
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
	// eslint-disable-next-line @typescript-eslint/no-require-imports -- desktop-only module, loaded on first request
	const net = require("net") as typeof import("net");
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
