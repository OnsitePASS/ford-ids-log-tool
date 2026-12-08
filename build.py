#!/usr/bin/env python3
"""Build the Ford IDS Diagnostic Report (IDS log tool) into one offline page.

Inlines src/style.css, src/parser.js and src/app.js into src/template.html, writes index.html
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
put('/*APP*/', rd('app.js'))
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
