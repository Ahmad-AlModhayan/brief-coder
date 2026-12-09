import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { Asset, fileReader, inlineAssets, inlineServerStyles, isPhpPage, locateBlock, mimeFor, pageWithScript, pickPage, resolveRelative, runsInPage, siteBlocks, siteFiles, usesDom, usesWebRoot } from "../src/run/site";
import { findFencedBlocks, parseFenceInfo, safeWebPath } from "../src/util/fence";

describe("file= in fences", () => {
	it("is read from the info string, quoted or not", () => {
		assert.equal(parseFenceInfo('php file="save.php"').file, "save.php");
		assert.equal(parseFenceInfo("php file=css/store.css").file, "css/store.css");
		assert.equal(parseFenceInfo("{php file='a b/c.php' norun}").file, "a b/c.php");
		assert.equal(parseFenceInfo('php title="file=x.php"').file, undefined);
		assert.equal(parseFenceInfo("python").file, undefined);
	});

	it("page and worker options", () => {
		assert.deepEqual([parseFenceInfo("js page").mode, parseFenceInfo("js page").page], ["page", undefined]);
		assert.deepEqual([parseFenceInfo('js page="index.html"').mode, parseFenceInfo('js page="index.html"').page], ["page", "index.html"]);
		assert.equal(parseFenceInfo("js worker").mode, "worker");
		assert.equal(parseFenceInfo("js").mode, undefined);
	});

	it("refuses .., absolute and drive paths; allows nested folders", () => {
		for (const bad of ["../x.php", "a/../../x.php", "/etc/passwd", "C:\\x.php", "c:/x", "a/b/", "", "  ", "..", "a/..", "x\0.php", "a<b>.php", "dir /a.php"]) {
			assert.equal(safeWebPath(bad), null, bad);
		}
		assert.equal(safeWebPath("save.php"), "save.php");
		assert.equal(safeWebPath("public/css\\store.css"), "public/css/store.css");
		assert.equal(safeWebPath("./a//b.php"), "a/b.php");
		assert.equal(safeWebPath("ShoppingCart.class.php"), "ShoppingCart.class.php");
	});
});

const NOTE = [
	"# Store",
	"```html file=\"index.html\"",
	'<link rel="stylesheet" href="css/store.css"><ul id="l"></ul>',
	"```",
	"- step",
	"    ```php file=\"save.php\"",
	"    <?php echo 1;",
	"    ```",
	"> [!example] Styles",
	"> ```css file=\"css/store.css\"",
	"> ul { color: red }",
	"> ```",
	"```js",
	"document.getElementById('l')",
	"```",
	'```php file="../evil.php"',
	"x",
	"```",
].join("\n");

describe("collecting a note's files", () => {
	it("finds marked blocks in lists and callouts, nested folders included", () => {
		const { files, refused } = siteFiles(siteBlocks(NOTE));
		assert.deepEqual(files.map((f) => [f.path, f.lang, f.code]), [
			["index.html", "html", '<link rel="stylesheet" href="css/store.css"><ul id="l"></ul>'],
			["save.php", "php", "<?php echo 1;"],
			["css/store.css", "css", "ul { color: red }"],
		]);
		assert.deepEqual(refused, ["../evil.php"]);
	});

	it("keeps callouts out of the normal scan (bars) but not out of the web files", () => {
		assert.equal(findFencedBlocks(NOTE.split("\n")).length, 4);
		assert.equal(findFencedBlocks(NOTE.split("\n"), true).length, 5);
	});

	it("a later block with the same path replaces the earlier one", () => {
		const { files } = siteFiles(siteBlocks('```php file="a.php"\n1\n```\n```php file="A.php"\n2\n```'));
		assert.deepEqual(files.map((f) => f.code), ["2"]);
	});

	it("ignores unclosed blocks and blocks without file=", () => {
		assert.deepEqual(siteFiles(siteBlocks('```php\n1\n```\n```php file="b.php"\n2')).files, []);
	});

	it("finds which block a Run click belongs to", () => {
		const blocks = siteBlocks("```js\nx\n```\n```js\nx\n```\n```py\ny\n```");
		assert.equal(locateBlock(blocks, { fence: "js", code: "x", key: "n|js|abc|1" }), 1);
		assert.equal(locateBlock(blocks, { fence: "js", code: "x", key: "n|js|abc|dom" }), 0);
		assert.equal(locateBlock(blocks, { fence: "py", code: "y" }), 2);
		assert.equal(locateBlock(blocks, { fence: "py", code: "nope" }), -1);
	});
});

describe("which page a script works on", () => {
	const blocks = siteBlocks('```html\n<p>first</p>\n```\n```html file="shop.html"\n<p>shop</p>\n```\n```js\n1\n```\n```html title="Later"\n<p>later</p>\n```');
	it("the block page= names", () => {
		assert.equal(pickPage(blocks, 2, "shop.html")?.code, "<p>shop</p>");
		assert.equal(pickPage(blocks, 2, "Later")?.code, "<p>later</p>");
	});
	it("else the nearest HTML block above", () => {
		assert.equal(pickPage(blocks, 2)?.code, "<p>shop</p>");
		assert.equal(pickPage(blocks, 1)?.code, "<p>first</p>");
	});
	it("else a blank page", () => {
		assert.equal(pickPage(blocks, 0), undefined);
		assert.equal(pickPage(blocks, 2, "missing.html")?.code, "<p>shop</p>");
	});
	it("puts the script at the end of the body", () => {
		assert.match(pageWithScript("<body><p>x</p></body>", "a()"), /<p>x<\/p><script>\na\(\)\n<\/script><\/body>$/);
		assert.match(pageWithScript("<p>x</p>", "a()"), /<p>x<\/p><script>/);
		assert.ok(!pageWithScript("", 'x = "</script>"').slice(8).includes("</script>\n</script>"));
	});
});

describe("DOM detection", () => {
	it("document, window, alert, prompt and confirm send JavaScript to a page", () => {
		for (const code of ["document.title", "window.onload = f", "alert(1)", "const n = prompt('x')", "if (confirm('?')) {}", "let el = document\n  .querySelector('a')"]) {
			assert.equal(usesDom(code), true, code);
		}
	});
	it("plain JavaScript stays in the worker", () => {
		for (const code of ["console.log(1)", "const xs = [1,2].map(x => x * 2)", "// document.title\nlet a = 1", 'console.log("window")', "obj.window = 1; o.alert()", "const documents = 1", "await fetch(u)"]) {
			assert.equal(usesDom(code), false, code);
		}
	});
	it("the fence option wins", () => {
		assert.equal(runsInPage(parseFenceInfo("js worker"), "document.title"), false);
		assert.equal(runsInPage(parseFenceInfo("js page"), "console.log(1)"), true);
		assert.equal(runsInPage(parseFenceInfo("js"), "alert(1)"), true);
		assert.equal(runsInPage(parseFenceInfo("js"), "1 + 1"), false);
	});
	it("PHP that reads typed input stays a command-line program", () => {
		assert.equal(isPhpPage("echo $_GET['q'];"), true);
		assert.equal(isPhpPage("$l = fgets(STDIN);"), false);
		assert.equal(isPhpPage("$n = readline('Name: ');"), false);
	});
	it("which runs take the note's other files in (the dialog before a run lists them)", () => {
		const php = { id: "php" };
		const py = { id: "python" };
		assert.equal(usesWebRoot(php, parseFenceInfo("php"), "echo 1;"), true);
		assert.equal(usesWebRoot(php, parseFenceInfo("php"), "$x = fgets(STDIN);"), false);
		assert.equal(usesWebRoot({ id: "html", inApp: "html" }, parseFenceInfo("html"), "<p>"), true);
		assert.equal(usesWebRoot({ id: "javascript", inApp: "js" }, parseFenceInfo("js"), "document.title"), true);
		assert.equal(usesWebRoot({ id: "javascript", inApp: "js" }, parseFenceInfo("js"), "1 + 1"), false);
		assert.equal(usesWebRoot(py, parseFenceInfo('python file="main.py"'), "print(1)"), true);
		assert.equal(usesWebRoot(py, parseFenceInfo("python"), "print(1)"), false);
		// Blocks that run from the web root since PDO and Node servers (#35, #36): the dialog must list the other files they can load.
		assert.equal(usesWebRoot(php, parseFenceInfo("php"), '$x = fgets(STDIN); $db = new PDO("mysql:host=localhost");'), true);
		assert.equal(usesWebRoot({ id: "javascript", inApp: "js" }, parseFenceInfo("js"), 'require("http").createServer(h).listen(3000)'), true);
		assert.equal(usesWebRoot({ id: "javascript", inApp: "js" }, parseFenceInfo("js"), 'const app = require("./app");'), true);
		assert.equal(usesWebRoot({ id: "javascript", inApp: "js" }, parseFenceInfo("js"), 'import express from "express";'), true);
	});
	it("PHP that reads its command-line arguments stays a command-line program", () => {
		assert.equal(isPhpPage("echo $argv[1];"), false);
		assert.equal(isPhpPage("echo count($argv);"), false);
		assert.equal(isPhpPage("$x = $argc;"), false);
		assert.equal(isPhpPage("$argvalue = 1; echo $argvalue;"), true);
		assert.equal(isPhpPage("echo $_SERVER['argv'][1];"), false);
		assert.equal(isPhpPage('echo $_SERVER["argv"][1];'), false);
		assert.equal(isPhpPage("echo $GLOBALS['argv'][1];"), false);
		assert.equal(isPhpPage("$o = getopt('a:b');"), false);
		assert.equal(isPhpPage("$o = getopt ('a:b');"), false);
		assert.equal(isPhpPage("echo $_SERVER['REQUEST_URI']; mygetopt_x();"), true);
	});
});

describe("relative files", () => {
	it("resolves against the page's folder, and stays inside the root", () => {
		assert.equal(resolveRelative("notes/site", "css/a.css"), "notes/site/css/a.css");
		assert.equal(resolveRelative("notes/site", "../shared/a.js"), "notes/shared/a.js");
		assert.equal(resolveRelative("notes/site", "/top.png"), "top.png");
		assert.equal(resolveRelative("notes", "img/p.png?v=2#x"), "notes/img/p.png");
		assert.equal(resolveRelative("a", "../../escape.css"), null);
		assert.equal(resolveRelative("", "../x"), null);
		for (const u of ["https://x.org/a.css", "data:text/css,a", "//cdn/x.js", "mailto:a@b.c", ""]) assert.equal(resolveRelative("a", u), null, u);
	});

	const files = new Map<string, Asset>([
		["site/css/store.css", { text: "ul { background: url(../img/bg.png) }</style>" }],
		["site/js/app.js", { text: "console.log('app')" }],
		["site/img/bg.png", { data: "QUJD", mime: "image/png" }],
		["site/img/logo.png", { data: "REVG", mime: "image/png" }],
	]);
	const read = async (p: string) => files.get(p) ?? null;

	it("inlines stylesheets (with their images), scripts and images", async () => {
		const html = '<link rel="stylesheet" href="css/store.css"><script src="js/app.js"></script><img src="img/logo.png" alt="x"><img src="https://x.org/y.png"><link rel="stylesheet" href="missing.css">';
		const { html: out, used } = await inlineAssets(html, "site", read);
		assert.match(out, /<style>ul \{ background: url\(data:image\/png;base64,QUJD\) \}<\\\/style><\/style>/);
		assert.match(out, /<script>console\.log\('app'\)<\/script>/);
		assert.match(out, /<img src="data:image\/png;base64,REVG" alt="x">/);
		assert.match(out, /<img src="https:\/\/x\.org\/y\.png">/);
		assert.match(out, /<link rel="stylesheet" href="missing\.css">/);
		assert.deepEqual(used.sort(), ["site/css/store.css", "site/img/bg.png", "site/img/logo.png", "site/js/app.js"]);
	});

	it("replaces only the exact url(), href and src, not the same text elsewhere", async () => {
		const css = new Map<string, Asset>([
			["a.css", { text: '.bg.png-icon { background: url(bg.png) } .x::after { content: "bg.png" }' }],
			["bg.png", { data: "QUJD", mime: "image/png" }],
		]);
		const { html: out } = await inlineAssets('<link rel="stylesheet" href="a.css"><img alt="bg.png" src="bg.png"><p>bg.png</p>', "", async (p) => css.get(p) ?? null);
		assert.match(out, /\.bg\.png-icon \{ background: url\(data:image\/png;base64,QUJD\) \}/);
		assert.match(out, /content: "bg\.png"/);
		assert.match(out, /<img alt="bg\.png" src="data:image\/png;base64,QUJD">/);
		assert.match(out, /<p>bg\.png<\/p>/);
	});

	it("two identical tags are both inlined, and a stylesheet holding a tag's text doesn't confuse it", async () => {
		const css = new Map<string, Asset>([
			["a.css", { text: '/* <img src="i.png"> */ p { color: red }' }],
			["i.png", { data: "SQ==", mime: "image/png" }],
		]);
		const { html: out } = await inlineAssets('<link rel="stylesheet" href="a.css"><img src="i.png"><img src="i.png">', "", async (p) => css.get(p) ?? null);
		assert.equal(out.match(/data:image\/png;base64,SQ==/g)?.length, 2);
		assert.match(out, /\/\* <img src="i\.png"> \*\//);
	});

	it("never reads a path outside the root", async () => {
		const asked: string[] = [];
		await inlineAssets('<link rel="stylesheet" href="../../secret.css"><script src="file:///etc/passwd"></script>', "a", async (p) => (asked.push(p), null));
		assert.deepEqual(asked, []);
	});

	it("keeps the media of a stylesheet link", async () => {
		const css = new Map<string, Asset>([["p.css", { text: "p { color: red }" }]]);
		const { html: out } = await inlineAssets(`<link rel="stylesheet" href="p.css" media="print"><link rel=stylesheet media="(min-width: 600px)" href=p.css>`, "", async (p) => css.get(p) ?? null);
		assert.match(out, /<style media="print">p \{ color: red \}<\/style>/);
		assert.match(out, /<style media="\(min-width: 600px\)">p \{ color: red \}<\/style>/);
	});

	it("finds a file by one rule everywhere: the case of the path doesn't matter", async () => {
		const read = fileReader([{ path: "CSS/Store.css", code: "a{}" }]);
		assert.deepEqual(await read("css/store.css"), { text: "a{}" });
		assert.deepEqual(await read("CSS/Store.css"), { text: "a{}" });
		assert.equal(await read("css/other.css"), null);
	});

	it("knows image types", () => {
		assert.equal(mimeFor("a/b.PNG"), "image/png");
		assert.equal(mimeFor("a.bin"), "application/octet-stream");
	});
});

describe("inlineServerStyles", () => {
	// A page frame takes Obsidian's style rule, which refuses stylesheets from 127.0.0.1 but allows inline
	// styles, so a PHP or Node page's stylesheets are fetched from its server and put inside the page.
	const server = (files: Record<string, string>) => {
		const asked: string[] = [];
		const get = async (path: string) => (asked.push(path), files[path] ?? null);
		return { asked, get };
	};

	it("puts a linked stylesheet inside the page, keeping its media", async () => {
		const s = server({ "/sub/style.css": "h1 { color: red }" });
		const out = await inlineServerStyles('<link rel="stylesheet" href="style.css" media="screen"><h1>x</h1>', "/sub/page.php?q=1", s.get);
		assert.equal(out, '<style media="screen">h1 { color: red }</style><h1>x</h1>');
		assert.deepEqual(s.asked, ["/sub/style.css"]);
	});

	it("points a stylesheet's relative url() at the server, from the stylesheet's folder", async () => {
		const s = server({ "/css/site.css": 'a { background: url(img/a.png) } b { background: url("/root.png") } c { background: url(data:image/png;base64,AA) } d { background: url(https://x.test/a.png) }' });
		const out = await inlineServerStyles('<link href="/css/site.css" rel="stylesheet">', "/", s.get);
		assert.equal(out, '<style>a { background: url("/css/img/a.png") } b { background: url("/root.png") } c { background: url(data:image/png;base64,AA) } d { background: url(https://x.test/a.png) }</style>');
	});

	it("inlines @import, and leaves a stylesheet it can't get, or one on another site, as a link", async () => {
		const s = server({ "/main.css": '@import "base.css";\n@import url(theme/dark.css) screen;\nh1{}', "/base.css": "p{}", "/theme/dark.css": "body{}" });
		const html = '<link rel="stylesheet" href="main.css"><link rel="stylesheet" href="gone.css"><link rel="stylesheet" href="https://cdn.test/x.css"><link rel="icon" href="f.ico">';
		const out = await inlineServerStyles(html, "/index.php", s.get);
		assert.equal(out, '<style>p{}\n@media screen{body{}}\nh1{}</style><link rel="stylesheet" href="gone.css"><link rel="stylesheet" href="https://cdn.test/x.css"><link rel="icon" href="f.ico">');
	});

	it("keeps </style> in a stylesheet from ending the style element, and asks once for a stylesheet linked twice", async () => {
		const s = server({ "/a.css": "/* </style><script>x()</script> */" });
		const out = await inlineServerStyles('<link rel="stylesheet" href="a.css"><link rel="stylesheet" href="/a.css">', "/", s.get);
		assert.ok(!/<\/style><script>/i.test(out));
		assert.deepEqual(s.asked, ["/a.css"]);
	});
});
