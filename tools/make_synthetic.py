"""Make SYNTHETIC test logs: edited copies of the redacted demo log DEMO6, for cases the real
logs don't contain. They are test inputs only, not real sessions.
    python3 tools/make_synthetic.py
  SYNTHETIC_mixed_VIN_IDS Log.txt  - the last vehicle block shows a second, made-up VIN (like a used PCM)
  SYNTHETIC_test_results_IDS Log.txt - result lines added inside two test blocks
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
import ids_extract as X
FX = os.path.join(HERE, "..", "tests", "fixtures")
src = open(os.path.join(FX, "DEMO6_IDS Log.txt"), encoding="utf-8").read().split("\n")
VIN = "1FTPW02577K900007"

def fake(base):
    v = base[:8] + "0" + base[9:]
    tot = sum(X.VIN_VALUES[c] * w for c, w in zip(v, X.VIN_WEIGHTS)) % 11
    return v[:8] + ("X" if tot == 10 else str(tot)) + v[9:]

other = fake("1FTRW14W06FA00099")
lines = list(src)
assert lines[199] == " (VIN):  " + VIN      # line 200, inside Power Balance
lines[199] = " (VIN):  " + other
open(os.path.join(FX, "SYNTHETIC_mixed_VIN_IDS Log.txt"), "w", encoding="utf-8", newline="\n").write("\n".join(lines))

lines = list(src)
i = lines.index("Power Balance - Exit - 7/18/2023 - 2:23:05 PM")
lines[i:i] = ["Test Result: PASS"]
j = lines.index("Self Test - Start - 7/18/2023 - 2:12:35 PM")
lines[j + 1:j + 1] = ["Self Test Complete"]
open(os.path.join(FX, "SYNTHETIC_test_results_IDS Log.txt"), "w", encoding="utf-8", newline="\n").write("\n".join(lines))
print("wrote 2 synthetic logs; second VIN", other)
