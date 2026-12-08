"""Screenshots of the app for the README, made from the redacted fixtures (no customer data).
    python3 tools/make_shots.py
"""
import os, subprocess, glob
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "IDS Log Extractor.html"); FX = os.path.join(ROOT, "tests", "fixtures"); OUT = os.path.join(ROOT, "shots")
os.makedirs(OUT, exist_ok=True)
for old in glob.glob(os.path.join(OUT, "1[0-9]-*")): os.remove(old)
files = sorted(os.path.join(FX, f) for f in os.listdir(FX) if f.endswith(".txt") and not f.startswith("SYNTHETIC"))
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_context(viewport={"width": 1440, "height": 900}, bypass_csp=True).new_page()
    pg.goto("file://" + APP)
    pg.screenshot(path=os.path.join(OUT, "01-start.png"))
    pg.screenshot(path=os.path.join(OUT, "16-inline-paste.png"))   # paste panel, open and empty on page load
    pg.set_input_files("#fileIn", files)
    pg.wait_for_function("IDSApp.state.logs.length === %d" % len(files))
    pg.screenshot(path=os.path.join(OUT, "02-all-logs.png"))
    idx = lambda key: [i for i, f in enumerate(files) if key in f][0]
    def go(key, tab, name):
        pg.evaluate("([i,t]) => { IDSApp.state.sel = i; IDSApp.state.tab = t; IDSApp.render(); document.getElementById('content').scrollTop = 0; }", [idx(key), tab])
        pg.screenshot(path=os.path.join(OUT, name))
    go("4M2CU", "overview", "03-overview.png")
    go("DEMO6", "initial", "04-initial-dtcs.png")
    go("DEMO2", "tests", "05-tests.png")
    go("4M2CU", "final", "06-final-scan.png")
    go("4M2CU", "compare", "07-before-after.png")
    go("DEMO2", "timeline", "08-timeline.png")
    go("PCM Programmed", "overview", "09-vin-confirm.png")
    pg.click("[data-vin=use]")
    pg.screenshot(path=os.path.join(OUT, "11-vin-chosen.png"))
    pg.evaluate("() => { window.print = () => {}; }")
    def pdf(name):
        pg.emulate_media(media="print")
        out = os.path.join(OUT, name + ".pdf")
        pg.pdf(path=out, format="Letter", print_background=True, prefer_css_page_size=True)
        pg.emulate_media(media="screen")
        subprocess.run(["pdftoppm", "-png", "-r", "80", out, os.path.join(OUT, name)], check=True)
    # print menu
    go("4M2CU", "overview", "03-overview.png")
    pg.click("details.pmenu summary")
    pg.screenshot(path=os.path.join(OUT, "12-print-menu.png"))
    pg.click("details.pmenu summary")
    # scan reports (the app sets document.title, so pg.pdf must run before 'afterprint')
    for key, which, name in [("PCM Programmed", "initial", "13-initial-scan-report"),
                             ("4M2CU", "final", "14-final-scan-report"),
                             ("DEMO2", "final", "15-final-scan-no-dtcs")]:
        pg.evaluate("([i, w]) => { IDSApp.state.sel = i; IDSApp.printScan(IDSApp.state.logs[i].res, w); }", [idx(key), which])
        pdf(name)
        pg.evaluate("() => window.dispatchEvent(new Event('afterprint'))")
    # overview report (the beforeprint handler renders it)
    pg.evaluate("i => { IDSApp.state.sel = i; IDSApp.printReport(IDSApp.state.logs[i].res); }", idx("4M2CU"))
    pdf("10-print-overview")
    pg.evaluate("() => window.dispatchEvent(new Event('afterprint'))")
    b.close()
print("screenshots in", OUT)
