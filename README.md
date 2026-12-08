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

Expected result on `main` today: 134,389 bytes, SHA-256 starts with `628c14e06af318a3`, byte-for-byte the same as the live page. On the `ids-viewer` branch the page is about 766 KB, because the IDS Viewer (the DTA's Ford IDS page, packed small) is inside it.

Note: the page links its icons at `/ids/...` (the address on the live site), so the browser-tab icon does not show on the GitHub preview. Everything else works.

## IDS Viewer (second view)

The header has a **Report | IDS Viewer** switch.

- **Report** is the tool as it always was: reads Ford IDS session logs (`.txt`, `.docx`, `.pdf`) and prints the reports.
- **IDS Viewer** is the **Ford IDS page of the Diagnostic Tool Analyzer (DTA 2.5.2)**: it opens IDS datalogger recordings (`.ddl` files, or an IDS session `.zip`) and shows PID charts, math channels, PID overlay, readout, spectrum and the PID inventory. It is the DTA's own code, not a copy-and-edit, so the two match.

The two views read different files (a text log is not a datalogger recording), so each has its own list. Dropping files anywhere, or **Open files…**, sends `.ddl` and `.zip` to the IDS Viewer and the rest to the Report. **Open folder…** only reads logs.

How it is built: `tools/vendor_dta.py <dta index.html>` packs a DTA build into `vendor/`. `build.py` puts it in the page. The first time you open the IDS Viewer, `src/viewer.js` unpacks it into an iframe and hides the DTA's page tabs, title, Other Tools menu and the Settings entries of the other pages. The only change to the DTA page itself: its Google Drive links are replaced with `about:blank` (this repo is public). To update the viewer after a DTA release: run `vendor_dta.py` on the new DTA `index.html`, then `python3 tests/viewer_test.py`. The page still has no network access (`connect-src 'none'`), so the DTA's online VIN lookup does not run here.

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
| `src/viewer.js` | The **IDS Viewer** view: unpacks the DTA page, hides the DTA's other pages, sends `.ddl` / `.zip` files to it |
| `vendor/` | The DTA 2.5.2 build, packed (`dta-viewer.html.gz.b64`) and its facts (`dta-viewer.info.json`) |
| `ids_extract.py` | Command-line version |
| `icons/` | Browser-tab and home-screen icons (PNG files kept as base64 text, `*.png.b64`; `build.py` turns them back into PNGs) |
| `tools/` | `build.js` (Node builder), and helpers to make redacted demo logs, synthetic logs, expected outputs, screenshots and the zip |
| `tests/` | `python3 -m unittest discover -s tests -v`, `node tests/parser.test.js`, `python3 tests/browser_test.py`, `python3 tests/viewer_test.py` (IDS Viewer; needs no real logs) |
| `docs/USER-GUIDE.md` | How to use the tool |

## About the tests

The tests read IDS logs from `tests/fixtures/` (and `samples/` when present). Those logs come from real customer vehicles, so **none of them are in this public repo**, not even the redacted demo copies. On another computer, put your own logs in `tests/fixtures/` (and their expected JSON in `tests/fixtures/expected/`, made with `tools/make_expected.py`) before running the tests. `build.py` and the app itself need none of that.

## Not in this repo (on purpose)

Built `index.html`, zips, screenshots, any IDS log (real, redacted or synthetic), expected test outputs, SMS database drafts, and anything secret-looking.
