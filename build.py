#!/usr/bin/env python3
"""Build the Ford IDS Diagnostic Report (IDS log tool) into one offline page.

Inlines src/style.css, src/parser.js, src/testtables.js, src/recordings.js, src/session.js, src/viewer.js, src/app.js and the vendored IDS Viewer (vendor/) into src/template.html, writes index.html
next to this file, and copies the icons from icons/ beside it. Same result as tools/build.js
(which needs Node and writes "IDS Log Extractor.html").

    python3 build.py                      (Mac / Linux)
    py build.py                           (Windows)
    BUILD_OUT=/tmp/ids.html python3 build.py   (write the page somewhere else)
"""
import base64, os, re, shutil
here = os.path.dirname(os.path.abspath(__file__))
rd = lambda n: open(os.path.join(here, 'src', n), encoding='utf-8', newline='').read()
html = rd('template.html')
def put(marker, content):
    global html
    i = html.find(marker)
    if i < 0:
        raise SystemExit('missing ' + marker)
    html = html[:i] + re.sub(r'</script', r'<\\/script', content, flags=re.I) + html[i + len(marker):]
put('/*CSS*/', rd('style.css'))
put('/*PARSER*/', rd('parser.js'))
put('/*TESTTABLES*/', rd('testtables.js'))
put('/*POWERBALANCE*/', rd('powerbalance.js'))
put('/*RECORDINGS*/', rd('recordings.js'))
put('/*SESSION*/', rd('session.js'))
put('/*VIEWER*/', rd('viewer.js'))
put('/*APP*/', rd('app.js'))
# IDS Viewer: the DTA Ford IDS page, gzip + base64 text (made by tools/vendor_dta.py). See vendor/dta-viewer.info.json.
_vend = os.path.join(here, 'vendor')
def _vread(n):
    p = os.path.join(_vend, n)
    return open(p, encoding='ascii' if n.endswith('.b64') else 'utf-8').read().strip() if os.path.exists(p) else ''
put('/*DTAGZ*/', _vread('dta-viewer.html.gz.b64'))
put('/*VIEWERINFO*/', _vread('dta-viewer.info.json') or '{}')
out = os.environ.get('BUILD_OUT') or os.path.join(here, 'index.html')
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
with open(out, 'w', encoding='utf-8', newline='') as fh:
    fh.write(html)
# Icons: picture files are kept as base64 text (*.b64) in the repo; they are decoded here.
for icon in os.listdir(os.path.join(here, 'icons')):
    src_icon, dst_dir = os.path.join(here, 'icons', icon), os.path.dirname(os.path.abspath(out))
    if icon.endswith('.b64'):
        with open(os.path.join(dst_dir, icon[:-4]), 'wb') as fh:
            fh.write(base64.b64decode(open(src_icon, encoding='ascii').read()))
    else:
        shutil.copyfile(src_icon, os.path.join(dst_dir, icon))
print('wrote', out, len(html.encode('utf-8')), 'bytes')
