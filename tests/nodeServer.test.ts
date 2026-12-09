/**
 * Node servers: what a block needs (pure), and server blocks run through the same path the Run button
 * uses, with the page shown, the port swapped when taken, `__dirname` as the web root, and Stop.
 */
import { strict as assert } from "node:assert";
import * as net from "node:net";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { languageForFence } from "../src/languages";
import { ensurePackages, importedPackages, isEsm, listensOnPort, packageCacheDir, packageOf, startsServer } from "../src/run/nodeServer";
import { BlockContext, startRun } from "../src/run/runner";
import { RunSession } from "../src/run/session";
import { siteBlocks, siteFiles } from "../src/run/site";
import { SiteRegistry } from "../src/run/webroot";
import { DEFAULT_SETTINGS } from "../src/settings";
import { parseFenceInfo } from "../src/util/fence";

const builtin = (n: string) => ["fs", "path", "http", "node:fs", "node:http", "events"].includes(n);

describe("a server in another file of the note", () => {
	it("a block that loads a note file which listens is a server too, so it gets the 127.0.0.1 preload", () => {
		const files = [{ path: "app.js", code: 'require("http").createServer(h).listen(3000, "0.0.0.0");' }, { path: "lib/util.js", code: "module.exports = 1;" }];
		assert.equal(startsServer('require("./app");', files), true);
		assert.equal(startsServer('import "./app.js";', files), true);
		assert.equal(startsServer('require("./lib/util");', [files[1]]), false);
		assert.equal(startsServer("console.log(1)", files), false);
	});
});

describe("what a Node block needs", () => {
	it("a block that calls .listen( is a server; one that mentions it in a comment or a string isn't", () => {
		assert.equal(listensOnPort("app.listen(3000, () => console.log('up'))"), true);
		assert.equal(listensOnPort("http.createServer(h)\n  .listen(PORT)"), true);
		assert.equal(listensOnPort("// server.listen(80)\nconsole.log('call .listen(80) later')"), false);
	});

	it("packages from require, import and export … from; files, URLs and built-ins left out", () => {
		const code = [
			'const express = require("express");',
			"const path = require('path');",
			'import fs from "node:fs";',
			'import { Router } from "express/lib/router";',
			"import cors from 'cors';",
			"import './local.js';",
			'export { x } from "@scope/pkg/sub";',
			'const lazy = await import("lodash");',
			'// require("commented-out")',
			'require("./db")',
		].join("\n");
		assert.deepEqual(importedPackages(code, builtin), ["@scope/pkg", "cors", "express", "lodash"]);
		assert.equal(packageOf("node:fs"), null);
		assert.equal(packageOf("../x"), null);
		assert.equal(packageOf("@scope"), null);
		assert.equal(packageOf("Express"), "express");
	});

	it("module syntax picks .mjs", () => {
		assert.equal(isEsm('import express from "express";'), true);
		assert.equal(isEsm('const x = require("x"); // import y from "y"'), false);
	});

	it("the cache folder is the user's, outside the vault", () => {
		const join = path.posix.join;
		assert.equal(packageCacheDir("win32", { LOCALAPPDATA: "C:/Users/u/AppData/Local" }, "C:/Users/u", join), "C:/Users/u/AppData/Local/brief-coder/node");
		assert.equal(packageCacheDir("darwin", {}, "/Users/u", join), "/Users/u/Library/Caches/brief-coder/node");
		assert.equal(packageCacheDir("linux", {}, "/home/u", join), "/home/u/.cache/brief-coder/node");
		assert.equal(packageCacheDir("linux", { XDG_CACHE_HOME: "/c" }, "/home/u", join), "/c/brief-coder/node");
	});

	it("missing packages: one prompt naming them; no install without a yes", async () => {
		const asked: string[][] = [];
		const installed: string[][] = [];
		const step = (answer: boolean, ok = true) => ({
			ask: async (names: string[]) => (asked.push(names), answer),
			install: async (names: string[]) => (installed.push(names), ok),
		});
		assert.equal(await ensurePackages({ missing: [], ...step(true) }), null);
		assert.deepEqual(asked, [], "nothing missing: no prompt");
		assert.match((await ensurePackages({ missing: ["express", "cors"], ...step(false) })) ?? "", /express, cors/);
		assert.deepEqual(asked, [["express", "cors"]]);
		assert.deepEqual(installed, [], "no means no install");
		assert.equal(await ensurePackages({ missing: ["express"], ...step(true) }), null);
		assert.deepEqual(installed, [["express"]]);
		assert.match((await ensurePackages({ missing: ["express"], ...step(true, false) })) ?? "", /didn't work/);
	});
});

// ---------- running ----------

const registry = new SiteRegistry();
after(async () => {
	await registry.stopAll();
});

async function runNote(note: string, index: number, key: string, askInstall?: BlockContext["askInstall"]) {
	const blocks = siteBlocks(note);
	const b = blocks[index];
	const session = new RunSession(`${key}|${index}`, 200_000);
	const ctx: BlockContext = {
		noteKey: key,
		registry,
		files: siteFiles(blocks).files,
		file: b.info.file,
		info: parseFenceInfo(b.info.file ? `${b.lang} file="${b.info.file}"` : b.lang),
		pageHtml: "",
		askInstall,
	};
	await startRun({ session, lang: languageForFence(b.lang)!, code: b.code, settings: { ...DEFAULT_SETTINGS, jsRuntime: "node", timeoutSeconds: 0 }, desktop: true, isBlock: true, block: ctx });
	await session.handle?.ready;
	return session;
}

const portOpen = (port: number) =>
	new Promise<boolean>((resolve) => {
		const s = net.connect(port, "127.0.0.1");
		s.once("connect", () => (s.destroy(), resolve(true)));
		s.once("error", () => resolve(false));
	});

const freePort = () =>
	new Promise<number>((resolve) => {
		const s = net.createServer();
		s.listen(0, "127.0.0.1", () => {
			const p = (s.address() as net.AddressInfo).port;
			s.close(() => resolve(p));
		});
	});

const text = (s: RunSession, kind: string) => s.buffer.chunks.filter((c) => c.kind === kind).map((c) => c.text).join("");

describe("Node servers", () => {
	it("an http server keeps running and its page shows; Send asks it again; Stop ends it", { timeout: 60_000 }, async () => {
		const port = await freePort();
		const note = [
			"```js",
			'const http = require("http");',
			'http.createServer((req, res) => { res.setHeader("Content-Type", "text/html"); res.end("<h1>Hello " + req.url + "</h1>"); })',
			`  .listen(${port}, () => console.log("listening on ${port}"));`,
			"```",
		].join("\n");
		const session = await runNote(note, 0, "node-http.md");
		assert.equal(session.status, "running", session.buffer.toString());
		assert.match(session.html ?? "", /<h1>Hello \/<\/h1>/);
		assert.equal(session.page?.port, port, "a free port is kept");
		assert.match(text(session, "out"), new RegExp(`listening on ${port}`));
		await session.page!.send({ method: "GET", path: "about", query: "x=1", fields: "", cookies: "" });
		assert.match(session.html ?? "", /Hello \/about\?x=1/);
		session.stop();
		await new Promise((r) => setTimeout(r, 1500));
		assert.equal(session.status, "stopped");
		assert.equal(await portOpen(port), false, "the server is gone");
	});

	it("a port that's taken is swapped for a free one, and the output says so", { timeout: 60_000 }, async () => {
		const taken = net.createServer();
		await new Promise<void>((r) => taken.listen(0, "127.0.0.1", () => r()));
		const port = (taken.address() as net.AddressInfo).port;
		try {
			const note = `\`\`\`js\nrequire("http").createServer((q, s) => s.end("plain text")).listen(${port});\n\`\`\``;
			const session = await runNote(note, 0, "node-taken.md");
			assert.notEqual(session.page?.port, port);
			assert.match(text(session, "info"), new RegExp(`Port ${port} is in use, so the server listens on ${session.page?.port}`));
			assert.match(text(session, "out"), /plain text/, "a text answer shows as output");
			await registry.stopAll(); // what unload and quit do
			assert.equal(session.page!.serverAlive(), false);
		} finally {
			taken.close();
		}
	});

	it("__dirname is the web root, so the note's public/ files are served", { timeout: 60_000 }, async () => {
		const port = await freePort();
		const note = [
			'```html file="public/index.html"',
			"<p>from the note's public folder</p>",
			"```",
			'```js file="server.js"',
			'const http = require("http"), fs = require("fs"), path = require("path");',
			"http.createServer((req, res) => {",
			'  res.setHeader("Content-Type", "text/html");',
			'  res.end(fs.readFileSync(path.join(__dirname, "public", "index.html")));',
			`}).listen(${port});`,
			"```",
		].join("\n");
		const session = await runNote(note, 1, "node-dirname.md");
		assert.match(session.html ?? "", /from the note's public folder/);
		session.stop();
		await session.handle?.done;
	});

	it("Stop ends the server's children too", { timeout: 60_000 }, async () => {
		const note = [
			"```js",
			'const { spawn } = require("child_process");',
			'const kid = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
			'require("http").createServer((q, s) => s.end("kid " + kid.pid)).listen(0);',
			"```",
		].join("\n");
		const session = await runNote(note, 0, "node-kids.md");
		const pid = Number(/kid (\d+)/.exec(text(session, "out"))?.[1]);
		assert.ok(pid > 0, session.buffer.toString());
		const alive = (p: number) => {
			try {
				process.kill(p, 0);
				return true;
			} catch {
				return false;
			}
		};
		assert.equal(alive(pid), true);
		session.stop();
		await session.handle?.done;
		await new Promise((r) => setTimeout(r, 1500));
		assert.equal(alive(pid), false, "the child is gone");
	});

	it("a missing package is named in one prompt; on no, nothing is installed and the block doesn't run", { timeout: 60_000 }, async () => {
		const asked: string[][] = [];
		const note = '```js\nconst x = require("brief-coder-no-such-package-for-tests");\nrequire("http").createServer(() => {}).listen(0);\n```';
		const session = await runNote(note, 0, "node-missing.md", async (names) => (asked.push(names), false));
		assert.deepEqual(asked, [["brief-coder-no-such-package-for-tests"]]);
		assert.equal(session.status, "failed");
		assert.match(session.buffer.toString(), /Not run: .*brief-coder-no-such-package-for-tests/);
	});
});
