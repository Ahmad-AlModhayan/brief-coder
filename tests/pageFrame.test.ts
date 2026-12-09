/**
 * The page frame's script, run in a real browser engine (Edge or Chrome headless, when this machine has
 * one; skipped otherwise). The page is loaded on its own, so `parent` is the page itself and the messages it
 * would send to the output panel arrive at its own window: the test page records them in `document.title`.
 */
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { FRAME_MESSAGE, frameHeight, htmlBridgeScript, previewDocument } from "../src/run/inapp";
import { pageWithScript } from "../src/run/site";

const BROWSERS = [
	"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/usr/bin/google-chrome",
	"/usr/bin/chromium",
	"/usr/bin/chromium-browser",
];
const browser = BROWSERS.find((b) => fs.existsSync(b));

/** The page after its scripts ran. */
function dom(html: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coder-frame-"));
	try {
		const file = path.join(dir, "page.html");
		fs.writeFileSync(file, html);
		return execFileSync(browser!, ["--headless=new", "--disable-gpu", "--no-sandbox", `--user-data-dir=${path.join(dir, "profile")}`, "--virtual-time-budget=3000", "--dump-dom", `file:///${file.replace(/\\/g, "/")}`], {
			encoding: "utf8",
			timeout: 60_000,
		});
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

/** A recorded message in the dumped page: JSON whose quotes may be written as `&quot;`. */
const msg = (json: string): RegExp => new RegExp(json.replace(/"/g, '(?:&quot;|")'));
/** Only the recorded messages, not the page's own script text. */
const logOf = (out: string): string => /<pre id="log">([\s\S]*?)<\/pre>/.exec(out)?.[1] ?? "";
const RECORD = `<script>window.addEventListener("message", function (e) { if (e.data && e.data.__coder) { var l = document.getElementById("log"); l.textContent += JSON.stringify(e.data) + "\\n"; } });</script>`;
const PAGE = `<ul id="list"><li>one</li></ul><pre id="log"></pre>`;

describe("bridge script", () => {
	it("is one script with no stray closing tag", () => {
		const doc = previewDocument("<p>x</p>", "tok", { replay: true, answers: ["a</script>b"], navigate: true, base: "http://127.0.0.1:1/" });
		assert.equal(doc.match(/<\/script>/g)?.length, 1 + 0, "only the bridge's own closing tag");
		assert.match(doc, /<base href="http:\/\/127\.0\.0\.1:1\/">/);
	});
	it("without navigation, links and forms are left alone", () => {
		assert.ok(!htmlBridgeScript("t").includes('"submit"'));
		assert.ok(htmlBridgeScript("t", { navigate: true }).includes('"submit"'));
	});
	it("without replay (HTML blocks, PHP pages, HTML files), alert, prompt and confirm are the frame's own", () => {
		const plain = htmlBridgeScript("t");
		for (const d of ["alert", "prompt", "confirm"]) assert.ok(!plain.includes(`window.${d}=`), d);
		assert.ok(htmlBridgeScript("t", { replay: true }).includes("window.prompt="));
	});
	it("messages have descriptive kinds and fields", () => {
		const js = htmlBridgeScript("t", { replay: true, navigate: true });
		for (const k of ["output", "height", "need-input", "navigate", "loaded"]) assert.ok(js.includes(`"${k}"`), k);
		assert.doesNotMatch(js, /\bk:"/, "no one-letter kinds");
	});
});

describe("height messages", () => {
	it("frameHeight reads what the bridge sends, and nothing else", () => {
		assert.equal(frameHeight({ __coder: "t", kind: FRAME_MESSAGE.height, height: 120.4 }, "t"), 120.4);
		assert.equal(frameHeight({ __coder: "t", kind: "h", h: 120 }, "t"), null, "the old shape");
		assert.equal(frameHeight({ __coder: "x", kind: FRAME_MESSAGE.height, height: 1 }, "t"), null, "another token");
		assert.equal(frameHeight({ __coder: "t", kind: FRAME_MESSAGE.output, height: 1 }, "t"), null);
		assert.equal(frameHeight(null, "t"), null);
	});
	it("a height message of the real bridge is understood (the notebook view's reader)", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		// The bridge measures in an animation frame. Headless Chrome on Linux may run none under a virtual time
		// budget (Obsidian always does), so the test page runs them as timeouts: this checks the message, not the timing.
		const RAF = `<script>window.requestAnimationFrame = function (f) { return setTimeout(function () { f(Date.now()); }, 0); };</script>`;
		const out = dom(previewDocument(RAF + RECORD + PAGE, "tok"));
		const line = logOf(out).split("\n").map((l) => l.replace(/&quot;/g, '"')).find((l) => l.includes('"height"'));
		assert.ok(line, "the page sent its height");
		const h = frameHeight(JSON.parse(line), "tok");
		assert.ok(h !== null && h > 0, String(h));
	});
});

describe("DOM JavaScript in the page frame", () => {
	it("a script edits the page's list, and the page shows the result (the C4 case)", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		const code = `const ul = document.getElementById("list");
for (const n of ["two", "three"]) { const li = document.createElement("li"); li.textContent = n; ul.appendChild(li); }
console.log("items:", ul.children.length);`;
		const out = dom(previewDocument(RECORD + pageWithScript(`<body>${PAGE}</body>`, code), "tok"));
		assert.match(out, /<li>one<\/li><li>two<\/li><li>three<\/li>/);
		assert.match(out, /items:/);
		assert.match(out, msg('"kind":"output"'), "console output is sent to the panel");
		assert.match(out, msg('"kind":"loaded"'), "the panel is told when the page has loaded");
	});

	it("an uncaught error reaches the output", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		const out = dom(previewDocument(RECORD + pageWithScript(`<body>${PAGE}</body>`, "document.getElementById('nope').click();"), "tok"));
		assert.match(out, /Cannot read properties of null/);
	});

	it("alert goes to the output, not to a dialog", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		const out = dom(previewDocument(RECORD + pageWithScript(`<body>${PAGE}</body>`, "alert('hello'); document.getElementById('list').dataset.after = 'yes';"), "tok", { replay: true }));
		assert.match(out, /\[alert\] hello/);
		assert.match(out, /data-after="yes"/, "the script went on after alert");
	});

	it("prompt while the page loads waits for a typed answer, then the page runs again with it", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		const code = `const name = prompt("Name?");
document.getElementById("list").dataset.name = name;
const ok = confirm("Sure?");
document.getElementById("list").dataset.ok = String(ok);`;
		const page = RECORD + pageWithScript(`<body>${PAGE}</body>`, code);
		const first = dom(previewDocument(page, "tok", { replay: true }));
		assert.match(first, msg('"kind":"need-input","dialog":"prompt","message":"Name\\?"'));
		assert.doesNotMatch(first, /data-name/, "the script stopped at the prompt");
		const second = dom(previewDocument(page, "tok", { replay: true, answers: ["Ali"] }));
		assert.match(second, /data-name="Ali"/);
		assert.match(second, msg('"dialog":"confirm"'), "now it waits at the confirm");
		const third = dom(previewDocument(page, "tok", { replay: true, answers: ["Ali", "yes"] }));
		assert.match(third, /data-ok="true"/);
		assert.match(third, /\[prompt\] Name\? → Ali/);
	});

	it("a page that catches the waiting error prints nothing after it", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		const code = `try { prompt("Name?"); } catch (e) {}
console.log("after-catch");`;
		const out = dom(previewDocument(RECORD + pageWithScript(`<body>${PAGE}</body>`, code), "tok", { replay: true }));
		assert.match(logOf(out), msg('"kind":"need-input"'));
		assert.doesNotMatch(logOf(out), /after-catch/);
	});

	it("after the page has loaded, prompt is the frame's own dialog: no replay, so a click isn't lost", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		const code = `window.addEventListener("load", function () { setTimeout(function () {
  var l = document.getElementById("list");
  try { l.dataset.later = prompt("Later?"); } catch (e) { l.dataset.later = "threw"; }
}, 0); });`;
		// A headless browser would block on a real dialog: this stand-in, set before the bridge, plays the frame's own prompt.
		const native = `<script>window.prompt = function (m) { return "native " + m; };</script>`;
		const out = dom(native + previewDocument(RECORD + pageWithScript(`<body>${PAGE}</body>`, code), "tok", { replay: true }));
		assert.match(out, /data-later="native Later\?"/);
		assert.doesNotMatch(logOf(out), msg('"kind":"need-input"'));
	});

	it("links and forms report where they go instead of navigating", { timeout: 90_000 }, (t) => {
		if (!browser) return t.skip("no Edge or Chrome here");
		const body = `<a id="a" href="next.php?x=1">go</a><form id="f" method="post" action="save.php"><input name="n" value="Ali"><button id="b" name="act" value="save">save</button></form><pre id="log"></pre>`;
		const code = `document.getElementById("a").click(); document.getElementById("b").click();`;
		const out = dom(previewDocument(RECORD + pageWithScript(`<body>${body}</body>`, code), "tok", { navigate: true, base: "http://127.0.0.1:9/dir/" }));
		assert.match(out, /next\.php\?x=1/);
		assert.match(out, /http:\/\/127\.0\.0\.1:9\/dir\/next\.php\?x=1/);
		assert.match(out, msg('"kind":"navigate"'));
		assert.match(out, msg('"fields":"n=Ali&amp;act=save"'));
		assert.match(out, /POST/);
	});
});
