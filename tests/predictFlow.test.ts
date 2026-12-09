import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { PredictClosed, predictRunOf, runPredict } from "../src/predict/flow";
import { RunSession } from "../src/run/session";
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

describe("Predict when the dialog closes during a run", () => {
	it("a result that arrives after Close is not answered, so the walk and its score stay as they were", async () => {
		const w = new PredictWalk(["b1", "b2"]);
		let open = true;
		await assert.rejects(
			runPredict(
				w,
				"1",
				{ ignoreWhitespace: false, mode: "text" },
				async () => {
					open = false; // Close pressed while the program ran
					return { text: "1\n", html: null };
				},
				() => open,
			),
			PredictClosed,
		);
		assert.equal(w.current?.id, "b1");
		assert.deepEqual(w.score(), { correct: 0, wrong: 0, skipped: 0, total: 2 });
	});

	it("a run that could not start leaves the block unanswered and the score without a wrong answer", async () => {
		const w = new PredictWalk(["b1", "b2"]);
		await assert.rejects(runPredict(w, "x", { ignoreWhitespace: false, mode: "text" }, async () => null), /did not run/);
		assert.deepEqual(w.score(), { correct: 0, wrong: 0, skipped: 0, total: 2 });
	});
});

describe("predictRunOf: what a finished session gives Predict", () => {
	type Exit = { code: number | null; error?: string; signal?: string };
	const session = (how: "done" | "stopped" | "running", exit: Exit, text = "", html: string | null = null) => {
		const s = new RunSession("t", 10_000);
		s.begin("x");
		if (text) s.write("out", text);
		s.html = html;
		if (how === "done") s.finish(exit);
		else if (how === "stopped") s.finish({ code: null, signal: "SIGTERM" }, true);
		return s;
	};

	it("a program that ran gives its text, and a page its HTML", () => {
		assert.deepEqual(predictRunOf(session("done", { code: 0 }, "hi\n")), { text: "hi\n", html: null });
		assert.deepEqual(predictRunOf(session("done", { code: 0 }, "", "<p>x</p>")), { text: "", html: "<p>x</p>" });
	});

	it("a server page gives the page as the server sent it, not the copy with its stylesheets put inside (#47)", () => {
		const s = session("done", { code: 0 }, "", '<style>h1{}</style><h1>x</h1>');
		s.source = '<link rel="stylesheet" href="a.css"><h1>x</h1>';
		assert.deepEqual(predictRunOf(s), { text: "", html: '<link rel="stylesheet" href="a.css"><h1>x</h1>' });
	});

	it("JavaScript that runs in the note's page gives what it printed, not the page it ran in", () => {
		// The page is the HTML block's, before the script changed it; the learner predicts the console.
		const s = new RunSession("t", 10_000);
		s.begin("x");
		s.scriptPage = true;
		s.setPage(`<ul id="todo"><li>first</li></ul><script>console.log("items:", 2)</script>`);
		s.write("out", "items: 2\n");
		s.finish({ code: 0 });
		assert.deepEqual(predictRunOf(s), { text: "items: 2\n", html: null });
	});

	it("a program that exited with an error still gives what it printed, because that is its output", () => {
		const s = session("done", { code: 1 }, "Traceback\n");
		assert.equal(s.status, "failed");
		assert.deepEqual(predictRunOf(s), { text: "Traceback\n", html: null });
	});

	it("a program that could not start (tool missing, runner failed) is not a run", () => {
		const s = session("done", { code: null, error: "python isn't installed" });
		assert.equal(s.status, "failed");
		assert.equal(predictRunOf(s), null);
	});

	it("a stopped run, and one that has not finished, are not runs", () => {
		assert.equal(predictRunOf(session("stopped", { code: null }, "partial\n")), null);
		assert.equal(predictRunOf(session("running", { code: null }, "partial\n")), null);
		assert.equal(predictRunOf(new RunSession("idle", 100)), null);
	});
});
