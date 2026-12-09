# Test record: Brief Coder 1.1.0

Run on 2026-10-26, Windows 11 Pro (10.0.26300), Node 24.5, Obsidian 1.14.5 desktop.

## 1. Unit tests (`npm run test:unit`, also in CI)

101 tests, all passing. New in 1.1.0:

| File | Covers |
|---|---|
| `tests/bridge.test.ts` | The bridge over real stdio: off by default, `initialize`/`tools/list`, scoped listing and search (Arabic normalised), `read_note`, code blocks, every path escape (`..`, absolute, drive letters, `.obsidian`, private folders, case tricks, junctions out of the vault), held proposals that leave notes untouched, refusal cases, `list_changes`. |
| `tests/agent.test.ts` | Accept, reject and revert; conflicts on accept; "you win" on revert; refusing unsafe paths and paths outside the bridge's folders; SHA-256 matches Node's; line diff and hunks; a 5,000-line diff under 500 ms. |
| `tests/i18n.test.ts` | Every `t("…")` string in `src/` has Arabic text, Arabic keeps every `{placeholder}`, English fallback; trusted-folder parsing and matching. |
| `tests/prune.test.ts` | Build caches unused for 14 days and run folders a crash left behind are removed; fresh ones stay. |

`npm test` also runs real snippets in every language installed on the machine (`tests/runners.test.ts`). On this
machine: 22 passed (Python, JavaScript, TypeScript, Shell, Perl, Rust, Java, SQL, PowerShell and the runner behaviour
tests), 31 skipped because the language isn't installed.

That run found one bug that 1.0.1 has too (the base commit fails the same way): on Windows, **Stop never finished**
when a Git Bash block had started a background job (`sleep 300 &`). The background job held the output pipes open.
Fixed: once the program itself exits after Stop, the run ends (Stop now takes about 1.3 s in that test). The
background job itself still outlives Stop on Windows. Git Bash moves it out of the Windows process tree, so
`taskkill /T` can't reach it. That's a known limit; the test checks it only on macOS and Linux.

## 2. Obsidian's directory lint

`eslint-plugin-obsidianmd` 0.4.2 (recommended config, the rules the directory's review bot uses) over `src/`:
**0 errors.** The remaining warnings are:

- `no-undef` for `process`/`NodeJS`: false positives in TypeScript files.
- `prefer-window-timers` in code that also runs under Node in tests.
- `prefer-create-el` in `pagedText.ts`, which uses plain DOM so it can be unit-tested.
- The 1.13 declarative settings API: needs `minAppVersion` 1.13.

## 3. Real runs in Obsidian

The test used a separate Obsidian profile (`--user-data-dir=D:\WaslTest\obsidian-profile`) and a fresh vault at
`D:\WaslTest\obsidian-test-vault`. Nothing touched the everyday Obsidian profile or its vaults. The run was driven
through the Chrome DevTools protocol: it clicked the real buttons, read the real DOM and took screenshots.

| Check | Result |
|---|---|
| Plugin enables from restricted mode, all 8 commands registered | ✓ (5.8 ms first enable; 33 ms for a later disable + enable cycle) |
| Python block (Reading view) | ✓ `[0, 1, 4, 9, 16]`, Finished · 95–105 ms |
| JavaScript block | ✓ Node.js on desktop |
| HTML block | ✓ sandboxed iframe, `console.log` reaches the output |
| Typed input (`input()`) | ✓ "Name? Ahmad / Hi Ahmad" |
| Bash block (Git Bash) | ✓ three lines over 3.15 s, streamed |
| Endless `print` loop, then Stop | ✓ 76 frames in the measured second during the flood; Stop in about 0.3 s; 6.87 M earlier characters dropped by the output limit; no `python.exe` left behind |
| Code file (`tool.py`) via *Run current code file* | ✓ |
| Live Preview bars | ✓ (drawn for blocks on screen only) |
| Note outside trusted folders | ✓ dialog shows the note path and the code; Cancel runs nothing |
| Note inside trusted folders | ✓ runs without a dialog |
| *Run all code blocks in this note* | ✓ asks once: "Run 6 code blocks… Python ×3, JavaScript, HTML, Shell" |
| Screen reader status (`role=status`, `aria-live=polite`), input label | ✓ |
| Arabic interface (Obsidian language: العربية) + right-to-left vault | ✓ bar, status, commands and Agent changes in Arabic; code left to right; Arabic output line right to left; mixed line left to right ([screenshot](arabic-rtl.png)) |
| Mobile emulation (`app.emulateMobile(true)`) | ✓ Run only on JavaScript and HTML; JS ran in the sandboxed worker |
| Sandbox in the built (minified) worker | ✓ `typeof require, process, app, document` are all `undefined`; timers work |
| Bridge config written from settings | ✓ `bridge.json` matches the settings |
| Agent via MCP (Node client → installed `coder-bridge.mjs`) | ✓ six tools; Arabic search; `Private/` and `.obsidian/` refused; proposal held, note untouched |
| Notice for a new proposal, click opens Agent changes | ✓ |
| Diff, Accept, then Revert | ✓ note changed, then restored exactly; the new note went to the trash ([screenshot](agent-changes.png)) |
| Revert after you edit an accepted note | ✓ your edit kept ("Skipped: you edited it after accepting"), other file reverted |

### Bugs the real runs found (all fixed, then re-run)

1. The Agent changes view never rendered: a field named `open` replaced `View.open()`.
2. Clicking a notice's padding didn't open the view, because `noticeEl` is only the text since Obsidian 1.8.
3. Arabic output lines kept the panel's direction. `unicode-bidi` isn't inherited, so it now sits on the page blocks.
4. In a right-to-left vault, Obsidian mirrored code blocks. Code with the bar now stays left to right.
5. `import()` of Node's built-in modules doesn't resolve in Obsidian's renderer, so every desktop run failed. Unit tests
   can't see this, because they run under Node. It's back to a guarded `require()`.

### Notes as sites: manual checks for the next run in Obsidian

The unit and integration tests cover these paths under Node (PHP's built-in server and a headless browser for the
page frame). These checks are for the next release run inside Obsidian; they haven't been run there yet.

| Check | Expected |
|---|---|
| PHP block marked `file="save.php"`, Run | Page rendered in the output, **Source** shows the HTML, **Request** panel opens |
| PHP page that sleeps, then the bar's **Stop** | Run ends at once as Stopped; the port no longer answers |
| Time limit set to 2 s, a PHP page that sleeps 10 s | Stopped after 2 s, server gone |
| `curl http://127.0.0.1:<port>/save.php` from a terminal while the page is up | `403 Forbidden`; the note's CSS file still loads |
| Form in an HTML block that posts to `save.php` (same note) | The PHP page's answer replaces the HTML page |
| HTML block linking `css/store.css` from a `file=` block | The style applies |
| JavaScript block with `prompt()` at the top | The input box asks; the page runs again with the answer |
| JavaScript page with a button whose click handler calls `prompt()` | The frame's own dialog; the click isn't lost |
| JavaScript page left open past the time limit | Still live; **Run** again replaces it |
| HTML block with `alert()` and `prompt()` | Real dialogs, as before this feature |
| Vault `.html` file with `prompt()` in Preview | A real dialog; the view doesn't freeze |
| Vault `.html` file linking an image over 5 MB | One notice names the file left out |
| Request panel in a popout window | Builds and sends |
| **Predict** on a PHP page and on a DOM JavaScript block | The page's text (and Source for PHP) is compared; the note's panels are untouched |
| Note outside trusted folders, PHP block with other `file=` blocks | The dialog lists the other files |
| **Trace** on a Python block with nested loops, in Reading view and in Live Preview | Counts beside each line, aligned with it; `for i in range(3):` shows 4; **×** removes them |
| **Trace** on a JavaScript block with `n="1,10,100"` | Three columns side by side; three `── n = … ──` sections in the output |
| **Trace** on a C fragment with `call="sum_to(n)" n="1,10"` (Mac or Linux, gcc or clang) | Return values printed, loop line shows 1 and 10 |
| **Trace** with `call="f(1); evil()"` | A notice refuses the call; nothing runs |
| **Trace** in a note outside trusted folders, block with `call=` and `n=` | The dialog shows the code, then `call:` and `n =` lines |
| **Trace** in an Arabic (RTL) vault | Counts read left to right, beside the code's lines |
| Edit a line of a traced block in Live Preview | The counts go (they belonged to the old code) |
| MySQL service stopped; a `sql` block with `CREATE TABLE … AUTO_INCREMENT … ENGINE=InnoDB` and inserts, and a PHP page that lists rows with `new PDO("mysql:host=localhost;dbname=…")` | Rows show; one blue line says SQLite was used |
| The same page, edited to insert a row, Run twice | The second run starts from the note's SQL again (one inserted row, not two) |
| Settings → Check with PHP installed | Under PHP, a line says whether `pdo_sqlite` is on (with the php.ini fix when it isn't) |
| JavaScript block `require("http").createServer(…).listen(8080)` | The page shows; status stays running; **Stop** ends it and the port closes |
| A `css file="style.css"` block linked from an HTML block, a DOM JavaScript block, a PHP page and an Express page (`express.static`) | All four show the styles; Source on the PHP page still shows the `<link>` |
| Two server blocks on the same port | The second says its port was in use and shows on another port |
| Block with `const express = require("express")` and `express.static(path.join(__dirname, "public"))`, plus `file="public/index.html"` | One prompt names `express`; on **Install** npm's output shows, then the page; a second run doesn't ask |
| The same prompt, **Cancel** | Nothing installed; the run says which packages are missing |
| A server block running, then quit Obsidian | No `node` process left behind (Task Manager / `ps`) |

## 4. Not verified

- **macOS, Linux, iOS and Android hardware.** Only Windows was run here. Mobile was checked with Obsidian's mobile
  emulation, which hides Node.js the same way, but not on a real phone.
- **Obsidian versions other than 1.14.5,** including the new minimum, 1.8.7.
- **A screen reader in use.** The attributes are checked, but not the experience with NVDA or VoiceOver.
- **Claude Code and Raqeeb connected for real.** The bridge was driven by a scripted MCP client and the unit tests,
  not by either agent.
- **Languages not installed here** (Go, C, C++, Ruby, PHP, Kotlin, Swift and others) weren't run.
- **A Git Bash background job (`cmd &`) on Windows still outlives Stop** (see section 1).
