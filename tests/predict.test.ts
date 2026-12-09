import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { comparableText, compareOutput, diffLines } from "../src/predict/compare";
import { PredictWalk, dropScore, moveScore, readScoreStore, scoreOf, scorePercent } from "../src/predict/walk";

describe("diffLines", () => {
	it("marks equal text as all matching", () => {
		const d = diffLines("1\n2\n3", "1\n2\n3", false);
		assert.equal(d.match, true);
		assert.deepEqual(d.rows.map((r) => r.mark), ["ok", "ok", "ok"]);
	});
	it("shows a missing line (expected, not printed) and an extra one (printed, not expected)", () => {
		const d = diffLines("1\n2\n3", "1\n3\n4", false);
		assert.equal(d.match, false);
		assert.deepEqual(d.rows.map((r) => [r.mark, r.text]), [
			["ok", "1"],
			["missing", "2"],
			["ok", "3"],
			["extra", "4"],
		]);
	});
	it("counts a wrong line as one missing and one extra", () => {
		const d = diffLines("hello", "hullo", false);
		assert.deepEqual(d.rows.map((r) => r.mark), ["missing", "extra"]);
	});
	it("strict mode sees whitespace differences, tolerant mode does not", () => {
		assert.equal(diffLines("a  b", "a b", false).match, false);
		const d = diffLines("a  b\n\nc", " a b \nc", true);
		assert.equal(d.match, true);
		// Rows show the program's own text, not the normalised one.
		assert.equal(d.rows[0].text, " a b ");
	});
	it("empty expected against empty output matches; against output it does not", () => {
		assert.equal(diffLines("", "", false).match, true);
		assert.equal(diffLines("", "x", false).match, false);
	});
	it("handles a long output quickly", () => {
		const big = Array.from({ length: 3000 }, (_, i) => String(i)).join("\n");
		const t0 = Date.now();
		assert.equal(diffLines(big, big + "\nx", false).match, false);
		assert.ok(Date.now() - t0 < 1000);
	});
});

describe("comparableText", () => {
	const page = "<html><head><style>p{color:red}</style><title>T</title></head><body><h1>Hi &amp; bye</h1><script>x()</script><p>One</p>\n<p>Two</p></body></html>";
	const text = (html: string) => comparableText({ text: "", html }, "text");
	it("uses the program's printed text when there is no page", () => {
		assert.equal(comparableText({ text: "3\n", html: null }, "text"), "3\n");
	});
	it("uses the page's visible text for HTML, without tags, styles, scripts or the title", () => {
		assert.equal(text(page), "Hi & bye\nOne\nTwo");
	});
	it("drops the title, head, script and style content", () => {
		assert.equal(text("<html><head><title>Page title</title><meta charset=utf-8><style>a{}</style></head><body><p>Body</p></body></html>"), "Body");
		assert.equal(text("<title>Only a title</title><p>Body</p><script>var x = 1;</script>"), "Body");
	});
	it("keeps one line per table row and separates cells with a single space", () => {
		assert.equal(text("<table><tr><th>Name</th><th>Qty</th></tr><tr><td>Tea</td><td>2</td></tr></table>"), "Name Qty\nTea 2");
		// A pretty-printed table reads the same as a compact one.
		const pretty = "<table>\n  <thead>\n    <tr>\n      <th>Name</th>\n      <th>Qty</th>\n    </tr>\n  </thead>\n  <tbody>\n    <tr>\n      <td>Tea</td>\n      <td>2</td>\n    </tr>\n  </tbody>\n</table>";
		assert.equal(text(pretty), "Name Qty\nTea 2");
	});
	it("breaks lines at dt, dd, hr, nav, main, aside and the table sections", () => {
		assert.equal(text("<dl><dt>Term</dt><dd>Meaning</dd></dl>"), "Term\nMeaning");
		assert.equal(text("a<hr>b"), "a\nb");
		assert.equal(text("<nav>Menu</nav><main>Main</main><aside>Side</aside>"), "Menu\nMain\nSide");
		assert.equal(text("<table><thead>H</thead><tbody>B</tbody><tfoot>F</tfoot></table>"), "H\nB\nF");
		assert.equal(text("<section>S</section><article>A</article><header>Hd</header><footer>Ft</footer>"), "S\nA\nHd\nFt");
	});
	it("compares the raw HTML in source mode", () => {
		assert.equal(comparableText({ text: "", html: page }, "source"), page);
	});
	it("source mode falls back to the printed text when there is no page", () => {
		assert.equal(comparableText({ text: "x", html: null }, "source"), "x");
	});
});

describe("compareOutput", () => {
	it("compares the typed guess with a run's text", () => {
		const r = compareOutput("<h1>Hi</h1>", { text: "", html: "<h1>Hi</h1>" }, { ignoreWhitespace: false, mode: "source" });
		assert.equal(r.match, true);
		const r2 = compareOutput("Hi", { text: "", html: "<h1>Hi</h1>" }, { ignoreWhitespace: false, mode: "text" });
		assert.equal(r2.match, true);
	});
});

describe("PredictWalk", () => {
	const items = ["a", "b", "c", "d"];
	it("walks in order and starts on the first item", () => {
		const w = new PredictWalk(items);
		assert.equal(w.current?.id, "a");
		assert.equal(w.finished, false);
		assert.equal(w.total, 4);
	});
	it("hides an item's output until it is answered or skipped", () => {
		const w = new PredictWalk(items);
		assert.equal(w.revealed("a"), false);
		w.answer(true);
		assert.equal(w.revealed("a"), true);
		assert.equal(w.revealed("b"), false);
		assert.equal(w.current?.id, "b");
		w.skip();
		assert.equal(w.revealed("b"), true);
	});
	it("ends with a score that counts right answers, wrong answers and skips", () => {
		const w = new PredictWalk(items);
		w.answer(true);
		w.answer(false);
		w.skip();
		assert.equal(w.finished, false);
		w.answer(true);
		assert.equal(w.finished, true);
		assert.equal(w.current, null);
		assert.deepEqual(w.score(), { correct: 2, wrong: 1, skipped: 1, total: 4 });
	});
	it("ignores answers after the end and an empty walk is finished", () => {
		const w = new PredictWalk(["a"]);
		w.skip();
		w.answer(true);
		assert.deepEqual(w.score(), { correct: 0, wrong: 0, skipped: 1, total: 1 });
		assert.equal(new PredictWalk([]).finished, true);
	});
});

describe("scores", () => {
	it("percent is over the blocks that were not skipped", () => {
		assert.equal(scorePercent({ correct: 2, wrong: 1, skipped: 1, total: 4 }), 67);
		assert.equal(scorePercent({ correct: 0, wrong: 0, skipped: 3, total: 3 }), null);
	});
	it("scoreOf stamps the time", () => {
		const s = scoreOf({ correct: 1, wrong: 0, skipped: 0, total: 1 }, 5);
		assert.deepEqual(s, { correct: 1, wrong: 0, skipped: 0, total: 1, at: 5 });
	});
	it("readScoreStore keeps well-formed entries only", () => {
		const store = readScoreStore({
			"a.md": { correct: 1, wrong: 1, skipped: 0, total: 2, at: 9 },
			"b.md": { correct: "x" },
			"c.md": null,
			"d.md": { correct: -1, wrong: 0, skipped: 0, total: 1, at: 1 },
		});
		assert.deepEqual(Object.keys(store), ["a.md"]);
		assert.deepEqual(readScoreStore("nope"), {});
	});
});

describe("score housekeeping", () => {
	const score = (correct: number) => ({ correct, wrong: 0, skipped: 0, total: correct, at: 1 });
	const store = { "a.md": score(1), "b.md": score(2) };
	it("a renamed note keeps its score under the new path, and the old path is gone", () => {
		const next = moveScore(store, "a.md", "x/c.md");
		assert.deepEqual(next, { "b.md": score(2), "x/c.md": score(1) });
		assert.deepEqual(store, { "a.md": score(1), "b.md": score(2) }, "the saved store is not edited in place");
	});
	it("moving a note with no score changes nothing", () => {
		assert.equal(moveScore(store, "z.md", "y.md"), store);
	});
	it("a deleted note's score is dropped", () => {
		assert.deepEqual(dropScore(store, "a.md"), { "b.md": score(2) });
		assert.equal(dropScore(store, "z.md"), store);
	});
	it("paths like constructor or __proto__ are plain keys", () => {
		assert.equal(dropScore(store, "constructor"), store);
		assert.equal(moveScore(store, "__proto__", "q.md"), store);
	});
});

describe("PredictWalk over any kind of item", () => {
	it("walks objects by identity", () => {
		const a = { name: "a" };
		const b = { name: "b" };
		const w = new PredictWalk([a, b]);
		assert.equal(w.current?.id, a);
		w.answer(true);
		assert.equal(w.revealed(a), true);
		assert.equal(w.revealed(b), false);
		assert.equal(w.current?.id, b);
	});
});
