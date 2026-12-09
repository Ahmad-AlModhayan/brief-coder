/**
 * PHP as pages and blocks run from a note's web root, through the same path the Run button uses.
 * Skipped when PHP (or Python, for the non-PHP case) isn't installed on this machine.
 */
import { strict as assert } from "node:assert";
import * as fs from "node:fs";
import * as net from "node:net";
import { after, describe, it } from "node:test";
import { languageById } from "../src/languages";
import { cookieHeader, formBody, looksLikeHtml, storeCookies, takeErrors } from "../src/run/php";
import { detect } from "../src/run/process";
import { BlockContext, startRun } from "../src/run/runner";
import { RunSession } from "../src/run/session";
import { siteBlocks, siteFiles } from "../src/run/site";
import { SiteRegistry } from "../src/run/webroot";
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
