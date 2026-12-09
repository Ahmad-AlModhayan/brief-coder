import { CompareOptions, PredictDiff, PredictRun, compareOutput } from "./compare";
import type { PredictWalk } from "./walk";

export interface PredictResult {
	run: PredictRun;
	diff: PredictDiff;
}

/**
 * One step of a walk: with the guess in, run the current block, compare, and record the answer.
 * `runBlock` starts the program (the plugin supplies it) and returns what it left, or null when it didn't run.
 * Nothing here touches the note.
 */
export async function runPredict(
	walk: PredictWalk,
	expected: string,
	options: CompareOptions,
	runBlock: (id: string) => Promise<PredictRun | null>,
): Promise<PredictResult> {
	const cur = walk.current;
	if (!cur) throw new Error("Predict has no block waiting");
	const run = await runBlock(cur.id);
	if (!run) throw new Error("The block did not run");
	const diff = compareOutput(expected, run, options);
	walk.answer(diff.match);
	return { run, diff };
}
