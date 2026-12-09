/**
 * PDO without MySQL: the SQL helpers (pure), and PHP blocks whose `mysql:` connection lands on SQLite,
 * run through the same path the Run button uses. The PHP parts skip when PHP isn't installed.
 */
import { strict as assert } from "node:assert";
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { languageById } from "../src/languages";
import { PDO_SHIM_CODE, mysqlToSqlite, pdoSeed, rewritePdo, seedSql, splitSql, takeSqliteMarker, usesPdo } from "../src/run/pdo";
import { iniArg } from "../src/run/php";
import { detect } from "../src/run/process";
import { BlockContext, startRun } from "../src/run/runner";
import { RunSession } from "../src/run/session";
import { siteBlocks, siteFiles } from "../src/run/site";
import { SiteRegistry } from "../src/run/webroot";
import { DEFAULT_SETTINGS } from "../src/settings";
import { parseFenceInfo } from "../src/util/fence";

describe("SQL for SQLite", () => {
	it("splits statements, keeping semicolons in strings and dropping comments", () => {
		const sql = "-- users\nCREATE TABLE a (x TEXT); # mysql comment\nINSERT INTO a VALUES ('a;b'), (\"c;d\"); /* block; */ INSERT INTO `a;` VALUES ('it''s');\n\n;";
		assert.deepEqual(splitSql(sql), ["CREATE TABLE a (x TEXT)", "INSERT INTO a VALUES ('a;b'), (\"c;d\")", "INSERT INTO `a;` VALUES ('it''s')"]);
	});

	it("an AUTO_INCREMENT column becomes SQLite's row id, and table options go", () => {
		const out = mysqlToSqlite(
			"CREATE TABLE `users` (\n `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT,\n `name` VARCHAR(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'full name',\n `role` ENUM('admin','user') DEFAULT 'user',\n `seen` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,\n PRIMARY KEY (`id`) USING BTREE,\n UNIQUE KEY `uniq_name` (`name`),\n KEY `idx_role` (`role`)\n) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4",
		);
		assert.equal(
			out,
			"CREATE TABLE `users` (\n  `id` INTEGER NOT NULL,\n  `name` VARCHAR(50) NOT NULL,\n  `role` TEXT DEFAULT 'user',\n  `seen` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,\n  PRIMARY KEY (`id`),\n  UNIQUE (`name`)\n)",
		);
		assert.equal(mysqlToSqlite("CREATE TABLE p (id INT AUTO_INCREMENT PRIMARY KEY, price DECIMAL(10,2))"), "CREATE TABLE p (\n  id INTEGER PRIMARY KEY,\n  price DECIMAL(10,2)\n)");
	});

	it("MySQL-only statements are dropped, the rest kept as written", () => {
		for (const s of ["CREATE DATABASE shop", "USE shop", "SET NAMES utf8mb4", "LOCK TABLES `a` WRITE", "UNLOCK TABLES", "DROP DATABASE IF EXISTS shop"]) assert.equal(mysqlToSqlite(s), null, s);
		assert.equal(mysqlToSqlite("INSERT IGNORE INTO a VALUES (1)"), "INSERT OR IGNORE INTO a VALUES (1)");
		assert.equal(mysqlToSqlite("SELECT `name` FROM users WHERE id = 1"), "SELECT `name` FROM users WHERE id = 1");
	});

	it("the seed is the note's sql blocks and *.sql files, in order", () => {
		const note = "```sql\nCREATE TABLE a (x INT);\n```\n```php\necho 1;\n```\n```text file=\"seed.sql\"\nINSERT INTO a VALUES (1);\n```\n```mysql\nINSERT INTO a VALUES (2)\n```";
		const sql = seedSql(siteBlocks(note));
		assert.deepEqual(JSON.parse(pdoSeed(sql, "SQL seed")), {
			label: "SQL seed",
			statements: ["CREATE TABLE a (\n  x INT\n)", "INSERT INTO a VALUES (1)", "INSERT INTO a VALUES (2)"],
		});
	});

	it("only the copies of PHP files change: new PDO( and extends PDO point at the stand-in", () => {
		assert.equal(rewritePdo('$db = new PDO("mysql:host=localhost", "root", "");\n$x = new \\PDO($dsn);'), '$db = new \\BriefCoder\\PDO("mysql:host=localhost", "root", "");\n$x = new \\BriefCoder\\PDO($dsn);');
		assert.equal(rewritePdo("class Db extends PDO {}"), "class Db extends \\BriefCoder\\PDO {}");
		assert.equal(rewritePdo("$s = new PDOStatement(); PDO::FETCH_ASSOC;"), "$s = new PDOStatement(); PDO::FETCH_ASSOC;");
		assert.equal(usesPdo('$pdo = new PDO("mysql:")'), true);
		assert.equal(usesPdo("echo 'PDO';"), false);
	});

	it("the SQLite marker is cut from the server's stderr", () => {
		assert.deepEqual(takeSqliteMarker("a\n[brief-coder] sqlite-fallback\nb\n"), { text: "a\nb\n", found: true });
		assert.deepEqual(takeSqliteMarker("Warning: x\n"), { text: "Warning: x\n", found: false });
	});
});

// ---------- PHP ----------

const registry = new SiteRegistry();
after(async () => {
	await registry.stopAll();
});

const hasPhp = async () => (await detect(languageById("php")!, DEFAULT_SETTINGS)) !== null;
/** The SQLite stand-in needs PHP's pdo_sqlite (off in some PHP builds, such as a CI runner's); without it the plugin says so instead. */
const hasPdoSqlite = async () =>
	(await hasPhp()) && /yes/.test(await new Promise<string>((r) => cp.execFile("php", ["-r", "echo extension_loaded('pdo_sqlite') ? 'yes' : 'no';"], (_e, out) => r(out ?? ""))));

const stream = (s: RunSession, kind: string) => s.buffer.chunks.filter((c) => c.kind === kind).map((c) => c.text).join("");

/** Runs one block of a note the way Run does: `index` counts every block of the note. */
async function runNote(note: string, index: number, key: string) {
	const blocks = siteBlocks(note);
	const b = blocks[index];
	const lang = languageById(b.lang)!;
	const session = new RunSession(`${key}|${index}`, 200_000);
	const ctx: BlockContext = {
		noteKey: key,
		registry,
		files: siteFiles(blocks).files,
		file: b.info.file,
		info: parseFenceInfo(b.info.file ? `${b.lang} file="${b.info.file}"` : b.lang),
		pageHtml: "",
		sql: seedSql(blocks),
	};
	await startRun({ session, lang, code: b.code, settings: DEFAULT_SETTINGS, desktop: true, isBlock: true, block: ctx });
	return { session, out: stream(session, "out"), err: session.buffer.chunks.filter((c) => c.kind === "err").map((c) => c.text).join(""), info: session.buffer.chunks.filter((c) => c.kind === "info").map((c) => c.text).join("") };
}

const SCHEMA = [
	"```sql",
	"CREATE DATABASE IF NOT EXISTS shop;",
	"USE shop;",
	"CREATE TABLE products (",
	"  id INT(11) NOT NULL AUTO_INCREMENT PRIMARY KEY,",
	"  name VARCHAR(100) NOT NULL,",
	"  price DECIMAL(10,2) UNSIGNED",
	") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;",
	"INSERT INTO products (name, price) VALUES ('Apple', 1.50), ('Banana', 0.75), ('Pineapple', 3.20);",
	"```",
	'```php file="db.php"',
	"<?php",
	'$pdo = new PDO("mysql:host=127.0.0.1;port=1;dbname=shop;charset=utf8mb4", "root", "", [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);',
	'$pdo->exec("SET NAMES utf8mb4");',
	"```",
].join("\n");

describe("PDO falls back to SQLite", () => {
	it("connects, and a query loop reads the seeded rows; the output says SQLite was used", { timeout: 60_000 }, async (t) => {
		if (!(await hasPdoSqlite())) return t.skip("PHP or its pdo_sqlite isn't installed here");
		const note = `${SCHEMA}\n\`\`\`php file="list.php"\n<?php require 'db.php';\nforeach ($pdo->query("SELECT id, name FROM products ORDER BY id") as $row) echo $row['id'] . ':' . $row['name'] . "\\n";\n\`\`\``;
		const { session, out, info, err } = await runNote(note, 2, "pdo-list.md");
		assert.equal(session.status, "done", out);
		assert.match(out, /^1:Apple\n2:Banana\n3:Pineapple\n/);
		assert.match(info, /No MySQL server answered.*SQLite/);
		assert.equal(err, "");
		await registry.stop("pdo-list.md");
	});

	it("a prepared SELECT with LIKE, by ? and by :name, with bindValue; rowCount counts as MySQL does", { timeout: 60_000 }, async (t) => {
		if (!(await hasPdoSqlite())) return t.skip("PHP or its pdo_sqlite isn't installed here");
		const page = [
			'```php file="find.php"',
			"<?php require 'db.php';",
			'$s = $pdo->prepare("SELECT name FROM products WHERE name LIKE ? ORDER BY name");',
			'$s->execute(["%apple%"]);',
			'echo implode(",", $s->fetchAll(PDO::FETCH_COLUMN)), "|", $s->rowCount(), "\\n";',
			'$s = $pdo->prepare("SELECT name, price FROM products WHERE name LIKE :q AND price > :min");',
			'$s->bindValue(":q", "B%");',
			'$s->bindValue(":min", 0.5);',
			"$s->execute();",
			'$row = $s->fetch();',
			'echo $row["name"], " ", $row["price"], " ", $s->rowCount(), "\\n";',
			'$pdo->prepare("INSERT INTO products (name, price) VALUES (?, ?)")->execute(["Cherry", 5]);',
			'echo "new id ", $pdo->lastInsertId(), "\\n";',
			"```",
		].join("\n");
		const { session, out } = await runNote(`${SCHEMA}\n${page}`, 2, "pdo-find.md");
		assert.equal(session.status, "done", out);
		assert.equal(out, "Apple,Pineapple|2\nBanana 0.75 1\nnew id 4\n");
		// Each run starts from the note's SQL again: Cherry is gone.
		const again = await runNote(`${SCHEMA}\n${page}`, 2, "pdo-find.md");
		assert.equal(again.out, out);
		await registry.stop("pdo-find.md");
	});

	it("an error is a PDOException that the page can catch (ERRMODE_EXCEPTION)", { timeout: 60_000 }, async (t) => {
		if (!(await hasPdoSqlite())) return t.skip("PHP or its pdo_sqlite isn't installed here");
		const page = [
			'```php file="err.php"',
			"<?php require 'db.php';",
			'try { $pdo->query("SELECT * FROM missing_table"); echo "no error"; }',
			'catch (PDOException $e) { echo "caught: ", get_class($e), " ", (str_contains($e->getMessage(), "missing_table") ? "names the table" : $e->getMessage()); }',
			"```",
		].join("\n");
		const { session, out } = await runNote(`${SCHEMA}\n${page}`, 2, "pdo-err.md");
		assert.equal(session.status, "done", out);
		assert.equal(out, "caught: PDOException names the table");
		await registry.stop("pdo-err.md");
	});

	it("a command-line PHP block (it reads STDIN) falls back too; a bad seed line is reported and the rest still runs", { timeout: 60_000 }, async (t) => {
		if (!(await hasPdoSqlite())) return t.skip("PHP or its pdo_sqlite isn't installed here");
		const note = [
			"```sql",
			"CREATE TABLE t (id INT AUTO_INCREMENT PRIMARY KEY, v TEXT);",
			"THIS IS NOT SQL;",
			"INSERT INTO t (v) VALUES ('kept');",
			"```",
			"```php",
			'$pdo = new PDO("mysql:host=127.0.0.1;port=1;dbname=x", "root", "");',
			'$line = fgets(STDIN);',
			'echo $pdo->query("SELECT v FROM t")->fetchColumn(), "\\n";',
			"```",
		].join("\n");
		const session = new RunSession("pdo-cli.md|1", 200_000);
		const blocks = siteBlocks(note);
		const b = blocks[1];
		await startRun({
			session,
			lang: languageById("php")!,
			code: b.code,
			settings: DEFAULT_SETTINGS,
			desktop: true,
			isBlock: true,
			closeStdin: true,
			block: { noteKey: "pdo-cli.md", registry, files: [], info: parseFenceInfo("php"), pageHtml: "", sql: seedSql(blocks) },
		});
		const text = session.buffer.toString();
		assert.equal(session.status, "done", text);
		assert.match(text, /kept\n/);
		assert.match(text, /THIS IS NOT SQL/);
		assert.match(text, /No MySQL server answered/);
		await registry.stop("pdo-cli.md");
	});

	it("a MySQL server that answers is used instead (the decision, with a listener standing in for it)", { timeout: 60_000 }, async (t) => {
		if (!(await hasPhp())) return t.skip("PHP isn't installed here");
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-coder-pdotest-"));
		try {
			fs.writeFileSync(path.join(dir, "shim.php"), PDO_SHIM_CODE);
			const listener = net.createServer((s) => s.destroy());
			await new Promise<void>((r) => listener.listen(0, "127.0.0.1", () => r()));
			const open = (listener.address() as net.AddressInfo).port;
			const closed = await new Promise<number>((r) => {
				const s = net.createServer();
				s.listen(0, "127.0.0.1", () => {
					const p = (s.address() as net.AddressInfo).port;
					s.close(() => r(p));
				});
			});
			const script = `<?php var_export([\\BriefCoder\\mysql_reachable("mysql:host=127.0.0.1;port=${open};dbname=x"), \\BriefCoder\\mysql_reachable("mysql:host=127.0.0.1;port=${closed}"), \\BriefCoder\\mysql_reachable("sqlite::memory:x")]);`;
			fs.writeFileSync(path.join(dir, "decide.php"), script);
			const out = await new Promise<string>((resolve, reject) => {
				cp.execFile("php", ["-d", iniArg("auto_prepend_file", path.join(dir, "shim.php")), path.join(dir, "decide.php")], (e, stdout) => (e ? reject(e) : resolve(stdout)));
			}).finally(() => listener.close());
			const hasMysql = /true/.test(await new Promise<string>((r) => cp.execFile("php", ["-r", "var_export(extension_loaded('pdo_mysql'));"], (_e, s) => r(s))));
			// Without pdo_mysql there is no MySQL to use, whatever answers.
			assert.equal(out.replace(/\s+/g, " ").trim(), `array ( 0 => ${hasMysql}, 1 => false, 2 => false, )`);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
