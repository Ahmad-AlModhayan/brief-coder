# Brief Coder

Run, view and edit code inside Obsidian. Every code block gets **Run** and **Copy**, output appears live under the block, and code files open in a real editor. It supports 40 languages, speaks English and Arabic, and stays light, with nothing running until you press Run.

New in 1.1: **trusted folders** for notes from other people, an **Arabic interface**, and an opt-in **agent bridge** that lets local AI agents (Claude Code, Raqeeb) read the folders you choose and *propose* note changes that wait for your Accept.

> Brief Coder was called Obsidian Coder (plugin ID `coder-studio`) until 1.0.1. The community directory doesn't allow "Obsidian" in plugin names, so it was renamed, ID included. See [Moving from Obsidian Coder](#moving-from-obsidian-coder).

![Code blocks with Run, Copy and live output](docs/code-blocks.png)

## What it does

- **Run and Copy on every code block**, in Reading view and Live Preview, including blocks inside lists and callouts.
- **Live output.**
  - Output streams in as the program prints.
  - Errors show in red, with the exit code and how long it took.
  - **Stop** ends long or stuck programs, along with anything they started.
  - Programs that ask for input (`input()`, `Scanner`, `read`) get a box to type into.
- **No boilerplate for snippets.** Go, Rust, Java, C, C++, Dart and PHP blocks run without `main`, a class or `<?php`; Brief Coder adds them for you.
- **HTML renders as a live preview**, and its `console.log` output appears with the rest.
- **Code files open in an editor.** `.py`, `.js`, `.ts`, `.go`, `.rs`, `.java`, `.c`, `.cs`, `.sh` and more get:
  - Syntax colours from your theme, line numbers, bracket matching, search and undo.
  - **Ctrl/Cmd + Enter** to run, with output below.
- **Jupyter notebooks open read-only.** `.ipynb` files show their cells and saved outputs, on desktop and on phones. See [Notebooks](#notebooks).
- **Safe with shared vaults.** Notes outside your trusted folders show their code and ask before running. Nothing ever runs on its own.
- **English and Arabic.** The interface follows Obsidian's language. Code always reads left to right, and each output line takes its own direction, so Arabic output reads right to left even in mixed text.
- **Works on phones and tablets.** JavaScript and HTML run inside Obsidian; other languages keep their Copy button.
- **Agent bridge (optional).** Local agents read only the folders you share, and any change they suggest is held for your review. See [Agent bridge](#agent-bridge).

![A Python file open in Brief Coder](docs/code-file.png)

## Languages

On desktop, Brief Coder uses the languages installed on your computer. **Settings → Brief Coder → Check** shows which ones it found.

| Group | Languages (code block names) |
| --- | --- |
| Built in, no install | JavaScript (`js`), HTML (`html`) |
| Scripting | Python (`python`, `py`), JavaScript with Node.js / Bun / Deno, TypeScript (`ts`), Shell (`bash`, `sh`), Zsh, Fish, PowerShell (`pwsh`), Batch (Windows), Ruby, PHP, Perl, Lua, R, Julia, AppleScript (macOS), SQL (`sql`, runs in a temporary SQLite database) |
| Compiled | Go, Rust, C, C++ (`cpp`), C# (`cs`), F#, Java, Kotlin, Scala, Groovy, Swift, Dart, Haskell, Elixir, Clojure, OCaml, Nim, Zig, Crystal, Racket, Common Lisp, Fortran, Octave / MATLAB |
| Copy only | CSS, JSON, YAML, TOML, XML, Dockerfile, Makefile, diff, LaTeX and about 70 more |

Blocks that Obsidian or other plugins render, such as `mermaid`, `dataview`, `tasks` and `query`, are left untouched.

## Install

Brief Coder needs Obsidian 1.8.7 or newer.

**From Community plugins**

1. Open Settings → Community plugins → Browse and search for **Brief Coder**.
2. Select **Install**, then **Enable**.

**Manually**

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Ahmad-AlModhayan/brief-coder/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/brief-coder/`.
3. Reload Obsidian and enable **Brief Coder**.

**With BRAT (optional)**

BRAT gets a new GitHub release as soon as it's out, before the directory lists it.

1. Install **BRAT** from Settings → Community plugins.
2. Run **BRAT: Add a beta plugin** and enter `Ahmad-AlModhayan/brief-coder`.
3. Enable **Brief Coder** in Settings → Community plugins.

### Moving from Obsidian Coder

The plugin ID changed from `coder-studio` to `brief-coder`, so Obsidian treats Brief Coder as a new plugin:

1. Install Brief Coder as above. On first start it imports your settings from `coder-studio` and says so.
2. Disable and remove **Obsidian Coder** (`coder-studio`) in Settings → Community plugins. With BRAT, also remove the old entry from BRAT's list, so it doesn't reinstall it.

## Using it

### Code blocks

````markdown
```python title="Squares"
print([n * n for n in range(5)])
```
````

- `title="…"` shows a name in the block's bar.
- `norun` keeps the Copy button but hides Run, for example ```` ```python norun ````.
- Output stays when you switch between Live Preview and Reading view. Clear it with **×**, or with **Clear all outputs in this note**.
- Code blocks run in the note's folder, so `open("data.csv")` reads a file next to the note. Settings can switch this to a temporary folder.

### Trace

**Trace** (beside Run, on Python, JavaScript and C blocks, desktop) runs the block and shows how many times each line ran, in a column beside its lines in Reading view and in front of each line in Live Preview. A loop header counts its tests, so `for i in range(3):` shows 4. Lines with code that never ran show 0 (Python and C); lines without code show nothing. The counts stay until the next Run or Trace, or **×**; nothing is written to the note.

````markdown
```c call="sum_to(n)" n="1,10,100"
int sum_to(int k) {
    int s = 0;
    for (int i = 1; i <= k; i++)
        s += i;
    return s;
}
```
````

- `n="1,10,100"` runs the block once per value (up to 8 whole numbers) and shows the counts side by side, one column per value, in that order. In Python and JavaScript `n` is a global variable (a block that sets its own `n` wins). In C, `n` is an `int` in the `main` Trace writes, so it works with `call=` or with bare statements, not in a block that has its own `main`.
- `call="sum_to(5)"` runs a fragment: after the block, the call runs and its value is printed (nothing for a C `void` function, or a Python `None` / JavaScript `undefined`). In C this means no `main` is needed. The call must be one plain call: a name, then names, numbers or strings in parentheses (`call='greet("Ann", 2)'`). Anything else is refused, and the dialog that asks before running shows the call and the `n` values with the code.
- How the counts are made: Python with `sys.settrace`, JavaScript with V8's precise coverage in Node.js (Trace always uses Node, also when JavaScript otherwise runs in the app), C with `gcc --coverage` (or clang) and `gcov` (or `llvm-cov gcov`). In JavaScript a line shows the count of the block its first code is in, and a function's first line shows how many times it was called; Python shows the `def` line once, when the function is defined.
- Each run's output shows in the output panel, under a `── n = 10 ──` line per value. The time limit and Stop work as for Run, and the input box feeds a program that reads input.

### Trusted folders

By default the whole vault is trusted (`/`), and code runs when you press Run, as in earlier versions. If your vault holds notes from other people (a shared or synced folder, an imported vault), list only your own folders in **Settings → Brief Coder → Trusted folders**. Code in any other note then shows the code and asks first. **Run all code blocks in this note** always asks once, and names what will run. **Ask before running** makes every run ask, wherever the note is.

### Code files

- Code files open straight from the file list.
- To make one, run **Create new code file** and type a name such as `scratch.py` or `tools/convert.js`.
- Edits save automatically, like notes. **Ctrl/Cmd + Enter**, or ▷ in the tab header, runs the file in place.
- Text, data and config files open too: `.txt`, `.log`, `.rst`, `.adoc`, `.csv`, `.tsv`, `.ndjson`, `.conf`, `.cfg`, `prod.env`, `.properties`, `.tf`, `.tex`, `.diff` and more. They have no Run button. `.txt`, `.log`, `.rst`, `.adoc` and `.text` wrap long lines; **Settings → Brief Coder → Wrap text files** turns that off, unless **Wrap long lines** is on, which covers every file. `.csv` and `.tsv` show as plain text.
- Files over 5 MB when you open them are read-only, with a notice. Nothing is written back to them while they're open that way.
- **Limits, set by Obsidian:** hidden files (`.env`, `.gitignore`) aren't part of the vault, so Obsidian can't open them; `prod.env` opens, `.env` doesn't. Files with no extension (`Dockerfile`, `Makefile`) don't open either: Obsidian picks a viewer by extension only, so opening them would mean claiming every extensionless file in the vault, binaries included.
- Types you remove from the list stay removed, and new versions only add types you haven't been offered. A type another plugin already holds stays with that plugin.

### Notebooks

`.ipynb` files (Jupyter's format 4) open in a read-only view, on desktop and mobile. Brief Coder doesn't write to the file, and opening a notebook never runs its code.

- **Shown:** markdown cells through Obsidian's renderer, code cells with syntax colours, and saved text, images and errors.
- **Blocked until you press Trust this notebook:** saved HTML and scripts. Trusted outputs show in a sandboxed frame, cut off from your vault and from Obsidian. They can still reach the internet.
- **Trust is per notebook.** It's remembered, **Revoke trust** ends it, and it ends by itself if the file changes.
- **Markdown cells are limited,** because a notebook is treated as untrusted even after you trust its outputs:
  - Raw HTML shows as text, apart from simple tags such as `<br>` and `<b>`.
  - Images in markdown show as links, so opening a notebook loads nothing from the internet. Images attached to the cell show.
  - `![[embeds]]` and `[[links]]` show as text. Code blocks show as code, so plugins such as Dataview don't run them.
- **Not supported:** format 3 and older get a clear message. Interactive widgets show as a note saying they can't be shown.
- **Who opens `.ipynb`:** if another plugin handles it, that plugin keeps it. If you added `ipynb` to **Code files**, it keeps opening as text in the editor.

### HTML

![HTML preview](docs/html-preview.png)

HTML blocks render in a sandboxed frame that grows to fit the page. Drag its bottom edge to resize it.

Opening a vault `.html` or `.htm` file shows it rendered, with a **Preview / Source** button in the tab's header; Source is the editor. Relative CSS, scripts and images load from the vault, links to other vault HTML files open in the same view, the page refreshes when you save, and its `console` output shows in a panel under it. A page outside your trusted folders (or any page, with **Ask before running**) shows with scripts off until you press **Allow scripts**. The setting **HTML files open in** picks which view comes first (Preview by default).

### Notes as sites

A block marked `file="save.php"` (or `css/store.css`, `ShoppingCart.class.php`, `public/index.html`) becomes that file in one temporary web root per note, rebuilt from the note's blocks before every run. The marked blocks can sit in lists and callouts. `..` and absolute paths are refused. Unmarked blocks run alone, as before. A block marked `file=` runs from the web root, so `include_once`, `require` and relative paths find the other files, and the bar shows the file name.

- **PHP runs as pages** (desktop): behind PHP's built-in server on a free port of 127.0.0.1, one server per note. The output shows the page rendered, with a **Source** button for the raw HTML. Output with no markup stays plain text. Warnings and errors show in red. The **Request** panel sets the method, query string, POST fields and cookies, so `page.php?q=0&name=` answers `isset` and `empty` as on a real server. Links and forms in the page go to the same server, `header("Location: …")` redirects are followed and shown, and sessions and cookies last until the server stops. **Reset session** starts over. A PHP block that reads typed input or its arguments (`STDIN`, `readline`, `$argv`, `$argc`) still runs as a command-line program. A PHP block without `file=` is served under a scratch name (`__block_….php`) that the next run removes. A page's own requests to PHP (`<img src="x.php">`, `fetch('api.php')`, XHR) don't carry the server's secret, so the server refuses them with 403; only links and forms are sent through the plugin.
- **PDO without MySQL** (desktop): when no MySQL server answers, `new PDO("mysql:host=localhost;dbname=shop", …)` is served by a SQLite database seeded from the note's `sql` blocks and `file="*.sql"` blocks, rebuilt on each run. One line in the output says so. Prepared statements (`?` and `:name`), `bindValue`, `fetch`, `query`, `rowCount` after a SELECT, `lastInsertId`, `ERRMODE_EXCEPTION` and `PDOException` work as with MySQL for the common cases, and `SET NAMES`, `NOW()` and `CURDATE()` are taken care of. The seed drops what SQLite has no use for (`CREATE DATABASE`, `USE`, `SET`) and changes only what it rejects: `AUTO_INCREMENT` columns, `ENGINE=…` and other table options, `UNSIGNED`, column comments, character sets and collations, `ENUM`, and indexes declared inside `CREATE TABLE`. A seed line SQLite still refuses is reported and the rest run. A real MySQL server that answers is used instead. To do this, the copies of the note's PHP files in the web root say `new \BriefCoder\PDO(` where the note says `new PDO(`; the note itself never changes. **Settings → Check** shows whether your PHP has `pdo_sqlite`.
- **Node servers** (desktop): a JavaScript block that calls `.listen(port)` runs from the note's web root (so `__dirname` is the web root, and `express.static(path.join(__dirname, "public"))` serves `file="public/…"` blocks) and keeps running. The output shows the page at its port, with the same **Request** panel, **Source** and **Stop server** as a PHP page; what the server prints stays in the output. The server binds to 127.0.0.1; if its port is taken, it gets a free one and the output says so. A block that loads packages (`require("express")`, `import cors from "cors"`) that aren't installed asks once, naming them; on yes, npm installs them into Brief Coder's cache folder (outside the vault: `%LOCALAPPDATA%\brief-coder\node` on Windows, `~/Library/Caches/brief-coder/node` on macOS, `~/.cache/brief-coder/node` on Linux), and later runs reuse them. Nothing is installed without the yes. Stop, Stop all running code, unload and quit end the server and the programs it started.
- **JavaScript that uses the page** (`document`, `window`, `alert`, `prompt`, `confirm`) runs in a sandboxed page frame instead of the worker, on desktop and mobile. The page is the HTML block named by `page="index.html"` (a block's `file=` or `title=`), else the nearest HTML block above, else a blank page. Linked CSS and scripts from `file=` blocks load. `console` output, errors and `alert` show in the output. `prompt` and `confirm` wait for what you type in the input box, then the page runs again with your answers. The frame stays live until Stop or the next run, so you can try the events. Write `js page` or `js worker` to override the guess.

### Commands

- Run code block at cursor
- Run all code blocks in this note
- Predict all in this note (guess each output, see a line diff and a score; nothing is written to the note). One block at a time: the **Predict** button beside Run on a runnable block does the same for that block, without a score.
- Copy code block at cursor
- Clear all outputs in this note
- Stop all running code
- Create new code file
- Run current code file
- Review agent changes

Assign hotkeys to any of them in Settings → Hotkeys.

## Agent bridge

The agent bridge gives local AI agents your notes as context without giving them your vault. It is **off by default**. Full design: [docs/AGENT_BRIDGE.md](docs/AGENT_BRIDGE.md).

![Agent changes: a held proposal with its diff](docs/agent-changes.png)

- **Read only what you share.** Agents see the folders you list, never hidden folders such as Obsidian's configuration folder, and never the folders you mark private.
- **Proposals are held.** An agent can propose new notes, edits and deletions. Nothing is written until you press **Accept** in **Agent changes**, which shows each change as a diff. **Reject** discards it. **Revert** undoes an accepted change.
- **You win.** Accept skips a note that changed since the proposal, and Revert skips a note you edited after accepting.
- **Local.** The bridge is `coder-bridge.mjs`, a small MCP server the agent starts on your computer. It talks over stdin/stdout: no port, no network, no account.

Set it up:

1. **Settings → Brief Coder → Agent bridge → Let agents read this vault.** Choose the folders to share and the ones to keep private.
2. Download `coder-bridge.mjs` from the [latest release](https://github.com/Ahmad-AlModhayan/brief-coder/releases/latest) into `<vault>/.obsidian/plugins/brief-coder/`. It needs Node.js 18 or newer.
3. Press **Copy config** in settings and add it to the agent's MCP settings. For Claude Code, put it in `.mcp.json`.

Agents get six tools: `list_notes`, `search_notes` (Arabic-aware), `read_note`, `list_code_blocks`, `propose_change` and `list_changes`. The bridge never runs code.

## Settings

![Brief Coder settings: the agent bridge](docs/settings.png)

| Setting | What it does |
| --- | --- |
| Show Run and Copy bar | Turns the bar under code blocks on or off. |
| Hide Obsidian's copy button | Avoids two copy buttons on one block. |
| Click inline code to copy | In Reading view, clicking `inline code` copies it. |
| Trusted folders | Notes in these folders run on click; others show the code and ask. `/` is the whole vault. |
| Ask before running | Asks before every run, wherever the note is. |
| Time limit | Stops programs after this many seconds. 0 means no limit. |
| Output kept per run | Keeps the newest output (200 KB by default), so endless printing can't slow Obsidian. |
| JavaScript runs with | Auto (Node.js if installed), Node.js, or the in-app sandbox. |
| HTML files open in | Preview (rendered, the default) or Source (the editor). |
| Code files | Which extensions open in Brief Coder's editor, plus line numbers, wrapping (all files, or text files only) and tab size. |
| Agent bridge | Off by default. Shared folders, private folders, whether agents may propose changes, and the config to copy. |
| Languages | Per-language command, e.g. `/opt/homebrew/bin/python3.12` or `py -3.12`. |

## Safety and disclosures

- **Code runs on your computer with your permissions**, the same as running it in a terminal. Only run code you trust, and use trusted folders if your vault contains notes from other people.
- **Nothing runs on its own.** Opening, syncing or rendering a note or a notebook never runs its code.
- **Why it needs filesystem and shell access:** running a program takes both, and Obsidian's plugin API can't start programs or write outside the vault. On desktop, `src/run/process.ts` uses Node's `fs` for the temporary files described below, and `child_process` to start the interpreter or compiler you installed, read your shell's PATH and stop a run. Scanners, including the community directory's, flag both. The agent bridge uses `fs` to read the folders you share with it and to save proposed changes in `<vault>/.coder/agent-changes`.
- **Files outside the vault:** to run code, Brief Coder writes the block to a temporary folder in your system's temp directory and starts the installed interpreter or compiler there. Temporary folders are removed after each run. A note's web root (its `file=` blocks, for PHP pages and marked blocks) lives while a run or the note's PHP server uses it, and is removed when the server stops. Build caches for C#, Scala, Nim and Crystal are kept per block and removed after 14 days unused. npm packages you agree to install for Node blocks go to Brief Coder's cache folder (see Notes as sites) and stay until you delete it.
- **Clipboard:** Brief Coder writes to the clipboard only when you press a copy button or run a copy command, and never reads from it.
- **Network:** Brief Coder collects nothing, and contacts the internet only when you say yes to installing npm packages for a Node block (npm downloads them from its registry). For PHP pages it starts PHP's built-in server on 127.0.0.1 (your own computer, on a random free port) and sends it the page requests you make, and it asks a Node block's server (also on 127.0.0.1) for its page; nothing outside your computer can reach them. Each request carries a secret only the plugin knows, so another program or a web page in your browser can't run the note's PHP (it can only read the note's static files, such as stylesheets). A Node block's server has no such secret: like a server you start yourself, other programs and browser pages on your computer can reach it while it runs. Code you run can use the network, like any program you run yourself. HTML previews run in a sandboxed frame with no access to Obsidian or your files.
- **Notebooks** are treated as untrusted. Saved HTML and scripts stay blocked until you trust that notebook, and then run in a sandboxed frame with no access to your vault or to Obsidian, though they can reach the internet. The agent bridge can't read notebooks.
- **PHP pages and servers:** the note's PHP server listens on 127.0.0.1 only, on a random free port, and runs PHP only for requests that carry its secret. A Node block's server is bound to 127.0.0.1 too (a preloaded file sets the address and swaps a taken port), and ends with the block's Stop, Stop all running code, unload and quit, and on its own when Obsidian goes away (not with the time limit: a server is meant to keep running). The PHP server ends with the block's Stop and the time limit, with Stop all running code, with **Stop server**, when the plugin unloads and when Obsidian quits. The web root is a temporary folder, removed with the server. Page frames (HTML, PHP pages, DOM JavaScript, HTML files) are sandboxed iframes with no access to the vault or to Obsidian.
- The **in-app JavaScript sandbox** runs like JavaScript in a browser tab: it has no access to your files, your vault or Obsidian.
- The **agent bridge** is off by default, runs only when an agent you configured starts it, and writes nothing to your notes until you accept a change. Any program running as you can still edit your files directly; the bridge narrows what a well-behaved agent does, it isn't a sandbox.

## Performance

Brief Coder was built to keep Obsidian fast. Measured in Obsidian 1.13 and 1.14:

- **Small:** about 211 KB, with no bundled libraries; CI fails a build over 240 KiB. The code editor and syntax colours reuse what Obsidian already ships. The Arabic interface is about 13 KB of that.
- **Quick to load:** its own startup work is a few milliseconds.
  - Desktop-only modules load the first time you press Run.
  - File types are registered in one step, so the file list refreshes once instead of 70 times.
- **Cheap in notes:**
  - A note is parsed once, however many code blocks it has. While you type, only the code block you're in is read again.
  - In Live Preview, bars are drawn only for blocks on screen.
  - Output panels are created only after a block runs, and HTML previews load only when they come on screen.
  - Typing costs about 0.06 ms per keystroke in ordinary text, and about 0.6 ms inside a code block of a 3,000-line note.
- **Large notebooks:** only cells near the screen are drawn. A notebook of 5,000 cells and 104 MB opened in under 0.5 s on a Windows PC and scrolled at over 60 frames per second.
- **Idle means idle:** no timers or file watchers run while nothing is running, and memory doesn't grow as you open notes and code files. New agent proposals are checked when you come back to Obsidian.
- **Never blocks Obsidian:**
  - Programs run in their own process; JavaScript in a background worker; HTML previews in a separate sandboxed frame.
  - Obsidian stayed above 60 frames per second while a program printed endlessly (6.8 million characters in 4 seconds). Output is drawn incrementally in small pages, and pages scrolled out of view aren't drawn at all.
  - Stop works at once, even while a program is still starting, and also ends anything the program started.
- **Faster re-runs:** an unchanged C#, Scala, Nim or Crystal block reuses its build cache, so C# re-runs take about 0.3 s instead of several seconds.

## Troubleshooting

- **"… isn't installed, or Obsidian can't find it"**: install the language, or enter its full path in Settings → Brief Coder → Languages. On macOS and Linux, Brief Coder reads your shell's PATH, so tools from Homebrew, pyenv, nvm, cargo and similar are found automatically.
- **C#** files run with **.NET 10 or newer** (`dotnet run app.cs`). On older .NET, install `dotnet-script` and set it as the C# command.
- **Java** files run directly with **Java 11 or newer**.
- **TypeScript** needs one of `tsx`, Bun, Deno or Node.js 22.6+.
- **Windows:** Python runs through the `py` launcher, and `bash` blocks use Git Bash. A background job started with `&` in a Git Bash block keeps running after Stop; end it from the Task Manager, or don't start background jobs in blocks.
- **The agent bridge says it's off:** turn on **Let agents read this vault** in settings. The bridge reads the setting on every request, so no restart is needed.

## Compared with Execute Code

[Execute Code](https://github.com/twibiral/obsidian-execute-code) is the most-used plugin for running code blocks. Brief Coder covers the same ground with a different focus:

- **Code files, not only blocks.** `.py`, `.go`, `.rs` and other files open in an editor and run with Ctrl/Cmd + Enter.
- **Light.** Nothing runs until you press Run, and Obsidian stays smooth while a program prints without end.
- **Safe with shared vaults.** Code from notes outside your trusted folders asks before it runs.

Execute Code has features Brief Coder doesn't, such as notebook-style shared state between blocks and plots drawn into the note. Pick the one that fits how you work.

## FAQ

**Does it work on phones and tablets?**
Yes. JavaScript and HTML run inside Obsidian, and code files open in the editor. Other languages need a desktop computer to run; on mobile their blocks keep the Copy button.

**Does it send my notes or code anywhere?**
No. Brief Coder collects nothing. The only connections it makes are to the servers it starts on your own computer (127.0.0.1) for PHP pages and Node servers, and, when you say yes to installing npm packages for a Node block, npm's download of them. Code you run can use the network, as any program you run yourself can.

**Is it safe to open a vault someone shared with me?**
Nothing runs when a note opens, syncs or renders. Code runs only when you press Run, and code in notes outside your trusted folders asks first and shows what will run.

**Will it slow Obsidian down?**
It shouldn't. Startup takes a few milliseconds, desktop-only parts load the first time you press Run, and nothing runs in the background while you aren't running code. See [Performance](#performance).

**Where is output kept?**
In memory only. Output isn't written into your notes, and it's dropped when you clear it, when Obsidian closes, or after ten minutes with nothing showing it.

**Why does it say a language isn't installed?**
Brief Coder runs code with the tools already on your computer. Install the language, or set its full path in Settings → Brief Coder → Languages. See [Troubleshooting](#troubleshooting).

**Do I need the agent bridge?**
No. It's off by default and only matters if you use a local AI agent such as Claude Code. See [Agent bridge](#agent-bridge).

## Architecture (C4 + UML)

### System Context (C4 Level 1)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/c4-context.dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/c4-context.light.svg">
  <img alt="Brief Coder System Context (C4 Level 1)" src="docs/diagrams/c4-context.light.svg" width="100%">
</picture>

### Containers (C4 Level 2)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/c4-containers.dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/c4-containers.light.svg">
  <img alt="Brief Coder Plugin and Agent Bridge Containers (C4 Level 2)" src="docs/diagrams/c4-containers.light.svg" width="100%">
</picture>

### Runtime Safety: Held Agent Changeset Lifecycle (UML State)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/uml-changeset-state.dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/uml-changeset-state.light.svg">
  <img alt="Brief Coder Held Agent Changeset Lifecycle (UML State Machine)" src="docs/diagrams/uml-changeset-state.light.svg" width="100%">
</picture>

<details>
<summary>Level 3 — Component Diagram: Brief Coder Obsidian Plugin (src/)</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/c4-components-plugin.dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/c4-components-plugin.light.svg">
  <img alt="Brief Coder Obsidian Plugin Components (C4 Level 3)" src="docs/diagrams/c4-components-plugin.light.svg" width="100%">
</picture>

</details>

> Diagram source: [`docs/diagrams/architecture.json`](docs/diagrams/architecture.json) (compiled into dual-theme Light & Dark SVGs).

## Development

```bash
npm install
npm run dev     # rebuilds main.js on change
npm run build   # type-check + production build
npm test        # unit tests + runs real snippets in every language installed on the machine
```

- `src/languages.ts`: the language table (names, file types, commands, snippet helpers).
- `src/run/`: desktop process runner, in-app runners, output buffer and run sessions.
- `src/ui/`: code-block bar (Reading view and Live Preview), output panel, code file editor, settings, Agent changes view.
- `src/agent/changes.ts`: held changesets (accept, reject, revert, diff).
- `src/i18n.ts`: English and Arabic interface text. A test fails if a string has no Arabic.
- `bridge/coder-bridge.mjs`: the agent bridge (MCP over stdio, no dependencies).

The test suite runs snippets in 32 languages end to end, and also covers Stop, the time limit, typed input, output limits, temporary-file cleanup, error messages, the bridge's scope rules, and accepting and reverting changesets. [docs/TESTING.md](docs/TESTING.md) records the last run inside Obsidian.

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

**Releasing:** run `npm version patch` (or `minor` / `major`), update `.github/RELEASE_NOTES.md` and [CHANGELOG.md](CHANGELOG.md), and push to `main`. GitHub Actions builds, tests and publishes the release with `main.js`, `manifest.json`, `styles.css` and `coder-bridge.mjs`.

## License

[MIT](LICENSE) © Ahmad AlModhayan
