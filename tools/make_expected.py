"""Write expected JSON for every log in a folder: <folder>/expected/<file name>.json
Run only after checking the output against the log by eye (see tests/README in the main README).
    python3 tools/make_expected.py tests/fixtures        (shipped, redacted)
    python3 tools/make_expected.py samples tests/expected  (private, box only)
"""
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import ids_extract as X
src = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(src, "expected")
os.makedirs(out, exist_ok=True)
n = 0
for f in X.collect_inputs([src]):
    if os.path.dirname(os.path.abspath(f)) != os.path.abspath(src):
        continue
    r = X.extract_file(f)
    with open(os.path.join(out, os.path.basename(f) + ".json"), "w", encoding="utf-8") as fh:
        json.dump(r, fh, indent=2, ensure_ascii=False)
    n += 1
print("wrote %d expected file(s) to %s" % (n, out))
