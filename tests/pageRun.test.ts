import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { languageById } from "../src/languages";
import { BlockContext, startRun } from "../src/run/runner";
import { RunSession } from "../src/run/session";
import { SiteRegistry } from "../src/run/webroot";
import { DEFAULT_SETTINGS } from "../src/settings";
import { parseFenceInfo } from "../src/util/fence";

const registry = new SiteRegistry();
const settle = () => new Promise((r) => setTimeout(r, 20));

function context(fence: string, pageHtml: string): BlockContext {
	return { noteKey: "n.md", registry, files: [], info: parseFenceInfo(fence), pageHtml };
}

async function run(code: string, fence: string, pageHtml = "<ul id=l></ul>", session = new RunSession("k", 10_000)) {
	await startRun({ session, lang: languageById("javascript")!, code, settings: DEFAULT_SETTINGS, desktop: false, isBlock: true, block: context(fence, pageHtml) });
	return session;
}

describe("running JavaScript that uses the page", () => {
	it("goes to the page frame, which stays live until Stop; Run returns at once", async () => {
		const session = await run("document.getElementById('l').innerHTML = '<li>x</li>'", "js");
		assert.equal(session.status, "running");
		assert.match(session.html ?? "", /<ul id=l><\/ul><script>\ndocument\.getElementById/);
		assert.equal(session.handle?.live, true);
		session.stop();
		await settle();
		assert.equal(session.status, "stopped");
	});

	it("the next run replaces the page", async () => {
		const session = await run("alert(1)", "js page");
		const first = session.pageSeq;
		session.stop();
		await settle();
		await run("alert(2)", "js", "", session);
		assert.ok(session.pageSeq > first);
		assert.match(session.html ?? "", /alert\(2\)/);
		session.stop();
		await settle();
	});

	it("a blank page when the note has no HTML block", async () => {
		const session = await run("document.title = 'x'", "js", "");
		assert.match(session.html ?? "", /^\n?<script>/);
		session.stop();
		await settle();
	});

	it("plain JavaScript, and a worker fence option, keep the worker", async () => {
		// Node has no Worker: the failure message shows which runner was picked.
		for (const [code, fence] of [["console.log(1)", "js"], ["document.title", "js worker"]]) {
			const session = await run(code, fence);
			assert.equal(session.html, null, fence);
			assert.match(session.buffer.toString(), /In-app JavaScript isn't available here/, fence);
		}
	});
});
