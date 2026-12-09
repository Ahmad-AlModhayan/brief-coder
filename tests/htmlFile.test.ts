import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { MAX_ASSET_BYTES, dirOf, initialMode, isHtmlFile, linkTarget, otherMode, vaultReader } from "../src/run/htmlFile";
import { inlineAssets } from "../src/run/site";

describe("HTML file views", () => {
	it("opens in the view the setting names, and only HTML files have a preview", () => {
		assert.equal(initialMode("preview", "html"), "preview");
		assert.equal(initialMode("preview", "HTM"), "preview");
		assert.equal(initialMode("source", "html"), "source");
		assert.equal(initialMode("preview", "css"), "source");
		assert.equal(initialMode("preview", "php"), "source");
		assert.equal(isHtmlFile("htm") && isHtmlFile("html") && !isHtmlFile("xhtml"), true);
	});

	it("the toggle switches between Preview and Source and back", () => {
		let mode = initialMode("preview", "html");
		mode = otherMode(mode);
		assert.equal(mode, "source");
		assert.equal(otherMode(mode), "preview");
	});
});

describe("links in an HTML file", () => {
	it("other vault HTML files open in the same view", () => {
		assert.deepEqual(linkTarget("site/index.html", "about.html"), { kind: "vault", path: "site/about.html" });
		assert.deepEqual(linkTarget("site/index.html", "../other/p.htm#top"), { kind: "vault", path: "other/p.htm" });
		assert.deepEqual(linkTarget("index.html", "/docs/a.html"), { kind: "vault", path: "docs/a.html" });
	});
	it("web addresses go out, anything else does nothing", () => {
		assert.deepEqual(linkTarget("a/b.html", "https://example.org/x"), { kind: "web", url: "https://example.org/x" });
		assert.equal(linkTarget("a/b.html", "notes.md"), null);
		assert.equal(linkTarget("a/b.html", "../../../x.html"), null);
		assert.equal(linkTarget("a/b.html", "mailto:me@example.org"), null);
	});
	it("knows the folder of a path", () => {
		assert.equal(dirOf("a/b/c.html"), "a/b");
		assert.equal(dirOf("c.html"), "");
	});
});

describe("relative files of an HTML file", () => {
	const vault = new Map<string, string>([
		["site/css/main.css", "body { background: url(../img/bg.png) }"],
		["site/js/app.js", "console.log('hi')"],
		["site/img/bg.png", "BG"],
		["site/img/logo.png", "LOGO"],
		["secret/key.js", "TOP SECRET"],
	]);
	const reader = vaultReader(
		async (p) => vault.get(p) ?? null,
		async (p) => (vault.has(p) ? new TextEncoder().encode(vault.get(p)).buffer : null),
		(data) => Buffer.from(data).toString("base64"),
	);

	it("CSS, scripts and images load from the file's folder", async () => {
		const html = '<link rel="stylesheet" href="css/main.css"><script src="js/app.js"></script><img src="img/logo.png">';
		const { html: out, used } = await inlineAssets(html, dirOf("site/index.html"), reader);
		assert.match(out, /<style>body \{ background: url\(data:image\/png;base64,Qkc=\) \}<\/style>/);
		assert.match(out, /<script>console\.log\('hi'\)<\/script>/);
		assert.match(out, /<img src="data:image\/png;base64,TE9HTw==">/);
		assert.deepEqual(used.sort(), ["site/css/main.css", "site/img/bg.png", "site/img/logo.png", "site/js/app.js"]);
	});

	it("a file outside the vault folder tree the page names with .. stays unread, and a missing file stays a link", async () => {
		const html = '<script src="../../../etc/x.js"></script><script src="missing.js"></script>';
		const { html: out, used } = await inlineAssets(html, "site", reader);
		assert.equal(out, html);
		assert.deepEqual(used, []);
	});

	it("an image over the size cap stays out of the page, and is reported", async () => {
		const skipped: string[] = [];
		const big = vaultReader(
			async () => null,
			async (p) => (p === "huge.png" ? new ArrayBuffer(MAX_ASSET_BYTES + 1) : null),
			() => "x",
			(p) => skipped.push(p),
		);
		const { html: out } = await inlineAssets('<img src="huge.png"><img src="none.png">', "", big);
		assert.equal(out, '<img src="huge.png"><img src="none.png">');
		assert.deepEqual(skipped, ["huge.png"]);
	});

	it("a sibling folder is reachable the way the page wrote it (the vault is the root)", async () => {
		const { html: out } = await inlineAssets('<script src="../secret/key.js"></script>', "site", reader);
		assert.match(out, /TOP SECRET/);
	});
});
