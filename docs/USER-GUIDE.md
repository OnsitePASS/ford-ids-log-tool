# Ford IDS log tool (IDS Log Extractor): user guide

Reads Ford IDS session logs (Mazda IDS logs work too) and pulls out:

1. **Initial DTCs**: the first scan, with module, DTC, status and the description IDS printed.
2. **Timestamps**: every time written in the log, as a timeline.
3. **Tests run**: self-tests, PATS, programming, DataLogger, engine tests and routines, with start, end and duration.
4. **Final scan**: the last full DTC read, plus a before/after list of what was cleared, what is still there and what is new.

It is one file, `IDS Log Extractor.html`. Nothing to install, no internet connection, and your logs never leave your computer. A command-line version, `ids_extract.py`, gives the same results and writes the same JSON and CSV files.

Nothing is looked up or guessed. If something is not in the log, it is left blank. Anything unclear is listed under **Check:** at the top of the log.


## Set it up on the Mac

1. In **Finder**, open your **Downloads** folder.
2. Double-click **IDS-Log-Extractor.zip** in **Downloads**. A folder called **IDS-Log-Extractor** appears in **Downloads**.
3. Drag the **IDS-Log-Extractor** folder from **Downloads** to your **Documents** folder.
4. Open **Documents › IDS-Log-Extractor**.
5. Double-click **IDS Log Extractor.html** in **Documents › IDS-Log-Extractor**. It opens in Safari or Chrome.
6. Optional: press **⌘D** in the browser to bookmark it, so you can open it again without finding the folder.

## Set it up in Windows (Parallels)

1. In Windows, open **File Explorer**.
2. Click **Downloads** in the left column. (If the zip is on the Mac side, open the Mac's Downloads through the shared Mac folder Parallels shows under **This PC**, often `\\Mac\Home\Downloads`.)
3. Right-click **IDS-Log-Extractor.zip** in that **Downloads** folder and choose **Extract All…**.
4. Click **Extract**. A folder called **IDS-Log-Extractor** opens.
5. Double-click **IDS Log Extractor.html** in the **IDS-Log-Extractor** folder. It opens in Edge or Chrome.
6. Optional: right-click **IDS Log Extractor.html** › **Send to › Desktop (create shortcut)** in the **IDS-Log-Extractor** folder.

## Get a log out of Google Drive

The tool reads `.txt`, `.docx` and `.pdf`. Plain text is the most reliable.

1. In **Google Drive**, open the log, for example **[VIN]_IDS Log**.
2. Click **File › Download › Plain text (.txt)**. The file is saved to your **Downloads** folder.
3. Repeat for any other logs. They all land in **Downloads**.

You can also download a whole Drive folder: right-click the folder in Drive and choose **Download**. Drive saves a zip to **Downloads**. Unzip it, then use **Open folder…** (below).

## Read logs

1. Open **IDS Log Extractor.html** from your **IDS-Log-Extractor** folder.
2. Drag one or more log files from **Downloads** onto the window. Or click **Open IDS Session** (a session `.zip`), or open **Advanced** on the center card and click **Open files…** to pick individual files in **Downloads**.
3. To read every log in a folder, click the **gear** (Settings, far right of the header) and choose **Open folder…** ("Open a folder that contains an IDS session or several files"). Sub-folders are included.
4. To read a log you copied from somewhere else, open **Advanced** on the center card and use **Paste a log**. (Close the current session first if one is open.)
   - Paste the text into the large box.
   - Type a name, for example `[VIN]_IDS Log`.
   - Click **Read log**.

   **Cancel** empties both boxes. The **▾** button folds the panel away, and **▸** opens it again.
5. With more than one log open, **All logs** at the top of the left column shows one row per log. Click a row to open that log.
6. Click a log in the left column to see it. The tabs are:
   - **Overview**: vehicle, session times, counts, things to check, before/after and the tests.
   - **Initial DTCs**: the first scan. It says which read it came from and the log line. Below the counts (modules scanned, modules with DTCs, total DTCs), every module the scan covered is listed in log order, with its DTCs under it or "No DTCs present".
   - **Tests**: each test with start, end, duration, any result the log writes, and what IDS logged during it. End and duration are blank when the log has no Exit line for the test.
   - **Final scan**: the last full self-test read, in the same module list, plus IDS's own "Cleared (CMDTCs)" list.
   - **Before / after**: each DTC marked Cleared, Still present or New.
   - **Timeline**: every logged time and every DTC read, in log order.
   - **All DTC reads**: every DTC read in the log, including single-module reads.
   - **Modules**: modules from the network test with the part numbers and files IDS logged.
7. Click **×** next to a log in the left column to remove it. **Close Session** (amber button in the header) removes everything: the logs, the recordings and the Power Balance recordings. It asks first. Your files are never changed.

## Open an IDS session: Log Viewer and Recordings

There are three pages at the top: **Log Viewer**, **Recordings (n)** (datalogger recordings) and **Power Balance (n)**. You do not choose which one to use. Open the session and the tool fills all three. With no session open, **Log Viewer · No session** is orange and the other two are grey.

1. Drop the session anywhere on the window, or click **Open IDS Session** (a session `.zip`). For a session **folder**, use the gear (Settings) › **Open folder…**. For single files (log text, Word/PDF copies of a log, or single `.ddl` / `.pbl` recordings) open **Advanced** › **Open files…**: use that only when you don't have the session `.zip` or folder.
2. The log is analysed and shown in **Log Viewer**. Any recordings go to **Recordings**, and the **Recordings** tab counts datalogger recordings only (**Recordings (3)**, or muted **Recordings (0)**), and **Power Balance (n)** counts the Power Balance recordings. The VIN comes from the session and is shown, read-only, in the line at the bottom of the window (there is no VIN menu).
3. Open **Recordings** to see them. Datalogger recordings show as PID charts (the Ford IDS page of the Diagnostic Tool Analyzer: PID list, math channels, overlay, readout, spectrum, units, print). The X on a recording's tab removes it. A card at the top lists every recording in the session, which log it belongs to, its type and its basic info.
4. **Power Balance** recordings (`.pbl`) have their own page, **Power Balance (n)**: a running graph with Play/Pause, speed, a scrub bar and step buttons, the RPM bar, and a summary table. **Column order** has two choices: *IDS order* (the order stored in the file, the default) and *Firing order* (a built-in list for known engines, e.g. 5.0L; for other engines type it once and the browser remembers it). The viewer says which order is showing and when both are the same.

An IDS session archive (`IDS_SessionArchive~….zip`) has no text log in it: the tool reads the session log from its `.trs` file instead, so the Log Viewer fills by itself. Power Balance recordings are the `.pbl` files.

A loose text log goes to the Log Viewer and a loose `.ddl` goes to Recordings, again with nothing to choose. When a recording is opened together with logs, it is matched to the right log by VIN (or by the time it was saved).

If a test wrote its data as rows in the log (for example Relative Compression), the **Tests** view shows it as a small table.

## Confirm the VIN

The VIN inside the log is the one the report uses. The file name is only what was typed when the log was saved. The tool collects every VIN in the log (masked ones such as `#########` plus 8 characters are matched on their last 8 characters) and asks you to confirm when:

- the VINs inside the log don't all match each other (a used PCM can do this), or
- the file name has a VIN that doesn't match the VIN inside the log.


1. Open the log. A yellow **Confirm the VIN for this report** box appears at the top, and the log shows **Confirm VIN** in the left column.
2. Read where each VIN was found (log line numbers, masked VIN, or file name). The VIN from the log is selected by default.
3. Click the VIN this report is for.
4. Click **Use this VIN**. The box turns green and shows your choice and the time. **Change** opens it again.

Your choice goes into that log's JSON (`session.vin_selection`), every CSV row and the printed report, and the browser remembers it the next time you open the same file. If you save or print a log without confirming, the tool asks first.

## Save results

Everything is saved to your browser's download folder, normally **Downloads**.

1. For one log, open it and use the **This log:** buttons:
   - **JSON**: everything for that log in one file (`<log name>.json`).
   - **DTCs CSV**: initial and final DTCs, one row each (`<log name>_dtcs.csv`).
   - **Tests CSV**: one row per test (`<log name>_tests.csv`).
   - **Timeline CSV**: one row per event (`<log name>_timeline.csv`).
2. For every open log at once, use the **All logs:** buttons at the top right:
   - **Summary CSV**: one row per log (`batch_summary.csv`).
   - **DTCs CSV**, **Tests CSV**: all logs in one file (`batch_dtcs.csv`, `batch_tests.csv`).
   - **JSON**: all logs in one file (`batch.json`).
3. To print, open the log and click **Print ▾** at the top right. Then click one of these:
   - **Print Initial Scan**: the customer report for the first scan.
   - **Print Final Scan**: the customer report for the last full self-test. It is greyed out when the log has no final scan.
   - **Print Overview**: the one-page session overview.
4. In the print window, choose your printer, or choose **Save as PDF**. The suggested file name is `[VIN]_Initial Scan`, `[VIN]_Final Scan` or `[VIN]_Overview`. Save it in **Downloads** or **Documents**.

The app, the browser tab and every printed report are titled **Ford IDS Diagnostic Report**. Under that title the report type (Initial Scan, Final Scan or Overview) appears, with "Prepared by OnsitePASS" in small print. The Initial and Final scan reports show the VIN (and whether you confirmed it), vehicle, engine, odometer, scan date and time, and IDS version. Next come the counts, then every module scanned with its DTCs or "No DTCs present". The **Print Initial Scan** and **Print Final Scan** buttons on those tabs do the same thing.
- DTCs that IDS gave without a module go under **Module not identified**.
- When the initial scan is the network test list, a note says so. Modules with no matched codes then show "No DTCs identified for this module" instead.
- The Final Scan report adds Cleared / Still present / New counts.
- Each page footer shows the source log file and "Page X of Y".

CSV files open directly in Excel or Numbers.

## What it reads in a log

| In the log | What the tool does with it |
|---|---|
| ` Vehicle:`, ` Engine Type:`, ` Model Year:`, ` Odometer:`, ` (VIN):` | Vehicle card. Every VIN is collected with its log line. The first block often has a masked VIN (`#########` plus the last 8 characters), matched on its last 8 characters. A VIN on any other line is collected too when its check digit is valid. |
| `Software version : IDS-131.04` | IDS version |
| `Strategy :`, `Filename :`, `Module Part Number :` | PCM strategy, calibration file, part number |
| `Optional/Standard equipment Modules - Pass - (ABS)` and `(ABS) Part Number = …` | Modules tab |
| Bare list after the network test (`B1352-20`, `C101A:1C-68`) | Network test DTC list (codes and status bytes only, no module or description) |
| `Self Test - Start - 7/18/2023 - 2:12:35 PM` / `… - Exit - …` | A test with its start and end. Start and Exit are paired by name. |
| `Session Ended / Resumed - …` | Timeline |
| `2:24 PM, Tuesday, July 18, 2023` | Timeline (to the minute) |
| `All (CMDTCs)` with `Pass - (MOD)` and `B1352-20- (IC) - description - status` | A full self-test read |
| `Pending (DTC)`, `Permanent (DTC)`, `Freeze Frame`, `Snapshot Data`, `Cleared (CMDTCs)`, `Note:` | Kept with the read they belong to |
| `(PCM) (KOEO) (CMDTCs)`, `(ABS) (ODDTCs)` | Single-module reads (shown under All DTC reads) |

**Initial scan** = the first `All (CMDTCs)` read, when it is the first work done in the session. If something else (for example module programming) ran first, the network test list is used instead and marked with a **Check:** note. Where a network-list code also appears in the first full self-test with the same status byte, the module and description are taken from there, and the row says so.

**Final scan** = the last `All (CMDTCs)` read, when there are at least two. If there is only one, there is no final scan and the tool says so.

**Before / after** matches on module plus DTC (code and failure-type byte). The status byte is ignored, so a code that changed from Current to Not Current is "Still present".

**Tests**: **Result** is filled in only when the log writes one inside the test block: a `Result:` / `Status:` line, or a line with a word such as PASS, FAIL, Successful, Complete or Aborted. The text is kept as written, with its log line. Otherwise Result is blank. Everything else IDS wrote during the test (cylinder values, module updates, part numbers) is under "What the log shows". When a test has no Exit line, its end and duration are blank. The category (self test, programming, PATS, engine test…) is a grouping the tool makes from the test name.

**Times** are exactly as written in the log.

## Command line (Mac Terminal or Windows)

Needs Python 3.8 or newer. No extra packages.

1. Open **Terminal** (Mac) or **Command Prompt** (Windows).
2. Go to the folder: `cd ~/Documents/IDS-Log-Extractor` (Windows: `cd %USERPROFILE%\Documents\IDS-Log-Extractor`).
3. Read logs into an output folder: `python3 ids_extract.py ~/Downloads/*IDS*.txt -o ~/Documents/IDS-Output` (Windows: `py ids_extract.py "%USERPROFILE%\Downloads" -o "%USERPROFILE%\Documents\IDS-Output"`).
4. Open **Documents › IDS-Output** to see the files: one `.json`, `_dtcs.csv`, `_tests.csv` and `_timeline.csv` per log, plus `batch.json`, `batch_summary.csv`, `batch_dtcs.csv` and `batch_tests.csv`.

Other options: `--stdout` prints the JSON instead of writing files; `--no-csv` writes JSON only. You can pass files, folders, or both.

When a log's VINs disagree, the command line prints a **WARNING** listing every VIN and where it was found, and uses the VIN from the log. To choose a different one, add `--vin`:

- One log: `python3 ids_extract.py "<log file>" --vin 1FTxxxxxxxxxxxxxx -o ~/Documents/IDS-Output`
- Several logs: `--vin "<file name>=<VIN>"`, once for each log you want to change.

The choice is recorded in the JSON (`session.vin_selection.by` = `cli`). If the VIN you give is not in the log, you get a warning.

## JSON for the SMS (Supabase)

Each log becomes one JSON object (`schema_version: 2`). The app and the command line produce the same JSON.

| Key | Contents | Planned SMS table |
|---|---|---|
| `source` | file name, format, line count, lines the tool did not recognise | `ids_sessions` |
| `session` | VIN used for the report, `vin_candidates[]` (every VIN found, with `found_in[]` = where and log line), `vin_conflicts[]`, `vin_needs_confirmation`, `vin_selection` (vin, by = log / user / cli, at), masked VIN, VIN in file name, RO, IDS version, PCM strategy, first/last time, dates, times resumed | `ids_sessions` |
| `vehicle` | model, engine, capacity, transmission, fuel, emissions, model year, odometer and unit | `ids_sessions` |
| `modules[]` | module, equipment, network test result, logged attributes | (keep in `raw`) |
| `events[]` | every Start/Exit, Session Ended/Resumed and clock line, with log line | `ids_events` |
| `dtc_reads[]` | every DTC read: kind, label, lines, passed modules, DTCs, pending, permanent, cleared list, snapshots | (keep in `raw`) |
| `initial_scan` | which read was used, its time, `dtcs[]`, `pending[]`, `permanent[]` | `ids_dtcs` (scan = initial) |
| `final_scan` | same, plus `ids_cleared_list[]` | `ids_dtcs` (scan = final) |
| `comparison` | `cleared[]`, `remaining[]`, `new[]` | `ids_dtc_changes` |
| `tests[]` | test id, name, category, start, end, duration, end_logged, result and result_line (only when the log has one), result_lines[], summary, facts, details | `ids_tests` |
| `flags[]` | level (warn/info), code, message, log line | `ids_flags` |

Each DTC has: `code`, `ftb`, `status_byte`, `dtc` (code plus failure type), `module`, `description`, `failure_type`, `status`, `warning_lamp`, `mil`, `status_text`, `note`, `line`, `raw` (the original line).

The CSV files use the same column names as the tables. The SMS tables are only a plan; nothing has been written to any database.

For building and editing the tool, see the main `README.md`. In this repo the built app is `index.html` (the same file as the live site).

## Close Session

Click **Close Session** (the amber button at the right of the header, shown once a session is open). The tool asks "Close this session?". **Close session** clears the log, the recordings, the Power Balance recordings and the recordings viewer from memory, and you are back on the home card. **Cancel** changes nothing. Nothing on your computer is touched.

## Engine calculations: picking the PID for each input

In the Recordings page, **Engine calculations** (for example Volumetric Efficiency) lets every measured input (mass air flow, engine speed, barometric pressure, air temperature) come from **any PID in the recording**. The list shows the PIDs that look right first (for MAF: names with "mass air flow" or "MAF", in g/s or lb/min), then **All other PIDs**, with a "no PID looks like mass air flow" note if the recording has none. If the PID's unit is not recognised (for example `freq`), pick its unit next to it. Mass air flow g/s and lb/min are converted for you. Only constants (engine size, cylinders, fuel ratio, densities, injector size) are typed in. A recording can only be calculated if its IDS PID list included MAF: add it to the datalogger PID list in IDS when you record.
