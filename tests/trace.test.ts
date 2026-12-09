/**
 * Trace: per-line run counts. The pure parts (n= values, the C call= wrapper, gcov and V8 coverage
 * parsing, the gutter) are tested directly; the runs go through real Python, Node and a C compiler,
 * and skip when the tool isn't installed.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { languageById } from "../src/languages";
import { detect } from "../src/run/process";
import { RunSession } from "../src/run/session";
import { DEFAULT_SETTINGS } from "../src/settings";
import { startTrace } from "../src/trace/runTrace";
import { canTrace, cTraceSource, gcovCandidates, gutterCells, jsLineCounts, parseGcov, parseNValues, pyLineCounts, traceConfirmCode, validCall } from "../src/trace/trace";

const settings = { ...DEFAULT_SETTINGS, commands: {} };

describe("parseNValues", () => {
	it("reads whole numbers separated by commas or spaces", () => {
		assert.deepEqual(parseNValues(undefined), [null]);
		assert.deepEqual(parseNValues("1,10,100"), [1, 10, 100]);
		assert.deepEqual(parseNValues(" 3 , -2 7 "), [3, -2, 7]);
	});

	it("refuses anything else", () => {
		for (const bad of ["", "1.5", "a", "1,,2", "99999999999", "1,2,3,4,5,6,7,8,9"]) assert.equal(parseNValues(bad), null, bad);
	});
});

describe("call= and Ask before running", () => {
	it("takes one plain call with simple arguments", () => {
		for (const ok of ["fun(5)", "sum_to(n)", ' greet("Ann", 2) ', "f()", "f(-1.5, x)"]) assert.ok(validCall(ok), ok);
	});

	it("refuses anything that could hide more code", () => {
		const bad = ["f(1); system(\"rm -rf ~\")", "f(1)\nevil()", "f(g(1))", "f(1) || evil()", "{ evil(); }", "x = 1", "f(1);", "__import__('os').system('x')", "f(1)//", "f(\n1)", "f(1,\r\n2)"];
		for (const b of bad) assert.ok(!validCall(b), b);
	});

	it("the dialog shows the call and the n values that run with the block", () => {
		assert.equal(traceConfirmCode("c", "int sq(int x) { return x * x; }", "sq(n)", [1, 10]), "int sq(int x) { return x * x; }\n\n// call: sq(n)\n// n = 1, 10");
		assert.equal(traceConfirmCode("python", "print(n)", undefined, [3]), "print(n)\n\n# n = 3");
		assert.equal(traceConfirmCode("javascript", "x()", undefined, [null]), "x()");
	});

	it("a run refuses a call that isn't plain, whatever asked for it", async () => {
		const session = new RunSession("trace|bad", 10_000);
		await startTrace({ session, lang: languageById("c")!, code: "int f(int x) { return x; }", values: [null], call: "f(1); evil()", settings });
		assert.equal(session.status, "failed");
		assert.match(session.buffer.toString(), /call= takes one plain call/);
		assert.equal(session.trace, null);
	});
});

describe("canTrace", () => {
	it("traces Python, JavaScript and C on desktop only", () => {
		for (const id of ["python", "javascript", "c"]) {
			assert.ok(canTrace(languageById(id), true), id);
			assert.ok(!canTrace(languageById(id), false), `${id} on mobile`);
		}
		assert.ok(!canTrace(languageById("ruby"), true));
		assert.ok(!canTrace(undefined, true));
	});
});

describe("cTraceSource", () => {
	it("keeps a program with main as written", () => {
		const code = "#include <stdio.h>\nint main(void) {\n  puts(\"hi\");\n}";
		assert.equal(cTraceSource(code), code);
	});

	it("call= adds a main after the code that prints the call's value, outside the block's line numbers", () => {
		const code = "int sq(int x) {\n  return x * x;\n}";
		const src = cTraceSource(code, "sq(5)");
		assert.ok(src.startsWith(`${code}\n#line 1 "brief-coder-trace.c"\n`), src);
		assert.match(src, /int main\(void\) \{/);
		assert.match(src, /_Generic\(\(sq\(5\)\)/);
		assert.match(src, /default: bc_p\)/); // a pointer prints as an address, not through a long long (an error in gcc 14)
		assert.match(src, /\(sq\(5\)\);/);
		assert.doesNotMatch(src, /int n =/);
	});

	it("call= of a void function calls it without printing", () => {
		const src = cTraceSource("void hello(int times) {\n  for (int i = 0; i < times; i++) puts(\"hi\");\n}", "hello(n)", 3);
		assert.match(src, /int n = 3;/);
		assert.match(src, /\n\s*hello\(n\);/);
		assert.doesNotMatch(src, /_Generic/);
	});

	it("wraps bare statements in main without moving their lines, with n in scope", () => {
		const code = "#include <math.h>\nint s = 0;\nfor (int i = 0; i < n; i++) s += i;\nprintf(\"%d\\n\", s);";
		const src = cTraceSource(code, undefined, 4);
		const [prefix, body] = src.split('#line 1 "main.c"\n');
		assert.ok(prefix.includes("#include <stdio.h>") && prefix.includes("#include <math.h>"), prefix);
		assert.match(prefix, /int main\(void\) \{\nint n = 4;\n\{/);
		// main's own first lines sit past the block's 4 lines, so they never add to a block line.
		assert.match(prefix, /#line 5 "main.c"\nint main/);
		// The block's lines keep their numbers: the #include line is blanked in place.
		assert.deepEqual(body.split("\n").slice(0, 4), ["", "int s = 0;", "for (int i = 0; i < n; i++) s += i;", 'printf("%d\\n", s);']);
	});

	it("refuses call= or n= on a program that has its own main", () => {
		assert.throws(() => cTraceSource("int main(void) { return 0; }", "f(1)"));
		assert.throws(() => cTraceSource("int main(void) { return 0; }", undefined, 5));
	});
});

describe("gcovCandidates", () => {
	it("pairs gcov with the compiler that built the program", () => {
		assert.equal(gcovCandidates("gcc")[0], "gcov");
		assert.equal(gcovCandidates("/usr/bin/gcc-13")[0], "gcov-13");
		assert.equal(gcovCandidates("clang")[0], "llvm-cov gcov");
		assert.equal(gcovCandidates("clang-17")[0], "llvm-cov-17 gcov");
	});
});

describe("parseGcov", () => {
	it("reads the counts of main.c only, with ##### as 0 and - as no count", () => {
		const text = [
			"        -:    0:Source:/tmp/brief-coder-x/main.c",
			"        -:    0:Graph:main-main.gcno",
			"        -:    1:#include <stdio.h>",
			"        1:    2:int main(void) {",
			"        4:    3:  for (int i = 0; i < 3; i++)",
			"       3*:    4:    puts(\"x\");",
			"    #####:    5:  if (0) puts(\"never\");",
			"        1:    6:  return 0;",
			"        -:    0:Source:brief-coder-trace.c",
			"        9:    1:int main(void) {",
		].join("\n");
		assert.deepEqual(parseGcov(text), { 2: 1, 3: 4, 4: 3, 5: 0, 6: 1 });
	});

	it("reads Windows paths", () => {
		assert.deepEqual(parseGcov("        -:    0:Source:C:\\Temp\\x\\main.c\n        2:    1:x();"), { 1: 2 });
	});
});

describe("jsLineCounts", () => {
	// V8's precise coverage for this code, as Node 22 reported it.
	const code = [
		"let total = 0;",
		"for (let i = 0; i < 3; i++) {",
		"  for (let j = 0; j < 2; j++) {",
		"    total += i * j;",
		"  }",
		"}",
		"function f(x) {",
		"  return x * 2;",
		"}",
		"let k = 0;",
		"while (k < 4) k++;",
		"for (const v of [1, 2, 3]) total += f(v);",
		"console.log(total);",
		"",
	].join("\n");
	const functions = [
		{ ranges: [{ startOffset: 0, endOffset: 229, count: 1 }, { startOffset: 43, endOffset: 102, count: 3 }, { startOffset: 75, endOffset: 100, count: 6 }, { startOffset: 162, endOffset: 166, count: 4 }, { startOffset: 194, endOffset: 208, count: 3 }] },
		{ ranges: [{ startOffset: 103, endOffset: 136, count: 3 }] },
	];

	it("counts each line, and a loop header once per test (iterations + 1)", () => {
		assert.deepEqual(jsLineCounts(code, functions), { 1: 1, 2: 4, 3: 9, 4: 6, 7: 3, 8: 3, 10: 1, 11: 5, 12: 4, 13: 1 });
	});

	it("finds a loop body on the next line, and counts a body that never ran as 0", () => {
		const c = "for (let i = 0; i < 0; i++)\n  x++;";
		assert.deepEqual(jsLineCounts(c, [{ ranges: [{ startOffset: 0, endOffset: c.length, count: 1 }, { startOffset: 30, endOffset: 34, count: 0 }] }]), { 1: 1, 2: 0 });
	});
});

describe("pyLineCounts", () => {
	it("shows lines that never ran as 0", () => {
		assert.deepEqual(pyLineCounts({ lines: [1, 2, 4], counts: { "1": 1, "2": 3 } }), { 1: 1, 2: 3, 4: 0 });
	});
});

describe("gutterCells", () => {
	it("puts one right-aligned column per n side by side, blank where a line has no count", () => {
		const cols = [
			{ n: 1, counts: { 1: 1, 2: 2 } },
			{ n: 10, counts: { 1: 1, 2: 11 } },
			{ n: 100, counts: { 1: 1, 2: 101 } },
		];
		assert.deepEqual(gutterCells(cols, 3), ["1  1   1", "2 11 101", "        "]);
	});

	it("shortens very large counts", () => {
		assert.deepEqual(gutterCells([{ n: null, counts: { 1: 99999, 2: 123456, 3: 45_600_000 } }], 3), ["99999", " 123k", "  45M"]);
	});
});

// ---------- real runs ----------

async function trace(id: string, code: string, values: Array<number | null> = [null], call?: string) {
	const lang = languageById(id);
	assert.ok(lang);
	const session = new RunSession(`trace|${id}`, 200_000);
	await startTrace({ session, lang, code, values, call, settings });
	return session;
}

async function has(id: string): Promise<boolean> {
	const lang = languageById(id);
	return !!lang && (await detect(lang, settings)) !== null;
}

/** The nested loops every language is checked on, with the counts worked out by hand. */
const NESTED = {
	python: ["total = 0", "for i in range(3):", "    for j in range(2):", "        total += i * j", "print(total)"].join("\n"),
	javascript: ["let total = 0;", "for (let i = 0; i < 3; i++) {", "  for (let j = 0; j < 2; j++) {", "    total += i * j;", "  }", "}", "console.log(total);"].join("\n"),
	c: ["int total = 0;", "for (int i = 0; i < 3; i++) {", "  for (int j = 0; j < 2; j++) {", "    total += i * j;", "  }", "}", 'printf("%d\\n", total);'].join("\n"),
};

describe("Trace runs", () => {
	it("Python: nested loops match a hand count, loop headers count their tests", async (t) => {
		if (!(await has("python"))) return t.skip("Python isn't installed");
		const s = await trace("python", NESTED.python);
		assert.equal(s.status, "done", s.buffer.toString());
		assert.match(s.buffer.toString(), /^3\n/);
		assert.deepEqual(s.trace?.columns[0].counts, { 1: 1, 2: 4, 3: 9, 4: 6, 5: 1 });
	});

	it("Python: n= runs once per value and call= prints the result", async (t) => {
		if (!(await has("python"))) return t.skip("Python isn't installed");
		const code = "def total(k):\n    s = 0\n    for i in range(k):\n        s += i\n    return s";
		const s = await trace("python", code, [1, 10], "total(n)");
		assert.equal(s.status, "done", s.buffer.toString());
		assert.match(s.buffer.toString(), /n = 1[\s\S]*\n0\n[\s\S]*n = 10[\s\S]*\n45\n/);
		assert.deepEqual(s.trace?.columns.map((c) => [c.n, c.counts[3], c.counts[4]]), [[1, 2, 1], [10, 11, 10]]);
	});

	it("Python: an error still shows the counts up to it, without the driver in the traceback", async (t) => {
		if (!(await has("python"))) return t.skip("Python isn't installed");
		const s = await trace("python", "x = 1\nraise ValueError('boom')");
		assert.equal(s.status, "failed");
		assert.match(s.buffer.toString(), /line 2[\s\S]*ValueError: boom/);
		assert.doesNotMatch(s.buffer.toString(), /bc-trace/);
		assert.deepEqual(s.trace?.columns[0].counts, { 1: 1, 2: 1 });
	});

	it("JavaScript: nested loops match a hand count, with n as a global", async (t) => {
		if (!(await has("javascript"))) return t.skip("Node isn't installed");
		const s = await trace("javascript", NESTED.javascript);
		assert.equal(s.status, "done", s.buffer.toString());
		assert.match(s.buffer.toString(), /^3\n/);
		assert.deepEqual(s.trace?.columns[0].counts, { 1: 1, 2: 4, 3: 9, 4: 6, 7: 1 });
		const withN = await trace("javascript", "let s = 0;\nfor (let i = 0; i < n; i++) s += i;\nconsole.log(s);", [2, 5]);
		assert.deepEqual(withN.trace?.columns.map((c) => c.counts[2]), [3, 6]);
		assert.match(withN.buffer.toString(), /\n1\n[\s\S]*\n10\n/);
	});

	it("JavaScript: call= prints the returned value", async (t) => {
		if (!(await has("javascript"))) return t.skip("Node isn't installed");
		const s = await trace("javascript", "function sq(x) {\n  return x * x;\n}", [null], "sq(7)");
		assert.equal(s.buffer.toString().trim().split("\n")[0], "49");
		assert.deepEqual(s.trace?.columns[0].counts, { 1: 1, 2: 1 });
	});

	it("JavaScript: call= may use a variable named r", async (t) => {
		if (!(await has("javascript"))) return t.skip("Node isn't installed");
		const s = await trace("javascript", "const r = 6;\nfunction sq(x) {\n  return x * x;\n}", [null], "sq(r)");
		assert.equal(s.buffer.toString().trim().split("\n")[0], "36");
	});

	it("C: nested loops match a hand count; call= runs a fragment without main", async (t) => {
		if (!(await has("c"))) return t.skip("no C compiler");
		const s = await trace("c", NESTED.c);
		assert.equal(s.status, "done", s.buffer.toString());
		assert.match(s.buffer.toString(), /^3\n/);
		const counts = s.trace?.columns[0].counts ?? {};
		const seen = JSON.stringify(counts);
		assert.equal(counts[1], 1, seen);
		assert.equal(counts[2], 4, seen);
		assert.equal(counts[3], 9, seen);
		assert.equal(counts[4], 6, seen);
		assert.equal(counts[7], 1, seen);

		const frag = await trace("c", "int sum_to(int k) {\n  int s = 0;\n  for (int i = 1; i <= k; i++)\n    s += i;\n  return s;\n}", [1, 10], "sum_to(n)");
		assert.equal(frag.status, "done", frag.buffer.toString());
		assert.match(frag.buffer.toString(), /\n1\n[\s\S]*\n55\n/);
		assert.deepEqual(frag.trace?.columns.map((c) => c.counts[4]), [1, 10], JSON.stringify(frag.trace?.columns));
	});
});
