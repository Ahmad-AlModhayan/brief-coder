/**
 * PDO without MySQL (desktop): a `mysql:` connection that no MySQL server answers is served by a
 * SQLite database beside the note's web root, seeded from the note's `sql` blocks and `file="*.sql"`
 * blocks, and rebuilt on each run.
 *
 * PHP can't change what `new PDO(...)` makes, so the copies of the note's PHP files in the web root
 * say `new \BriefCoder\PDO(...)` instead (the note itself never changes; line numbers stay the same).
 * `\BriefCoder\PDO` extends `\PDO` and lives in a small file PHP loads before every script
 * (`-d auto_prepend_file`). It uses a real MySQL server when one answers, and SQLite otherwise.
 *
 * The SQL helpers here are pure (unit-tested); the file helpers load Node's modules through loadNode().
 */
import { t } from "../i18n";
import type { SiteBlock } from "./site";

/** The prepended file, the seed and the database, in the note's folder beside the web root (never served). */
export const PDO_SHIM = "brief-coder-pdo.php";
export const PDO_SEED = "pdo-seed.json";
export const PDO_DB = "pdo.sqlite";
/** What the prepended file prints on stderr when it opened SQLite (the plugin shows a translated notice instead). */
export const SQLITE_MARKER = "[brief-coder] sqlite-fallback";

const SQL_LANGS = new Set(["sql", "mysql", "sqlite", "sqlite3", "mariadb"]);

/** The note's SQL, in note order: `sql` blocks and blocks marked `file="*.sql"`. */
export function seedSql(blocks: readonly SiteBlock[]): string {
	return blocks
		.filter((b) => SQL_LANGS.has(b.lang) || /\.sql$/i.test(b.info.file ?? ""))
		.map((b) => b.code)
		.join("\n;\n");
}

/** PHP that makes a PDO connection. */
export function usesPdo(code: string): boolean {
	return /\bnew\s+\\?PDO\s*\(|\bextends\s+\\?PDO\b/i.test(code);
}

/** The PHP with `new PDO(` (and `extends PDO`) pointing at `\BriefCoder\PDO`. Lines stay where they were. */
export function rewritePdo(code: string): string {
	return code.replace(/\bnew(\s+)\\?PDO(\s*\()/gi, "new$1\\BriefCoder\\PDO$2").replace(/\bextends(\s+)\\?PDO\b/gi, "extends$1\\BriefCoder\\PDO");
}

/**
 * SQL text as statements: split on `;` outside strings, quoted names and comments. Comments are
 * dropped (MySQL's `#` comments are an error in SQLite), and so are empty statements.
 */
export function splitSql(sql: string): string[] {
	const out: string[] = [];
	let cur = "";
	let i = 0;
	const n = sql.length;
	const push = () => {
		const s = cur.trim();
		if (s) out.push(s);
		cur = "";
	};
	while (i < n) {
		const c = sql[i];
		const next = sql[i + 1] ?? "";
		if (c === "'" || c === '"' || c === "`") {
			let j = i + 1;
			while (j < n) {
				if (sql[j] === "\\" && c !== "`") j += 2;
				else if (sql[j] === c && sql[j + 1] === c) j += 2;
				else if (sql[j] === c) break;
				else j++;
			}
			cur += sql.slice(i, j + 1);
			i = j + 1;
		} else if ((c === "-" && next === "-" && /[\s]|^$/.test(sql[i + 2] ?? "")) || c === "#") {
			while (i < n && sql[i] !== "\n") i++;
		} else if (c === "/" && next === "*") {
			const end = sql.indexOf("*/", i + 2);
			i = end < 0 ? n : end + 2;
			cur += " ";
		} else if (c === ";") {
			push();
			i++;
		} else {
			cur += c;
			i++;
		}
	}
	push();
	return out;
}

/** The top-level parts of a parenthesised list, split on commas outside parentheses and quotes. */
function topLevelParts(body: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < body.length; i++) {
		const c = body[i];
		if (c === "'" || c === '"' || c === "`") {
			let j = i + 1;
			while (j < body.length && body[j] !== c) j += body[j] === "\\" && c !== "`" ? 2 : 1;
			i = j;
		} else if (c === "(") depth++;
		else if (c === ")") depth--;
		else if (c === "," && depth === 0) {
			parts.push(body.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(body.slice(start));
	return parts.map((p) => p.trim()).filter(Boolean);
}

/** Where the parenthesis at `open` closes (quotes skipped), or -1. */
function closingParen(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const c = text[i];
		if (c === "'" || c === '"' || c === "`") {
			let j = i + 1;
			while (j < text.length && text[j] !== c) j += text[j] === "\\" && c !== "`" ? 2 : 1;
			i = j;
		} else if (c === "(") depth++;
		else if (c === ")" && --depth === 0) return i;
	}
	return -1;
}

const QUOTED = String.raw`'(?:[^'\\]|\\.|'')*'`;

/** One column of a MySQL CREATE TABLE, as SQLite takes it. */
function sqliteColumn(col: string): string {
	let c = col;
	// An AUTO_INCREMENT column becomes INTEGER: with PRIMARY KEY (on the column or the table) that is SQLite's own row id, numbered the same way.
	if (/\bAUTO_INCREMENT\b/i.test(c)) {
		c = c.replace(/^((?:`[^`]+`|"[^"]+"|\w+)\s+)\w+(?:\s*\([^)]*\))?/, "$1INTEGER").replace(/\s*\bAUTO_INCREMENT\b/gi, "");
	}
	return c
		.replace(new RegExp(String.raw`^((?:\x60[^\x60]+\x60|"[^"]+"|\w+)\s+)(?:ENUM|SET)\s*\((?:${QUOTED}|[^)'])*\)`, "i"), "$1TEXT")
		.replace(new RegExp(String.raw`\s+COMMENT\s+${QUOTED}`, "gi"), "")
		.replace(/\s+(?:CHARACTER\s+SET|CHARSET)\s+\w+/gi, "")
		.replace(/\s+COLLATE\s+\w+/gi, "")
		.replace(/\s+ON\s+UPDATE\s+CURRENT_TIMESTAMP(?:\s*\(\s*\d*\s*\))?/gi, "")
		.replace(/\s+(?:UNSIGNED|ZEROFILL)\b/gi, "");
}

/**
 * One MySQL statement as SQLite takes it, or null for a statement SQLite has no use for (`CREATE
 * DATABASE`, `USE`, `SET NAMES`, `LOCK TABLES`). Only what SQLite rejects is changed: AUTO_INCREMENT
 * columns, table options (`ENGINE=…`), `UNSIGNED`, column comments, character sets and collations,
 * `ON UPDATE CURRENT_TIMESTAMP`, ENUM and SET types, and indexes declared inside CREATE TABLE.
 * Backticks, `INT(11)` and the rest SQLite already accepts.
 */
export function mysqlToSqlite(stmt: string): string | null {
	const s = stmt.trim();
	if (/^(?:CREATE\s+(?:DATABASE|SCHEMA)|DROP\s+(?:DATABASE|SCHEMA)|USE|SET|LOCK\s+TABLES?|UNLOCK\s+TABLES?)\b/i.test(s)) return null;
	if (/^INSERT\s+IGNORE\b/i.test(s)) return s.replace(/^INSERT\s+IGNORE\b/i, "INSERT OR IGNORE");
	const head = /^CREATE\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`[^`]+`|"[^"]+"|[\w.]+)\s*\(/i.exec(s);
	if (!head) return s;
	const open = head[0].length - 1;
	const close = closingParen(s, open);
	if (close < 0) return s;
	const items = topLevelParts(s.slice(open + 1, close)).flatMap((item) => {
		if (/^(?:FULLTEXT\s+|SPATIAL\s+)?(?:KEY|INDEX)\b/i.test(item)) return [];
		const unique = /^UNIQUE\s+(?:KEY|INDEX)\s*(?:(?:`[^`]+`|"[^"]+"|\w+)\s*)?(\(.*\))\s*$/is.exec(item);
		if (unique) return [`UNIQUE ${unique[1]}`];
		if (/^(?:PRIMARY\s+KEY|CONSTRAINT|FOREIGN\s+KEY|CHECK|UNIQUE)\b/i.test(item)) return [item.replace(/\s+USING\s+(?:BTREE|HASH)\b/gi, "")];
		return [sqliteColumn(item)];
	});
	// What follows the closing parenthesis is MySQL's table options (ENGINE=…, DEFAULT CHARSET=…): SQLite has none of them.
	return `${s.slice(0, open)}(\n  ${items.join(",\n  ")}\n)`;
}

/** The seed the prepended file runs on a fresh database: the note's SQL as SQLite statements, with the label its errors start with. */
export function pdoSeed(sql: string, label: string): string {
	const statements = splitSql(sql).flatMap((s) => {
		const t = mysqlToSqlite(s);
		return t ? [t] : [];
	});
	return JSON.stringify({ label, statements });
}

/** The one line a run that used SQLite gets. */
export const sqliteNotice = (): string => t("No MySQL server answered, so this ran with SQLite, seeded from the note's SQL.");

/** Cuts the prepended file's marker lines out of stderr text; `found` says whether there was one. */
export function takeSqliteMarker(text: string): { text: string; found: boolean } {
	let found = false;
	const rest = text.replace(/^\[brief-coder\] sqlite-fallback[ \t]*(?:\r?\n|$)/gm, () => {
		found = true;
		return "";
	});
	return { text: rest, found };
}

/**
 * The file PHP runs before every script of the note. Everything is declared conditionally, because
 * the built-in server runs it twice per request (before the router and before the page).
 */
export const PDO_SHIM_CODE = String.raw`<?php
// Brief Coder: a mysql: PDO that no MySQL server answers is served by SQLite.
namespace BriefCoder;

if (!\class_exists('BriefCoder\PDO', false)) {
	/** Whether a MySQL server takes a connection for this DSN (with pdo_mysql loaded). */
	function mysql_reachable($dsn) {
		if (!\extension_loaded('pdo_mysql')) return false;
		$params = [];
		foreach (\explode(';', (string) \substr((string) $dsn, 6)) as $part) {
			$kv = \explode('=', $part, 2);
			if (\count($kv) === 2) $params[\strtolower(\trim($kv[0]))] = \trim($kv[1]);
		}
		if (isset($params['unix_socket'])) return @\file_exists($params['unix_socket']);
		$host = isset($params['host']) && $params['host'] !== '' ? $params['host'] : 'localhost';
		$port = isset($params['port']) && (int) $params['port'] > 0 ? (int) $params['port'] : 3306;
		if ($host === 'localhost' && \DIRECTORY_SEPARATOR === '/') {
			$socket = (string) \ini_get('pdo_mysql.default_socket');
			if ($socket !== '' && @\file_exists($socket)) return true;
		}
		$fp = @\fsockopen($host === 'localhost' ? '127.0.0.1' : $host, $port, $errno, $errstr, 0.5);
		if (!$fp) return false;
		\fclose($fp);
		return true;
	}

	/** SQLite counts no rows for a SELECT; MySQL counts the rows it returned. rowCount() counts them the same way. */
	class Statement extends \PDOStatement {
		private $bcDb;
		private $bcValues = [];
		private $bcArgs = null;

		protected function __construct($db) {
			$this->bcDb = $db;
		}

		#[\ReturnTypeWillChange]
		public function bindValue($param, $value, $type = \PDO::PARAM_STR) {
			$this->bcValues[$param] = [$value, $type];
			return parent::bindValue($param, $value, $type);
		}

		#[\ReturnTypeWillChange]
		public function bindParam($param, &$var, $type = \PDO::PARAM_STR, $maxLength = 0, $driverOptions = null) {
			$this->bcValues[$param] = [&$var, $type];
			return parent::bindParam($param, $var, $type, $maxLength, $driverOptions);
		}

		#[\ReturnTypeWillChange]
		public function execute($params = null) {
			$this->bcArgs = $params;
			return $params === null ? parent::execute() : parent::execute($params);
		}

		#[\ReturnTypeWillChange]
		public function rowCount() {
			$n = parent::rowCount();
			if ($n !== 0 || !\preg_match('/^\s*(?:SELECT|WITH)\b/i', $this->queryString)) return $n;
			try {
				$count = $this->bcDb->prepare('SELECT COUNT(*) FROM (' . \rtrim(\trim($this->queryString), ';') . ')');
				if ($this->bcArgs !== null) $count->execute($this->bcArgs);
				else {
					foreach ($this->bcValues as $p => $v) $count->bindValue($p, $v[0], $v[1]);
					$count->execute();
				}
				return (int) $count->fetchColumn();
			} catch (\Throwable $e) {
				return $n;
			}
		}
	}

	class PDO extends \PDO {
		private $bcSqlite = false;
		private static $bcTold = false;

		public function __construct($dsn, $username = null, $password = null, $options = null) {
			$dsn = (string) $dsn;
			if (\stripos($dsn, 'mysql:') !== 0) {
				parent::__construct($dsn, $username, $password, $options);
				return;
			}
			if (mysql_reachable($dsn)) {
				try {
					parent::__construct($dsn, $username, $password, $options);
					return;
				} catch (\PDOException $e) {
					// 2002/2006: the server went away before it answered. Anything else (a wrong password, no such database) is its answer.
					if (!\in_array((int) $e->getCode(), [2002, 2006], true)) throw $e;
				}
			}
			if (!\extension_loaded('pdo_sqlite')) {
				throw new \PDOException('No MySQL server answered, and PHP has no pdo_sqlite to stand in for it. Turn it on in php.ini: extension=pdo_sqlite');
			}
			$file = __DIR__ . \DIRECTORY_SEPARATOR . 'pdo.sqlite';
			$fresh = !\is_file($file);
			parent::__construct('sqlite:' . $file);
			$this->bcSqlite = true;
			$keep = [\PDO::ATTR_ERRMODE, \PDO::ATTR_DEFAULT_FETCH_MODE, \PDO::ATTR_CASE, \PDO::ATTR_ORACLE_NULLS, \PDO::ATTR_STRINGIFY_FETCHES];
			foreach ((array) $options as $k => $v) {
				if (!\in_array($k, $keep, true)) continue;
				try {
					$this->setAttribute($k, $v);
				} catch (\Throwable $e) {
				}
			}
			$this->setAttribute(\PDO::ATTR_STATEMENT_CLASS, [Statement::class, [$this]]);
			$this->setAttribute(\PDO::ATTR_TIMEOUT, 5);
			$this->bcFunctions();
			if (!self::$bcTold) {
				self::$bcTold = true;
				@\file_put_contents('php://stderr', "[brief-coder] sqlite-fallback\n");
			}
			if ($fresh) $this->bcSeed();
		}

		/** MySQL's date functions, which SQLite doesn't have. */
		private function bcFunctions() {
			$fns = [
				'NOW' => function () { return \date('Y-m-d H:i:s'); },
				'CURDATE' => function () { return \date('Y-m-d'); },
				'CURTIME' => function () { return \date('H:i:s'); },
				'UNIX_TIMESTAMP' => function () { return \time(); },
			];
			foreach ($fns as $name => $fn) {
				try {
					@$this->sqliteCreateFunction($name, $fn, 0);
				} catch (\Throwable $e) {
				}
			}
		}

		/** Runs the note's SQL on a fresh database, statement by statement; a failed one is reported and the rest still run. */
		private function bcSeed() {
			$seed = __DIR__ . \DIRECTORY_SEPARATOR . 'pdo-seed.json';
			$data = \is_file($seed) ? \json_decode((string) \file_get_contents($seed), true) : null;
			if (!\is_array($data) || empty($data['statements'])) return;
			$mode = $this->getAttribute(\PDO::ATTR_ERRMODE);
			$this->setAttribute(\PDO::ATTR_ERRMODE, \PDO::ERRMODE_EXCEPTION);
			parent::beginTransaction();
			foreach ($data['statements'] as $sql) {
				try {
					parent::exec($sql);
				} catch (\PDOException $e) {
					$line = \preg_replace('/\s+/', ' ', $sql);
					if (\strlen($line) > 80) $line = \substr($line, 0, 77) . '...';
					@\file_put_contents('php://stderr', $data['label'] . ': ' . $e->getMessage() . ' (' . $line . ")\n");
				}
			}
			parent::commit();
			$this->setAttribute(\PDO::ATTR_ERRMODE, $mode);
		}

		/** SET NAMES, USE and the like mean nothing to SQLite: they succeed and do nothing. */
		private function bcMysqlOnly($sql) {
			return $this->bcSqlite && \preg_match('/^\s*(?:SET|USE)\s/i', (string) $sql);
		}

		#[\ReturnTypeWillChange]
		public function exec($statement) {
			return $this->bcMysqlOnly($statement) ? 0 : parent::exec($statement);
		}

		#[\ReturnTypeWillChange]
		public function query($query, $fetchMode = null, ...$fetchModeArgs) {
			if ($this->bcMysqlOnly($query)) $query = 'SELECT 1 WHERE 0';
			return $fetchMode === null ? parent::query($query) : parent::query($query, $fetchMode, ...$fetchModeArgs);
		}
	}
}
`;

/**
 * Before a PHP run: the prepended file and the seed are written, and the database is removed, so the
 * run starts from the note's SQL as it is now. `base` is the note's folder beside the web root.
 */
export async function preparePdo(base: string, sql: string, label: string): Promise<void> {
	const { loadNode } = await import("./process");
	const { fs, path } = await loadNode();
	await writeIfChanged(path.join(base, PDO_SHIM), PDO_SHIM_CODE);
	await fs.promises.writeFile(path.join(base, PDO_SEED), pdoSeed(sql, label), "utf8");
	await fs.promises.rm(path.join(base, PDO_DB), { force: true });
}

/** Writes the prepended file when it isn't there yet (the PHP server needs it from its first request). */
export async function writePdoShim(base: string): Promise<string> {
	const { loadNode } = await import("./process");
	const { path } = await loadNode();
	const file = path.join(base, PDO_SHIM);
	await writeIfChanged(file, PDO_SHIM_CODE);
	return file;
}

async function writeIfChanged(file: string, text: string): Promise<void> {
	const { loadNode } = await import("./process");
	const { fs } = await loadNode();
	if ((await fs.promises.readFile(file, "utf8").catch(() => null)) !== text) await fs.promises.writeFile(file, text, "utf8");
}

/** Whether this PHP has pdo_sqlite (settings check): true, false, or null when PHP couldn't be asked. */
export async function phpHasPdoSqlite(exe: string, pre: string[], env: NodeJS.ProcessEnv): Promise<boolean | null> {
	const { spawnSmart } = await import("./process");
	return new Promise((resolve) => {
		let out = "";
		let child: import("child_process").ChildProcess;
		try {
			child = spawnSmart(exe, [...pre, "-r", "echo extension_loaded('pdo_sqlite') ? 'yes' : 'no';"], { env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
		} catch {
			resolve(null);
			return;
		}
		const timer = window.setTimeout(() => {
			child.kill();
			resolve(null);
		}, 8000);
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (d: string) => (out += d));
		child.on("error", () => {
			window.clearTimeout(timer);
			resolve(null);
		});
		child.on("close", () => {
			window.clearTimeout(timer);
			resolve(/yes/.test(out) ? true : /no/.test(out) ? false : null);
		});
	});
}
