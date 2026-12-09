import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { RunSession, SessionStore } from "../src/run/session";

describe("Predict's private runs", () => {
	it("Stop all running code stops a Predict run, and the run is never one of the note's sessions", async () => {
		const store = new SessionStore(() => 10_000);
		let seen: RunSession | undefined;
		const finished = store.runPrivate("predict|note.md|0", async (s) => {
			seen = s;
			s.begin("Python");
			assert.equal(store.size, 0, "not listed with the note's sessions");
			assert.deepEqual(store.forPath("note.md"), []);
			await new Promise((r) => setTimeout(r, 30));
			return s.stoppedByUser;
		});
		await new Promise((r) => setTimeout(r, 5));
		store.stopAll();
		assert.equal(await finished, true);
		assert.ok(seen);
	});

	it("stopPrivate stops Predict runs and leaves the note's own runs alone", async () => {
		const store = new SessionStore(() => 10_000);
		const mine = store.get("note.md|0");
		mine.begin("Python");
		const finished = store.runPrivate("predict|note.md|0", async (s) => {
			s.begin("Python");
			await new Promise((r) => setTimeout(r, 30));
			return s.stoppedByUser;
		});
		await new Promise((r) => setTimeout(r, 5));
		store.stopPrivate();
		assert.equal(await finished, true);
		assert.equal(mine.stoppedByUser, false);
	});

	it("a finished private run is forgotten, so a later Stop has nothing to reach", async () => {
		const store = new SessionStore(() => 10_000);
		let seen: RunSession | undefined;
		await store.runPrivate("p", async (s) => {
			seen = s;
			s.begin("x");
			s.finish({ code: 0 });
		});
		seen?.begin("again"); // running again, but no longer tracked
		store.stopAll();
		assert.equal(seen?.stoppedByUser, false);
	});
});

describe("hiding a block's earlier output", () => {
	it("tells whatever shows the session when it is hidden and shown again, and only then", () => {
		const s = new RunSession("k", 1000);
		let updates = 0;
		s.subscribe(() => updates++);
		s.conceal(true);
		assert.equal(s.concealed, true);
		assert.equal(updates, 1);
		s.conceal(true);
		assert.equal(updates, 1);
		s.conceal(false);
		assert.equal(s.concealed, false);
		assert.equal(updates, 2);
	});
	it("a new run does not show it again by itself", () => {
		const s = new RunSession("k", 1000);
		s.conceal(true);
		s.begin("x");
		assert.equal(s.concealed, true);
	});
});
