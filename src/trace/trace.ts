/**
 * Trace: how many times each line of a block ran (pure parts: no DOM, no Node; unit-tested).
 * Python counts with sys.settrace, JavaScript with V8's precise coverage, C with gcov.
 */
import { t } from "../i18n";
import { codeOnly, type LanguageDef } from "../languages";

/** One run of a traced block: the n it ran with (null without n=) and its counts by 1-based line. */
export interface TraceColumn {
	n: number | null;
	counts: Record<number, number>;
}

export interface TraceResult {
	columns: TraceColumn[];
}

/** Trace starts programs, so it is for Obsidian on desktop. JavaScript needs Node.js there. */
export function canTrace(lang: LanguageDef | undefined, desktop: boolean): boolean {
	return desktop && !!lang && ["python", "javascript", "c"].includes(lang.id);
}

/** `n="1,10,100"`: whole numbers, at most 8. `[null]` when there is no n=; null when it can't be read. */
export function parseNValues(raw: string | undefined): Array<number | null> | null {
	if (raw === undefined) return [null];
	const parts = raw.trim().split(/\s*,\s*|\s+/);
	if (parts.length > 8 || !parts.every((p) => /^-?\d{1,9}$/.test(p))) return null;
	return parts.map(Number);
}

/**
 * `call=` becomes code, so it is held to one plain call with simple arguments (names, numbers,
 * strings): `fun(5)`, `sum_to(n)`, `greet("Ann", 2)`. Nothing that could hide a second statement.
 */
export function validCall(call: string): boolean {
	return /^[A-Za-z_]\w*\([ \t]*[-\w \t,."']*\)$/.test(call.trim()); // one line: spaces and tabs, never a newline
}

/** What "Ask before running" shows for a Trace: the block, then the call and the n values that run with it. */
export function traceConfirmCode(langId: string, code: string, call: string | undefined, values: ReadonlyArray<number | null>): string {
	const comment = langId === "python" ? "#" : "//";
	const extra = [call ? `${comment} call: ${call.trim()}` : "", values[0] !== null ? `${comment} n = ${values.join(", ")}` : ""].filter(Boolean);
	return extra.length ? `${code}\n\n${extra.join("\n")}` : code;
}

/** Python: runs the block under sys.settrace from a driver, which saves the counts in bc-trace.json beside it. */
export function pythonDriver(code: string, n: number | null, call?: string): string {
	const src = call ? `${code}\n_bc_r = (${call})\nif _bc_r is not None: print(_bc_r)\n` : code;
	return `import sys, os, json, dis, builtins, traceback
_d = os.path.dirname(os.path.abspath(__file__))
_f = os.path.join(_d, "main.py")
_src = ${JSON.stringify(src)}
with open(_f, "w", encoding="utf-8") as _h:
    _h.write(_src)
_counts = {}
def _trace(frame, event, arg):
    if frame.f_code.co_filename != _f:
        return None
    if event == "line":
        _counts[frame.f_lineno] = _counts.get(frame.f_lineno, 0) + 1
    return _trace
def _lines(code):
    for _, line in dis.findlinestarts(code):
        if line:
            yield line
    for c in code.co_consts:
        if hasattr(c, "co_code"):
            yield from _lines(c)
_g = {"__name__": "__main__", "__file__": _f, "__builtins__": builtins}
${n === null ? "" : `_g["n"] = ${n}\n`}sys.argv[0] = _f
_code = None
_rc = 0
try:
    _code = compile(_src, _f, "exec")
    sys.settrace(_trace)
    exec(_code, _g)
except SystemExit as e:
    _rc = e.code
except BaseException as e:
    sys.settrace(None)
    traceback.print_exception(type(e), e, e.__traceback__.tb_next)
    _rc = 1
finally:
    sys.settrace(None)
    sys.stdout.flush()
    with open(os.path.join(_d, "bc-trace.json"), "w") as _h:
        json.dump({"lines": sorted(set(_lines(_code))) if _code else [], "counts": _counts}, _h)
sys.exit(_rc)
`;
}

/** JavaScript (Node): turns on V8's precise coverage, runs the block as Node runs a file, and saves the coverage on exit. */
export function jsDriver(code: string, n: number | null, call?: string): string {
	const src = call ? `${code}\n;{ const __bc_r = (${call}); if (__bc_r !== undefined) console.log(__bc_r); }\n` : code;
	return `const fs = require("fs"), path = require("path"), inspector = require("inspector");
const file = path.join(__dirname, "main.js");
fs.writeFileSync(file, ${JSON.stringify(src)});
const session = new inspector.Session();
session.connect();
session.post("Profiler.enable");
session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
process.on("exit", () => session.post("Profiler.takePreciseCoverage", (e, r) => {
  const own = r && r.result.find((s) => s.url.endsWith("/main.js"));
  fs.writeFileSync(path.join(__dirname, "bc-trace.json"), JSON.stringify(own ? own.functions : []));
}));
${n === null ? "" : `globalThis.n = ${n};\n`}process.argv[1] = file;
require("module").runMain(file);
`;
}

/** Where the wrapper's own lines are counted, so they never land on the block's line numbers. */
const WRAPPER = '#line 1 "brief-coder-trace.c"';

/** Prints a call's value by its type (C11 _Generic); a pointer other than a string prints as an address. */
const SHOW = `#include <stdio.h>
static void bc_i(long long v) { printf("%lld\\n", v); }
static void bc_u(unsigned long long v) { printf("%llu\\n", v); }
static void bc_f(double v) { printf("%g\\n", v); }
static void bc_c(char v) { printf("'%c'\\n", v); }
static void bc_s(const char *v) { printf("%s\\n", v ? v : "(null)"); }
static void bc_p(const void *v) { printf("%p\\n", v); }`;

/**
 * C, compiled by gcc/clang from main.c with --coverage. A block with its own `main` runs as written.
 * With `call=`, a `main` after the code runs the call and prints its value; bare statements get a
 * `main` around them. Either way the block's lines keep their numbers (#line), and `n` is an `int`
 * in that `main`. Throws when call= or n= can't work (the block has its own main).
 */
export function cTraceSource(code: string, call?: string, n: number | null = null): string {
	const hasMain = /\bmain\s*\(/.test(codeOnly(code));
	const nDecl = n === null ? "" : `int n = ${n};\n`;
	if (hasMain) {
		if (call || n !== null) throw new Error(t("In C, call= and n= are for blocks without their own main."));
		return code;
	}
	if (call) {
		const name = /^\s*([A-Za-z_]\w*)\s*\(/.exec(call)?.[1] ?? "";
		const isVoid = !!name && new RegExp(`(?:^|[;}\\s])void\\s+${name}\\s*\\(`).test(codeOnly(code));
		const show = isVoid
			? `${call};`
			: `_Generic((${call}), char *: bc_s, const char *: bc_s, float: bc_f, double: bc_f, long double: bc_f, char: bc_c, _Bool: bc_i, signed char: bc_i, short: bc_i, int: bc_i, long: bc_i, long long: bc_i, unsigned char: bc_u, unsigned short: bc_u, unsigned: bc_u, unsigned long: bc_u, unsigned long long: bc_u, default: bc_p)(${call});`;
		return `${code}\n${WRAPPER}\n${SHOW}\nint main(void) {\n${nDecl}${show}\nreturn 0;\n}\n`;
	}
	const head = (l: string) => /^\s*#/.test(l);
	const lines = code.split("\n");
	const heads = lines.filter(head);
	const stdio = heads.some((l) => /<stdio\.h>/.test(l)) ? "" : "#include <stdio.h>\n";
	const body = lines.map((l) => (head(l) ? "" : l)).join("\n");
	// main's own lines are numbered past the block's end, in main.c itself: gcov counts a line only for a
	// block that starts in the same file, and the block's first statements share main's first block.
	return `${stdio}${heads.join("\n")}\n#line ${lines.length + 1} "main.c"\nint main(void) {\n${nDecl}{\n#line 1 "main.c"\n${body}\n}\nreturn 0;\n}\n`;
}

/** gcov that reads what this compiler wrote: gcc-13 → gcov-13, clang → llvm-cov gcov. */
export function gcovCandidates(compiler: string): string[] {
	const exe = (compiler.trim().split(/\s+/)[0] ?? "").split(/[\\/]/).pop()?.toLowerCase().replace(/\.exe$/, "") ?? "";
	const ver = /-(\d+)$/.exec(exe)?.[1];
	const llvm = ["llvm-cov gcov", "xcrun llvm-cov gcov"];
	if (exe.includes("clang")) return [...(ver ? [`llvm-cov-${ver} gcov`] : []), ...llvm, "gcov"];
	return [...(ver ? [`gcov-${ver}`] : []), "gcov", ...llvm];
}

/** Counts of main.c from `gcov -t`: `#####` (never ran) is 0; lines without code (`-`) have none. */
export function parseGcov(text: string, file = "main.c"): Record<number, number> {
	const out: Record<number, number> = {};
	let mine = false;
	for (const line of text.split(/\r?\n/)) {
		const m = /^\s*([^:]+?):\s*(\d+):(.*)$/.exec(line);
		if (!m) continue;
		const count = m[1].trim();
		const num = Number(m[2]);
		if (num === 0) {
			if (m[3].startsWith("Source:")) mine = m[3].slice(7).trim().split(/[\\/]/).pop() === file;
			continue;
		}
		if (!mine || count === "-") continue;
		const value = /^[#=$%]+$/.test(count) ? 0 : parseInt(count, 10);
		if (Number.isFinite(value)) out[num] = value;
	}
	return out;
}

export interface V8Function {
	ranges: Array<{ startOffset: number; endOffset: number; count: number }>;
}

/**
 * Line counts from V8's block coverage: a line shows the count of the innermost block its first
 * code is in. A `for`/`while` header counts its tests, like Python: the times it was reached plus
 * the times its body ran. Lines that only close blocks (`}`), comments and blank lines show nothing.
 */
export function jsLineCounts(code: string, functions: readonly V8Function[]): Record<number, number> {
	const ranges = functions.flatMap((f) => f.ranges);
	const countAt = (pos: number): number | undefined => {
		let best: (typeof ranges)[number] | undefined;
		for (const r of ranges) {
			if (r.startOffset <= pos && pos < r.endOffset && (!best || r.endOffset - r.startOffset <= best.endOffset - best.startOffset)) best = r;
		}
		return best?.count;
	};
	const out: Record<number, number> = {};
	let offset = 0;
	code.split("\n").forEach((line, i) => {
		const start = offset;
		offset += line.length + 1;
		const first = line.search(/\S/);
		if (first < 0) return;
		const rest = line.slice(first);
		if (/^(?:\/\/|\/\*|\*|[}\])])/.test(rest)) return;
		let count = countAt(start + first);
		if (count === undefined) return;
		if (/^(?:for|while)\b/.test(rest)) {
			const body = loopBody(code, start + first);
			if (body >= 0) count += countAt(body) ?? 0;
		}
		out[i + 1] = count;
	});
	return out;
}

/** Where a loop's body starts: the first code after the header's closing parenthesis. */
function loopBody(code: string, pos: number): number {
	let depth = 0;
	for (let i = code.indexOf("(", pos); i >= 0 && i < code.length; i++) {
		if (code[i] === "(") depth++;
		else if (code[i] === ")" && --depth === 0) {
			const next = code.slice(i + 1).search(/\S/);
			return next < 0 ? -1 : i + 1 + next;
		}
	}
	return -1;
}

/** Python's counts; lines with code that never ran show 0. */
export function pyLineCounts(data: { lines: number[]; counts: Record<string, number> }): Record<number, number> {
	const out: Record<number, number> = {};
	for (const l of data.lines) out[l] = 0;
	for (const [l, c] of Object.entries(data.counts)) out[Number(l)] = c;
	return out;
}

function short(count: number): string {
	if (count < 100_000) return String(count);
	return count < 10_000_000 ? `${Math.floor(count / 1000)}k` : `${Math.floor(count / 1_000_000)}M`;
}

/** The gutter text of each line: one right-aligned column per run, side by side. */
export function gutterCells(columns: readonly TraceColumn[], lineCount: number): string[] {
	const cells = columns.map((c) => Array.from({ length: lineCount }, (_, i) => (c.counts[i + 1] === undefined ? "" : short(c.counts[i + 1]))));
	const widths = cells.map((col) => Math.max(1, ...col.map((s) => s.length)));
	return Array.from({ length: lineCount }, (_, i) => cells.map((col, k) => col[i].padStart(widths[k])).join(" "));
}
