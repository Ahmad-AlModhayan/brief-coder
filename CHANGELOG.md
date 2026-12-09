# Changelog

Each release is on the [releases page](https://github.com/Ahmad-AlModhayan/brief-coder/releases), with `main.js`,
`manifest.json`, `styles.css` and `coder-bridge.mjs` attached. Versions follow [Semantic Versioning](https://semver.org/);
tags have no `v` prefix, as Obsidian requires.

## 1.2.0 (2026-12-09)

Notes as small sites (PHP pages, DOM JavaScript, Node servers, PDO with a SQLite fallback), Predict, Trace, and more file types.

- **Predict.** Each runnable code block has a **Predict** button: type the output you expect, run it, and see a line diff of your guess against what it printed. The command **Predict all in this note** walks every runnable block in order, hides each block's earlier output in the note until you answer, and ends with a score. Nothing is written to the note, and a note's last score is remembered.
- Predict runs are private: the note's own output panels are untouched, **Stop all running code** stops them, and closing the dialog stops them too. A program that asks for input gets an empty input, so it never waits. A block that can't start (a missing tool, say) doesn't count as a wrong answer.
- HTML pages compare by their visible text (no title, head, scripts or styles; one line per block, one line per table row), or by the raw HTML if you choose.
- Notes as sites: a block marked `file="save.php"` becomes that file in one temporary web root per note (nested folders, also in lists and callouts; `..` and absolute paths are refused). A marked block runs from the web root, so `include_once` and relative paths work.
- PHP blocks run as pages behind `php -S` on a free port of 127.0.0.1 (desktop): rendered output with a Source toggle, red warnings, a request panel for the method, query string, POST fields and cookies, links and forms that stay on the note's server, followed redirects, sessions that last until the server stops, and Reset session. The server ends with Stop all running code, Stop server, unload and quit.
- JavaScript that uses `document`, `window`, `alert`, `prompt` or `confirm` runs in a sandboxed page frame (desktop and mobile) on the note's HTML block (`page="…"`, else the nearest above, else blank), with its linked CSS and scripts. Console output, errors and alerts show in the output; `prompt` and `confirm` use the input box. `js page` and `js worker` override the guess.
- Vault `.html` and `.htm` files open rendered, with a Preview / Source toggle; relative CSS, scripts and images load from the vault, links to other vault HTML files open in the same view, the page refreshes on save, and a setting picks the view that opens first. Outside trusted folders scripts stay off until you allow them.
- Safety for the PHP server: the block's Stop and the time limit end the request and the server; PHP runs only for requests that carry the server's secret (another program or a browser page gets 403, static files still load); the server is checked to be ours after it starts; responses are capped at the output limit and time out.
- A live JavaScript page isn't cut off by the time limit, and Run on it starts it again. `prompt` and `confirm` use the input box only while the page loads; after that, and in HTML blocks, PHP pages and HTML files, they are the frame's own dialogs. HTML blocks keep real `alert` dialogs.
- HTML blocks get the note's `file=` stylesheets, scripts and images, and in a note with PHP files their links and forms go to the note's server. Predict works on PHP pages, `file=` includes and DOM JavaScript.
- **Trace.** Python, JavaScript and C blocks have a **Trace** button (desktop): it runs the block and shows how many times each line ran, beside its lines in Reading view and Live Preview. Loop headers count their tests (`for i in range(n)` shows n + 1). `n="1,10,100"` runs the block once per value and shows the counts side by side; `call="fun(5)"` runs a fragment and prints the call's value, so a C function needs no `main`. The counts clear with the output or the next run, and nothing is written to the note. `call=` must be one plain call, and the dialog that asks before running shows it with the `n` values.
- Polish from the check in Obsidian: Predict gives each PHP page its own fresh session, so a visit counter starts at 1 and Run's session is left as it was; a live JavaScript page's header reads "page is live" instead of counting seconds; the labels in Predict's mismatch rows are readable; **Run all** and **Predict all** are in the command palette in Reading view too; and a PHP page keeps showing until the next one has loaded after Send or a link, instead of going blank.
- PDO without MySQL: when no MySQL server answers, a `mysql:` PDO connection is served by a SQLite database seeded from the note's `sql` and `file="*.sql"` blocks, rebuilt on each run, with a one-line notice. Prepared statements, `bindValue`, `fetch`, `query`, `rowCount` after a SELECT, `ERRMODE_EXCEPTION` and `PDOException` behave as with MySQL for the common cases; `SET NAMES` and `NOW()` work. The seed translates what SQLite rejects (`AUTO_INCREMENT`, `ENGINE=…`, `UNSIGNED`, comments, collations, `ENUM`, inline indexes) and reports a line it still refuses. A real MySQL server that answers is used instead. Settings → Check shows whether PHP has `pdo_sqlite`.
- Node servers: a JavaScript block that calls `.listen(port)` keeps running from the note's web root (`__dirname` is the web root) and its page shows in the output, with the request panel. It binds to 127.0.0.1, and a taken port is swapped for a free one, with a line saying so. Missing packages are named in one prompt and, on yes, installed with npm into Brief Coder's cache folder and reused. Stop, Stop all running code, unload and quit end the server and its children.
- PHP pages and Node server pages show their stylesheets: each stylesheet a page links on its server is put inside the page (Obsidian's style rule refuses stylesheets from 127.0.0.1 in the frame), `@import`s included, and images in the CSS still load from the server. Source and Predict use the page as sent.
- PHP settings that name a path are quoted, so a Windows temp folder with a short name (`RUNNER~1`) no longer breaks PHP sessions and the PDO stand-in, and temp folders use their long path, so a web root is cut from PHP's messages there too.
- Ask before running lists the note's other files for every block that runs from the web root, PDO and server blocks included.

- More file types open by default: text (`txt`, `log`, `rst`, `adoc`, `text`), data (`csv`, `tsv`, `json5`, `ndjson`), config
  (`conf`, `cfg`, `env`, `properties`, `gradle`, `tf`, `hcl`, `sass`), `tex`, `diff`, `patch`, `sol`, `vb`, `erl`, `pas`, `asm`, and
  the types the language table already knew (`pm`, `hh`, `hxx`, `csx`, `psm1`, `gvy`, `sc`, `cljs`, `cljc`, `mli`, `lsp`, `f95`, `f03`, `applescript`).
- A saved list gains the new types once. A type you removed stays removed, and types you added stay.
- Text files wrap long lines by default, with their own setting, and have no Run button.
- Files over 5 MB open read-only, with a notice.
- The README states what Obsidian doesn't allow: hidden files and files with no extension don't open.
- Jupyter notebooks (`.ipynb`, format 4) open in a read-only view on desktop and mobile: markdown, code with syntax colours, and saved text, images and errors. Brief Coder doesn't write to the file, and opening one never runs its code.
- Saved HTML and scripts stay blocked until you press **Trust this notebook**, then show in a sandboxed frame. Trust is per notebook, can be revoked, and ends if the file changes.
- Malformed files and other notebook formats get a clear message. Large notebooks draw only the cells near the screen.
- If another plugin handles `.ipynb`, it keeps it. If you listed `ipynb` under Code files, it stays in the text editor.
- The agent bridge still can't read `.ipynb` files.
- CI's size limit for `main.js` goes from 100 KiB to 150 KiB, and the README no longer promises "under 100 KB".

## 1.1.2 (2026-11-04)

Fixes for the Obsidian Community directory review. No new features.

- Releases come with signed build provenance (GitHub artifact attestations) for each attached file.
- Running code checks for Obsidian for desktop before it loads any Node.js module.
- On Obsidian 1.13 and later, the settings are searchable from Obsidian's settings search. Older versions show
  them as before.
- The stylesheet no longer uses `!important`.
- The README says when Brief Coder uses the clipboard.

## 1.1.1 (2026-11-03)

Fixes ahead of the Obsidian Community directory submission. No new features.

- The HTML preview's height is set through a CSS variable instead of an inline style. Dragging its edge works as before.
- Accepted agent changes to an existing note are written with Obsidian's `Vault.process`.
- **Copy config** for the agent bridge always passes `--config-dir`, so it's right for vaults with a custom
  configuration folder too.
- Settings no longer name `.obsidian` as the hidden folder agents can't read; it's "Obsidian's configuration folder",
  whatever it's called.
- Window timers, and Obsidian's DOM helpers in the output view, as the plugin guidelines ask.
- A changelog, and a FAQ in the README.

## 1.1.0 (2026-10-26)

Obsidian Coder is now **Brief Coder**, ready for the community directory.

- **New name and ID.** The directory doesn't allow "Obsidian" in plugin names, so the plugin is now Brief Coder
  (`brief-coder`). Settings from `coder-studio` are imported on first start.
- **Trusted folders.** Notes outside the folders you trust show their code and ask before running. **Run all code
  blocks in this note** asks once and names what will run.
- **Arabic interface.** Brief Coder follows Obsidian's language. Code stays left to right in right-to-left vaults, and
  Arabic output lines read right to left.
- **Agent bridge (off by default).** `coder-bridge.mjs` is a local MCP server for Claude Code, Raqeeb and other agents.
  They can search and read the folders you share, and propose note changes that wait in **Agent changes** for your
  Accept, Reject or Revert. No network, no port.
- **Screen readers** hear run status changes, and the input box is labelled.
- **Tidier temp files.** Build caches unused for 14 days, and run folders left by a crash, are cleaned up.
- Needs Obsidian 1.8.7 or newer.

## 1.0.1 (2026-10-02)

A performance update: lighter on long notes, phones and memory.

- **Faster typing in code blocks.** Only the block you're typing in is read again, not the whole note.
- **HTML previews load once**, and only when they're on screen.
- **Nothing runs in the background.** The 10-minute clean-up timer is gone.
- **Opening code files no longer adds to memory.** Syntax colours are set up once per language.
- Disabling the plugin also frees its stored output.

## 1.0.0 (2026-10-02)

First release, as Obsidian Coder (`coder-studio`).

- **Run and Copy on every code block** in Reading view and Live Preview, with live output, a box for typed input,
  Stop, exit status and timing.
- **40 languages** on desktop, using the tools installed on your computer. **JavaScript and HTML** also run on phones
  and tablets.
- **Code files** open in an editor with your theme's syntax colours. **Ctrl/Cmd + Enter** runs them.
- **Light by design:** a few milliseconds of startup work, and Obsidian stays smooth while a program prints hundreds
  of thousands of lines.
