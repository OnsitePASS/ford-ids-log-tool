"""Python tests for ids_extract.py.   python3 -m unittest discover -s tests -v
- Redacted fixtures (tests/fixtures) always run.
- Robby's private samples (samples/ + tests/expected/) run only when present on this computer.
"""
import csv, io, json, os, subprocess, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
import ids_extract as X

FIX = os.path.join(HERE, "fixtures")
FIX_EXP = os.path.join(FIX, "expected")
SAMPLES = os.path.join(ROOT, "samples")
SAMPLES_EXP = os.path.join(HERE, "expected")


def read_json(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def load(folder, name):
    return X.extract_file(os.path.join(folder, name))


LINE_KEYS = {"line", "line_start", "line_end", "start_line", "end_line", "initial_line", "final_line"}


def no_lines(o):
    """Drop line numbers (PDF text has different blank lines than the .txt) and flag messages that quote them."""
    if isinstance(o, dict):
        return {k: (None if k == "message" else no_lines(v)) for k, v in o.items() if k not in LINE_KEYS}
    if isinstance(o, list):
        return [no_lines(v) for v in o]
    return o


def no_file_name(r):
    """Forget the file name (it differs between the .txt, .docx and .pdf copies of a log)."""
    r["source"]["file_name"] = r["source"]["format"] = None
    for c in r["session"]["vin_candidates"]:
        for f in c["found_in"]:
            if f["where"] == "file_name":
                f["text"] = None
    return r


def codes(dtcs):
    return [d["dtc"] for d in dtcs]


class ExpectedOutputs(unittest.TestCase):
    def _check_folder(self, folder, exp):
        names = sorted(os.listdir(exp))
        self.assertTrue(names)
        for jn in names:
            with self.subTest(log=jn):
                want = read_json(os.path.join(exp, jn))
                got = json.loads(json.dumps(X.extract_file(os.path.join(folder, jn[:-5]))))
                self.assertEqual(got, want)

    def test_fixtures_match_expected(self):
        self._check_folder(FIX, FIX_EXP)

    @unittest.skipUnless(os.path.isdir(SAMPLES) and os.path.isdir(SAMPLES_EXP), "private samples not on this computer")
    def test_private_samples_match_expected(self):
        self._check_folder(SAMPLES, SAMPLES_EXP)


class KnownValues(unittest.TestCase):
    """Values checked by reading the logs line by line."""

    def test_f150_selftest_powerbalance(self):           # from "IDS Log.txt"
        r = load(FIX, "DEMO6_IDS Log.txt")
        self.assertEqual(r["initial_scan"]["source"], "self_test")
        self.assertEqual(len(r["initial_scan"]["dtcs"]), 12)
        self.assertEqual(r["initial_scan"]["dtcs"][0]["description"], "Ignition key in circuit fault")
        self.assertEqual(r["initial_scan"]["dtcs"][0]["status"], "Previously Set, Not Present")
        self.assertEqual(r["final_scan"]["read_id"], "R4")
        self.assertEqual(codes(r["final_scan"]["dtcs"]), ["B1352", "P0625", "P1000"])
        self.assertEqual(len(r["initial_scan"]["pending"]), 3)
        pb = [t for t in r["tests"] if t["name"] == "Power Balance"][0]
        self.assertEqual((pb["start"], pb["end"], pb["duration_seconds"]), ("2023-07-18T14:15:36", "2023-07-18T14:23:05", 449))
        st = r["tests"][0]
        self.assertEqual(st["name"], "Self Test")
        self.assertIsNone(st["end"]); self.assertIsNone(st["duration_seconds"]); self.assertNotIn("ends_before", st)
        c = r["comparison"]
        self.assertEqual((len(c["cleared"]), len(c["remaining"]), len(c["new"])), (9, 3, 0))
        self.assertTrue(all(t["result"] is None for t in r["tests"]))      # this log writes no results
        self.assertNotIn("technician", r["session"]); self.assertNotIn("timezone", r["session"])

    def test_escape_new_code_after_programming(self):    # from a 2009 Mariner log
        r = load(FIX, "4M2CU81G99K900001_IDS Log.txt")
        self.assertEqual(len(r["initial_scan"]["dtcs"]), 8)
        self.assertEqual(len(r["final_scan"]["dtcs"]), 4)
        c = r["comparison"]
        self.assertEqual(len(c["cleared"]), 5); self.assertEqual(len(c["remaining"]), 3)
        self.assertEqual([x["dtc"] for x in c["new"]], ["P1000:00"])
        mp = r["tests"][1]
        self.assertEqual((mp["name"], mp["duration_seconds"]), ("Module Programming", 424))
        p455 = [d for d in r["initial_scan"]["dtcs"] if d["dtc"] == "P0455:00"][0]
        self.assertEqual((p455["status"], p455["warning_lamp"]), ("Indeterminate", True))

    def test_docx_equals_txt(self):
        a = load(FIX, "4M2CU81G99K900001_IDS Log.txt"); b = load(FIX, "4M2CU81G99K900001_IDS Log.docx")
        self.assertEqual(no_file_name(a), no_file_name(b))

    def test_multi_day_session(self):                     # from IDS Log_12292025.txt
        r = load(FIX, "DEMO2_IDS Log_12292025.txt")
        self.assertEqual(len(r["tests"]), 35)
        self.assertEqual(r["session"]["dates"], ["2025-12-19", "2025-12-22", "2025-12-23", "2025-12-29"])
        self.assertIn("multi_day", [f["code"] for f in r["flags"]])
        self.assertEqual(codes(r["initial_scan"]["dtcs"]), ["B1D01:15", "P0303:00", "P0316:00"])
        self.assertEqual(r["final_scan"]["dtcs"], [])

    def test_network_initial_and_vin_mismatch(self):      # from a "..._IDS Log_PCM Programmed" log
        r = load(FIX, "1FDAF57Y89E900004_IDS Log_PCM Programmed.txt")
        fl = [f["code"] for f in r["flags"]]
        self.assertIn("filename_vin_mismatch", fl); self.assertIn("initial_from_network_test", fl)
        self.assertEqual(r["initial_scan"]["source"], "network_test")
        self.assertEqual(len(r["initial_scan"]["dtcs"]), 36)
        self.assertEqual(len(r["final_scan"]["dtcs"]), 11)
        s = r["session"]
        self.assertNotEqual(s["vin"], s["vin_from_file_name"])
        self.assertEqual(s["vin"], "1FDWF36R28E900003")                 # the VIN inside the log wins
        self.assertEqual(s["vin_conflicts"], ["file_name_differs"])
        self.assertTrue(s["vin_needs_confirmation"])
        self.assertEqual(s["vin_selection"], {"vin": "1FDWF36R28E900003", "by": "log", "at": None})
        c = {x["vin"]: x for x in s["vin_candidates"]}
        self.assertEqual([f["line"] for f in c["1FDWF36R28E900003"]["found_in"]], [15, 96, 105, 128, 229, 250])
        self.assertEqual(c["1FDWF36R28E900003"]["found_in"][0]["where"], "vin_line_masked")
        self.assertEqual([f["where"] for f in c["1FDAF57Y89E900004"]["found_in"]], ["file_name"])
        self.assertFalse(c["1FDAF57Y89E900004"]["in_log"])

    def test_no_final_scan(self):                         # from "Initial IDS Log.txt"
        r = load(FIX, "DEMO4_Initial IDS Log.txt")
        self.assertIsNone(r["final_scan"]); self.assertIsNone(r["comparison"])
        self.assertIn("no_final_scan", [f["code"] for f in r["flags"]])
        self.assertEqual(len(r["initial_scan"]["dtcs"]), 14)
        self.assertTrue(r["session"]["vin"].endswith(r["session"]["vin_masked"].replace("#", "")))

    def test_clean_final(self):                           # from a 2019 F-Series Super Duty log
        r = load(FIX, "1FT8W3BT0KE900006_IDS Log.txt")
        self.assertEqual(len(r["initial_scan"]["dtcs"]), 22)
        self.assertEqual(r["final_scan"]["dtcs"], [])
        self.assertEqual(len(r["comparison"]["cleared"]), 22)

    @unittest.skipUnless(os.path.isdir(SAMPLES), "private samples not on this computer")
    def test_pdf_and_docx_equal_txt(self):
        stems = [f[:-4] for f in os.listdir(SAMPLES) if f.endswith(".pdf") and os.path.isfile(os.path.join(SAMPLES, f[:-4] + ".txt"))]
        stems = [(s, ".pdf") for s in stems] + [(f[:-5], ".docx") for f in os.listdir(SAMPLES) if f.endswith(".docx") and os.path.isfile(os.path.join(SAMPLES, f[:-5] + ".txt"))]
        self.assertTrue(stems)
        for stem, ext in stems:
            a = load(SAMPLES, stem + ".txt"); b = load(SAMPLES, stem + ext)
            for r in (a, b):
                no_file_name(r)
                r["source"] = None
                r["flags"] = [f for f in r["flags"] if f["code"] != "pdf_rejoined_lines"]
            self.assertEqual(no_lines(a), no_lines(b), stem)


class VinsAndResults(unittest.TestCase):
    def test_masked_vin_matches_last_8(self):
        r = load(FIX, "DEMO6_IDS Log.txt")
        s = r["session"]
        self.assertEqual(len(s["vin_candidates"]), 1)
        self.assertEqual(s["vin_conflicts"], []); self.assertFalse(s["vin_needs_confirmation"])
        self.assertEqual([f["where"] for f in s["vin_candidates"][0]["found_in"]][:2], ["vin_line_masked", "vin_line"])

    def test_vins_in_log_differ(self):                   # SYNTHETIC: last vehicle block edited to another VIN
        r = load(FIX, "SYNTHETIC_mixed_VIN_IDS Log.txt")
        s = r["session"]
        self.assertEqual(s["vin_conflicts"], ["log_vins_differ"])
        self.assertEqual([c["vin"] for c in s["vin_candidates"]], ["1FTPW02577K900007", "1FTRW14WX6FA00099"])
        self.assertEqual(s["vin"], "1FTPW02577K900007")                 # most frequent VIN in the log
        self.assertEqual([f["line"] for f in s["vin_candidates"][1]["found_in"]], [200])
        self.assertIn("multiple_vins", [f["code"] for f in r["flags"]])

    def test_apply_vin_choice(self):
        r = load(FIX, "SYNTHETIC_mixed_VIN_IDS Log.txt")
        X.apply_vin_choice(r, "1ftrw14wx6fa00099", "user", "2026-11-29T09:30:00")
        s = r["session"]
        self.assertEqual(s["vin"], "1FTRW14WX6FA00099"); self.assertFalse(s["vin_needs_confirmation"])
        self.assertEqual(s["vin_selection"], {"vin": "1FTRW14WX6FA00099", "by": "user", "at": "2026-11-29T09:30:00"})
        self.assertIn("vin_chosen", [f["code"] for f in r["flags"]])
        self.assertNotIn("vin_not_in_log", [f["code"] for f in r["flags"]])
        self.assertEqual({x["vin"] for x in X.dtc_rows(r)}, {"1FTRW14WX6FA00099"})

    def test_cli_vin_override(self):
        f = os.path.join(FIX, "1FDAF57Y89E900004_IDS Log_PCM Programmed.txt")
        p = subprocess.run([sys.executable, os.path.join(ROOT, "ids_extract.py"), f, "--stdout", "--no-csv",
                            "--vin", "1FDAF57Y89E900004_IDS Log_PCM Programmed.txt=1FDAF57Y89E900004"],
                           capture_output=True, text=True, check=True)
        r = json.loads(p.stdout)
        self.assertEqual(r["session"]["vin"], "1FDAF57Y89E900004")
        self.assertEqual(r["session"]["vin_selection"]["by"], "cli")
        self.assertIn("vin_not_in_log", [x["code"] for x in r["flags"]])        # file-name VIN is not in the log
        self.assertIn("does not appear in the log", p.stderr)

    def test_cli_warns_when_vin_needs_confirming(self):
        f = os.path.join(FIX, "SYNTHETIC_mixed_VIN_IDS Log.txt")
        p = subprocess.run([sys.executable, os.path.join(ROOT, "ids_extract.py"), f, "--stdout", "--no-csv"],
                           capture_output=True, text=True, check=True)
        self.assertIn("VIN needs confirming", p.stderr)
        self.assertIn("1FTRW14WX6FA00099 (log line 200)", p.stderr)
        self.assertTrue(json.loads(p.stdout)["session"]["vin_needs_confirmation"])

    def test_results_only_when_logged(self):             # SYNTHETIC: two result lines added
        r = load(FIX, "SYNTHETIC_test_results_IDS Log.txt")
        t = {x["name"]: x for x in r["tests"]}
        self.assertEqual((t["Power Balance"]["result"], t["Power Balance"]["result_line"]), ("PASS", 202))
        self.assertEqual(t["Self Test"]["result"], "Self Test Complete")
        self.assertIsNone(t["DataLogger"]["result"])
        self.assertIsNone(t["DataLogger"]["end"]); self.assertIsNone(t["DataLogger"]["duration_seconds"])
        rows = {x["name"]: x for x in X.test_rows(r)}
        self.assertEqual(rows["Power Balance"]["result"], "PASS")
        self.assertNotIn("ends_before", X.TEST_COLS)


class CommandLine(unittest.TestCase):
    def test_cli_writes_files(self):
        out = tempfile.mkdtemp()
        subprocess.check_call([sys.executable, os.path.join(ROOT, "ids_extract.py"), FIX, "-o", out], stdout=subprocess.DEVNULL)
        files = set(os.listdir(out))
        for f in ["batch.json", "batch_summary.csv", "batch_dtcs.csv", "batch_tests.csv", "DEMO6_IDS_Log.json", "DEMO6_IDS_Log_dtcs.csv", "DEMO6_IDS_Log_tests.csv", "DEMO6_IDS_Log_timeline.csv"]:
            self.assertIn(f, files)
        with io.open(os.path.join(out, "batch_summary.csv"), encoding="utf-8-sig") as fh:
            rows = list(csv.DictReader(fh))
        self.assertEqual(len(rows), len([n for n in os.listdir(FIX) if not os.path.isdir(os.path.join(FIX, n))]))
        b = read_json(os.path.join(out, "batch.json"))
        self.assertEqual(b["schema_version"], X.SCHEMA_VERSION); self.assertEqual(b["errors"], [])

    def test_paste_style_text(self):
        r = X.parse_log("not an IDS log\nhello", file_name="x.txt")
        self.assertIsNone(r["initial_scan"]); self.assertIn("no_initial_scan", [f["code"] for f in r["flags"]])


if __name__ == "__main__":
    unittest.main()
