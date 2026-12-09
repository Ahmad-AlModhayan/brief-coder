/** Predict all: the walk through a note's runnable blocks, and the score it ends with. No Obsidian imports. */

export interface PredictScore {
	correct: number;
	wrong: number;
	skipped: number;
	total: number;
}

/** A saved score: the last one per note. */
export interface StoredScore extends PredictScore {
	at: number;
}

export function scoreOf(s: PredictScore, at: number): StoredScore {
	return { correct: s.correct, wrong: s.wrong, skipped: s.skipped, total: s.total, at };
}

/** Percent right among the blocks you answered; null when everything was skipped. */
export function scorePercent(s: PredictScore): number | null {
	const answered = s.correct + s.wrong;
	return answered === 0 ? null : Math.round((s.correct / answered) * 100);
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** Reads the saved scores from plugin data, keeping only well-formed entries. */
export function readScoreStore(raw: unknown): ScoreStore {
	const out: ScoreStore = {};
	if (!raw || typeof raw !== "object") return out;
	for (const [path, v] of Object.entries(raw as Record<string, unknown>)) {
		const e = v as Partial<StoredScore> | null;
		if (e && isCount(e.correct) && isCount(e.wrong) && isCount(e.skipped) && isCount(e.total) && typeof e.at === "number") {
			out[path] = { correct: e.correct, wrong: e.wrong, skipped: e.skipped, total: e.total, at: e.at };
		}
	}
	return out;
}

export type ScoreStore = Record<string, StoredScore>;

const owned = (store: ScoreStore, path: string) => Object.prototype.hasOwnProperty.call(store, path);

/** The store after a note was deleted: its score goes. The same object when it had none. */
export function dropScore(store: ScoreStore, path: string): ScoreStore {
	if (!owned(store, path)) return store;
	const next = { ...store };
	delete next[path];
	return next;
}

/** The store after a note was renamed or moved: its score follows. The same object when it had none. */
export function moveScore(store: ScoreStore, from: string, to: string): ScoreStore {
	if (!owned(store, from)) return store;
	const next = dropScore(store, from);
	next[to] = store[from];
	return next;
}

type Outcome = "right" | "wrong" | "skipped";

/** Which block is up, which are answered or skipped, and whether their outputs may show. */
export class PredictWalk<T = string> {
	private outcomes = new Map<T, Outcome>();
	private index = 0;

	constructor(private ids: readonly T[]) {}

	get total(): number {
		return this.ids.length;
	}

	get finished(): boolean {
		return this.index >= this.ids.length;
	}

	/** The block waiting for a guess, or null at the end. */
	get current(): { id: T; position: number } | null {
		return this.finished ? null : { id: this.ids[this.index], position: this.index + 1 };
	}

	/** A block's output shows only once it has been answered or skipped. */
	revealed(id: T): boolean {
		return this.outcomes.has(id);
	}

	/** Records the current block as answered (right or wrong) and moves on. */
	answer(correct: boolean): void {
		this.finish(correct ? "right" : "wrong");
	}

	skip(): void {
		this.finish("skipped");
	}

	private finish(o: Outcome): void {
		if (this.finished) return;
		this.outcomes.set(this.ids[this.index], o);
		this.index++;
	}

	score(): PredictScore {
		let correct = 0;
		let wrong = 0;
		let skipped = 0;
		for (const o of this.outcomes.values()) {
			if (o === "right") correct++;
			else if (o === "wrong") wrong++;
			else skipped++;
		}
		return { correct, wrong, skipped, total: this.ids.length };
	}
}
