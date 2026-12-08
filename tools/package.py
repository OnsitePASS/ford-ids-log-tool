"""Builds IDS-Log-Extractor.zip. Leaves out the private sample logs and their expected outputs,
then checks that no VIN or odometer from samples/ ended up in the zip.   python3 tools/package.py"""
import os, re, sys, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import ids_extract as X
INCLUDE = ["IDS Log Extractor.html", "ids_extract.py", "README.md", "shots", "docs", "src", "tools", "tests"]
EXCLUDE_DIRS = {os.path.join("tests", "expected"), "__pycache__"}
out = os.path.join(ROOT, "IDS-Log-Extractor.zip")
names = []
for item in INCLUDE:
    p = os.path.join(ROOT, item)
    if os.path.isfile(p):
        names.append(item); continue
    for d, dirs, files in os.walk(p):
        rel = os.path.relpath(d, ROOT)
        dirs[:] = [x for x in dirs if os.path.join(rel, x) not in EXCLUDE_DIRS and x not in EXCLUDE_DIRS]
        names += [os.path.join(rel, f) for f in files if not f.endswith(".pyc")]
# private values that must not ship
secrets = set()
sdir = os.path.join(ROOT, "samples")
if os.path.isdir(sdir):
    for f in os.listdir(sdir):
        t = f
        if f.endswith(".txt"):
            t += open(os.path.join(sdir, f), encoding="utf-8").read()
        for m in X.RE_VIN.finditer(t):
            v = m.group(1)
            if re.search("[A-Z]", v) and re.search("[0-9]", v):
                secrets.update([v, v[9:]])
        secrets.update(re.findall(r"Odometer:\s+(\d{4,}[\d.]*)", t))
bad = []
for n in names:
    if n.lower().endswith((".png", ".zip")):
        continue
    data = open(os.path.join(ROOT, n), "rb").read()
    if n.lower().endswith((".docx", ".pdf")):
        data += b"".join(zipfile.ZipFile(os.path.join(ROOT, n)).read(i) for i in zipfile.ZipFile(os.path.join(ROOT, n)).namelist()) if n.endswith(".docx") else b""
    s = data.decode("latin-1")
    bad += ["%s: %s" % (n, x) for x in secrets if len(x) >= 6 and x in s]
if bad:
    print("NOT PACKAGED, private values found:\n  " + "\n  ".join(sorted(bad)[:30])); sys.exit(1)
if os.path.exists(out):
    os.remove(out)
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for n in sorted(names):
        z.write(os.path.join(ROOT, n), os.path.join("IDS-Log-Extractor", n))
print("wrote %s (%d files, %d KB); checked %d private values" % (out, len(names), os.path.getsize(out) // 1024, len(secrets)))
