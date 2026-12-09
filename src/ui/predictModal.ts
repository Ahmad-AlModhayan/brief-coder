import { App, Modal, Setting } from "obsidian";
import { t } from "../i18n";
import type { BlockTarget } from "../main";
import type { PredictDiff, PredictRun } from "../predict/compare";
import { runPredict } from "../predict/flow";
import { PredictScore, PredictWalk, StoredScore, scorePercent } from "../predict/walk";

export interface PredictOptions {
	targets: BlockTarget[];
	/** Walk every block (true) or guess one block (false). */
	all: boolean;
	/** Runs a block privately, so its output never shows in the note. null: it did not run. */
	run: (target: BlockTarget) => Promise<PredictRun | null>;
	lastScore?: StoredScore;
	/** Called with the final score of a walk. */
	onFinished?: (score: PredictScore) => void;
	/** Stops anything still running when the dialog closes. */
	onClose?: () => void;
}

/** "Predict" for one block and "Predict all in this note": type the output you expect, run, see the diff. Writes nothing to the note. */
export class PredictModal extends Modal {
	private walk: PredictWalk;
	private byId = new Map<string, BlockTarget>();
	private busy = false;
	private finishedReported = false;
	private ignoreWhitespace = true;
	private sourceMode = false;

	constructor(app: App, private o: PredictOptions) {
		super(app);
		o.targets.forEach((x, i) => this.byId.set(String(i), x));
		this.walk = new PredictWalk(o.targets.map((_, i) => String(i)));
	}

	onOpen(): void {
		this.modalEl.addClass("coder-predict");
		this.renderQuestion();
	}

	onClose(): void {
		this.o.onClose?.();
		this.reportFinished();
		this.contentEl.empty();
	}

	private reportFinished(): void {
		// Only a walk taken to the end is a score; a single block isn't one.
		if (this.finishedReported || !this.o.all || !this.walk.finished) return;
		this.finishedReported = true;
		this.o.onFinished?.(this.walk.score());
	}

	private renderQuestion(): void {
		const cur = this.walk.current;
		if (!cur) return this.renderScore();
		const target = this.byId.get(cur.id)!;
		const root = this.contentEl;
		root.empty();
		this.titleEl.setText(this.o.all ? t("Predict {n} of {total}", { n: cur.position, total: this.walk.total }) : t("Predict the output"));
		if (this.o.all && cur.position === 1 && this.o.lastScore) {
			root.createEl("p", { cls: "coder-predict-last", text: describeLast(this.o.lastScore) });
		}
		root.createEl("pre", { cls: "coder-predict-code", text: target.code });
		const box = root.createEl("textarea", {
			cls: "coder-predict-box",
			attr: { rows: "5", placeholder: t("Type the output you expect, line by line"), "aria-label": t("What will it print?"), spellcheck: "false", dir: "auto" },
		});
		new Setting(root).setName(t("Ignore whitespace differences")).addToggle((tg) => tg.setValue(this.ignoreWhitespace).onChange((v) => (this.ignoreWhitespace = v)));
		if (/^html?$/i.test(target.fence)) {
			new Setting(root).setName(t("Compare the raw HTML source")).addToggle((tg) => tg.setValue(this.sourceMode).onChange((v) => (this.sourceMode = v)));
		}
		const status = root.createDiv({ cls: "coder-predict-status", attr: { role: "status", "aria-live": "polite" } });
		const buttons = new Setting(root);
		let go: HTMLButtonElement | null = null;
		let skip: HTMLButtonElement | null = null;
		buttons.addButton((b) => {
			b.setButtonText(t("Run and compare")).setCta().onClick(() => void submit());
			go = b.buttonEl;
		});
		if (this.o.all) {
			buttons.addButton((b) => {
				b.setButtonText(t("Skip")).onClick(() => {
					if (this.busy) return;
					this.walk.skip();
					this.renderQuestion();
				});
				skip = b.buttonEl;
			});
		}
		const submit = async () => {
			if (this.busy) return;
			this.busy = true;
			if (go) go.disabled = true;
			if (skip) skip.disabled = true;
			status.setText(t("Running…"));
			try {
				const result = await runPredict(
					this.walk,
					box.value,
					{ ignoreWhitespace: this.ignoreWhitespace, mode: this.sourceMode ? "source" : "text" },
					() => this.o.run(target),
				);
				this.renderResult(target, box.value, result.diff);
			} catch {
				status.setText(t("Couldn't run this block."));
				if (go) go.disabled = false;
				if (skip) skip.disabled = false;
			} finally {
				this.busy = false;
			}
		};
		window.setTimeout(() => box.focus(), 0);
	}

	private renderResult(target: BlockTarget, guess: string, diff: PredictDiff): void {
		const root = this.contentEl;
		root.empty();
		const pos = this.o.all ? this.walk.score().correct + this.walk.score().wrong + this.walk.score().skipped : 1;
		this.titleEl.setText(this.o.all ? t("Predict {n} of {total}", { n: pos, total: this.walk.total }) : t("Predict the output"));
		root.createEl("p", {
			cls: `coder-predict-verdict ${diff.match ? "is-right" : "is-wrong"}`,
			text: diff.match ? `✓ ${t("It matches.")}` : `✗ ${t("It doesn't match.")}`,
			attr: { role: "status" },
		});
		const list = root.createDiv({ cls: "coder-predict-diff", attr: { role: "list" } });
		if (!diff.rows.length) list.createDiv({ cls: "coder-predict-row is-empty", text: t("(no output)") });
		for (const row of diff.rows) {
			const el = list.createDiv({ cls: `coder-predict-row is-${row.mark}`, attr: { role: "listitem" } });
			el.createSpan({ cls: "coder-predict-mark", text: row.mark === "ok" ? "✓" : "✗", attr: { "aria-hidden": "true" } });
			const label = row.mark === "missing" ? t("expected, not printed") : row.mark === "extra" ? t("printed, not expected") : "";
			if (label) el.createSpan({ cls: "coder-predict-label", text: label });
			el.createSpan({ cls: "coder-predict-line", text: row.text === "" ? " " : row.text });
		}
		if (guess.trim() === "" && diff.rows.length) root.createEl("p", { cls: "coder-predict-hint", text: t("You left the box empty.") });
		void target;
		new Setting(root).addButton((b) =>
			b
				.setButtonText(this.o.all && !this.walk.finished ? t("Next") : this.o.all ? t("See score") : t("Close"))
				.setCta()
				.onClick(() => {
					if (!this.o.all) return this.close();
					this.renderQuestion();
				}),
		);
	}

	private renderScore(): void {
		const root = this.contentEl;
		root.empty();
		const s = this.walk.score();
		this.reportFinished();
		this.titleEl.setText(t("Your score"));
		const answered = s.correct + s.wrong;
		const pct = scorePercent(s);
		root.createEl("p", {
			cls: "coder-predict-score",
			text: answered ? t("{correct} of {answered} right ({percent}%)", { correct: s.correct, answered, percent: pct ?? 0 }) : t("Nothing was answered."),
		});
		if (s.skipped) root.createEl("p", { text: t("{n} skipped", { n: s.skipped }) });
		root.createEl("p", { cls: "coder-predict-hint", text: t("Nothing was written to the note.") });
		new Setting(root).addButton((b) => b.setButtonText(t("Close")).setCta().onClick(() => this.close()));
	}
}

export function describeLast(s: StoredScore): string {
	const answered = s.correct + s.wrong;
	return answered
		? t("Last score for this note: {correct} of {answered} right ({percent}%)", { correct: s.correct, answered, percent: scorePercent(s) ?? 0 })
		: t("Last time you skipped every block.");
}
