"""Tests for the IDS Viewer (second view = the DTA 2.5.2 Ford IDS page, inside this tool).
No real logs or recordings are used: recordings are SYNTHETIC (tools/make_synthetic_ddl.py).
    python3 tests/viewer_test.py                 (builds the page into a temp folder first; needs Python Playwright + Chromium)
Optional: DTA_INDEX=/path/to/dta/index.html also checks that vendor/ still equals that DTA build.
Real browser rules apply: the page's own Content-Security-Policy is NOT bypassed (so a blocked frame or script fails the test).
"""
import base64, gzip, hashlib, json, os, re, subprocess, sys, tempfile, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import make_synthetic_ddl as M
from playwright.sync_api import sync_playwright

checks, errors = [], []
def chk(name, ok, got=''):
    checks.append((name, bool(ok))); print(('PASS ' if ok else 'FAIL ') + name + ((' | ' + str(got)) if got != '' and not ok else ''))
def until(fn, secs=25):
    t = time.time()
    while time.time() - t < secs:
        try:
            if fn(): return True
        except Exception: pass
        time.sleep(.1)
    return False

# ---------- 1. the vendored DTA page (static checks) ----------
info = json.load(open(os.path.join(ROOT, 'vendor', 'dta-viewer.info.json')))
dta = gzip.decompress(base64.b64decode(open(os.path.join(ROOT, 'vendor', 'dta-viewer.html.gz.b64')).read())).decode('utf-8')
chk('vendor: sha matches vendor/dta-viewer.info.json', hashlib.sha256(dta.encode()).hexdigest()[:16] == info['vendored_sha256_16'], info)
chk('vendor: is DTA 2.5.2', "window.APP_VERSION = '2.5.2'" in dta and info['source'] == 'DTA 2.5.2')
chk('vendor: no Google Drive links', 'drive.google.com' not in dta and 'docs.google.com' not in dta)
chk('vendor: no 17-character VINs', not re.search(r'\b[A-HJ-NPR-Z0-9]{17}\b', dta), re.findall(r'\b[A-HJ-NPR-Z0-9]{17}\b', dta)[:3])
chk('vendor: has the Ford IDS page (tab5) and its engine', 'id="tab5"' in dta and 'id="ids-engine"' in dta and 'f_fileIn' in dta)
if os.environ.get('DTA_INDEX') and os.path.exists(os.environ['DTA_INDEX']):
    r = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'vendor_dta.py'), os.environ['DTA_INDEX'], '--check'], capture_output=True, text=True)
    chk('vendor: identical to the DTA build in DTA_INDEX', r.returncode == 0, r.stdout)

# ---------- 2. build ----------
tmp = tempfile.mkdtemp()
out = os.path.join(tmp, 'index.html')
subprocess.check_call([sys.executable, os.path.join(ROOT, 'build.py')], env=dict(os.environ, BUILD_OUT=out), stdout=subprocess.DEVNULL)
page = open(out, encoding='utf-8').read()
chk('build: page has the view switch and the packed viewer', 'id="vwViewer"' in page and 'id="dtaViewerGz"' in page and 'IDSViewer' in page)
chk('build: CSP still has no network (connect-src none) and no eval', "connect-src 'none'" in page and 'unsafe-eval' not in page)
ddl, gen, zp = (os.path.join(tmp, n) for n in ('syn.ddl', 'syn_g.ddl', 'syn.zip'))
open(ddl, 'wb').write(M.build()); open(gen, 'wb').write(M.build(generic=True))
import zipfile
with zipfile.ZipFile(zp, 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('#1#######SYNTH~1~TEST~0.0L~FILE_1~1~Synthetic zip drive~0.ddl', M.build())
txt = os.path.join(tmp, 'other.txt'); open(txt, 'w').write('not an IDS log\n')
folder = os.path.join(tmp, 'logs'); os.makedirs(folder); open(os.path.join(folder, 'x.ddl'), 'wb').write(M.build())

# ---------- 3. browser ----------
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 1440, 'height': 900})        # CSP on
    pg = ctx.new_page()
    reqs = []
    pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: m.type in ('error', 'warning') and errors.append(m.type + ': ' + m.text[:200]))
    pg.on('request', lambda r: not r.url.startswith(('file:', 'data:', 'blob:', 'about:')) and reqs.append(r.url))
    pg.on('dialog', lambda d: d.accept())
    js = pg.evaluate
    pg.goto('file://' + out)
    chk('title unchanged', pg.title() == 'Ford IDS Diagnostic Report', pg.title())
    chk('Report view is the default; report header buttons visible', pg.is_visible('#btnOpen') and pg.is_visible('#btnFolder') and pg.is_visible('#welcome') and not pg.is_visible('#viewerPane'))
    chk('switch shows Report (on) and IDS Viewer', pg.inner_text('#vwReport') == 'Report' and pg.inner_text('#vwViewer') == 'IDS Viewer' and 'on' in pg.get_attribute('#vwReport', 'class'))
    chk('viewer is lazy: no frame before first use', js("!document.getElementById('viewerFrame')"))
    # report still works (paste a text, as the tool always did)
    pg.fill('#pasteText', 'not an IDS log'); pg.fill('#pasteName', 'paste-check'); pg.click('#pasteOk'); pg.wait_for_timeout(300)
    chk('report: paste panel still reads a log entry', js("window.IDSApp.state.logs.length") == 1 and js("window.IDSApp.state.logs[0].name") == 'paste-check')

    # --- open the viewer from the switch ---
    pg.click('#vwViewer')
    chk('viewer: frame appears and becomes ready', until(lambda: js("window.IDSViewer.state.ready")), js("document.getElementById('viewerMsg').textContent"))
    chk('viewer: pane visible, report layout hidden', pg.is_visible('#viewerPane') and not pg.is_visible('#main') and js("document.body.classList.contains('vw')") and js("location.hash") == '#viewer')
    chk('viewer: report-only header buttons hidden (Open files, Open folder, All logs)', not pg.is_visible('#btnOpen') and not pg.is_visible('#btnFolder') and not pg.is_visible('#batchBtns'))
    fr = pg.frame_locator('#viewerFrame')
    W = "window.IDSViewer.state.frame.contentWindow"
    chk('viewer: DTA Ford IDS page is the one showing', js(f"(()=>{{const d={W}.document;return !d.getElementById('tab5').classList.contains('hide') && ['tab1','tab2','tab3','tab4','tab6','tab7','tab8','tab9'].every(i=>d.getElementById(i).classList.contains('hide'))}})()"))
    chk('viewer: DTA page tabs, title and Other Tools are hidden; Add IDS session is visible', js(f"(()=>{{const d={W}.document,v=e=>e&&e.offsetWidth>0;return !v(d.getElementById('tabs')) && !v(d.querySelector('header h1')) && !v(d.getElementById('dtaOther')) && v(d.getElementById('f_btnOpen'))}})()"))
    chk('viewer: same DTA version inside', js(f"{W}.APP_VERSION") == '2.5.2')
    chk('viewer: footer names the DTA version', 'DTA 2.5.2' in pg.inner_text('#vwNote'), pg.inner_text('#vwNote'))
    # --- load a recording with the viewer's own button ---
    fr.locator('#f_fileIn').set_input_files(ddl)
    chk('viewer: synthetic enhanced recording parsed (14 PIDs)', until(lambda: js(f"{W}.__F.sessions.length") == 1) and js(f"{W}.__F.sessions[0].pidCount") == 14, js(f"{W}.__F.sessions.length"))
    chk('viewer: charts drawn (one canvas per default lane)', until(lambda: js(f"{W}.document.querySelectorAll('#f_plots canvas').length") >= 6), js(f"{W}.document.querySelectorAll('#f_plots canvas').length"))
    chk('viewer: default key PIDs plotted', js(f"{W}.__F.lanes().map(l=>l.id).sort().join()") == 'EQ_RAT11,MAF,RPM,SHRTFT1,SHRTFT2,VCT_INT_ACT1', js(f"{W}.__F.lanes().map(l=>l.id).join()"))
    chk('viewer: 14 PID cards in the PIDs list', js(f"{W}.document.querySelectorAll('#f_chList [data-card]').length") == 14)
    chk('viewer: common time base 20 Hz', abs(js(f"{W}.__F.grid.dt") - 0.05) < 1e-9, js(f"JSON.stringify({W}.__F.grid)"))
    js(f"{W}.document.getElementById('f_units').value='us'; {W}.document.getElementById('f_units').dispatchEvent(new Event('change',{{bubbles:true}}))")
    chk('viewer: US units switch works (ECT shown in °F)', until(lambda: '°F' in js(f"{W}.document.querySelector('#f_chList [data-card=\"ECT\"]').textContent")) and js(f"{W}.__F.units") == 'us')
    js(f"{W}.document.getElementById('f_units').value='metric'; {W}.document.getElementById('f_units').dispatchEvent(new Event('change',{{bubbles:true}}))")
    # math channel through the DTA's own math presets
    js(f"(()=>{{const s={W}.document.getElementById('f_preset');if(s&&s.options.length>1){{s.selectedIndex=1;s.dispatchEvent(new Event('change',{{bubbles:true}}))}}}})()")
    pg.wait_for_timeout(300)
    chk('viewer: PID overlay / readout / inventory exist', js(f"!!{W}.document.getElementById('f_ovBtn') && !!{W}.document.getElementById('f_readTab') && {W}.document.getElementById('f_pidTab').rows.length>14"))

    # --- the page-level Open files button routes .ddl / .zip into the viewer, from either view ---
    pg.click('#vwReport'); pg.wait_for_timeout(100)
    chk('back to Report: report layout, its log list still there', pg.is_visible('#main') and not pg.is_visible('#viewerPane') and js("window.IDSApp.state.logs.length") == 1 and pg.is_visible('#btnOpen'))
    chk('back to Report: viewer keeps its recording', js(f"{W}.__F.sessions.length") == 1)
    pg.set_input_files('#fileIn', gen)
    chk('Open files with a .ddl: view switches to IDS Viewer and loads it', until(lambda: js(f"{W}.__F.sessions.length") == 2) and js("window.IDSViewer.state.view") == 'viewer', js(f"{W}.__F.sessions.length"))
    chk('  ...generic OBD-II recording: 8 PIDs', js(f"{W}.__F.sessions[1].pidCount") == 8 and js(f"{W}.__F.sessions[1].kind") == 'generic')
    chk('  ...and the report logs were not touched', js("window.IDSApp.state.logs.length") == 1)
    pg.set_input_files('#fileIn', zp)
    chk('Open files with a session .zip: loaded into the IDS Viewer', until(lambda: js(f"{W}.__F.sessions.length") == 3), js(f"{W}.__F.sessions.length"))
    pg.set_input_files('#dirIn', folder); pg.wait_for_timeout(500)
    chk('Open folder never sends .ddl to the viewer (folders hold logs)', js(f"{W}.__F.sessions.length") == 3 and js("window.IDSApp.state.logs.length") == 1)
    pg.click('#vwReport')
    pg.set_input_files('#fileIn', [txt, ddl]); pg.wait_for_timeout(1200)
    chk('mixed batch (.txt + .ddl): ddl goes to the viewer, you stay in Report', js(f"{W}.__F.sessions.length") == 4 and js("window.IDSViewer.state.view") == 'report' and js("window.IDSApp.state.logs.length") == 2, (js(f"{W}.__F.sessions.length"), js("window.IDSViewer.state.view")))
    pg.set_input_files('#fileIn', txt); pg.wait_for_timeout(500)
    chk('text-only batch still goes to the report as before', js("window.IDSApp.state.logs.length") == 3 and js(f"{W}.__F.sessions.length") == 4)
    # the viewer's own X (close session) clears its memory
    pg.click('#vwViewer')
    js(f"{W}.__F.closeSession()"); pg.wait_for_timeout(300)
    chk('viewer: closing the session clears the recordings', js(f"{W}.__F.sessions.length") == 0)
    # direct link
    pg.goto('file://' + out + '#viewer')
    chk('link ending in #viewer opens the IDS Viewer directly', until(lambda: js("window.IDSViewer.state.ready")) and pg.is_visible('#viewerPane'))
    pg.goto('file://' + out)
    chk('plain link opens the Report view', pg.is_visible('#main') and not pg.is_visible('#viewerPane'))
    # fit: at 1440 the viewer fills the window under the header, no page scrollbars
    pg.click('#vwViewer'); until(lambda: js("window.IDSViewer.state.ready"))
    box = pg.query_selector('#viewerFrame').bounding_box()
    chk('viewer frame fills the window (1440 wide)', box['width'] >= 1430 and box['height'] > 700, box)
    chk('no page scrollbar around the viewer', js("document.documentElement.scrollHeight <= window.innerHeight + 1"))
    b.close()

chk('no network requests (nothing leaves the page)', not reqs, reqs)
chk('no console errors / CSP violations', not errors, errors[:5])
fails = [n for n, ok in checks if not ok]
print('\n%d checks, %d failed' % (len(checks), len(fails)))
sys.exit(1 if fails else 0)
