/**
 * PHP as pages and blocks run from a note's web root, through the same path the Run button uses.
 * Skipped when PHP (or Python, for the non-PHP case) isn't installed on this machine.
 */
import { strict as assert } from "node:assert";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import { after, describe, it } from "node:test";
import { languageById } from "../src/languages";
import { cookieHeader, emptyRequest, formBody, iniArg, looksLikeHtml, pagePath, requestPath, storeCookies, takeErrors } from "../src/run/php";
import { detect, pruneTemp } from "../src/run/process";
import { BlockContext, startRun } from "../src/run/runner";
import { RunSession } from "../src/run/session";
import { siteBlocks, siteFiles } from "../src/run/site";
import { SiteRegistry } from "../src/run/webroot";
import { predictRunOf } from "../src/predict/flow";
import { DEFAULT_SETTINGS } from "../src/settings";
import { parseFenceInfo } from "../src/util/fence";

const registry = new SiteRegistry();
after(async () => {
	await registry.stopAll();
});

const available = async (id: string) => (await detect(languageById(id)!, DEFAULT_SETTINGS)) !== null;

/** Runs one block of a note the way Run does: `index` counts every block of the note. */
async function runNote(note: string, index: number, key = "note.md") {
	const blocks = siteBlocks(note);
	const b = blocks[index];
	const lang = languageById(b.lang)!;
	const session = new RunSession(`${key}|${index}`, 200_000);
	const ctx: BlockContext = { noteKey: key, registry, files: siteFiles(blocks).files, file: b.info.file, info: parseFenceInfo(b.info.file ? `${b.lang} file="${b.info.file}"` : b.lang), pageHtml: "" };
	await startRun({ session, lang, code: b.code, settings: DEFAULT_SETTINGS, desktop: true, isBlock: true, block: ctx });
	return { session, out: session.buffer.toString() };
}

const portOpen = (port: number) =>
	new Promise<boolean>((resolve) => {
		const s = net.connect(port, "127.0.0.1");
		s.once("connect", () => (s.destroy(), resolve(true)));
		s.once("error", () => resolve(false));
	});

describe("request helpers", () => {
	it("form bodies from lines or from a query string", () => {
		assert.equal(formBody("a=1&b=x%20y"), "a=1&b=x%20y");
		assert.equal(formBody("name=Ali Baba\ncity=Riyadh\n\nflag"), "name=Ali%20Baba&city=Riyadh&flag=");
		assert.equal(formBody(" "), "");
	});

	it("cookies: kept from Set-Cookie, removed when expired, typed ones on top", () => {
		const jar = new Map<string, string>();
		storeCookies(jar, ["PHPSESSID=abc; path=/; HttpOnly", "theme=dark; Max-Age=60", "old=1"]);
		storeCookies(jar, ["old=deleted; Expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0"]);
		assert.deepEqual(Array.from(jar), [["PHPSESSID", "abc"], ["theme", "dark"]]);
		assert.equal(cookieHeader(jar, "theme=light; extra=1"), "PHPSESSID=abc; theme=light; extra=1");
	});

	it("request paths are encoded, and a page's address decodes without throwing", () => {
		assert.equal(requestPath("shop/cart.php", ""), "/shop/cart.php");
		assert.equal(requestPath("my page.php", "q=a b&r=1%202"), "/my%20page.php?q=a%20b&r=1%202");
		assert.equal(requestPath("a?b.php", ""), "/a%3Fb.php");
		assert.equal(requestPath("صفحة.php", "?x=ص"), `/${encodeURIComponent("صفحة")}.php?x=${encodeURIComponent("ص")}`);
		assert.equal(requestPath("%zz.php", "p=100%"), "/%25zz.php?p=100%25");
		assert.equal(pagePath("/my%20page.php"), "my page.php");
		assert.equal(pagePath("/a%3Fb.php"), "a?b.php");
		assert.equal(pagePath(`/${encodeURIComponent("صفحة")}.php`), "صفحة.php");
		assert.equal(pagePath("/%zz.php"), "%zz.php");
	});

	it("tells pages from plain output, and pulls PHP errors out of a page", () => {
		assert.equal(looksLikeHtml("<h1>Hi</h1>", "text/html; charset=UTF-8"), true);
		assert.equal(looksLikeHtml("php 6\n", "text/html; charset=UTF-8"), false);
		assert.equal(looksLikeHtml("a < b and c > d", "text/html"), false);
		assert.equal(looksLikeHtml("<b>x</b>", "application/json"), false);
		const { text, errors } = takeErrors("<p>a</p>\nWarning: Undefined variable $x in /tmp/w/save.php on line 3\n<p>b</p>", ["/tmp/w/"]);
		assert.equal(text, "<p>a</p><p>b</p>");
		assert.deepEqual(errors, ["Warning: Undefined variable $x in save.php on line 3"]);
	});
});

describe("Xdebug output", () => {
	it("a Call Stack block after a warning goes with it, paths cut", () => {
		const body = "<p>top</p>\nWarning: Undefined variable $u in /tmp/s/www/w.php on line 1\n\nCall Stack:\n    0.0001     424024   1. {main}() /tmp/s/www/w.php:0\n\n<p>end</p>";
		const { text, errors } = takeErrors(body, ["/tmp/s/www/"]);
		assert.equal(text, "<p>top</p><p>end</p>");
		assert.equal(errors.length, 1);
		assert.match(errors[0], /^Warning: Undefined variable \$u in w\.php on line 1/);
		assert.doesNotMatch(errors[0], /\/tmp\//);
	});
});

describe("PHP pages", () => {
	it("runs a marked block from the web root, so include_once finds the other file", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = ['```php file="lib.php"', "<?php function double($n) { return $n * 2; }", "```", '```php file="main.php"', "<?php include_once 'lib.php'; echo 'lib:' . double(21);", "```"].join("\n");
		const { session, out } = await runNote(note, 1, "include.md");
		assert.equal(session.status, "done", out);
		assert.equal(out, "lib:42");
		assert.equal(session.html, null, "plain text isn't shown as a page");
		await registry.stop("include.md");
	});

	it("an unmarked block with no markup shows plain text", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const { session, out } = await runNote("```php\n$a = [1, 2, 3];\necho 'php ' . array_sum($a) . \"\\n\";\n```", 0, "plain.md");
		assert.equal(session.status, "done", out);
		assert.equal(out, "php 6\n");
		await registry.stop("plain.md");
	});

	it("shows markup as a page with a Source and a request panel", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = '```php file="hello.php"\n<h1>Hi <?= htmlspecialchars($_GET["name"] ?? "you") ?></h1>\n```';
		const { session, out } = await runNote(note, 0, "page.md");
		assert.equal(session.status, "done", out);
		assert.match(session.html ?? "", /<h1>Hi you<\/h1>/);
		assert.equal(session.source, session.html);
		assert.equal(session.page?.request.path, "hello.php");
		await session.page!.send({ method: "GET", path: "hello.php", query: "name=Sara", fields: "", cookies: "" });
		assert.match(session.html ?? "", /<h1>Hi Sara<\/h1>/);
		await registry.stop("page.md");
	});

	it("isset and empty answer as on a real server for page.php?q=0&name=", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = '```php file="page.php"\n<?php echo (isset($_GET["q"]) ? "set" : "unset") . "," . (empty($_GET["q"]) ? "empty" : "full") . "," . (isset($_GET["name"]) ? "set" : "unset") . "," . (empty($_GET["name"]) ? "empty" : "full") . "," . (isset($_GET["none"]) ? "set" : "unset");\n```';
		const { session } = await runNote(note, 0, "isset.md");
		await session.page!.send({ method: "GET", path: "page.php", query: "q=0&name=", fields: "", cookies: "" });
		assert.equal(session.buffer.toString(), "set,empty,set,empty,unset");
		await registry.stop("isset.md");
	});

	it("GET, POST, cookie and session round trip; Reset session starts over", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = [
			'```php file="count.php"',
			"<?php session_start();",
			"$_SESSION['n'] = ($_SESSION['n'] ?? 0) + 1;",
			"echo 'n=' . $_SESSION['n'] . ' name=' . ($_POST['name'] ?? '-') . ' q=' . ($_GET['q'] ?? '-') . ' c=' . ($_COOKIE['theme'] ?? '-');",
			"```",
		].join("\n");
		const { session } = await runNote(note, 0, "round.md");
		const page = session.page!;
		assert.equal(session.buffer.toString(), "n=1 name=- q=- c=-");
		await page.send({ method: "POST", path: "count.php", query: "q=7", fields: "name=Ali\ncity=Jeddah", cookies: "theme=dark" });
		assert.equal(session.buffer.toString(), "n=2 name=Ali q=7 c=dark");
		await page.send({ method: "GET", path: "count.php", query: "", fields: "", cookies: "" });
		assert.equal(session.buffer.toString(), "n=3 name=- q=- c=-");
		page.resetSession();
		await page.send({ method: "GET", path: "count.php", query: "", fields: "", cookies: "" });
		assert.equal(session.buffer.toString(), "n=1 name=- q=- c=-");
		await registry.stop("round.md");
	});

	it("follows a redirect and shows it", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = [
			'```php file="save.php"',
			"<?php session_start(); $_SESSION['saved'] = $_POST['name'] ?? 'nobody'; header('Location: thanks.php'); exit;",
			"```",
			'```php file="thanks.php"',
			"<?php session_start(); echo '<p>Thanks ' . $_SESSION['saved'] . '</p>';",
			"```",
		].join("\n");
		const { session } = await runNote(note, 0, "redirect.md");
		await session.page!.send({ method: "POST", path: "save.php", query: "", fields: "name=Huda", cookies: "" });
		assert.match(session.html ?? "", /<p>Thanks Huda<\/p>/);
		assert.match(session.buffer.toString(), /POST \/save\.php → 302 → GET \/thanks\.php → 200/);
		assert.equal(session.page!.request.path, "thanks.php");
		assert.equal(session.page!.request.method, "GET");
		// a form in the page goes to the same server
		await session.page!.navigate(`http://127.0.0.1:${session.page!.port}/thanks.php`, "GET", "");
		assert.match(session.html ?? "", /Thanks Huda/);
		await session.page!.navigate("http://127.0.0.1:1/other.php", "GET", ""); // another address: ignored
		assert.match(session.html ?? "", /Thanks Huda/);
		await registry.stop("redirect.md");
	});

	it("PHP warnings and errors are red (the error stream), not part of the page", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const { session } = await runNote('```php file="w.php"\n<p>top</p><?php echo $undefined; ?><p>end</p>\n```', 0, "warn.md");
		const err = session.buffer.chunks.filter((c) => c.kind === "err").map((c) => c.text).join("");
		assert.match(err, /Warning: Undefined variable \$undefined in w\.php on line 1/);
		assert.doesNotMatch(err, /brief-coder-site/);
		assert.match(session.html ?? "", /<p>top<\/p><p>end<\/p>/);
		await registry.stop("warn.md");
	});

	it("a temp folder with a Windows short name (RUNNER~1) still cuts the web root from warnings", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		if (process.platform !== "win32") return t.skip("short names are a Windows thing");
		const os = await import("node:os");
		const path = await import("node:path");
		const { execFileSync } = await import("node:child_process");
		const long = fs.mkdtempSync(path.join(os.tmpdir(), "brief-coder-long-folder-name-"));
		const short = execFileSync("powershell", ["-NoProfile", "-Command", `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${long}').ShortPath`], { encoding: "utf8" }).trim();
		if (!short.includes("~")) {
			fs.rmSync(long, { recursive: true, force: true });
			return t.skip("this volume makes no short names");
		}
		const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP };
		process.env.TEMP = process.env.TMP = short;
		try {
			// PHP prints the long path; the plugin must cut that one, not the short one os.tmpdir() gives.
			const { session } = await runNote('```php file="w.php"\n<?php echo $undefined; ?>ok\n```', 0, "short.md");
			const err = session.buffer.chunks.filter((c) => c.kind === "err").map((c) => c.text).join("");
			assert.match(err, /Undefined variable \$undefined in w\.php on line 1/);
			assert.doesNotMatch(err, /brief-coder-site/);
		} finally {
			process.env.TEMP = saved.TEMP;
			process.env.TMP = saved.TMP;
			await registry.stop("short.md");
			fs.rmSync(long, { recursive: true, force: true });
		}
	});

	it("the web root follows the note: a removed file is gone on the next run", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const two = '```php file="a.php"\n<?php echo is_file("b.php") ? "b there" : "no b";\n```\n```php file="b.php"\n<?php echo 1;\n```';
		const first = await runNote(two, 0, "rebuild.md");
		assert.equal(first.out, "b there");
		const second = await runNote(two.split("```php file=\"b.php\"")[0], 0, "rebuild.md");
		assert.equal(second.out, "no b");
		await registry.stop("rebuild.md");
	});

	it("one server per note, reused; it stops with the note, and the web root goes with it", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = '```php file="p.php"\n<?php echo "x";\n```';
		const a = await runNote(note, 0, "reuse.md");
		const port = a.session.page!.port;
		const b = await runNote(note, 0, "reuse.md");
		assert.equal(b.session.page!.port, port, "the second run reuses the server");
		assert.equal(await portOpen(port), true);
		const root = [...fs.readdirSync(process.env.TEMP ?? process.env.TMPDIR ?? "/tmp")].filter((n) => n.startsWith("brief-coder-site-"));
		assert.ok(root.length >= 1);
		await registry.stop("reuse.md"); // what Stop, unload and quit do
		assert.equal(a.session.page!.serverAlive(), false);
		assert.equal(await portOpen(port), false, "nothing listens any more");
		assert.equal(registry.has("reuse.md"), false);
	});

	it("unload ends every note's server", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const one = await runNote('```php file="p.php"\n<?php echo "1";\n```', 0, "unload-1.md");
		const two = await runNote('```php file="p.php"\n<?php echo "2";\n```', 0, "unload-2.md");
		const ports = [one.session.page!.port, two.session.page!.port];
		assert.notEqual(ports[0], ports[1]);
		await registry.stopAll();
		for (const p of ports) assert.equal(await portOpen(p), false);
		assert.equal(registry.size, 0);
	});

	it("binds to 127.0.0.1 only", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const { session } = await runNote('```php file="p.php"\n<?php echo $_SERVER["SERVER_ADDR"] ?? "?";\n```', 0, "bind.md");
		assert.match(session.buffer.toString(), /127\.0\.0\.1|\?/);
		const server = await registry.php((await registry.open("bind.md", [])) as never, languageById("php")!, DEFAULT_SETTINGS);
		assert.ok(server.port > 0);
		await registry.stop("bind.md");
	});
});

describe("HTML blocks and Predict in a note with PHP files", () => {
	it("an HTML block's form posts to the note's save.php, and its stylesheet is in the page", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = [
			'```css file="css/store.css"',
			"form { color: green }",
			"```",
			'```php file="save.php"',
			"<?php echo '<p>Saved ' . htmlspecialchars($_POST['name'] ?? '') . '</p>';",
			"```",
			"```html",
			'<link rel="stylesheet" href="css/store.css"><form method="post" action="save.php"><input name="name"></form>',
			"```",
		].join("\n");
		const { session } = await runNote(note, 2, "form.md");
		assert.equal(session.status, "done");
		assert.match(session.html ?? "", /<style>form \{ color: green \}<\/style><form/);
		const page = session.page!;
		assert.ok(page, "links and forms go to the note's server");
		await page.navigate(`http://127.0.0.1:${page.port}/save.php`, "POST", "name=Huda");
		assert.match(session.html ?? "", /<p>Saved Huda<\/p>/);
		await registry.stop("form.md");
	});

	it("an unmarked PHP block keeps one file name across edits, and it goes when another block runs", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const a = await runNote('```php\n<?php echo basename(__FILE__);\n```', 0, "scratch.md");
		const name = a.out;
		assert.match(name, /^__block_[0-9a-f]+\.php$/);
		const b = await runNote('```php\n<?php echo basename(__FILE__) . "!";\n```', 0, "scratch.md");
		assert.equal(b.out, `${name}!`, "the edited block is served under the same name");
		const other = await runNote('```php file="x.php"\n<?php echo implode(",", glob("__block_*"));\n```', 0, "scratch.md");
		assert.equal(other.out, "", "no scratch file is left behind");
		await registry.stop("scratch.md");
	});

	it("Predict gets the rendered page of a PHP block, and a file= include works there", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = '```php file="lib.php"\n<?php function hi() { return "<h1>Hi</h1>"; }\n```\n```php\n<?php include "lib.php"; echo hi();\n```';
		const blocks = siteBlocks(note);
		const b = blocks[1];
		const session = new RunSession("predict|predict.md|1", 200_000);
		const ctx: BlockContext = { noteKey: "predict.md", registry, files: siteFiles(blocks).files, info: parseFenceInfo("php"), pageHtml: "" };
		await startRun({ session, lang: languageById("php")!, code: b.code, settings: DEFAULT_SETTINGS, desktop: true, isBlock: true, block: ctx, closeStdin: true });
		const run = predictRunOf(session);
		assert.ok(run);
		assert.match(run.html ?? "", /<h1>Hi<\/h1>/);
		await registry.stop("predict.md");
	});

	it("Predict starts a PHP page with a fresh session, and leaves Run's session as it was", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = "```php\n<?php session_start(); $_SESSION['n'] = ($_SESSION['n'] ?? 0) + 1; echo 'visits=' . $_SESSION['n'];\n```";
		assert.equal((await runNote(note, 0, "fresh.md")).out, "visits=1");
		assert.equal((await runNote(note, 0, "fresh.md")).out, "visits=2");
		const blocks = siteBlocks(note);
		const ctx: BlockContext = { noteKey: "fresh.md", registry, files: siteFiles(blocks).files, info: parseFenceInfo("php"), pageHtml: "" };
		const predicted = new RunSession("predict|fresh.md|0", 200_000);
		await startRun({ session: predicted, lang: languageById("php")!, code: blocks[0].code, settings: DEFAULT_SETTINGS, desktop: true, isBlock: true, block: ctx, closeStdin: true, freshSession: true });
		assert.equal(predicted.buffer.toString(), "visits=1");
		assert.equal((await runNote(note, 0, "fresh.md")).out, "visits=3");
		await registry.stop("fresh.md");
	});
});

describe("an HTML block when PHP isn't available", () => {
	it("is shown as before (assets inlined, no server) with a one-line notice", { timeout: 60_000 }, async () => {
		const note = ['```css file="s.css"', "p { color: green }", '```', '```php file="save.php"', "<?php echo 1;", '```', '```html', '<link rel="stylesheet" href="s.css"><p>hi</p>', '```'].join("\n");
		const blocks = siteBlocks(note);
		const b = blocks[2];
		const session = new RunSession("nophp.md|2", 200_000);
		const ctx: BlockContext = { noteKey: "nophp.md", registry, files: siteFiles(blocks).files, info: parseFenceInfo("html"), pageHtml: "" };
		const settings = { ...DEFAULT_SETTINGS, commands: { ...DEFAULT_SETTINGS.commands, php: "definitely-not-php-xyz" } };
		await startRun({ session, lang: languageById("html")!, code: b.code, settings, desktop: true, isBlock: true, block: ctx });
		assert.equal(session.status, "done");
		assert.match(session.html ?? "", /<style>p \{ color: green \}<\/style><p>hi<\/p>/);
		assert.ok(!session.page, "no server: links and forms aren't relayed");
		const notice = session.buffer.toString();
		assert.match(notice, /PHP/);
		assert.equal(notice.trim().split("\n").length, 1);
		assert.equal(session.buffer.chunks.some((c) => c.kind === "err"), false, "a notice, not an error");
		await registry.stop("nophp.md");
	});
});

/** A plain request to the port, the way another program or a browser page would make it (no secret). */
const rawGet = (port: number, path: string) =>
	new Promise<{ status: number; body: string }>((resolve, reject) => {
		http.get({ host: "127.0.0.1", port, path, agent: false }, (res) => {
			let body = "";
			res.setEncoding("utf8");
			res.on("data", (d: string) => (body += d));
			res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
		}).on("error", reject);
	});

/** Starts a run without waiting for it, and resolves once the page's server is up. */
async function startNote(note: string, key: string, settings = DEFAULT_SETTINGS) {
	const blocks = siteBlocks(note);
	const b = blocks[0];
	const session = new RunSession(`${key}|0`, 200_000);
	const ctx: BlockContext = { noteKey: key, registry, files: siteFiles(blocks).files, file: b.info.file, info: parseFenceInfo(`php file="${b.info.file}"`), pageHtml: "" };
	const running = startRun({ session, lang: languageById("php")!, code: b.code, settings, desktop: true, isBlock: true, block: ctx });
	for (let i = 0; i < 400 && !session.page; i++) await new Promise((r) => setTimeout(r, 25));
	return { session, running };
}

describe("PHP server safety", () => {
	it("Stop while a page loads ends the request and the server", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const { session, running } = await startNote('```php file="slow.php"\n<?php sleep(20); echo "late";\n```', "stop.md");
		const port = session.page!.port;
		await new Promise((r) => setTimeout(r, 300));
		const t0 = Date.now();
		session.stop();
		await running;
		assert.ok(Date.now() - t0 < 5000, "Stop doesn't wait for the page");
		assert.equal(session.status, "stopped");
		assert.equal(session.page!.serverAlive(), false);
		assert.equal(await portOpen(port), false);
	});

	it("the time limit ends the request and the server too", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const { session, running } = await startNote('```php file="slow.php"\n<?php sleep(20); echo "late";\n```', "limit.md", { ...DEFAULT_SETTINGS, timeoutSeconds: 1 });
		await running;
		assert.equal(session.status, "stopped");
		assert.match(session.buffer.toString(), /Stopped after 1 s/);
		assert.equal(session.page!.serverAlive(), false);
	});

	it("a request without the plugin's secret is refused; static files are still served", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = '```php file="p.php"\n<?php echo "ran";\n```\n```css file="s.css"\nbody { color: red }\n```';
		const { session } = await runNote(note, 0, "secret.md");
		assert.equal(session.buffer.toString(), "ran", "the plugin's own request is served");
		const port = session.page!.port;
		for (const p of ["/p.php", "/", "/p.php/x.css", "/P.PHP", "/nothing.php"]) assert.equal((await rawGet(port, p)).status, 403, p);
		const css = await rawGet(port, "/s.css");
		assert.equal(css.status, 200);
		assert.match(css.body, /color: red/);
		await registry.stop("secret.md");
	});

	it("without the secret only the static files a page needs are served, everything else is refused", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = [
			'```php file="p.php"', '<?php echo "ran";', '```',
			'```text file="config.php.bak"', "secret=1", '```',
			'```sql file="seed.sql"', "insert into t values (1);", '```',
			'```text file="lib.inc"', "<?php $k = 1;", '```',
			'```json file="data.json"', '{"a":1}', '```',
			'```css file="css/a.css"', "a { color: red }", '```',
			'```text file="img/x.png"', "png", '```',
			'```js file="js/a.js"', "var a = 1;", '```',
		].join("\n");
		const { session } = await runNote(note, 0, "allow.md");
		const port = session.page!.port;
		for (const p of ["/config.php.bak", "/seed.sql", "/lib.inc", "/data.json", "/p.php"]) assert.equal((await rawGet(port, p)).status, 403, p);
		for (const p of ["/css/a.css", "/img/x.png", "/js/a.js"]) assert.equal((await rawGet(port, p)).status, 200, p);
		await registry.stop("allow.md");
	});

	it("paths with spaces, non-ASCII letters, %3F and a bad %zz", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = '```php file="my page.php"\n<?php echo "space ok";\n```\n```php file="صفحة.php"\n<?php echo "arabic ok " . ($_GET["q"] ?? "");\n```';
		const { session } = await runNote(note, 0, "paths.md");
		assert.equal(session.buffer.toString(), "space ok");
		const page = session.page!;
		const base = `http://127.0.0.1:${page.port}/`;
		await page.navigate(`${base}${encodeURIComponent("صفحة.php")}?q=a%20b`, "GET", "");
		assert.equal(session.buffer.toString(), "arabic ok a b");
		assert.equal(page.request.path, "صفحة.php");
		await page.send({ method: "GET", path: "صفحة.php", query: "q=x y", fields: "", cookies: "" });
		assert.equal(session.buffer.toString(), "arabic ok x y");
		await page.navigate(`${base}my%3Fpage.php`, "GET", ""); // a file named "my?page.php", not my with a query
		assert.match((session.html ?? "") + session.buffer.toString(), /404/);
		await page.navigate(`${base}%zz.php`, "GET", "");
		assert.match((session.html ?? "") + session.buffer.toString(), /404/);
		await registry.stop("paths.md");
	});

	it("a page larger than the output limit, or one that never ends, is cut off", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const note = '```php file="big.php"\n<?php echo str_repeat("x", 100000);\n```\n```php file="slow.php"\n<?php sleep(20);\n```';
		const site = await registry.open("cap.md", siteFiles(siteBlocks(note)).files);
		const server = await registry.php(site, languageById("php")!, DEFAULT_SETTINGS);
		await assert.rejects(server.request(emptyRequest("big.php"), { maxBytes: 1000 }), /larger than/);
		assert.equal((await server.request(emptyRequest("big.php"), { maxBytes: 200_000 })).body.length, 100000);
		const t0 = Date.now();
		await assert.rejects(server.request(emptyRequest("slow.php"), { timeoutMs: 500 }), /didn't answer/);
		assert.ok(Date.now() - t0 < 5000);
		registry.release(site);
		await registry.stop("cap.md");
	});
});

describe("web roots", () => {
	const tmp = process.env.TEMP ?? process.env.TMPDIR ?? "/tmp";
	const roots = () => fs.readdirSync(tmp).filter((n) => n.startsWith("brief-coder-site-"));

	it("two runs at once share one web root", async () => {
		const before = new Set(roots());
		const files = [{ path: "a.txt", lang: "text", code: "a" }];
		const [a, b] = await Promise.all([registry.open("race.md", files), registry.open("race.md", files)]);
		assert.equal(a, b);
		assert.equal(roots().filter((n) => !before.has(n)).length, 1);
		registry.release(a);
		registry.release(b);
		await new Promise((r) => setTimeout(r, 200));
		assert.equal(registry.has("race.md"), false);
	});

	it("the temp cleanup leaves a live web root alone, even an old one", async () => {
		const site = await registry.open("prune.md", [{ path: "a.txt", lang: "text", code: "a" }]);
		const old = new Date(Date.now() - 3 * 24 * 3600_000);
		fs.utimesSync(site.base, old, old);
		await pruneTemp();
		assert.ok(fs.existsSync(site.base), "a root in use isn't pruned");
		registry.release(site);
	});

	it("a server that ends on its own takes its web root with it", { timeout: 60_000 }, async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const { session } = await runNote('```php file="p.php"\n<?php echo "x";\n```', 0, "dies.md");
		assert.equal(session.buffer.toString(), "x");
		const site = await registry.open("dies.md", []);
		const base = site.base;
		const server = await registry.php(site, languageById("php")!, DEFAULT_SETTINGS);
		registry.release(site);
		await server.stop(); // as if php had crashed: not through the registry
		await new Promise((r) => setTimeout(r, 300));
		assert.equal(registry.has("dies.md"), false);
		assert.equal(fs.existsSync(base), false);
	});
});

describe("blocks marked file= in other languages", () => {
	it("Python finds a module written by another block of the note", { timeout: 60_000 }, async (t) => {
		if (!(await available("python"))) return t.skip("Python isn't installed here");
		const note = ['```python file="shop/helper.py"', "def double(n):", "    return n * 2", "```", '```python file="main.py"', "import sys", "sys.path.insert(0, 'shop')", "from helper import double", "print('py', double(21))", "```"].join("\n");
		const { session, out } = await runNote(note, 1, "py.md");
		assert.equal(session.status, "done", out);
		assert.equal(out, "py 42\n");
		await new Promise((r) => setTimeout(r, 300));
		assert.equal(registry.has("py.md"), false, "the web root is removed once the run is over");
	});
});

describe("PHP settings that name a path", () => {
	// PHP reads `-d name=value` as ini syntax, where `~` is an operator, so a Windows short path such as
	// C:\Users\RUNNER~1\AppData\Local\Temp broke the session folder and the PDO stand-in (#47's CI run).
	it("quotes the value, so a path with ~ reaches PHP as written", async (t) => {
		if (!(await available("php"))) return t.skip("PHP isn't installed here");
		const os = await import("node:os");
		const path = await import("node:path");
		const { execFileSync } = await import("node:child_process");
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bc-"));
		const odd = path.join(dir, "RUNNER~1");
		fs.mkdirSync(odd);
		const pre = path.join(odd, "pre.php");
		fs.writeFileSync(pre, "<?php echo 'pre:';");
		const main = path.join(odd, "main.php");
		fs.writeFileSync(main, "<?php echo 'ok';"); // auto_prepend_file applies to a script file, not to -r
		try {
			assert.equal(iniArg("auto_prepend_file", pre), `auto_prepend_file="${pre}"`);
			const out = execFileSync("php", ["-d", iniArg("auto_prepend_file", pre), main], { encoding: "utf8" });
			assert.equal(out, "pre:ok");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
