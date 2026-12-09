"""Opens index.html (run build.py first) in headless Chromium, loads logs, clicks every tab,
checks exports and that the app's numbers equal the CLI's. Usage:
    python3 tests/browser_test.py [folder-with-logs]   (default: samples/ if present, else tests/fixtures/)
"""
import json, os, sys, glob, subprocess, tempfile
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "index.html")
args = [a for a in sys.argv[1:] if not a.startswith("--")]
SAMPLES = args[0] if args else (os.path.join(ROOT, "samples") if os.path.isdir(os.path.join(ROOT, "samples")) else os.path.join(ROOT, "tests", "fixtures"))
files = sorted(f for f in glob.glob(os.path.join(SAMPLES, "*")) if f.lower().endswith((".txt", ".docx", ".pdf")))
assert files, "no sample logs in " + SAMPLES

cli = json.loads(subprocess.check_output([sys.executable, os.path.join(ROOT, "ids_extract.py"), *files, "--stdout", "--no-csv"]))
cli_by = {r["source"]["file_name"]: r for r in cli["logs"]}

errors, fails = [], []
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True)
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    dialogs = []
    pg.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    pg.route("**/*", lambda r: r.abort() if not r.request.url.startswith(("file:", "data:", "blob:")) else r.continue_())
    pg.goto("file://" + APP)
    if pg.title() != "Ford IDS Diagnostic Report": fails.append("browser tab title: %r" % pg.title())
    if pg.inner_text("header h1") != "Ford IDS Diagnostic Report": fails.append("app header title")
    # paste panel: now under "Advanced" on the home card (folded away by default); open and empty once expanded
    if pg.is_visible("#pastePanel #pasteText"): fails.append("paste panel should be folded away under Advanced on load")
    pg.click("#advToggle")
    if not pg.is_visible("#pastePanel #pasteText") or not pg.is_visible("#pasteOk") or not pg.is_visible("#pasteCancel"): fails.append("paste panel not open on load")
    if pg.inner_text("#pastePanel h3") != "Paste a log": fails.append("paste panel title")
    if pg.get_attribute("#pasteName", "placeholder") != "e.g. [VIN]_IDS Log" or pg.get_attribute("#pasteText", "placeholder") != "Paste the IDS log text here": fails.append("paste placeholders")
    if pg.input_value("#pasteName") or pg.input_value("#pasteText"): fails.append("paste panel not empty on load")
    if pg.query_selector("#btnPaste, #btnPaste2, #pasteDlg"): fails.append("old paste button/pop-up still present")
    if pg.is_visible("#welcome .drop") is False: fails.append("drop zone hidden")
    box = pg.query_selector("#pastePanel").bounding_box()
    if not (260 <= box["width"] <= 640): fails.append("paste panel width %d" % box["width"])
    pg.click("#advToggle")
    pg.set_input_files("#fileIn", files)
    pg.wait_for_function("window.IDSApp.state.logs.length === %d" % len(files), timeout=60000)
    st = pg.evaluate("window.IDSApp.state.logs.map(l => ({name: l.name, error: l.error, res: l.res}))")
    for l in st:
        if l["error"]:
            fails.append("%s: %s" % (l["name"], l["error"])); continue
        ref = cli_by[l["name"]]
        if json.dumps(l["res"], sort_keys=True) != json.dumps(ref, sort_keys=True):
            fails.append("%s: browser JSON differs from CLI" % l["name"])
    # click every tab of every log
    tabs = ["overview", "initial", "tests", "final", "compare", "timeline", "reads", "modules"]
    for i in range(len(files)):
        pg.evaluate("i => { window.IDSApp.state.sel = i; window.IDSApp.render(); }", i)
        for t in tabs:
            pg.click('#tabs button[data-tab="%s"]' % t)
            if not pg.inner_text("#view").strip():
                fails.append("empty view %s %s" % (files[i], t))
    # downloads
    pg.evaluate("window.IDSApp.state.sel = 0; window.IDSApp.state.tab='overview'; window.IDSApp.render()")
    tmp = tempfile.mkdtemp()
    for sel, name in [('[data-x="json"]', ".json"), ('[data-x="dtcs"]', "_dtcs.csv"), ('[data-x="tests"]', "_tests.csv"), ('[data-x="timeline"]', "_timeline.csv"),
                      ("#btnBatchCsv", "batch_summary.csv"), ("#btnBatchDtc", "batch_dtcs.csv"), ("#btnBatchTests", "batch_tests.csv"), ("#btnBatchJson", "batch.json")]:
        with pg.expect_download() as dl:
            pg.click(sel)
        d = dl.value
        if not d.suggested_filename.endswith(name):
            fails.append("download name %s" % d.suggested_filename)
        path = os.path.join(tmp, d.suggested_filename); d.save_as(path)
        if os.path.getsize(path) < 50: fails.append("tiny download " + path)
    bj = json.load(open(os.path.join(tmp, "batch.json")))
    if len(bj["logs"]) != len(files): fails.append("batch.json log count")
    # CSV equality with CLI output
    outdir = tempfile.mkdtemp()
    subprocess.check_call([sys.executable, os.path.join(ROOT, "ids_extract.py"), *files, "-o", outdir], stdout=subprocess.DEVNULL)
    for n in ["batch_summary.csv", "batch_dtcs.csv", "batch_tests.csv"]:
        a = open(os.path.join(tmp, n), encoding="utf-8-sig").read().replace("\r\n", "\n")
        c = open(os.path.join(outdir, n), encoding="utf-8-sig").read().replace("\r\n", "\n")
        if sorted(a.split("\n")) != sorted(c.split("\n")):
            fails.append("%s differs between app and CLI" % n)
            open(os.path.join(tmp, "diff_app_" + n), "w").write(a); open(os.path.join(tmp, "diff_cli_" + n), "w").write(c); print("  saved both versions in", tmp)
    if not any("not been confirmed" in m for m in dialogs) and any(r["session"]["vin_needs_confirmation"] for r in cli["logs"]):
        fails.append("no VIN-confirm dialog before batch export")
    # ---- Initial Scan / Final Scan reports ----
    pg.evaluate("""() => { window.__prints = []; window.print = () => { window.__prints.push({
        title: document.title, html: document.getElementById('print').innerHTML,
        pages: Array.from(document.querySelectorAll('#print .sr-page')).map(p => p.innerText),
        counts: Array.from(document.querySelectorAll('#print .sr-counts b')).map(b => +b.textContent) }); }; }""")
    base_title = "Ford IDS Diagnostic Report"
    n_reports = 0
    for i, l in enumerate(st):
        if not l["res"]:
            continue
        r = l["res"]
        for which, label in (("initial", "Initial Scan"), ("final", "Final Scan")):
            sc = r[which + "_scan"]
            pg.evaluate("i => { IDSApp.state.sel = i; IDSApp.state.tab = 'overview'; IDSApp.render(); }", i)
            pg.click("details.pmenu summary")
            btn = '.pm-list [data-x="print-%s"]' % which
            if sc is None:
                if not pg.is_disabled(btn): fails.append("%s: Print %s should be disabled" % (l["name"], label))
                pg.click("details.pmenu summary"); continue
            before = len(dialogs)
            pg.click(btn)
            job = pg.evaluate("() => window.__prints[window.__prints.length - 1]")
            # the PDF has exactly the pages the app laid out (nothing overflows)
            pg.emulate_media(media="print")
            pdfp = os.path.join(tmp, "scan.pdf")
            pg.pdf(path=pdfp, format="Letter", print_background=True, prefer_css_page_size=True)
            pg.emulate_media(media="screen")
            npdf = int([x for x in subprocess.check_output(["pdfinfo", pdfp]).decode().splitlines() if x.startswith("Pages:")][0].split()[1])
            if npdf != len(job["pages"]): fails.append("%s: PDF has %d pages, layout has %d" % (l["name"] + " " + label, npdf, len(job["pages"])))
            pg.evaluate("() => window.dispatchEvent(new Event('afterprint'))")
            n_reports += 1
            name = "%s %s" % (l["name"], label)
            vin = r["session"]["vin"]
            if job is None or job["title"] != "%s_%s" % (vin, label):
                fails.append("%s: document.title during print was %r" % (name, job and job["title"])); continue
            if pg.evaluate("() => document.title") != base_title: fails.append(name + ": title not restored after print")
            if r["session"]["vin_needs_confirmation"] and len(dialogs) == before:
                fails.append(name + ": no VIN confirm step before printing")
            pages = job["pages"]
            for k, txt in enumerate(pages):
                if "Page %d of %d" % (k + 1, len(pages)) not in txt or "Source log: " + l["name"] not in txt:
                    fails.append("%s: footer missing on page %d" % (name, k + 1))
                if "Ford IDS Diagnostic Report" not in txt or "Prepared by OnsitePASS" not in txt or label not in txt: fails.append("%s: header missing on page %d" % (name, k + 1))
            if '<div class="ttl">Ford IDS Diagnostic Report</div><div class="sub">%s</div>' % label not in job["html"]:
                fails.append(name + ": page 1 title/subtitle")
            first = pages[0]
            for want in [vin, r["session"]["ids_software_version"] or "", r["vehicle"]["model"] or ""]:
                if want and want not in first: fails.append("%s: %r not on page 1" % (name, want))
            sm = pg.evaluate("([i, w]) => IDSApp.scanPages && window.IDSParser.scanModules(IDSApp.state.logs[i].res, w)", [i, which])
            allt = "\n".join(pages)
            c = sm["counts"]
            if job["counts"] != [c["modules_scanned"], c["modules_with_dtcs"], c["total_dtcs"]] or c["total_dtcs"] != len(sc["dtcs"]):
                fails.append("%s: counts %s" % (name, job["counts"]))
            for m in sm["modules"]:
                if m["module"] not in allt: fails.append("%s: module %s missing" % (name, m["module"]))
            for d in sc["dtcs"]:
                if d["dtc"] not in allt: fails.append("%s: DTC %s missing" % (name, d["dtc"]))
            if bool(sc["dtcs"]) == ("No DTCs found" in allt): fails.append(name + ": 'No DTCs found' shown wrongly")
            if sm["unidentified"] and "Module not identified" not in allt: fails.append(name + ": unidentified group missing")
            if which == "initial" and sc["source"] == "network_test" and "network test DTC list" not in allt:
                fails.append(name + ": network-test note missing")
    if not n_reports: fails.append("no scan reports printed")
    print("scan reports checked:", n_reports)
    # VIN confirm prompt: every log that needs it shows the banner; picking a VIN is recorded
    import ids_extract as X
    for i, l in enumerate(st):
        if not l["res"] or not l["res"]["session"]["vin_needs_confirmation"]:
            continue
        pg.evaluate("i => { IDSApp.state.sel = i; IDSApp.state.tab = 'overview'; IDSApp.render(); }", i)
        if not pg.is_visible("#vinAsk"):
            fails.append("no VIN banner for " + l["name"]); continue
        opts = pg.eval_on_selector_all("input[name=vinpick]:not([disabled])", "els => els.map(e => e.value)")
        other = [v for v in opts if v != l["res"]["session"]["vin"]]
        if not other:
            fails.append("VIN banner has no alternative for " + l["name"]); continue
        pg.check("input[name=vinpick][value='%s']" % other[0])
        pg.click("[data-vin=use]")
        got = pg.evaluate("i => IDSApp.state.logs[i].res", i)
        sel = got["session"]["vin_selection"]
        if sel["vin"] != other[0] or sel["by"] != "user" or got["session"]["vin"] != other[0] or got["session"]["vin_needs_confirmation"]:
            fails.append("VIN choice not recorded for " + l["name"])
        want = X.apply_vin_choice(json.loads(json.dumps(cli_by[l["name"]])), other[0], "user", sel["at"])
        if json.dumps(got, sort_keys=True) != json.dumps(want, sort_keys=True):
            fails.append("app VIN choice differs from CLI apply_vin_choice for " + l["name"])
        if pg.is_visible("#vinAsk"):
            fails.append("VIN banner still open after choosing for " + l["name"])
        with pg.expect_download() as dl:
            pg.click('[data-x="json"]')
        p2 = os.path.join(tmp, "chosen.json"); dl.value.save_as(p2)
        if json.load(open(p2))["session"]["vin"] != other[0]:
            fails.append("exported JSON does not carry the chosen VIN")
    # overview print still renders
    pg.evaluate("() => { window.print = () => {}; IDSApp.state.sel = 0; IDSApp.printReport(IDSApp.state.logs[0].res); }")
    ov = pg.inner_html("#print")
    if "<h1>Ford IDS Diagnostic Report</h1><div class=\"sub\">Overview</div>" not in ov or "Prepared by <b>OnsitePASS</b>" not in ov: fails.append("overview print header")
    # paste panel: Cancel clears and the panel stays; Read log reads like the old pop-up did, then clears
    txt0 = open([f for f in files if f.endswith(".txt")][0], encoding="utf-8").read()
    pg.click("#btnClose"); pg.click("#dlgOk"); pg.wait_for_timeout(300)   # back to the home card (Close Session)
    pg.click("#advToggle")
    n0 = pg.evaluate("IDSApp.state.logs.length")
    pg.click("#pasteToggle")
    if pg.is_visible("#pasteText") or not pg.is_visible("#pastePanel h3"): fails.append("collapse")
    pg.click("#pasteToggle")
    if not pg.is_visible("#pasteText"): fails.append("expand")
    pg.fill("#pasteName", "x"); pg.fill("#pasteText", "y"); pg.click("#pasteCancel")
    if pg.input_value("#pasteName") or pg.input_value("#pasteText") or not pg.is_visible("#pasteText"): fails.append("Cancel should clear and keep the panel")
    if pg.evaluate("IDSApp.state.logs.length") != n0: fails.append("Cancel added a log")
    pg.click("#pasteOk")
    if pg.evaluate("IDSApp.state.logs.length") != n0: fails.append("Read log with empty text added a log")
    pg.fill("#pasteText", txt0); pg.fill("#pasteName", "pasted"); pg.click("#pasteOk")
    last = pg.evaluate("(() => { const l = IDSApp.state.logs[IDSApp.state.logs.length-1]; return {n: IDSApp.state.logs.length, name: l.name, ok: l.res !== null, sel: IDSApp.state.sel}; })()")
    if last["n"] != n0 + 1 or last["name"] != "pasted" or not last["ok"] or last["sel"] != n0: fails.append("paste failed: %s" % last)
    if pg.input_value("#pasteText"): fails.append("panel should be empty after Read log")
    b.close()

print("logs: %d  browser==CLI checks done" % len(files))
for e in errors: print("JS ERROR:", e)
for f in fails: print("FAIL:", f)
print("OK" if not errors and not fails else "FAILED")
sys.exit(1 if errors or fails else 0)
