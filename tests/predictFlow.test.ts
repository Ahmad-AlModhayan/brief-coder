import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { runPredict } from "../src/predict/flow";
import { PredictWalk } from "../src/predict/walk";

/** A block flow without Obsidian: the walk, the guesses and a fake runner standing in for the plugin. */
describe("Predict block flow", () => {
	const blocks = [
		{ id: "b1", run: { text: "1\n2\n3\n", html: null } },
		{ id: "b2", run: { text: "", html: "<h1>Hello</h1>\n<p>x</p>" } },
		{ id: "b3", run: { text: "boom\n", html: null } },
	];
	const runner = async (id: string) => blocks.find((b) => b.id === id)!.run;

	it("a right guess, a wrong guess and a skip end in a score and write nothing to the note", async () => {
		const ran: string[] = [];
		const w = new PredictWalk(blocks.map((b) => b.id));
		const r1 = await runPredict(w, "1\n2\n3", { ignoreWhitespace: false, mode: "text" }, async (id) => (ran.push(id), runner(id)));
		assert.equal(r1.diff.match, true);
		assert.equal(w.current?.id, "b2");
		const r2 = await runPredict(w, "Hello", { ignoreWhitespace: false, mode: "text" }, runner);
		assert.equal(r2.diff.match, false); // the page text is "Hello\nx"
		assert.deepEqual(r2.diff.rows.map((x) => x.mark), ["ok", "extra"]);
		w.skip();
		assert.equal(w.finished, true);
		assert.deepEqual(w.score(), { correct: 1, wrong: 1, skipped: 1, total: 3 });
		assert.deepEqual(ran, ["b1"]); // a skipped block never ran
	});

	it("the run happens only after the guess, and the output stays hidden until the answer is in", async () => {
		const w = new PredictWalk(["b1"]);
		let hiddenWhileRunning = false;
		assert.equal(w.revealed("b1"), false);
		const r = await runPredict(w, "x", { ignoreWhitespace: true, mode: "text" }, async (id) => {
			hiddenWhileRunning = !w.revealed(id);
			return runner(id);
		});
		assert.equal(hiddenWhileRunning, true);
		assert.equal(w.revealed("b1"), true);
		assert.equal(r.diff.match, false);
	});

	it("a run that cannot start is reported and the block stays unanswered", async () => {
		const w = new PredictWalk(["b1"]);
		await assert.rejects(runPredict(w, "x", { ignoreWhitespace: false, mode: "text" }, async () => null), /did not run/);
		assert.equal(w.current?.id, "b1");
	});
});
