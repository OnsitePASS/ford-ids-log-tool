"""Tests for the three pages: Log Viewer (the IDS log report), Recordings (the DTA 2.5.2 Ford IDS page) and Power Balance, and the one way to open a session.
No real logs or recordings are used: everything is SYNTHETIC (tools/make_synthetic_*.py).
    python3 tests/viewer_test.py                 (builds the page into a temp folder first; needs Python Playwright + Chromium)
Optional: DTA_INDEX=/path/to/dta/index.html also checks that vendor/ still equals that DTA build.
The page's own Content-Security-Policy is NOT bypassed (a blocked frame or script fails the test).
"""
import base64, gzip, hashlib, json, os, re, subprocess, sys, tempfile, time, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import make_synthetic_ddl as D, make_synthetic_log as L, make_synthetic_session as S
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
chk('vendor: no 17-character VINs', not re.search(r'\b[A-HJ-NPR-Z0-9]{17}\b', dta))
chk('vendor: has the Ford IDS page (tab5) and its engine', 'id="tab5"' in dta and 'id="ids-engine"' in dta and 'f_fileIn' in dta)
if os.environ.get('DTA_INDEX') and os.path.exists(os.environ['DTA_INDEX']):
    r = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'vendor_dta.py'), os.environ['DTA_INDEX'], '--check'], capture_output=True, text=True)
    chk('vendor: identical to the DTA build in DTA_INDEX', r.returncode == 0, r.stdout)

# ---------- 2. build + synthetic inputs ----------
tmp = tempfile.mkdtemp()
out = os.path.join(tmp, 'index.html')
subprocess.check_call([sys.executable, os.path.join(ROOT, 'build.py')], env=dict(os.environ, BUILD_OUT=out), stdout=subprocess.DEVNULL)
page = open(out, encoding='utf-8').read()
chk('build: page has the two page tabs and the packed viewer', 'id="pgLog"' in page and 'id="pgRec"' in page and 'id="dtaViewerGz"' in page)
chk('build: CSP still has no network (connect-src none) and no eval', "connect-src 'none'" in page and 'unsafe-eval' not in page)
def mk(name, **kw):
    path = os.path.join(tmp, name)
    if kw.pop('folder', False):
        os.makedirs(path, exist_ok=True)
        for n, b in S.files(**kw): open(os.path.join(path, n), 'wb').write(b)
    else:
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            for n, b in S.files(**kw): z.writestr(zipfile.ZipInfo(n, (2026, 3, 4, 10, 30, 0)), b, zipfile.ZIP_DEFLATED)
    return path
z3 = mk('three.zip', recordings=3)
z0 = mk('none.zip', recordings=0)
zpb = mk('pb.zip', recordings=2, power_balance=1)
fol = mk('folder_session', recordings=2, folder=True)
ztrs = mk('IDS_SessionArchive_synthetic.zip', recordings=2, as_trs=True, pbls=2)     # like a real session archive: log only in the .trs
loose_trs = os.path.join(tmp, '#1#######%s~12~SYN1~3.5L~FILE_7~1.trs' % L.VIN[-8:]); open(loose_trs, 'wb').write(S.trs(L.build()))
bad_trs = os.path.join(tmp, 'broken.trs'); open(bad_trs, 'wb').write(S.trs(L.build())[:900])
OVERLAP_JS = r"""(sel) => { const root = document.querySelector(sel); if (!root) return ['no ' + sel];
  const els = [...root.querySelectorAll('*')].filter(e => e.checkVisibility({opacityProperty: true, visibilityProperty: true}) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
  const box = e => { const r = document.createRange(); let b = null;
    for (const n of e.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { r.selectNodeContents(n); for (const q of r.getClientRects()) { if (q.width < 1 || q.height < 1) continue;
      b = b ? {l: Math.min(b.l, q.left), t: Math.min(b.t, q.top), r: Math.max(b.r, q.right), b: Math.max(b.b, q.bottom)} : {l: q.left, t: q.top, r: q.right, b: q.bottom}; } }
    for (let a = e; b && a; a = a.parentElement) { const cs = getComputedStyle(a); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX + cs.overflowY)) { const c = a.getBoundingClientRect();
      b = {l: Math.max(b.l, c.left), t: Math.max(b.t, c.top), r: Math.min(b.r, c.right), b: Math.min(b.b, c.bottom)}; if (b.r <= b.l || b.b <= b.t) b = null; } }
    return b; };
  const R = els.map(box), out = [];
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) { const a = R[i], c = R[j]; if (!a || !c || els[i].contains(els[j]) || els[j].contains(els[i])) continue;
    const w = Math.min(a.r, c.r) - Math.max(a.l, c.l), h = Math.min(a.b, c.b) - Math.max(a.t, c.t);
    if (w > 2 && h > 2) out.push(els[i].textContent.trim().slice(0, 30) + ' / ' + els[j].textContent.trim().slice(0, 30)); }
  return out; }"""

VIN = L.VIN; VIN2 = L.fix_vin('1FTSN1E4_KK900077')
loose_log = os.path.join(tmp, 'loose_%s_IDS Log.txt' % VIN); open(loose_log, 'w').write(L.build(vin=VIN))
loose_ddl = os.path.join(tmp, '#1#######%s~12~SYN1~3.5L~FILE_1~1~DATALOGGER~0.ddl' % VIN[-8:]); open(loose_ddl, 'wb').write(D.build())
only_ddl = os.path.join(tmp, '#1#######%s~12~SYN1~3.5L~FILE_9~1~GENERIC~0.ddl' % VIN[-8:]); open(only_ddl, 'wb').write(D.build(generic=True))
bad_ddl = os.path.join(tmp, 'broken~recording.ddl'); open(bad_ddl, 'wb').write(D.build()[:3000])      # real header, cut short
junk_ddl = os.path.join(tmp, 'junk.ddl'); open(junk_ddl, 'wb').write(b'this is not a recording at all')
side_only = os.path.join(tmp, 'x.cfg'); open(side_only, 'w').write('x')
b64 = lambda p: base64.b64encode(open(p, 'rb').read()).decode()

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
    URL = 'file://' + out
    W = "window.IDSViewer.state.frame.contentWindow"
    def fresh(hash=''):
        pg.goto('about:blank'); pg.goto(URL + hash)
    def tab_text(): return pg.inner_text('#pgRec').replace('\n', ' ')
    def pb_text(): return pg.inner_text('#pgPb').replace('\n', ' ')
    def close_session():
        pg.click('#btnClose'); pg.click('#dlgOk'); pg.wait_for_timeout(250)
    def advanced(open_=True):
        if pg.is_visible('#advBody') != open_: pg.click('#advToggle')
    def logs_n(): return js("window.IDSApp.state.logs.length")
    def recs(): return js("window.IDSSession.state.recs.map(r=>({n:r.name,type:r.type,status:r.status,state:r.state,by:r.matchBy,log:r.logId,label:r.typeLabel}))")
    def loaded(): return js(f"(window.IDSViewer.state.frame && {W}.__F) ? {W}.__F.sessions.length : 0")
    def drop(files, frame=False):          # files: [(name, base64, lastModified_ms)]; dispatches a real DragEvent drop
        tgt = W if frame else 'window'
        return js("""([files, frame]) => { const w = frame ? window.IDSViewer.state.frame.contentWindow : window;
          const dt = new w.DataTransfer();
          files.forEach(([n, b, t]) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)); dt.items.add(new w.File([u], n, {lastModified: t})); });
          w.dispatchEvent(new w.DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true})); }""", [files, frame])

    # ===== A. the pages, nothing to choose =====
    pg.goto(URL)
    chk('title unchanged', pg.title() == 'Ford IDS Diagnostic Report', pg.title())
    chk('three default pages: Log Viewer, Recordings (0), Power Balance (0)', 'Log Viewer' in pg.inner_text('#pgLog') and tab_text() == 'Recordings (0)' and pb_text() == 'Power Balance (0)', (tab_text(), pb_text()))
    chk('Log Viewer is the default page', pg.is_visible('#welcome') and 'on' in pg.get_attribute('#pgLog', 'class').split() and not pg.is_visible('#viewerPane') and not pg.is_visible('#pbPane'))
    chk('no old Report / IDS Viewer switch', not pg.query_selector('#vwReport, #vwViewer'))
    chk('viewer is lazy: no frame before it is needed', js("!document.getElementById('viewerFrame')"))
    chk('Advanced is folded away by default (Open files not visible); the Paste a log panel is open on the left', not pg.is_visible('#btnOpen') and pg.is_visible('#side #pastePanel #pasteText'))
    pg.fill('#pasteText', 'not an IDS log'); pg.fill('#pasteName', 'paste-check'); pg.click('#pasteOk'); pg.wait_for_timeout(300)
    chk('Log Viewer: the left paste panel still reads a log entry', logs_n() == 1 and js("window.IDSApp.state.logs[0].name") == 'paste-check')
    close_session()

    # ===== B. an IDS session .zip with recordings =====
    pg.set_input_files('#fileIn', z3)
    chk('session .zip: the log is read into the Log Viewer', until(lambda: logs_n() == 1) and js("window.IDSApp.state.logs[0].res.session.vin") == VIN, logs_n())
    chk('session .zip with 3 recordings: tab says "Recordings (3)"', until(lambda: tab_text() == 'Recordings (3)'), tab_text())
    chk('  ...and you stay on the Log Viewer (log came with it)', js("window.IDSViewer.state.page") == 'log' and pg.is_visible('#main'))
    chk('  ...recordings matched to the log by VIN', all(r['by'] == 'VIN' and r['log'] == js("window.IDSApp.state.logs[0].id") for r in recs()), recs())
    chk('  ...Log Viewer shows the log (VIN, tests)', VIN in pg.inner_text('#view') and 'Relative Compression' in pg.inner_text('#view'))
    pg.click('#pgRec')
    chk('Recordings page opens with the DTA Ford IDS viewer ready', until(lambda: js("window.IDSViewer.state.ready")))
    chk('  ...all 3 datalogger recordings loaded in it', until(lambda: loaded() == 3), loaded())
    chk('  ...enhanced (14 PIDs), generic (8 PIDs), enhanced', js(f"{W}.__F.sessions.map(s=>s.pidCount).join()") == '14,8,14', js(f"{W}.__F.sessions.map(s=>s.pidCount).join()"))
    chk('  ...charts are drawn', until(lambda: js(f"{W}.document.querySelectorAll('#f_plots canvas').length") >= 4))
    chk('  ...session card lists 3 rows, all "Datalogger recording", all shown', js(f"[...{W}.document.querySelectorAll('#idsRecCard tbody tr')].filter(r=>/Datalogger recording/.test(r.textContent)&&/Shown below/.test(r.textContent)).length") == 3)
    chk('  ...card says "3 recordings" and names the log it matched', '3 recordings' in js(f"{W}.document.getElementById('idsRecCard').textContent") and VIN in js(f"{W}.document.getElementById('idsRecCard').textContent"))
    chk('  ...the DTA page tabs, title, Other Tools and its own Add button are hidden', js(f"(()=>{{const d={W}.document,v=e=>e&&e.offsetWidth>0;return !v(d.getElementById('tabs'))&&!v(d.querySelector('header h1'))&&!v(d.getElementById('dtaOther'))&&!v(d.getElementById('f_btnOpen'))}})()"))
    chk('  ...same DTA version inside', js(f"{W}.APP_VERSION") == '2.5.2')
    chk('  ...footer names the DTA version', 'DTA 2.5.2' in pg.inner_text('#vwNote'))

    # ===== C. ONE header row =====
    hb = pg.query_selector('#hdr').bounding_box()
    items = js(f"[...{W}.document.querySelectorAll('.dta-row1 > *')].filter(e=>e.offsetWidth>0).map(e=>{{const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.bottom)]}})")
    chk('1440 wide: ONE header row (page tabs and the DTA bar share the same row)', hb['y'] == 0 and hb['height'] <= 46 and items and min(i[0] for i in items) >= hb['x'] + hb['width'] - 2 and all(i[1] < 46 for i in items), (hb, items[:4]))
    chk('  ...the viewer starts at the top of the window', pg.query_selector('#viewerFrame').bounding_box()['y'] == 0)
    chk('  ...host header sits above the viewer (not hidden behind it)', js("document.elementFromPoint(100, 20).closest('#hdr') !== null"))
    pg.set_viewport_size({'width': 1000, 'height': 800}); pg.wait_for_timeout(300)
    hb2 = pg.query_selector('#hdr').bounding_box(); fb2 = pg.query_selector('#viewerFrame').bounding_box()
    chk('narrow window (1000): header and DTA bar stack, nothing overlaps', not js("document.body.classList.contains('merged')") and fb2['y'] >= hb2['y'] + hb2['height'] - 1, (hb2, fb2))
    pg.set_viewport_size({'width': 1440, 'height': 900}); pg.wait_for_timeout(300)
    chk('back to 1440: one row again', js("document.body.classList.contains('merged')"))

    # ===== D. session with no recordings =====
    fresh()
    pg.set_input_files('#fileIn', z0)
    chk('session with no recordings: log read, tab says "Recordings (0)"', until(lambda: logs_n() == 1) and tab_text() == 'Recordings (0)', tab_text())
    pg.click('#pgRec'); until(lambda: js("window.IDSViewer.state.ready"))
    card = lambda: js(f"{W}.document.getElementById('idsRecCard').textContent")
    chk('  ...Recordings page says there are no datalogger recordings in this session', until(lambda: 'No datalogger recordings in this session' in card()), card()[:120])
    chk('  ...the DTA "No IDS session loaded / Spectrum" empty screens are hidden', js(f"(()=>{{const d={W}.document;return !d.getElementById('f_empty').offsetWidth && d.documentElement.classList.contains('ids-norec')}})()"))
    chk('  ...no error', not js(f"{W}.document.getElementById('idsRecCard').querySelector('.pill.bad')"))

    # ===== E. Power Balance placeholder (+ broken / unknown recordings never crash) =====
    fresh()
    pg.set_input_files('#fileIn', zpb)
    chk('session with 2 datalogger + 1 Power Balance recording: "Recordings (2)" and "Power Balance (1)"', until(lambda: tab_text() == 'Recordings (2)') and pb_text() == 'Power Balance (1)', (tab_text(), pb_text()))
    r = {x['n']: x for x in recs()}
    pb = [x for x in recs() if x['type'] == 'powerbalance']
    chk('  ...each recording is detected and labelled (2 datalogger, 1 Power Balance)', sorted(x['type'] for x in recs()) == ['datalogger', 'datalogger', 'powerbalance'], recs())
    chk('  ...Power Balance (old-style .ddl) is a placeholder, not loaded into the datalogger viewer', pb and pb[0]['status'] == 'placeholder' and pb[0]['state'] == 'placeholder')
    pg.click('#pgRec'); until(lambda: js("window.IDSViewer.state.ready")); until(lambda: loaded() == 2)
    chk('  ...the datalogger viewer holds only the 2 datalogger recordings', loaded() == 2, loaded())
    txt = card()
    chk('  ...the Recordings card lists the 2 datalogger rows only and points to the Power Balance page', '2 recordings' in txt and '1 Power Balance recording on the Power Balance page' in txt and txt.count('Datalogger recording') == 2, txt[:300])
    pg.click('#pgPb'); pbtxt = pg.inner_text('#pbPane')
    chk('  ...Power Balance page lists the old-style .ddl as "viewer coming soon" (not drawn, not an error)', 'viewer coming soon' in pbtxt and not pg.is_visible('#idsPbWrap'), pbtxt[:300])
    pg.click('#pgLog')
    chk('  ...extension hook: recording types are a list (Power Balance renderer can be plugged in)', js("window.IDSRecordings.TYPES.map(t=>t.id).join()") == 'powerbalance,datalogger,unknown')
    # a cut-short recording and a junk .ddl
    fresh()
    pg.set_input_files('#fileIn', [bad_ddl, junk_ddl, loose_ddl])
    chk('broken / unknown .ddl files do not break anything: count is 3', until(lambda: tab_text() == 'Recordings (3)'), tab_text())
    pg.click('#pgRec'); until(lambda: js("window.IDSViewer.state.ready")); until(lambda: loaded() == 1)
    t3 = {x['n']: x for x in recs()}
    chk('  ...cut-short recording: "could not be read" with a reason; the good one still loads', t3['broken~recording.ddl']['state'] == 'error' and t3[os.path.basename(loose_ddl)]['state'] == 'loaded', t3)
    chk('  ...junk file: labelled "type not recognised yet", no failure', t3['junk.ddl']['type'] == 'unknown' and t3['junk.ddl']['state'] == 'placeholder')
    chk('  ...no recording only (no log): you land on Recordings', js("window.IDSViewer.state.page") == 'rec')

    # ===== F. routing: no choice to make =====
    fresh()
    pg.set_input_files('#fileIn', [loose_log, loose_ddl, only_ddl])
    chk('loose log + loose .ddl files together: log -> Log Viewer, recordings -> Recordings', until(lambda: logs_n() == 1 and tab_text() == 'Recordings (2)'), (logs_n(), tab_text()))
    chk('  ...match to the log by VIN (last 8 characters)', all(x['by'] == 'VIN' for x in recs()), recs())
    chk('  ...lands on the Log Viewer', js("window.IDSViewer.state.page") == 'log')
    fresh()
    pg.set_input_files('#fileIn', loose_log)
    chk('loose text log only: Log Viewer, Recordings (0)', until(lambda: logs_n() == 1) and tab_text() == 'Recordings (0)' and js("window.IDSViewer.state.page") == 'log')
    pg.set_input_files('#fileIn', only_ddl)
    chk('then one loose .ddl: goes to Recordings, matched to the open log by VIN', until(lambda: tab_text() == 'Recordings (1)') and recs()[0]['by'] == 'VIN' and js("window.IDSViewer.state.page") == 'rec', recs())
    fresh()
    pg.set_input_files('#dirIn', fol)
    chk('session FOLDER (Open folder): log + recordings sorted automatically', until(lambda: logs_n() == 1 and tab_text() == 'Recordings (2)'), (logs_n(), tab_text()))
    chk('  ...folder name is the session', js("window.IDSSession.state.sessions[0].name") == 'folder_session' and js("window.IDSSession.state.sessions[0].kind") == 'folder')
    chk('  ...4 setup files (.cfg .val .xml .fbk_xml) are counted, not treated as logs', js("window.IDSSession.state.sessions[0].side") == 4 and logs_n() == 1)
    fresh()
    pg.set_input_files('#fileIn', [z3, loose_log])
    chk('mix: session .zip + a loose log: 2 logs, 3 recordings', until(lambda: logs_n() == 2 and tab_text() == 'Recordings (3)'), (logs_n(), tab_text()))
    chk('  ...two sessions are kept apart (zip, loose files)', js("window.IDSSession.state.sessions.map(s=>s.kind).join()") == 'zip,loose')
    # drag and drop (a real drop event, no file dialog)
    fresh()
    drop([(os.path.basename(loose_log), b64(loose_log), 1772620000000), (os.path.basename(loose_ddl), b64(loose_ddl), 1772620000000)])
    chk('drop on the page: log + recording sorted, nothing to choose', until(lambda: logs_n() == 1 and tab_text() == 'Recordings (1)'), (logs_n(), tab_text()))
    fresh()
    pg.click('#pgRec'); until(lambda: js("window.IDSViewer.state.ready"))
    pg.evaluate(f"{W}.dispatchEvent(new {W}.DragEvent('dragenter',{{bubbles:true,cancelable:true}}))")
    chk('drag over the Recordings page shows the page-wide drop shade (same as the Log Viewer)', not js("document.getElementById('dropShade').hidden"))
    pg.evaluate("document.getElementById('dropShade').hidden = true")
    drop([(os.path.basename(z3), b64(z3), 1772620000000)], frame=True)
    chk('drop ON the Recordings page goes through the same one open path (session zip: log + 3 recordings)', until(lambda: logs_n() == 1 and tab_text() == 'Recordings (3)' and loaded() == 3), (logs_n(), tab_text(), loaded()))
    pg.evaluate("window.__opened = 0; window.IDSApp.openFiles = () => { window.__opened++; }; 0")
    js(f"{W}.document.getElementById('f_fileIn').click()")
    chk('the DTA\'s own "add recording" buttons use the page\'s Open files (one open path)', js("window.__opened") == 1)
    # matching by time (no VIN in the name)
    fresh()
    A = L.build(vin=VIN, day='3/4/2026').encode(); B = L.build(vin=VIN2, day='5/9/2026').encode()
    ts_b = int(time.mktime((2026, 5, 9, 10, 30, 0, 0, 0, -1)) * 1000)
    drop([('A_IDS Log.txt', base64.b64encode(A).decode(), ts_b), ('B_IDS Log.txt', base64.b64encode(B).decode(), ts_b), ('some~recording~without~a~vin.ddl', b64(loose_ddl), ts_b)])
    chk('matching by time when the name has no VIN: recording saved during log B goes with log B', until(lambda: logs_n() == 2 and tab_text() == 'Recordings (1)') and recs()[0]['by'] == 'time' and js("window.IDSApp.state.logs.find(l=>l.id===window.IDSSession.state.recs[0].logId).name") == 'B_IDS Log.txt', recs())
    # closing / clearing
    fresh()
    pg.set_input_files('#fileIn', z3); until(lambda: tab_text() == 'Recordings (3)'); pg.click('#pgRec'); until(lambda: loaded() == 3)
    js(f"{W}.CapBar.models[5].remove(0)")
    chk('closing a recording with its X lowers the count: "Recordings (2)"', until(lambda: tab_text() == 'Recordings (2)'), tab_text())
    pg.click('#pgLog'); close_session()
    chk('Close session also empties the recordings: "Recordings (0)"', tab_text() == 'Recordings (0)' and logs_n() == 0 and loaded() == 0, (tab_text(), logs_n(), loaded()))
    fresh('#recordings')
    chk('link ending in #recordings opens the Recordings page; plain link opens the Log Viewer', until(lambda: js("window.IDSViewer.state.ready")) and pg.is_visible('#viewerPane'))
    fresh()
    chk('  ...plain link: Log Viewer', pg.is_visible('#main') and not pg.is_visible('#viewerPane'))
    # nothing useful dropped
    pg.set_input_files('#fileIn', side_only); pg.wait_for_timeout(400)
    chk('only setup files: a clear message, nothing added', 'No IDS files found' in pg.inner_text('#status') and logs_n() == 0 and tab_text() == 'Recordings (0)', pg.inner_text('#status'))

    # ===== G. test data tables (Log Viewer) =====
    fresh()
    pg.set_input_files('#fileIn', loose_log); until(lambda: logs_n() == 1)
    pg.click('#view [data-tab="tests"]') if pg.query_selector('#view [data-tab="tests"]') else pg.click('#tabs button[data-tab="tests"]')
    chk('Relative Compression rows are shown as a plain table in the Tests view (CYL 1..6, CYL 3 = -9 %)', js("[...document.querySelectorAll('#view table.ttab')].some(t=>t.rows.length===7 && /CYL 3/.test(t.textContent) && /-9 %/.test(t.textContent))"))
    chk('  ...other logged values (Mean Cranking) in a small table', js("[...document.querySelectorAll('#view table.ttab')].some(t=>/Mean Cranking/.test(t.textContent)&&/259/.test(t.textContent))"))
    d = js("window.IDSTestTables.detect({details:['x','Cyl   RPM   Val','1   800   3.2','2   810   3.3','3   805   3.1']})")
    chk('  ...plain delimited rows (columns split by spaces/tabs/|) are detected too', len(d) == 1 and d[0]['cols'] == ['Cyl', 'RPM', 'Val'] and len(d[0]['rows']) == 3, d)
    chk('  ...ordinary lines give no table', js("window.IDSTestTables.detect({details:['(PCM) Part Number = X','a','b','c']}).length") == 0)
    chk('  ...hook exists for a nicer per-test view', js("Array.isArray(window.IDSTestTables.renderers)"))

    # ===== H. the session log inside an IDS session file (.trs), Power Balance .pbl =====
    fresh()
    lines = L.build().rstrip('\n').split('\n')
    got = js("b => Array.from(window.IDSSession.trsLines(Uint8Array.from(atob(b), c => c.charCodeAt(0))))", base64.b64encode(S.trs(L.build())).decode())
    chk('.trs reader: gives back exactly the lines of the log (record count, length bytes, Windows-1252)', got == lines, (len(got), len(lines)))
    pg.set_input_files('#fileIn', ztrs)
    chk('session archive with no text log: the log is read from its .trs into the Log Viewer', until(lambda: logs_n() == 1) and js("window.IDSApp.state.logs[0].name").endswith('_IDS session log.txt') and not js("window.IDSApp.state.logs[0].error"), js("window.IDSApp.state.logs.map(l=>[l.name,l.error])"))
    chk('  ...the report has the tests and DTC reads of that log', js("[window.IDSApp.state.logs[0].res.tests.length, window.IDSApp.state.logs[0].res.dtc_reads.length]") == [3, 3], js("[window.IDSApp.state.logs[0].res.tests.length, window.IDSApp.state.logs[0].res.dtc_reads.length]"))
    chk('  ...opens on the Log Viewer (not the paste box)', pg.is_visible('#main') and not pg.is_visible('#welcome'))
    chk('  ....pbl files count as Power Balance recordings: "Recordings (2)" + "Power Balance (2)"', (tab_text(), pb_text()) == ('Recordings (2)', 'Power Balance (2)') and sorted(r['type'] for r in recs()) == ['datalogger', 'datalogger', 'powerbalance', 'powerbalance'], (tab_text(), recs()))
    chk('  ...every recording matched to that log by VIN', all(r['by'] == 'VIN' for r in recs()), recs())
    pbinfo = js("window.IDSSession.state.recs.filter(r=>r.type==='powerbalance').map(r=>r.basic.join(' | '))")
    chk('  ...Power Balance basic info read from the .pbl header (cylinders, samples, trigger window, rpm)', all('6 cylinders' in x and '60 samples' in x and 'trigger window' in x and 'rpm' in x for x in pbinfo), pbinfo)
    pg.click('#pgRec'); until(lambda: loaded() == 2)
    card = js(f"{W}.document.getElementById('idsRecCard').innerText")
    chk('  ...the card says where the log came from, and lists the Power Balance recordings as shown below (not "coming soon")', 'log read from the session file (.trs)' in card and 'Power Balance recording' in card and 'coming soon' not in card and 'IDS session log (.trs)' in card, card[:400])
    fresh()
    pg.set_input_files('#fileIn', loose_trs)
    chk('a loose .trs on its own is read as the log', until(lambda: logs_n() == 1) and js("window.IDSApp.state.logs[0].res.tests.length") == 3)
    fresh()
    pg.set_input_files('#fileIn', [bad_trs, loose_ddl])
    chk('a broken .trs is reported, not a crash; its recording still opens', until(lambda: tab_text() == 'Recordings (1)') and logs_n() == 0 and 'session log could not be read' in js("JSON.stringify(window.IDSSession.state.sessions.map(s=>s.errors))"), js("JSON.stringify(window.IDSSession.state.sessions.map(s=>s.errors))"))
    pg.set_input_files('#fileIn', loose_log); until(lambda: logs_n() == 1)
    pg.click('#tabs button[data-tab="tests"]') if pg.query_selector('#tabs button[data-tab="tests"]') else None
    tabs_txt = js("[...document.querySelectorAll('#view table.ttab')].map(t=>t.innerText.replace(/\\s+/g,' '))")
    chk('Power Balance "Cylinder N.   Value   X" rows (IDS layout) are a table under Power Balance', any('Cylinder 3' in x and '-11' in x for x in tabs_txt), tabs_txt)
    chk('  ...a Relative Compression re-run logged without a new Start line is shown as Run 2 under Relative Compression, once', sum('run 2' in x.lower() and 'logged values' in x.lower() and '-8 %' in x for x in tabs_txt) == 1 and sum('CYL 3' in x for x in tabs_txt) == 2, tabs_txt)


    # ===== J. Power Balance viewer (.pbl) =====
    def pb_bytes(cyl, **kw): return base64.b64encode(S.pbl(cyl, **kw)).decode()
    P = f"{W}.document"
    # J1. reader: every cylinder count, values / times / order / trigger / rpm exactly as written
    fresh()
    for cyl in (4, 6, 8, 10):
        for irr in (False, True):
            m = S.pbl_model(cyl, irregular=irr)
            got = js("""([b]) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)), m = window.IDSPowerBalance.parse(u.buffer);
              return m.ok ? { n: m.n, order: m.order, trig: m.trig, t: Array.from(m.t), rpm: Array.from(m.rpm), vals: m.cols.map(c => Array.from(c.v)), unit: m.unit, warn: m.warn } : m; }""", [pb_bytes(cyl, irregular=irr)])
            ok = got.get('n') == m['n'] and got['order'] == m['order'] and got['trig'] == m['trig'] and got['t'] == m['t'] and got['rpm'] == m['rpm'] and got['vals'] == [m['vals'][c] for c in m['order']] and got['unit'] is None and not got['warn']
            chk('.pbl reader, %d cylinders%s: samples, times, stored cylinder order %s, values, rpm, trigger all as written; no unit invented' % (cyl, ' (irregular timing)' if irr else '', m['order']), ok, (got.get('n'), got.get('order'), got.get('why')))
    chk('.pbl reader: a cut-short file, zeros and 3 bytes are refused without an error', js("([b]) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)); return [window.IDSPowerBalance.parse(u.buffer.slice(0, 500)).ok, window.IDSPowerBalance.parse(new ArrayBuffer(64)).ok, window.IDSPowerBalance.parse(new Uint8Array([1,2,3]).buffer).ok]; }", [pb_bytes(6)]) == [False, False, False])
    # J2. playback timing: real time from the stored timestamps
    m = S.pbl_model(6, n=60, step=200, irregular=True); T = m['t']
    def idx_at(ms, T=T):
        k = 0
        for i, x in enumerate(T):
            if x <= ms: k = i
        return k
    for sp in (0.5, 1, 2, 4):
        got = js("""([t, sp, ms]) => { const p = new window.IDSPowerBalance.Player(Int32Array.from(t)); p.speed = sp; p.play(); p.advance(ms); return [p.i, p.ms, p.playing]; }""", [T, sp, 1000])
        chk('playback at %sx: after 1 s of real time the clock moved %d ms and shows sample %d' % (sp, 1000 * sp, idx_at(T[0] + 1000 * sp)), got[0] == idx_at(T[0] + 1000 * sp) and abs(got[1] - (T[0] + 1000 * sp)) < 1e-6, got)
    got = js("""([t]) => { const p = new window.IDSPowerBalance.Player(Int32Array.from(t)); p.speed = 4; p.play(); const out = []; for (let k = 0; k < 400; k++) p.advance(50); out.push(p.i, p.playing); p.play(); out.push(p.i, p.playing); p.step(1); out.push(p.i, p.playing); p.step(-1); p.step(-1); out.push(p.i); return out; }""", [T])
    chk('playback: stops on the last sample; Play at the end starts again from the first; step back / forward pauses and moves one sample', got == [59, False, 0, True, 1, False, 0], got)
    chk('playback: sample lookup by time is the last sample at or before it', js("([t, ms]) => window.IDSPowerBalance.indexAtTime(Int32Array.from(t), ms)", [T, T[30] + 1]) == idx_at(T[30] + 1) and js("([t]) => window.IDSPowerBalance.indexAtTime(Int32Array.from(t), -99999)", [T]) == 0)
    # J3. summary maths and the "furthest" mark
    m = S.pbl_model(8, n=60)
    for (a, b2) in ((0, 59), (m['trig'], 59), (5, 20)):
        sm = js("([b, a, z]) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)), m = window.IDSPowerBalance.parse(u.buffer); return window.IDSPowerBalance.summary(m, a, z).rows; }", [pb_bytes(8), a, b2])
        ok = True
        for r in sm:
            v = m['vals'][r['cyl']][a:b2 + 1]
            ok = ok and abs(r['avg'] - sum(v) / len(v)) < 1e-9 and r['min'] == min(v) and r['max'] == max(v) and r['spread'] == max(v) - min(v) and r['n'] == len(v)
        chk('summary %d..%d: per-cylinder average, min, max, spread and sample count match the values written' % (a, b2), ok, sm[:2])
    sm = js("([b]) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)), m = window.IDSPowerBalance.parse(u.buffer); return window.IDSPowerBalance.summary(m, 0, m.n - 1).rows; }", [pb_bytes(8)])
    weak = m['order'][2]
    chk('summary: the cylinder furthest below the others is marked "lowest contribution" (cylinder %d); neutral wording only' % weak, [r['cyl'] for r in sm if r['flag']] == [weak] and [r['flag'] for r in sm if r['flag']] == ['lowest contribution'], [(r['cyl'], r['flag'], round(r['dev'], 1)) for r in sm])
    # J4. column order: the stored (IDS) order is the default; firing order from a small table by engine, or typed and remembered
    chk('column order: the built-in firing-order table has 5.0L = 1-3-7-2-6-5-4-8 and nothing else', js("JSON.stringify(Object.keys(window.IDSPowerBalance.ENGINES).map(k => [k, window.IDSPowerBalance.ENGINES[k].firing.join('-')]))") == '[["5.0L","1-3-7-2-6-5-4-8"]]')
    P = 'document'  # Power Balance is mounted in the host page (its own page), not in the DTA frame
    # J5. a whole session with 3 Power Balance recordings (8 cylinders, engine from the .cfg)
    zpb8 = mk('pb8.zip', recordings=2, as_trs=True, pbls=3, pbl_cyl=8, engine='5.0L')
    ready3 = lambda: js("window.IDSViewer.state.pb && window.IDSViewer.state.pb.count()") == 3
    fresh(); pg.set_input_files('#fileIn', zpb8)
    chk('3 .pbl files in one session: Recordings (2) (datalogger only) and Power Balance (3) are separate tabs', until(lambda: (tab_text(), pb_text()) == ('Recordings (2)', 'Power Balance (3)')), tab_text())
    pg.click('#pgPb'); until(ready3)
    pbtabs = js(f"[...{P}.querySelectorAll('#idsPbWrap .pbtab .pbname')].map(e => e.textContent)")
    chk('  ...each .pbl has its own tab with its name', pbtabs == ['PB TEST #1', 'PB TEST #2', 'PB TEST #3'], pbtabs)
    chk('  ...the engine comes from the session .cfg (5.0L)', js("window.IDSSession.engineOf(window.IDSSession.state.recs.find(r => r.type === 'powerbalance'))") == '5.0L')
    lab = js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbordlabel').textContent")
    chk('  ...default is "IDS order" = the order stored in the file, and it says when that equals the firing order', lab.startswith('IDS order 1-3-7-2-6-5-4-8') and 'same as the firing order for 5.0L' in lab, lab)
    cols0 = js("window.IDSViewer.state.pb.api(window.IDSSession.state.recs.find(r => r.type === 'powerbalance').id).columns()")
    chk('  ...columns follow the cylinder order stored in the .pbl', cols0 == S.ORDERS[8], cols0)
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbord').value = 'firing'; {P}.querySelector('#idsPbWrap .pbv.on .pbord').onchange(); 0")
    lab = js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbordlabel').textContent")
    chk('  ...Firing order (5.0L, built-in) = 1-3-7-2-6-5-4-8 and the label says it matches the file order', lab.startswith('Firing order 1-3-7-2-6-5-4-8 (built-in table, 5.0L)') and 'same as the IDS order' in lab, lab)
    js(f"{P}.querySelectorAll('#idsPbWrap .pbtab .pbname')[1].click(); 0")
    chk('  ...clicking another tab shows that recording only', js(f"[...{P}.querySelectorAll('#idsPbWrap .pbv')].map(e => e.classList.contains('on'))") == [False, True, False])
    js(f"{P}.querySelectorAll('#idsPbWrap .pbtab button')[1].click(); 0")
    chk('  ...closing a Power Balance tab with its X lowers the Power Balance count: "Power Balance (2)"', until(lambda: (tab_text(), pb_text()) == ('Recordings (2)', 'Power Balance (2)')) and js("window.IDSViewer.state.pb.count()") == 2, tab_text())
    # J6. the view: current / persistence lines, run, scrub, step, trigger mark, RPM
    fresh(); pg.set_input_files('#fileIn', zpb8); until(lambda: (tab_text(), pb_text()) == ('Recordings (2)', 'Power Balance (3)')); pg.click('#pgPb'); until(ready3)
    pbrecs = js("window.IDSSession.state.recs.filter(r => r.type === 'powerbalance').map(r => r.id)")
    pid = pbrecs[0]; A = f"window.IDSViewer.state.pb.api({pid})"
    js(f"{A}.player.seek(45); {A}.draw(); 0")
    chk('view: the graph has a blue current line and gray older lines, and the trigger mark sits on the scrubber', js(f"(() => {{ const c = {P}.querySelector('#idsPbWrap .pbv.on .pbgraph'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let blue = 0, gray = 0; for (let i = 0; i < d.length; i += 4) {{ if (d[i + 3] && d[i] < 60 && d[i + 2] > 180) blue++; else if (d[i + 3] > 40 && Math.abs(d[i] - d[i + 2]) < 25 && d[i] > 90 && d[i] < 215 && Math.abs(d[i] - d[i + 1]) < 25) gray++; }} return blue > 100 && gray > 100 && !!{P}.querySelector('#idsPbWrap .pbv.on .pbtrig'); }})()"))
    for n_, want in ((30, 30), (10, 10), (0, 0)):
        js(f"{A}.player.seek(45); {A}.setPersist({n_}); 0"); got = js(f"{A}.persistCount()")
        chk('persistence: "older samples shown" = %d at sample 46 gives %d gray samples' % (n_, want), got == want, got)
    js(f"{A}.player.seek(8); {A}.setPersist(30); 0"); chk('persistence: near the start only the samples that exist are shown (8)', js(f"{A}.persistCount()") == 8)
    js(f"{A}.player.seek(45); {P}.querySelector('#idsPbWrap .pbv.on .pball').checked = true; {P}.querySelector('#idsPbWrap .pbv.on .pball').onchange(); 0")
    chk('persistence: "all" shows every earlier sample (45)', js(f"{A}.persistCount()") == 45)
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pball').checked = false; 0")
    yr = js(f"{A}.yRange()")
    chk('vertical range: IDS preset is -60 .. +40', (yr['lo'], yr['hi']) == (-60, 40) and yr['ticks'] == [40, 20, 0, -20, -40, -60], yr)
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbyr').value = 'auto'; {P}.querySelector('#idsPbWrap .pbv.on .pbyr').onchange(); 0")
    yr = js(f"{A}.yRange()")
    chk('vertical range: auto-zoom fits the shown samples (a tighter range around 0)', yr['hi'] - yr['lo'] < 100 and yr['lo'] <= -5 and yr['hi'] >= 5, yr)
    js(f"{A}.player.seek(20); {A}.draw(); 0")
    rpm_m = S.pbl_model(8, seed=0)['rpm']
    got = js(f"[{P}.querySelector('#idsPbWrap .pbv.on .pbrpmv').textContent, {P}.querySelector('#idsPbWrap .pbv.on .pbgauge i').style.width]")
    chk('RPM: the value box shows the current sample (%d) and the bar is scaled to 0-6000' % rpm_m[20], got[0] == str(rpm_m[20]) and abs(float(got[1].rstrip('%')) - rpm_m[20] / 60) < 0.01, got)
    js(f"{A}.player.seek(10); {A}.draw(); 0")
    pg.locator('#idsPbWrap .pbv.on .pbfwd').click(); chk('step forward moves one sample', js(f"{A}.player.i") == 11)
    pg.locator('#idsPbWrap .pbv.on .pbback').click(); pg.locator('#idsPbWrap .pbv.on .pbback').click(); chk('step back moves one sample (twice = 9)', js(f"{A}.player.i") == 9)
    js(f"(() => {{ const s = {P}.querySelector('#idsPbWrap .pbv.on .pbslider'); s.value = 30; s.dispatchEvent(new Event('input')); }})()")
    chk('scrubber: dragging to 30 shows sample 31 of 60', js(f"{A}.player.i") == 30 and '31 of 60' in js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbtime').textContent"))
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbspeed').value = '4'; {P}.querySelector('#idsPbWrap .pbv.on .pbspeed').onchange(); {A}.player.seek(0); 0")
    Tm = S.pbl_model(8, n=60)['t']
    pg.locator('#idsPbWrap .pbv.on .pbplay').click(); pg.wait_for_timeout(1000)
    played = js(f"[{A}.player.i, {A}.player.playing, {A}.player.ms]")
    pg.locator('#idsPbWrap .pbv.on .pbplay').click()
    chk('Play at 4x runs in real time: after about 1 s the clock moved roughly 4 s of recording', 2500 < played[2] - Tm[0] < 6500 and played[0] > 5 and played[1], played)
    chk('Pause stops it', js(f"{A}.player.playing") is False)
    # J7. Summary under the graph follows the range choice
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbrange').value = 'pre'; {P}.querySelector('#idsPbWrap .pbv.on .pbrange').onchange(); 0")
    info = js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbrangeinfo').textContent")
    chk('summary range "Before trigger" covers the samples before time 0 (%d)' % S.pbl_model(8)['trig'], info.startswith('%d samples' % S.pbl_model(8)['trig']), info)
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbrange').value = 'custom'; {P}.querySelector('#idsPbWrap .pbv.on .pbrange').onchange(); {P}.querySelector('#idsPbWrap .pbv.on .pbt0').value = '-1'; {P}.querySelector('#idsPbWrap .pbv.on .pbt1').value = '0'; {P}.querySelector('#idsPbWrap .pbv.on .pbt0').oninput(); 0")
    info = js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbrangeinfo').textContent"); nrows = js(f"{P}.querySelectorAll('#idsPbWrap .pbv.on .pbtable tbody tr').length")
    chk('summary custom range -1 s .. 0 s: about 6 samples, one table row per cylinder (8)', nrows == 8 and re.match(r'^[5-7] samples', info) is not None, (info, nrows))
    # J8. unknown engine: the firing order is typed once and remembered per engine
    zpb6 = mk('pb6.zip', recordings=0, as_trs=True, pbls=1, pbl_cyl=6, engine='3.5L')
    one = lambda: js("window.IDSViewer.state.pb && window.IDSViewer.state.pb.count()") == 1
    fresh(); js("localStorage.clear(); 0"); pg.set_input_files('#fileIn', zpb6); until(lambda: (tab_text(), pb_text()) == ('Recordings (0)', 'Power Balance (1)')); pg.click('#pgPb'); until(one)
    A6 = "window.IDSViewer.state.pb.api(window.IDSSession.state.recs[0].id)"
    js(f"{A6}.setOrder('firing'); 0")
    lab = js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbordlabel').textContent")
    chk('unknown engine (3.5L): "Firing order" says it is not set and shows the IDS order; the typed-order box appears', 'not set for 3.5L' in lab and js(f"!{P}.querySelector('#idsPbWrap .pbv.on .pbfo').hidden"), lab)
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbfoin').value = '1-2-3-4-5-6'; {P}.querySelector('#idsPbWrap .pbv.on .pbfosave').onclick(); 0")
    chk('  ...typing 1-2-3-4-5-6 and saving: columns follow it, the label says "typed by you for 3.5L", and it is kept in localStorage', js(f"{A6}.columns()") == [1, 2, 3, 4, 5, 6] and 'typed by you for 3.5L' in js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbordlabel').textContent") and js("localStorage.getItem('idsFiringOrder:3.5L')") == '1-2-3-4-5-6')
    js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbfoin').value = '1-2-3'; {P}.querySelector('#idsPbWrap .pbv.on .pbfosave').onclick(); 0")
    chk('  ...a wrong entry (not each cylinder once) is refused and the saved order stays', 'not a firing order' in js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbordlabel').textContent") and js("localStorage.getItem('idsFiringOrder:3.5L')") == '1-2-3-4-5-6')
    pg.goto('about:blank'); pg.goto(URL); pg.set_input_files('#fileIn', zpb6); until(lambda: (tab_text(), pb_text()) == ('Recordings (0)', 'Power Balance (1)')); pg.click('#pgPb'); until(one); js(f"{A6}.setOrder('firing'); 0")
    chk('  ...after reloading, the saved firing order for 3.5L is used again', js(f"{A6}.columns()") == [1, 2, 3, 4, 5, 6] and 'typed by you' in js(f"{P}.querySelector('#idsPbWrap .pbv.on .pbordlabel').textContent"))
    js("localStorage.clear(); 0")
    # J9. 4, 6, 8, 10 cylinders in the view; no text overlap on the Power Balance section
    for cyl in (4, 6, 8, 10):
        zc = mk('pbc%d.zip' % cyl, recordings=0, as_trs=True, pbls=1, pbl_cyl=cyl, engine='9.9L')
        fresh(); pg.set_input_files('#fileIn', zc); until(lambda: (tab_text(), pb_text()) == ('Recordings (0)', 'Power Balance (1)')); pg.click('#pgPb'); until(one)
        chk('%d cylinders: %d columns in the stored order, summary rows = %d' % (cyl, cyl, cyl), js("window.IDSViewer.state.pb.api(window.IDSSession.state.recs[0].id).columns()") == S.ORDERS[cyl] and js(f"{P}.querySelectorAll('#idsPbWrap .pbv.on .pbtable tbody tr').length") == cyl)
    for wd in (1024, 1440):
        fresh(); pg.set_viewport_size({'width': wd, 'height': 1000}); pg.set_input_files('#fileIn', zpb8); until(lambda: (tab_text(), pb_text()) == ('Recordings (2)', 'Power Balance (3)')); pg.click('#pgPb'); until(ready3); pg.wait_for_timeout(600)
        ov = pg.evaluate(OVERLAP_JS, '#idsPbWrap')
        chk('no overlapping text in the Power Balance section at %d px' % wd, not ov, ov[:5])
    pg.set_viewport_size({'width': 1440, 'height': 900})
    P = f"{W}.document"

    # ===== K. the header and home page redesign (Power Balance tab, Close Session, gear, Advanced, no-session states) =====
    pg.set_viewport_size({'width': 1440, 'height': 900})
    fresh(); pg.goto('about:blank'); pg.goto(URL)
    vis = lambda s: pg.is_visible(s)
    rect = lambda s: js("s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right, r.width] }", s)
    # K1 home page, no session
    chk('home: no "Open files" / "Open folder" buttons in the top bar', not js("[...document.querySelectorAll('#hdr button')].some(b => b.offsetWidth && /^Open (files|folder)/i.test(b.textContent))"), js("[...document.querySelectorAll('#hdr button')].filter(b => b.offsetWidth).map(b => b.textContent.trim())"))
    chk('home: the center card button is "Open IDS Session"', pg.inner_text('#btnOpen2').strip() == 'Open IDS Session', pg.inner_text('#btnOpen2'))
    chk('home: the Close Session button is not shown without a session', not vis('#btnClose'))
    chk('home: the "Paste a log" panel is back on the left, open: Name, text box, Cancel, Read log, then the LOGS note', vis('#side') and vis('#pastePanel') and vis('#pasteName') and vis('#pasteText') and vis('#pasteCancel') and vis('#pasteOk') and pg.get_attribute('#pasteToggle', 'aria-expanded') == 'true' and js("(() => { const p = document.getElementById('pastePanel'), h = [...document.querySelectorAll('#side h3')].find(e => e.textContent.trim() === 'Logs'); return !!h && p.parentElement.id === 'side' && p.getBoundingClientRect().bottom <= h.getBoundingClientRect().top && !document.getElementById('advBody').contains(p) })()"))
    chk('  ...and the center card points to it', 'Or paste a log into the Paste a log panel on the left.' in pg.inner_text('#welcome'))
    chk('home: "Advanced" is collapsed by default (aria-expanded=false, body hidden)', pg.get_attribute('#advToggle', 'aria-expanded') == 'false' and not vis('#advBody') and 'Advanced' in pg.inner_text('#advToggle'))
    chk('home: a divider sits between the main button and Advanced', js("(() => { const a = document.getElementById('btnOpen2').getBoundingClientRect(), h = document.querySelector('hr.advdiv').getBoundingClientRect(), b = document.getElementById('advToggle').getBoundingClientRect(); return a.bottom <= h.top && h.bottom <= b.top && h.width > 100 })()"))
    pg.click('#advToggle')
    chk('Advanced expands on click: only Open files + its description are inside (no paste box)', vis('#advBody') and pg.get_attribute('#advToggle', 'aria-expanded') == 'true' and vis('#btnOpen') and not js("!!document.querySelector('#advBody textarea, #advBody #pastePanel')") and js("document.getElementById('advBody').contains(document.getElementById('btnOpen'))"))
    adv = pg.inner_text('#advBody')
    chk('  ...with the description of what Open files is for', 'Import individual files instead of a whole session' in adv and "Use this only when you don't have the session .zip or folder." in adv and '.ddl/.pbl' in adv, adv[:300])
    pg.click('#advToggle'); chk('  ...and it folds away again', not vis('#advBody'))
    # K2 no-session states
    chk('home: Log Viewer tab is orange and says "No session"', 'nosess' in pg.get_attribute('#pgLog', 'class') and 'No session' in pg.inner_text('#pgLog') and js("getComputedStyle(document.getElementById('pgLog')).color") != js("getComputedStyle(document.getElementById('pgRec')).color"), pg.inner_text('#pgLog'))
    chk('  ...Recordings (0) and Power Balance (0) are muted the same way', all('zero' in pg.get_attribute(i, 'class') for i in ('#pgRec', '#pgPb')) and js("getComputedStyle(document.getElementById('pgRec')).color") == js("getComputedStyle(document.getElementById('pgPb')).color") and js("getComputedStyle(document.getElementById('pgRec')).backgroundColor") == js("getComputedStyle(document.getElementById('pgPb')).backgroundColor"))
    chk('  ...the tooltip explains: no session, no log to view', 'No session is open' in pg.get_attribute('#pgLog', 'title'), pg.get_attribute('#pgLog', 'title'))
    # K3 gear far right; Open folder inside it
    r = rect('#btnGear'); hr = rect('#hdr')
    chk('gear (Settings) is at the far right of the header on the home page', r[1] > hr[1] - 30 and js("(() => { const g = document.getElementById('btnGear').getBoundingClientRect(); return [...document.querySelectorAll('#hdr button')].filter(b => b.offsetWidth && b.id !== 'btnGear').every(b => b.getBoundingClientRect().right <= g.left + 1) })()"), (r, hr))
    chk('Open folder is not in the header: it is inside the Settings menu', not vis('#gearMenu') and not vis('#btnFolder'))
    pg.click('#btnGear')
    chk('  ...Settings menu opens and holds "Open folder" with the new label', vis('#btnFolder') and 'Open a folder that contains an IDS session or several files' in pg.inner_text('#gearMenu') and 'Open folder' in pg.inner_text('#btnFolder'), pg.inner_text('#gearMenu'))
    pg.click('#pgLog'); pg.keyboard.press('Escape'); pg.mouse.click(5, 450)
    chk('  ...and closes again on a click elsewhere', not vis('#gearMenu'))
    # the Open folder button in Settings really opens the folder picker (same single open path)
    js("window.__dirClicks = 0; document.getElementById('dirIn').addEventListener('click', e => { window.__dirClicks++; e.preventDefault(); })"); pg.click('#btnGear'); pg.click('#btnFolder')
    chk('  ...clicking it opens the folder chooser', js("window.__dirClicks") == 1 and not vis('#gearMenu'))
    # K4 session open: Close Session button, VIN read-only
    pg.set_input_files('#fileIn', z3); until(lambda: logs_n() == 1 and tab_text() == 'Recordings (3)')
    chk('session open: header shows "Close Session" (no Open files / Open folder)', vis('#btnClose') and 'Close Session' in pg.inner_text('#btnClose') and not js("[...document.querySelectorAll('#hdr button')].some(b => b.offsetWidth && /^Open (files|folder)/i.test(b.textContent))"))
    col = js("(() => { const s = getComputedStyle(document.getElementById('btnClose')), o = getComputedStyle(document.getElementById('btnGear')); return [s.color, s.borderTopColor, o.borderTopColor] })()")
    chk('  ...in a different color (amber / red outline) than the other header buttons', col[1] != col[2] and col[0] != js("getComputedStyle(document.getElementById('btnGear')).color"), col)
    chk('  ...the gear is still the far-right item', js("(() => { const g = document.getElementById('btnGear').getBoundingClientRect(); return [...document.querySelectorAll('#hdr button')].filter(b => b.offsetWidth && b.id !== 'btnGear').every(b => b.getBoundingClientRect().right <= g.left + 1) })()"))
    chk('  ...tabs are no longer "No session" / muted: Log Viewer reads normally', 'nosess' not in pg.get_attribute('#pgLog', 'class') and 'No session' not in pg.inner_text('#pgLog') and 'zero' not in pg.get_attribute('#pgRec', 'class'))
    chk('  ...the Power Balance tab is muted at (0) while there is a session with no PB recording', pb_text() == 'Power Balance (0)' and 'zero' in pg.get_attribute('#pgPb', 'class'), pb_text())
    chk('VIN is read-only text in the session info line (no VIN menu in the header)', '1FTSN1E49KK900010' in pg.inner_text('#sessInfo') and not js("[...document.querySelectorAll('#hdr input, #hdr select')].some(e => e.offsetWidth)"), pg.inner_text('#sessInfo')[:200])
    pg.click('#pgRec'); until(lambda: loaded() == 3)
    chk('Recordings page: the DTA VIN menu is not shown', not js(f"(() => {{ const e = {W}.document.getElementById('dtaVinWrap'); return !!(e && e.offsetWidth) }})()"))
    chk('  ...the DTA Settings gear is at the far right and is the only gear', js(f"(() => {{ const d = {W}.document, g = d.getElementById('dtaSettings').getBoundingClientRect(), f = document.getElementById('viewerFrame').getBoundingClientRect(); return g.right + f.left > window.innerWidth - 60 && !document.getElementById('btnGear').offsetWidth }})()"))
    js(f"{W}.document.getElementById('dtaSettings').click(); 0"); pg.wait_for_timeout(300)
    chk('  ...its Settings dialog has "Open a folder that contains an IDS session or several files"', js(f"(() => {{ const t = {W}.document.getElementById('dtaSet').innerText; return t.includes('Open a folder that contains an IDS session or several files') }})()"))
    js(f"{W}.document.querySelector('#dtaSet button[value=close], #dtaSet .close, #dtaSet #dtaSetClose') && {W}.document.querySelector('#dtaSet button[value=close], #dtaSet .close, #dtaSet #dtaSetClose').click(); 0")
    js(f"(() => {{ const s = {W}.document.getElementById('dtaSet'); if (s.open) s.close(); }})()")
    chk('item 2 (vendored DTA): the engine-calculations builder offers every PID for MAF, best first (IDSF.candidates), and suggests by name', js(f"(() => {{ const F = {W}.IDSF; if (!F || typeof F.candidates !== 'function') return false; const P = (id, n, u) => ({{id: id, mnemonic: id, longName: n, unit: u}}); const p = [P('RPM', 'Engine Revolutions Per Minute', 'rpm'), P('FOO', 'Mystery', 'weird'), P('AIRMASS', 'Mass Air Flow Rate', 'lb/min')]; const c = F.candidates('MAF', p, x => x.unit); return c.length === 3 && c[0].p.id === 'AIRMASS' && F.suggest('MAF', null, p) === 'AIRMASS' }})()"))
    # K5 Close Session: confirm first; cancel keeps everything; confirm clears everything
    pg.click('#pgLog'); pg.click('#btnClose')
    chk('Close Session asks first', vis('#dlgClose') and 'Close' in pg.inner_text('#dlgTitle'), pg.inner_text('#dlgClose'))
    pg.click('#dlgCancel')
    chk('  ...Cancel keeps the session (log, recordings, header)', not vis('#dlgClose') and logs_n() == 1 and tab_text() == 'Recordings (3)' and vis('#btnClose'))
    pg.click('#btnClose'); pg.click('#dlgOk'); pg.wait_for_timeout(400)
    chk('  ...Close Session clears the log, the recordings and memory: counts (0), no frame, no session', logs_n() == 0 and tab_text() == 'Recordings (0)' and pb_text() == 'Power Balance (0)' and js("window.IDSSession.state.recs.length") == 0 and js("window.IDSSession.state.sessions.length") == 0 and js("!document.getElementById('viewerFrame')") and loaded() == 0, (logs_n(), tab_text(), pb_text()))
    chk('  ...and returns to the home card (Open IDS Session, orange No session, no Close button)', vis('#welcome') and vis('#btnOpen2') and not vis('#btnClose') and 'No session' in pg.inner_text('#pgLog') and js("window.IDSViewer.state.page") == 'log', js("window.IDSViewer.state.page"))
    chk('  ...nothing is left in memory: no PB tabs, no PID data, no list of logs', js("!window.IDSViewer.state.pb || window.IDSViewer.state.pb.count() === 0") and js("document.getElementById('logList').children.length") == 0)
    # Close Session also clears a Power Balance only session
    pg.set_input_files('#fileIn', zpb8); until(ready3); chk('PB-only page works without the DTA frame: Power Balance (3) shown on its own page', pb_text() == 'Power Balance (3)' and 'zero' not in pg.get_attribute('#pgPb', 'class'))
    pg.click('#pgPb'); chk('  ...the Power Balance page is drawn in this page (no iframe needed)', until(lambda: vis('#idsPbWrap')) and js("!document.getElementById('viewerFrame')") or vis('#idsPbWrap'))
    chk('  ...the VIN line on the Power Balance page is read-only text', js("!document.querySelector('#pbPane input[name=vin], #pbPane .vinin')"))
    close_session(); chk('  ...Close Session clears the Power Balance recordings too', pb_text() == 'Power Balance (0)' and js("window.IDSSession.state.recs.length") == 0 and not vis('#idsPbWrap'), pb_text())
    pg.keyboard.press('Escape')

    # ===== I. start-up check: no false "did not start", and a message never covers the viewer =====
    fresh()
    pg.set_input_files('#fileIn', z3); until(lambda: tab_text() == 'Recordings (3)'); pg.click('#pgRec'); until(lambda: loaded() == 3)
    pg.wait_for_timeout(11500)      # the old check fired here, 10 s after start, from the frame's first (about:blank) load
    chk('no false "did not start" 11 s after a normal start', js("document.getElementById('viewerMsg').hidden") and js("window.IDSViewer.state.ready"), js("document.getElementById('viewerMsg').textContent"))
    for wd in (1024, 1280, 1440):
        pg.set_viewport_size({'width': wd, 'height': 900}); pg.wait_for_timeout(500)
        ov = pg.frames[1].evaluate(OVERLAP_JS, '#tab5')
        chk('no overlapping text on the Recordings page (cards, PID chart lanes) at %d px' % wd, not ov, ov[:6])
        hdr = js(f"(() => {{ const h = document.getElementById('hdr').getBoundingClientRect(), f = document.getElementById('viewerFrame').getBoundingClientRect(); const d = {W}.document;" +
                 " return [...d.querySelectorAll('header .dta-row1 > *')].filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.left + f.left < h.right - 1 && r.top + f.top < h.bottom - 1).length })()")
        chk('  ...the page header does not cover the viewer\'s own header items at %d px' % wd, hdr == 0, hdr)
    pg.set_viewport_size({'width': 1440, 'height': 900})
    b.close()

    # slow start: the DTA takes 16 s to come up and blocks the page for 2 s; the check must wait, not fire
    b = p.chromium.launch(); c2 = b.new_context(viewport={'width': 1440, 'height': 900}); pg = c2.new_page(); js = pg.evaluate
    pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    c2.add_init_script("""(() => { if (location.href !== 'about:srcdoc') return; const t0 = Date.now(); let v;
      Object.defineProperty(window, '__F', { configurable: true, get() { return Date.now() - t0 > (window.__slowMs || 16000) ? v : undefined; }, set(x) { v = x; } });
      if (window.parent.__never) Object.defineProperty(window, '__F', { configurable: true, get() { return undefined; }, set(x) { } });
      addEventListener('load', () => { const e = Date.now() + 2000; while (Date.now() < e) {} }); })()""")
    pg.goto(URL)
    pg.set_input_files('#fileIn', z3); until(lambda: tab_text() == 'Recordings (3)'); pg.click('#pgRec')
    pg.wait_for_timeout(11000)
    chk('slow start (16 s, page busy 2 s): no "did not start" while it is still coming up', js("document.getElementById('viewerMsg').textContent") != 'The recordings viewer did not start. Reload the page and try again.' and not js("window.IDSViewer.state.ready"), js("[document.getElementById('viewerMsg').textContent, window.IDSViewer.state.ready]"))
    chk('  ...then it starts and shows the recordings, with no message left', until(lambda: js("window.IDSViewer.state.ready") and loaded() == 3, 20) and js("document.getElementById('viewerMsg').hidden"), js("document.getElementById('viewerMsg').textContent"))
    # a viewer that really never starts: the message shows ABOVE the viewer, never on top of it
    pg.goto('about:blank'); pg.goto(URL); js("window.__never = true; window.IDSViewer.state.startLimit = 1500; 0")
    pg.set_input_files('#fileIn', z3); until(lambda: tab_text() == 'Recordings (3)'); pg.click('#pgRec')
    chk('a real start failure is still reported (after the time limit)', until(lambda: 'did not start' in js("document.getElementById('viewerMsg').textContent"), 15))
    geo = js("(() => { const m = document.getElementById('viewerMsg').getBoundingClientRect(), f = document.getElementById('viewerFrame').getBoundingClientRect(); const cx = f.left + f.width / 2, cy = f.top + f.height / 2;" +
             " return { overlap: Math.max(0, Math.min(m.bottom, f.bottom) - Math.max(m.top, f.top)) > 0 && Math.max(0, Math.min(m.right, f.right) - Math.max(m.left, f.left)) > 0, hit: document.elementFromPoint(cx, cy).id } })()")
    chk('  ...the message line does not cover the viewer (clicks still reach it)', not geo['overlap'] and geo['hit'] == 'viewerFrame', geo)
    b.close()

chk('no network requests (nothing leaves the page)', not reqs, reqs)
chk('no console errors / CSP violations', not errors, errors[:5])
fails = [n for n, ok in checks if not ok]
print('\n%d checks, %d failed' % (len(checks), len(fails)))
sys.exit(1 if fails else 0)
