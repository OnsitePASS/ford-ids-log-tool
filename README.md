# Ford IDS log tool (Ford IDS Diagnostic Report)

**Version in this repo:** the same code that is live today (built `index.html` SHA-256 starts with `628c14e06af318a3`).

The Ford IDS log tool (also called the IDS Log Extractor or Session Analyzer) reads Ford IDS session logs (Mazda IDS logs work too) and shows the initial DTCs, a timeline, the tests that were run, and the final scan with a before/after list. It prints Initial Scan, Final Scan and Overview reports titled **Ford IDS Diagnostic Report**.

It is **one single HTML file**. It runs fully offline in your browser. Your logs never leave your computer. A command-line version, `ids_extract.py`, gives the same results and writes the same JSON and CSV files.

- **Live app:** https://onsitepass-tools.netlify.app/ids/
- **Preview of this repo (main branch):** https://onsitepass.github.io/ford-ids-log-tool/
- **Preview of any other branch:** `https://onsitepass.github.io/ford-ids-log-tool/branches/<branch-name>/` (a `/` in a branch name becomes `-`)
- **How to use the tool:** [docs/USER-GUIDE.md](docs/USER-GUIDE.md)

The source is split into small files in `src/`. `build.py` glues them together into one `index.html`.

## What you need

- **Python 3.8 or newer**. No extra packages: `build.py` and `ids_extract.py` only use what comes with Python.
- **VS Code** (free) from https://code.visualstudio.com
- A web browser (Chrome, Edge, Safari or Firefox)
- Optional, only to run the tests: Node.js 18+, and Python with Playwright.

Check Python: open a terminal and type `python3 --version` (Mac/Linux) or `py --version` (Windows).

## Clone and open in VS Code

1. In VS Code press `Cmd+Shift+P` (Mac) or `Ctrl+Shift+P` (Windows), type **Git: Clone**, press Enter.
2. Paste `https://github.com/OnsitePASS/ford-ids-log-tool.git` and pick a folder on your computer.
3. When VS Code asks **Open cloned repository?**, click **Open**.

## GitHub Desktop

1. In GitHub Desktop choose **File > Clone repository...**, then the **GitHub.com** tab.
2. Pick **OnsitePASS/ford-ids-log-tool** and click **Clone**.
3. Click **Open in Visual Studio Code** (or press `Cmd+Shift+A` on Mac / `Ctrl+Shift+A` on Windows). If you do not see the button, go to GitHub Desktop **Settings > Integrations** and pick Visual Studio Code.
4. To try a different version, use the **Current Branch** menu at the top of GitHub Desktop. VS Code shows that branch's files right away.
5. After you change something: in GitHub Desktop type a short summary, click **Commit**, then **Push origin**. The preview link updates a few minutes later.

## Build

In VS Code:

1. Press `Cmd+Shift+B` (Mac) or `Ctrl+Shift+B` (Windows/Linux). It runs the task **Build IDS**.
2. Wait for "wrote ... index.html ... bytes" in the terminal at the bottom.
3. To open the result: `Cmd+Shift+P` / `Ctrl+Shift+P`, type **Tasks: Run Task**, pick **Open built page** (or **Build and open** to do both).

Without VS Code, open a terminal **inside the repo folder** and run:

- Mac / Linux: `python3 build.py`
- Windows: `py build.py`

**Where the output goes:** `index.html` in the repo folder (the same folder as `build.py`), plus the three icon files copied from `icons/`. They are not saved to GitHub (`index.html` and `*.png` are in `.gitignore`); GitHub builds its own copy for the preview. Double-click `index.html` to run the tool.

To write the build somewhere else: set `BUILD_OUT`, for example `BUILD_OUT=/tmp/ids/index.html python3 build.py`. `node tools/build.js` builds the same page as `IDS Log Extractor.html`.

Expected result on `main` today: 134,389 bytes, SHA-256 starts with `628c14e06af318a3`, byte-for-byte the same as the live page. On the `ids-viewer` branch the page is about 800 KB, because the Recordings viewer (the DTA's Ford IDS page, packed small) is inside it.

Note: the page links its icons at `/ids/...` (the address on the live site), so the browser-tab icon does not show on the GitHub preview. Everything else works.

## Three pages: Log Viewer, Recordings and Power Balance

The header has three pages. You never choose between them: open an IDS session (drop it, or **Open IDS Session**, or gear › **Open folder…**) and the tool sorts it. With no session, the header has no Open buttons, the Log Viewer tab is orange ("No session") and the other two are muted. Once a session is open, **Close Session** (amber) replaces them; it asks, then clears the log, recordings, Power Balance and memory and returns to the home card. The gear (Settings) is at the far right and holds **Open folder…**. The home card's **Advanced** section (collapsed by default) holds **Open files…** (individual logs / `.ddl` / `.pbl`). **Paste a log** stays open at the top of the left column, above the Logs list. The VIN comes from the session and is read-only (session line); there is no VIN menu.

- **Log Viewer** is the IDS log report, as it always was (scans, tests, timeline, before / after, print, export). Test data that the log writes as rows (for example Relative Compression `CYL 1, Difference = 0 %`) is also shown as a plain table in the Tests view.
- **Recordings (n)** shows the datalogger recordings that come with the session. `n` counts datalogger recordings only (`Recordings (0)` when none); **Power Balance (n)** (own tab, drawn in the host page) counts the Power Balance recordings. **Datalogger** recordings (`.ddl`) open in the **Ford IDS page of the Diagnostic Tool Analyzer (DTA 2.5.2)**: PID charts, math channels, overlay, readout, spectrum, inventory. That is the DTA's own code, not a copy-and-edit. **Power Balance** recordings are detected and listed as "Power Balance — viewer coming soon" with their basic info; a type nobody has seen yet is listed as "type not recognised yet". Neither fails.

How a session is read (`src/session.js`):

1. A session can be a `.zip` (a zip inside a zip is opened too), a folder, loose files, or a mix. A zip, a top-level folder, and the loose files of one drop are each one "session".
2. Logs (`.txt`, `.docx`, `.pdf`) go to the Log Viewer. Recordings (`.ddl` datalogger, `.pbl` Power Balance) go to Recordings. The other setup files IDS saves next to recordings (`.cfg .val .xml .fbk_xml .sav`) are counted and ignored.
   **The session log of an IDS session archive** (`IDS_SessionArchive~….zip`) is its **`.trs`** file (older IDS: `.tro`); there is no text log in the archive. The `.trs` holds the same lines IDS prints as "IDS Log.txt": an int32 record count, then per record two strings (a tag such as `HeaderBlock`, `TestResults_TOOLS`, `FreezeFrameData`, and the line text); a string is one length byte (`0xFF` = a uint16 length follows) and Windows-1252 text. When a session has no text / Word / PDF log, its `.trs` is turned into that text and read by the same parser (`IDSSession.trsLines`). Checked on 8 real sessions (IDS 85 to 133): every file reads to the last byte.
3. Each recording is matched to a log: by VIN (the last 8 characters in the file name, the same rule the report uses for masked VINs), else by the time the file was saved (inside the log's first-to-last time, 12 h slack), else to the only log there is. The Recordings page shows which log and how it matched.
4. A drop anywhere (including on the Recordings page) and **Open files…** all use this one path.

Layout: on a wide window (1200+ px) the Recordings page shares **one** dark header row with the page tabs (`src/viewer.js` hides the DTA's own title, page tabs, Other Tools menu and Add button). On a narrower window the header and the DTA bar stack.

How the DTA page gets in: `tools/vendor_dta.py <dta index.html>` packs a DTA build into `vendor/`. `build.py` puts it in the page and the browser unpacks it the first time it is needed. The only change to the DTA page: its Google Drive links are replaced with `about:blank` (this repo is public). To update after a DTA release: run `vendor_dta.py` on the new `index.html`, then `python3 tests/viewer_test.py`. The page has no network access (`connect-src 'none'`), so the DTA's online VIN lookup does not run here.

### Power Balance recordings (`.pbl`)

Read from real files (little-endian int32). Header: samples per channel `N`, number of cylinders, first time (ms from the trigger, negative), last time (ms), trigger sample index. Then channel blocks of `N` (value, time ms) pairs. After each block comes an int32 cylinder number (`-1` for an unused slot); the last block is engine RPM. About 5 samples a second, about 10 s before and 5 s after the trigger. No unit is stored, so the axis says "Balance (IDS units)".

The Power Balance page draws each `.pbl` in its own tab (`src/powerbalance.js`): a running graph (the current sample in blue, the last N samples as gray persistence, a green 0 line, IDS range -60 to +40 or auto-zoom), the RPM box and 0-6000 bar, Play/Pause at 0.5x/1x/2x/4x, a scrub slider with the trigger mark, step back/forward, and a summary (average, min, max, spread per cylinder over the whole recording, before/after the trigger, or a typed range) with a neutral "lowest/highest contribution" mark.

**Column order.** "IDS order" (the default) is the cylinder order stored in the file. "Firing order" comes from a small built-in table keyed by the engine in the session `.cfg` (`ENGINES` in `src/powerbalance.js`; today `5.0L = 1-3-7-2-6-5-4-8`, from ALLDATA). For an engine not in the table the user types a firing order once and it is kept in the browser (`localStorage`, one entry per engine). The viewer says which order is showing, and says when the two are the same. In the real 5.0L session used for development the stored order is 1-3-7-2-6-5-4-8, so the two match there.

### Adding another recording kind

All recording kinds are one list, `TYPES` in `src/recordings.js`. A kind has `detect()`, a `status` (`viewer` or `placeholder`) and info rows; `session.js`, the tab count and the Session recordings card already go through that list.


### Test data tables (Log Viewer)

`src/testtables.js` looks at the lines a test logged and shows obvious tables: `Item, Measure = value unit` rows (Relative Compression: `CYL 1, Difference = 0 %`, `Mean Cranking (RPM) = 259`), the Power Balance "Log Data" block (`RPM      652`, `Cylinder 1.   Value   3`), and rows split by tabs, 2+ spaces, `|` or `;`. IDS often leaves tests open (no Exit line), so the same lines sit inside several tests; each block is shown once, under its own test (a Relative Compression re-run that IDS logs without a new Start line shows as "Run 2" under Relative Compression). It only reads what the log says. For a nicer view of one specific test, add `IDSTestTables.renderers.push({ match: /relative compression/i, render: function (test, tables, esc) { return '<html>'; } })`. What is needed for a nicer layout: a note or screenshot of how IDS shows Relative Compression and Power Balance (which numbers matter, any pass / fail limits), and a log of any other test that writes a table.

## How the GitHub preview works

## How the GitHub preview works

`.github/workflows/pages.yml` runs `build.py` on every push. It builds `main` and every other branch, puts them in one site, and publishes it to GitHub Pages. Main is at the top address; each branch is under `/branches/<name>/`. The live Netlify site is never touched by this repo.

One-time setup (only the repo owner can do it): **Settings > Pages > Build and deployment > Source: GitHub Actions**.

## What is in the repo

| Path | What it is |
|---|---|
| `build.py` | Builds `index.html` from the pieces |
| `src/template.html` | Page shell |
| `src/parser.js` | Log parser (same logic as `ids_extract.py`) |
| `src/app.js`, `src/style.css` | The app and its styles |
| `src/session.js` | One way to open anything: sorts a session (.zip, folder, loose files) into logs and recordings, matches recordings to logs |
| `src/recordings.js` | Recording types (Datalogger, Power Balance, unknown) and their basic info |
| `src/powerbalance.js` | Power Balance reader, player, summary and viewer (column-order switch included) |
| `src/viewer.js` | The three pages, the shared header row, and the Recordings page (unpacks the DTA page, the Session recordings card) |
| `src/testtables.js` | Plain tables for test data the log writes as rows (and the hook for a nicer view) |
| `vendor/` | The DTA 2.5.2 build, packed (`dta-viewer.html.gz.b64`) and its facts (`dta-viewer.info.json`) |
| `ids_extract.py` | Command-line version |
| `icons/` | Browser-tab and home-screen icons (PNG files kept as base64 text, `*.png.b64`; `build.py` turns them back into PNGs) |
| `tools/` | `build.js` (Node builder), and helpers to make redacted demo logs, synthetic logs, expected outputs, screenshots and the zip |
| `tests/` | `python3 -m unittest discover -s tests -v`, `node tests/parser.test.js`, `python3 tests/browser_test.py`, `python3 tests/viewer_test.py` (pages, sessions, recordings, tables; needs no real logs) |
| `docs/USER-GUIDE.md` | How to use the tool |

## About the tests

The tests read IDS logs from `tests/fixtures/` (and `samples/` when present). Those logs come from real customer vehicles, so **none of them are in this public repo**, not even the redacted demo copies. On another computer, put your own logs in `tests/fixtures/` (and their expected JSON in `tests/fixtures/expected/`, made with `tools/make_expected.py`) before running the tests. `build.py` and the app itself need none of that.

## Not in this repo (on purpose)

Built `index.html`, zips, screenshots, any IDS log (real, redacted or synthetic), expected test outputs, SMS database drafts, and anything secret-looking.
