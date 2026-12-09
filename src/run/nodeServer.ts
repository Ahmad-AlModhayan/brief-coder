/**
 * Node servers (desktop): a JavaScript block that calls `.listen(port)` runs from the note's web root
 * (so `__dirname` is the web root) and keeps running; the page at its port shows in the output panel.
 * Packages the block needs are installed, after one prompt, into Brief Coder's cache folder and reused.
 *
 * The server runs with a small preloaded file (LISTEN_SHIM) that binds every server to 127.0.0.1,
 * swaps a port that's taken for a free one, tells the plugin the port, and ends the server when
 * Obsidian goes away. Requests, cookies, the request panel and Stop server are the PHP page's
 * (see php.ts and phpPage.ts), so a Node page behaves the same.
 */
import { t } from "../i18n";
import type { LanguageDef } from "../languages";
import type { CoderSettings } from "../settings";
import { splitCommandLine } from "../util/text";
import type { ResolvedCommand } from "./process";
import type { PageControl, RunExit, RunHandle, RunSession } from "./session";
import type { RequestSpec } from "./php";

// ---------- what a block needs (pure) ----------

/** The code with comments blanked; strings stay, since package names are strings. */
function withoutComments(code: string): string {
	let out = "";
	let i = 0;
	while (i < code.length) {
		const c = code[i];
		const next = code[i + 1];
		if (c === "'" || c === '"' || c === "`") {
			let j = i + 1;
			while (j < code.length && code[j] !== c && !(c !== "`" && code[j] === "\n")) j += code[j] === "\\" ? 2 : 1;
			out += code.slice(i, j + 1);
			i = j + 1;
		} else if (c === "/" && next === "/") {
			while (i < code.length && code[i] !== "\n") i++;
		} else if (c === "/" && next === "*") {
			const end = code.indexOf("*/", i + 2);
			i = end < 0 ? code.length : end + 2;
			out += " ";
		} else {
			out += c;
			i++;
		}
	}
	return out;
}

/** The code with comments and string contents blanked. */
function codeOnly(code: string): string {
	return withoutComments(code).replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g, '""');
}

/** A block that starts a server: it calls `.listen(` (http, express, net). */
export function listensOnPort(code: string): boolean {
	return /\.listen\s*\(/.test(codeOnly(code));
}

/**
 * A block that starts a server: it listens itself, or it loads a file of the note (`./app`) and one of
 * the note's JavaScript files listens. Either way it gets the preload that binds to 127.0.0.1.
 */
export function startsServer(code: string, files: readonly { path: string; code: string }[]): boolean {
	if (listensOnPort(code)) return true;
	const loadsLocal = /\brequire\s*\(\s*["']\.\.?\/|\bfrom\s*["']\.\.?\/|\bimport\s*\(?\s*["']\.\.?\//.test(code);
	return loadsLocal && files.some((f) => /\.[cm]?js$/i.test(f.path) && listensOnPort(f.code));
}

/** ES module syntax (`import … from`, `export`), for the file's extension. */
export function isEsm(code: string): boolean {
	return /^\s*(?:import\s*[\w*{"'`]|export\s)/m.test(codeOnly(code));
}

/** The package a module name belongs to (`express/lib/x` → express, `@scope/pkg/x` → @scope/pkg), or null for files, URLs and `node:` built-ins. */
export function packageOf(spec: string): string | null {
	if (!spec || /^[./\\]/.test(spec) || /^[a-z][a-z0-9+.-]*:/i.test(spec)) return null;
	const parts = spec.split("/");
	const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
	return /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name) && !(spec.startsWith("@") && parts.length < 2) ? name.toLowerCase() : null;
}

/** The packages code loads with `require("x")`, `import … from "x"`, `import("x")` or `export … from "x"`, built-ins left out. */
export function importedPackages(code: string, isBuiltin: (name: string) => boolean): string[] {
	const src = withoutComments(code);
	const found = new Set<string>();
	const res = [
		/\brequire\s*\(\s*(["'`])([^"'`\n]+)\1\s*\)/g,
		/\bimport\s*\(\s*(["'`])([^"'`\n]+)\1\s*\)/g,
		/(?:^|[;\n}])\s*import\s+(?:[\w$*{},\s]+?\s+from\s+)?(["'])([^"'\n]+)\1/g,
		/(?:^|[;\n}])\s*export\s+(?:\*|\{[^}]*\})(?:\s+as\s+[\w$]+)?\s+from\s+(["'])([^"'\n]+)\1/g,
	];
	for (const re of res) {
		for (const m of src.matchAll(re)) {
			const name = packageOf(m[2]);
			if (name && !isBuiltin(name) && !isBuiltin(m[2])) found.add(name);
		}
	}
	return Array.from(found).sort();
}

/** Where Brief Coder keeps the packages it installs: a cache folder of this computer's user, outside the vault. */
export function packageCacheDir(platform: string, env: Record<string, string | undefined>, home: string, join: (...p: string[]) => string): string {
	if (platform === "win32") return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "brief-coder", "node");
	if (platform === "darwin") return join(home, "Library", "Caches", "brief-coder", "node");
	return join(env.XDG_CACHE_HOME || join(home, ".cache"), "brief-coder", "node");
}

export interface PackageStep {
	/** Packages the code uses that the cache doesn't have yet. */
	missing: string[];
	/** Asks once, naming them; nothing is installed without a yes. */
	ask: (names: string[]) => Promise<boolean>;
	/** Installs them; true when it worked. */
	install: (names: string[]) => Promise<boolean>;
}

/**
 * The package step before a Node run: nothing to do, or one prompt naming the missing packages and an
 * install on yes. Returns null when the run can go on, or the reason it can't.
 */
export async function ensurePackages(step: PackageStep): Promise<string | null> {
	if (!step.missing.length) return null;
	const list = step.missing.join(", ");
	if (!(await step.ask(step.missing))) return t("Not run: the block needs packages that aren't installed: {names}.", { names: list });
	if (!(await step.install(step.missing))) return t("Installing {names} didn't work (see the output above).", { names: list });
	return null;
}

// ---------- the preloaded file ----------

/** Preloaded into a server block (`node --require`): see the file comment. Plain CommonJS, for every Node version that has `process.send`. */
export const LISTEN_SHIM = `"use strict";
// Brief Coder: servers in a note bind to 127.0.0.1, and a port that's taken is swapped for a free one.
const net = require("net");
const http = require("http");
if (process.channel) {
	// Obsidian went away (quit, crash): the server goes too. The channel doesn't keep the program alive.
	process.on("disconnect", () => process.exit(0));
	process.channel.unref();
}
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
	const cb = typeof args[args.length - 1] === "function" ? args.pop() : undefined;
	const first = args[0];
	let opts;
	if (first === undefined || first === null || typeof first === "number" || (typeof first === "string" && /^\\d+$/.test(first))) {
		opts = { port: first == null ? 0 : Number(first) };
		const backlog = args.slice(1).find((a) => typeof a === "number");
		if (backlog !== undefined) opts.backlog = backlog;
	} else if (typeof first === "object" && first.path === undefined && first.fd === undefined && first.handle === undefined && first._handle === undefined) {
		opts = Object.assign({}, first);
	} else {
		return cb ? listen.call(this, ...args, cb) : listen.apply(this, args);
	}
	const asked = Number(opts.port) || 0;
	opts.host = "127.0.0.1";
	delete opts.ipv6Only;
	const server = this;
	const emit = server.emit;
	let retried = false;
	server.emit = function (event, ...rest) {
		if (event === "error" && !retried && asked && rest[0] && rest[0].code === "EADDRINUSE") {
			retried = true;
			listen.call(server, Object.assign({}, opts, { port: 0 }));
			return true;
		}
		if (event === "listening") {
			server.emit = emit;
			const addr = server.address();
			if (process.send && addr && typeof addr === "object") {
				try {
					process.send({ briefCoder: "listen", asked, port: addr.port, http: server instanceof http.Server });
				} catch (e) {}
			}
		}
		return emit.call(this, event, ...rest);
	};
	return cb ? listen.call(this, opts, cb) : listen.call(this, opts);
};
`;

// ---------- running ----------

export interface NodeServerOptions {
	session: RunSession;
	/** The node executable, and words that go before the script. */
	exe: string;
	pre: string[];
	/** The block's file in the web root, and the folder it runs from. */
	file: string;
	cwd: string;
	/** The note's folder beside the web root, where the preloaded file goes. */
	base: string;
	env: NodeJS.ProcessEnv;
	/** Temporary folders cut from messages, so they show `server.js`, not a path in the temp folder. */
	hide: string[];
	/** Called once the server has ended, however it ended. */
	onExit?: () => void;
}

/** The handle of a running server, with what Stop all and unload need. */
export interface NodeServerHandle extends RunHandle {
	stopServer(): Promise<void>;
}

/** Starts the server block; the handle is live until Stop, or until the program ends by itself. */
export async function startNodeServer(o: NodeServerOptions): Promise<NodeServerHandle> {
	const { loadNode, spawnSmart, isWin, killTree } = await import("./process");
	const { PhpServer, cutPaths, emptyRequest, looksLikeHtml, pagePath, styledPage } = await import("./php");
	const { fs, path } = await loadNode();
	const { session } = o;
	const shim = path.join(o.base, "brief-coder-listen.cjs");
	await fs.promises.writeFile(shim, LISTEN_SHIM, "utf8");
	const child = spawnSmart(o.exe, [...o.pre, "--require", shim, o.file], {
		cwd: o.cwd,
		env: o.env,
		windowsHide: true,
		detached: !isWin(),
		stdio: ["ignore", "pipe", "pipe", "ipc"],
	});
	const clean = (text: string) => cutPaths(text, o.hide);
	child.stdout?.setEncoding("utf8");
	child.stderr?.setEncoding("utf8");
	child.stdout?.on("data", (d: string) => session.write("out", clean(d)));
	child.stderr?.on("data", (d: string) => session.write("err", clean(d)));

	let resolveDone!: (exit: RunExit) => void;
	const done = new Promise<RunExit>((resolve) => (resolveDone = resolve));
	let resolveReady!: () => void;
	const ready = new Promise<void>((resolve) => (resolveReady = resolve));
	let server: import("./php").PhpServer | null = null;
	let exited = false;
	const waiters: Array<() => void> = [];
	child.on("error", (e) => {
		exited = true;
		resolveReady();
		resolveDone({ code: null, error: e.message });
	});
	child.on("exit", (code, signal) => {
		exited = true;
		waiters.splice(0).forEach((w) => w());
		resolveReady();
		o.onExit?.();
		// The pipes can stay open after the program itself ended (a child it started): don't wait for them.
		window.setTimeout(() => resolveDone({ code, signal }), 100);
	});

	const stopServer = (): Promise<void> => {
		if (exited) return Promise.resolve();
		return new Promise((resolve) => {
			waiters.push(resolve);
			killTree(child);
			window.setTimeout(resolve, 3000); // never hang on a process that won't die
		});
	};

	let last: RequestSpec = emptyRequest("");
	let shown = 0;
	const show = async (spec: RequestSpec): Promise<void> => {
		if (!server || exited) {
			session.write("err", `${t("The server is stopped. Run the block again to start it.")}\n`);
			return;
		}
		try {
			const r = await server.request(spec, { maxBytes: session.buffer.maxChars });
			const [where, query = ""] = r.url.split(/\?(.*)/s);
			last = { method: r.method, path: pagePath(where), query, fields: spec.fields, cookies: "" };
			control.request = last;
			if (looksLikeHtml(r.body, r.contentType)) {
				// Counted, so a page whose stylesheets come late can't replace a newer one.
				const seq = ++shown;
				const styled = await styledPage(server, r.body, r.url, { maxBytes: session.buffer.maxChars });
				if (seq === shown) session.setPage(styled, r.body);
			}
			else {
				session.setPage(null);
				if (r.body.trim()) session.write("out", r.body.endsWith("\n") ? r.body : `${r.body}\n`);
				else if (r.status >= 400) session.write("err", `${t("HTTP {status}: {url}", { status: r.status, url: r.url })}\n`);
			}
		} catch (e) {
			session.write("err", `${e instanceof Error ? e.message : String(e)}\n`);
		}
	};

	const control: PageControl = {
		port: 0,
		request: last,
		send: (spec) => show(spec),
		navigate: async (url, method, fields) => {
			let u: URL;
			try {
				u = new URL(url);
			} catch {
				return;
			}
			if (u.hostname !== "127.0.0.1" || u.port !== String(control.port)) return; // only this block's own server
			await show({ method, path: pagePath(u.pathname), query: u.search.replace(/^\?/, ""), fields, cookies: "" });
		},
		resetSession: () => server?.jar.clear(),
		stopServer: () => void stopServer(),
		serverAlive: () => !exited,
		label: t("Node page"),
	};

	child.on("message", (m: unknown) => {
		const msg = m as { briefCoder?: string; asked?: number; port?: number; http?: boolean } | null;
		if (server || msg?.briefCoder !== "listen" || typeof msg.port !== "number") return;
		const port = msg.port;
		if (msg.asked && msg.asked !== port) session.write("info", `${t("Port {asked} is in use, so the server listens on {port} instead.", { asked: msg.asked, port })}\n`);
		if (!msg.http) {
			session.write("info", `${t("Listening on 127.0.0.1:{port}.", { port })}\n`);
			resolveReady();
			return;
		}
		server = PhpServer.adopt(port, child);
		control.port = port;
		session.page = control;
		void show(last).finally(resolveReady);
	});

	return {
		live: true,
		ready,
		stop: () => {
			void stopServer();
		},
		finish: () => {
			resolveDone({ code: 0 });
			void stopServer();
		},
		stopServer,
		done,
	};
}

// ---------- packages ----------

export interface NodeNeeds {
	/** The block starts a server. */
	listens: boolean;
	/** Packages the block and the note's JavaScript files load. */
	packages: string[];
	/** Those of them the cache doesn't have. */
	missing: string[];
	cacheDir: string;
}

/** What a Node block needs: whether it listens, and the packages it (or a JavaScript file of the note it may load) uses. */
export async function nodeNeeds(code: string, files: readonly { path: string; code: string }[]): Promise<NodeNeeds> {
	const { loadNode } = await import("./process");
	const { fs, path, os } = await loadNode();
	/* eslint-disable-next-line @typescript-eslint/no-require-imports -- a desktop built-in, like the ones loadNode() loads */
	const mod = require("module") as typeof import("module");
	const builtins = new Set(mod.builtinModules);
	const isBuiltin = (name: string) => builtins.has(name) || builtins.has(name.replace(/^node:/, ""));
	const sources = [code, ...files.filter((f) => /\.[cm]?js$/i.test(f.path)).map((f) => f.code)];
	const packages = Array.from(new Set(sources.flatMap((s) => importedPackages(s, isBuiltin)))).sort();
	const cacheDir = packageCacheDir(process.platform, process.env, os.homedir(), path.join);
	return { listens: startsServer(code, files), packages, missing: packages.filter((p) => !installedIn(cacheDir, p, fs, path)), cacheDir };
}

/** The node command for a server: the JavaScript command from settings when it is node, else `node` on the PATH. */
export async function nodeCommand(lang: LanguageDef, settings: CoderSettings, env: NodeJS.ProcessEnv): Promise<ResolvedCommand | null> {
	const { candidates, resolveCommand } = await import("./process");
	const isNode = (c: string) => /^node(?:\.exe)?$/i.test((splitCommandLine(c)[0] ?? "").split(/[\\/]/).pop() ?? "");
	const list = candidates(lang, settings, "run").filter(isNode);
	return resolveCommand(list.length ? list : ["node"], env);
}

/** The packages a cache folder has (`<dir>/node_modules/<name>/package.json`). */
export function installedIn(dir: string, name: string, fs: typeof import("fs"), path: typeof import("path")): boolean {
	return fs.existsSync(path.join(dir, "node_modules", ...name.split("/"), "package.json"));
}

/**
 * `npm install --prefix <dir> <names>`, with npm's output in the block's output. The folder gets a
 * package.json of its own, so npm keeps what it installed before and never looks above it.
 */
export async function npmInstall(o: {
	dir: string;
	names: string[];
	env: NodeJS.ProcessEnv;
	write: (text: string) => void;
	/** Gets the function that ends the install (Stop). */
	onStart?: (stop: () => void) => void;
}): Promise<boolean> {
	const { loadNode, resolveCommand, spawnSmart, isWin, killTree } = await import("./process");
	const { fs, path } = await loadNode();
	const npm = resolveCommand(["npm"], o.env);
	if (!npm) {
		o.write(`${t("npm isn't installed, or Obsidian can't find it. It comes with Node.js.")}\n`);
		return false;
	}
	await fs.promises.mkdir(o.dir, { recursive: true });
	const manifest = path.join(o.dir, "package.json");
	if (!fs.existsSync(manifest)) await fs.promises.writeFile(manifest, `${JSON.stringify({ name: "brief-coder-packages", private: true, description: "Packages Brief Coder installed for code blocks." }, null, 2)}\n`, "utf8");
	o.write(`${t("Installing {names} into {folder}…", { names: o.names.join(", "), folder: o.dir })}\n`);
	return new Promise((resolve) => {
		let child: import("child_process").ChildProcess;
		try {
			child = spawnSmart(npm.exe, [...npm.pre, "install", "--prefix", o.dir, "--no-audit", "--no-fund", "--loglevel=error", ...o.names], {
				cwd: o.dir,
				env: o.env,
				windowsHide: true,
				detached: !isWin(),
				stdio: ["ignore", "pipe", "pipe"],
			});
		} catch (e) {
			o.write(`${e instanceof Error ? e.message : String(e)}\n`);
			resolve(false);
			return;
		}
		o.onStart?.(() => killTree(child));
		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");
		child.stdout?.on("data", (d: string) => o.write(d));
		child.stderr?.on("data", (d: string) => o.write(d));
		child.on("error", (e) => {
			o.write(`${e.message}\n`);
			resolve(false);
		});
		child.on("close", (code) => resolve(code === 0 && o.names.every((n) => installedIn(o.dir, n, fs, path))));
	});
}

/**
 * Lets the web root's code find the cache's packages: `NODE_PATH` for require(), and a link
 * `<note folder>/node_modules` → the cache for `import` (which ignores NODE_PATH). The link sits
 * beside the web root, never in it, and removing the note's folder removes the link, not the packages.
 */
export async function linkPackages(base: string, cacheDir: string): Promise<void> {
	const { loadNode, isWin } = await import("./process");
	const { fs, path } = await loadNode();
	const target = path.join(cacheDir, "node_modules");
	const link = path.join(base, "node_modules");
	if (!fs.existsSync(target)) return;
	const current = await fs.promises.readlink(link).catch(() => null);
	if (current !== null && path.resolve(base, current) === path.resolve(target)) return;
	await fs.promises.rm(link, { force: true, recursive: false }).catch(() => undefined);
	await fs.promises.symlink(target, link, isWin() ? "junction" : "dir").catch(() => undefined);
}
