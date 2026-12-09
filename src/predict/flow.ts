import { CompareOptions, PredictDiff, PredictRun, compareOutput } from "./compare";
import type { PredictWalk } from "./walk";

export interface PredictResult {
	run: PredictRun;
	diff: PredictDiff;
}

/** The dialog was closed while a block ran: its result is dropped and nothing is recorded. */
export class PredictClosed extends Error {
	constructor() {
		super("Predict was closed");
	}
}

/** The parts of a finished run session that Predict reads. */
interface FinishedRun {
	status: string;
	exit: { error?: string } | null;
	html: string | null;
	/** A server page as the server sent it, before its stylesheets were put inside (null for other pages). */
	source?: string | null;
	/** JavaScript that ran in the note's page: the page is where it ran, and what it printed is its output. */
	scriptPage: boolean;
	buffer: { toString(): string };
}

/**
 * What a run gave Predict, or null when the block didn't run: the tool is missing or the runner
 * failed (the run's `exit.error`), it was stopped, or it hasn't finished. A program that ran and
 * exited with an error still counts: its error text is what the learner sees as its output.
 */
export function predictRunOf(s: FinishedRun): PredictRun | null {
	if (s.exit?.error || (s.status !== "done" && s.status !== "failed")) return null;
	return { text: s.buffer.toString(), html: s.scriptPage ? null : (s.source ?? s.html) };
}

/**
 * One step of a walk: with the guess in, run the current block, compare, and record the answer.
 * `runBlock` starts the program (the plugin supplies it) and returns what it left, or null when it didn't run.
 * `isOpen` says whether the dialog still wants the result; once it doesn't, nothing is recorded.
 * Nothing here touches the note.
 */
export async function runPredict<T>(
	walk: PredictWalk<T>,
	expected: string,
	options: CompareOptions,
	runBlock: (id: T) => Promise<PredictRun | null>,
	isOpen: () => boolean = () => true,
): Promise<PredictResult> {
	const cur = walk.current;
	if (!cur) throw new Error("Predict has no block waiting");
	const run = await runBlock(cur.id);
	if (!isOpen()) throw new PredictClosed();
	if (!run) throw new Error("The block did not run");
	const diff = compareOutput(expected, run, options);
	walk.answer(diff.match);
	return { run, diff };
}
