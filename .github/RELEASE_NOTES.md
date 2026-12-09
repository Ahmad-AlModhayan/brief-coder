Notes as small sites, Predict and Trace. Desktop unless it says otherwise.

- **Predict:** each runnable block has a **Predict** button. Type the output you expect, run it, and see a line diff of your guess against what it printed. **Predict all in this note** walks every block in order and ends with a score. Nothing is written to the note.
- **Trace:** Python, JavaScript and C blocks have a **Trace** button that shows how many times each line ran, beside the code. `n="1,10,100"` runs the block once per value and shows the counts side by side; `call="fun(5)"` runs a fragment and prints the call's value.
- **Notes as sites:** a block marked `file="save.php"` becomes that file in a temporary web root for the note, so includes and relative paths work.
- **PHP pages:** PHP runs behind PHP's built-in server on 127.0.0.1 and shows rendered, with a Source toggle, a request panel (method, query, POST fields, cookies), links and forms, redirects and sessions.
- **PDO without MySQL:** when no MySQL server answers, a `mysql:` PDO connection uses SQLite, seeded from the note's `sql` blocks, with a one-line notice.
- **Node servers:** a JavaScript block that calls `.listen(port)` keeps running and its page shows in the output, bound to 127.0.0.1. Missing npm packages are named in one prompt and installed on yes.
- **Styles:** a `css file="style.css"` block styles every page that links it: HTML blocks, DOM JavaScript, PHP pages and Node server pages.
- **DOM JavaScript** (desktop and mobile): JavaScript that uses `document` or `window` runs in a sandboxed page on the note's HTML block, with its CSS and scripts.
- **HTML files** in the vault open rendered, with a Preview / Source toggle.
- More file types open by default (`txt`, `log`, `csv`, `tsv`, `conf`, `env`, `tex`, `diff` and more); text files wrap long lines.

The full list is in [CHANGELOG.md](https://github.com/Ahmad-AlModhayan/brief-coder/blob/main/CHANGELOG.md).

**Install:** with BRAT (`Ahmad-AlModhayan/brief-coder`), or download `main.js`, `manifest.json` and `styles.css` below into your vault's `plugins/brief-coder/` folder inside Obsidian's configuration folder (`.obsidian` by default). For the agent bridge, also put `coder-bridge.mjs` there.
