#!/usr/bin/env python3
"""Copy a built Diagnostic Tool Analyzer (DTA) page into this repo as the IDS Viewer.

    python3 tools/vendor_dta.py /path/to/dta/index.html [--check]

What it does (nothing else is changed in the DTA page):
  1. reads the DTA build (one index.html),
  2. removes the Google Drive links (the Power Stroke "Study Resources" menu; this repo is public),
  3. writes vendor/dta-viewer.html.gz.b64   (gzip, no timestamp, then base64 text) and vendor/dta-viewer.info.json.

build.py puts that text into the page; the browser unpacks it the first time you open the IDS Viewer.
--check: only report whether vendor/ is already identical to this DTA build.
"""
import base64, gzip, hashlib, io, json, os, re, sys
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = [a for a in sys.argv[1:] if not a.startswith('--')]
if not src: sys.exit(__doc__)
raw = open(src[0], 'rb').read()
html = raw.decode('utf-8')
drive = re.compile(r'https://drive\.google\.com/[^"\'<>\s)]*')
html2, n_drive = drive.subn('about:blank', html)
ver = re.search(r"window\.APP_VERSION\s*=\s*'([^']+)'", html)
out = html2.encode('utf-8')
buf = io.BytesIO()
with gzip.GzipFile(fileobj=buf, mode='wb', compresslevel=9, mtime=0) as g: g.write(out)
b64 = base64.b64encode(buf.getvalue()).decode('ascii')
info = {'source': 'DTA ' + (ver.group(1) if ver else '?'), 'source_sha256_16': hashlib.sha256(raw).hexdigest()[:16],
        'vendored_sha256_16': hashlib.sha256(out).hexdigest()[:16], 'drive_links_removed': n_drive,
        'bytes': len(out), 'gz_b64_bytes': len(b64),
        'note': 'Verbatim DTA build except the Google Drive links were replaced by about:blank.'}
p_b64, p_info = (os.path.join(here, 'vendor', n) for n in ('dta-viewer.html.gz.b64', 'dta-viewer.info.json'))
if '--check' in sys.argv:
    same = os.path.exists(p_b64) and open(p_b64).read() == b64
    print('vendor/ is', 'identical to' if same else 'DIFFERENT from', src[0]); sys.exit(0 if same else 1)
os.makedirs(os.path.join(here, 'vendor'), exist_ok=True)
open(p_b64, 'w').write(b64)
open(p_info, 'w').write(json.dumps(info, indent=2) + '\n')
print(json.dumps(info, indent=2))
