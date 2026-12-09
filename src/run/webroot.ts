/**
 * One temporary web root per note (desktop): the note's `file=` blocks written as real files, so
 * `include_once`, `require` and relative links resolve. It is rebuilt from the note's current blocks
 * before each run, and removed once nothing uses it (no run in progress, no server).
 */
import { t } from "../i18n";
import { LanguageDef } from "../languages";
import { CoderSettings } from "../settings";
import { PhpServer } from "./php";
import { rewritePdo, sqliteNotice, takeSqliteMarker, writePdoShim } from "./pdo";
import { candidates, holdTemp, loadNode, resolveCommand, runEnv } from "./process";
import type { SiteFile } from "./site";

export class Site {
	root = "";
	sessionDir = "";
	base = "";
	server: PhpServer | null = null;
	/** Runs in progress that use the root. */
	refs = 0;
	/** Paths written by the last build, to remove the ones that left the note. */
	written = new Set<string>();
	/** Where server output that isn't a page goes (the session of the block that ran last). */
	log: (text: string) => void = () => undefined;
	/** Where the server's notices go (a run that used SQLite for a `mysql:` PDO). */
	info: (text: string) => void = () => undefined;
	/** The note's Node servers (blocks that listen); Stop all, unload and quit end them. */
	nodes = new Set<{ stopServer(): Promise<void> }>();
	starting: Promise<PhpServer> | null = null;
	/** Builds of the root run one after another, so two runs at once never make two roots. */
	queue: Promise<void> = Promise.resolve();

	constructor(readonly key: string) {}
}

export class SiteRegistry {
	private sites = new Map<string, Site>();

	/** Builds (or rebuilds) the root of a note from its files. Call `release` when the run is over. */
	async open(key: string, files: readonly SiteFile[]): Promise<Site> {
		const { fs, path, os } = await loadNode();
		let found = this.sites.get(key);
		if (!found) this.sites.set(key, (found = new Site(key)));
		const site = found;
		site.refs++;
		const build = async (): Promise<void> => {
			if (!site.base || !fs.existsSync(site.base)) {
				// The long form of the path (no Windows short names like RUNNER~1): it is what PHP prints, so it can be cut from output.
				site.base = await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), "brief-coder-site-")));
				holdTemp(site.base, true);
				site.root = path.join(site.base, "www");
				site.sessionDir = path.join(site.base, "sessions");
				await fs.promises.mkdir(site.root, { recursive: true });
				await fs.promises.mkdir(site.sessionDir, { recursive: true });
				site.written.clear();
			}
			// A root in use stays fresh for the temp cleanup of other Obsidian windows (see pruneTemp).
			const now = new Date();
			await fs.promises.utimes(site.base, now, now).catch(() => undefined);
			const next = new Set<string>();
			for (const file of files) {
				// The copy of a PHP file makes its PDO connections through the stand-in (see pdo.ts); the note doesn't change.
				const f = /\.(?:php|phtml|inc)$/i.test(file.path) ? { ...file, code: rewritePdo(file.code) } : file;
				const target = path.join(site.root, ...f.path.split("/"));
				if (!target.startsWith(site.root + path.sep)) continue; // belt and braces: safeWebPath already refused these
				await fs.promises.mkdir(path.dirname(target), { recursive: true });
				const same = (await fs.promises.readFile(target, "utf8").catch(() => null)) === f.code;
				if (!same) await fs.promises.writeFile(target, f.code, "utf8");
				next.add(f.path);
			}
			for (const old of site.written) if (!next.has(old)) await fs.promises.rm(path.join(site.root, ...old.split("/")), { force: true });
			site.written = next;
		};
		const turn = site.queue.then(build, build);
		site.queue = turn.catch(() => undefined);
		try {
			await turn;
			return site;
		} catch (e) {
			this.release(site);
			throw e;
		}
	}

	release(site: Site): void {
		site.refs = Math.max(0, site.refs - 1);
		void this.cleanup(site);
	}

	/** Removes the root once nothing runs in it and no server serves it. */
	private async cleanup(site: Site): Promise<void> {
		if (site.refs > 0 || site.server?.alive || site.starting) return;
		if (this.sites.get(site.key) === site) this.sites.delete(site.key);
		if (!site.base) return;
		const { fs } = await loadNode();
		const base = site.base;
		site.base = "";
		await fs.promises.rm(base, { recursive: true, force: true }).catch(() => undefined);
		holdTemp(base, false);
	}

	/** The note's PHP server: started on first use, then reused by every run of the note. */
	async php(site: Site, lang: LanguageDef, settings: CoderSettings): Promise<PhpServer> {
		if (site.server?.alive) return site.server;
		site.starting ??= (async () => {
			const env = await runEnv();
			const { path } = await loadNode();
			const cmd = resolveCommand(candidates(lang, settings, "run"), env);
			if (!cmd) throw new Error(t("PHP isn't installed, or Obsidian can't find it."));
			const prepend = await writePdoShim(site.base);
			const server = await PhpServer.start({
				exe: cmd.exe,
				pre: cmd.pre,
				root: site.root,
				sessionDir: site.sessionDir,
				router: path.join(site.base, "router.php"),
				env,
				onLog: (raw) => {
					const { text, found } = takeSqliteMarker(raw);
					if (found) site.info(`${sqliteNotice()}\n`);
					if (text.trim()) site.log(text);
				},
				prepend,
			});
			site.server = server;
			// A server that ends on its own (a crash, or killed from outside) takes the root with it.
			server.onExit(() => {
				if (site.server === server) site.server = null;
				void this.cleanup(site);
			});
			return server;
		})().finally(() => (site.starting = null));
		return site.starting;
	}

	has(key: string): boolean {
		return this.sites.has(key);
	}

	get size(): number {
		return this.sites.size;
	}

	/** Ends the note's server, and removes its root once no run uses it. */
	async stop(key: string): Promise<void> {
		const site = this.sites.get(key);
		if (!site) return;
		const server = site.server ?? (await site.starting?.catch(() => null)) ?? null;
		site.server = null;
		await server?.stop();
		await this.cleanup(site);
	}

	/** Ends every server (Stop all, unload, quit), Node servers too. */
	async stopAll(): Promise<void> {
		await Promise.all(Array.from(this.sites.values(), (s) => Promise.all(Array.from(s.nodes, (n) => n.stopServer()))));
		await Promise.all(Array.from(this.sites.keys(), (k) => this.stop(k)));
	}
}
