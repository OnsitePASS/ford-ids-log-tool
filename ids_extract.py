#!/usr/bin/env python3
"""
IDS Log Extractor - command-line version.

Reads Ford / Mazda IDS session logs (text exported from the IDS "session log",
saved as .txt, .docx or .pdf - e.g. a Google Doc downloaded in any of those
formats) and extracts:
  * session / vehicle info (VIN, vehicle, IDS version, dates)
  * a timeline of every time-stamped event
  * the initial DTC scan, the final DTC scan and a before/after comparison
  * the tests / routines that were run, with start, end and duration

Only what the log says is extracted. Nothing is looked up or guessed.
Python 3.8+ standard library only. python-docx is used for .docx only if the
built-in reader fails and python-docx happens to be installed.

Usage:
  python3 ids_extract.py LOG_OR_FOLDER [LOG_OR_FOLDER ...] -o OUTPUT_FOLDER
  python3 ids_extract.py "1FTEW1E47KK900002_IDS Log.txt" --stdout
"""
import argparse
import csv
import datetime as _dt
import io
import json
import os
import re
import sys
import zipfile
import zlib

PARSER_VERSION = "1.1.0"
SCHEMA_VERSION = 2

# ----------------------------------------------------------------------------
# Patterns (kept identical to the JavaScript parser in the HTML app)
# ----------------------------------------------------------------------------
DATE_TIME = r"(\d{1,2})/(\d{1,2})/(\d{4}) - (\d{1,2}):(\d{2}):(\d{2}) ?([AP]M)"
RE_EVENT = re.compile(r"^(.+?) - (Start|Exit) - " + DATE_TIME + r"\s*$")
RE_SESSION = re.compile(r"^Session (Ended|Resumed) - " + DATE_TIME + r"\s*$")
MONTHS = ["january", "february", "march", "april", "may", "june", "july",
          "august", "september", "october", "november", "december"]
RE_CLOCK = re.compile(r"^(\d{1,2}):(\d{2}) ?([AP]M), (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), "
                      r"([A-Za-z]+) (\d{1,2}), (\d{4})\b")
RE_VEH_FIELD = re.compile(r"^\s*(Vehicle|Engine Type|Capacity|Transmission|Transaxle Type|Fuel Type|Emission level|"
                          r"Model Year|Odometer|\(VIN\)|\(RO\)):\s*(.*?)\s*$")
RE_SOFTWARE = re.compile(r"^Software version\s*:\s*(.*?)\s*$")
RE_PCM_HDR = re.compile(r"^(Strategy|Filename|Module Part Number)\s*:\s*(.*?)\s*$")
RE_MOD_ATTR = re.compile(r"^\(([^()]+)\)[ _](.+?)\s=\s(.*?)\s*$")
RE_MOD_STATUS = re.compile(r"^(Optional|Standard) [Ee]quipment Modules - (Pass|Fail) - \((.+)\)\s*$")
RE_BARE_DTC = re.compile(r"^([BCPU][0-9A-F]{4})(?::([0-9A-F]{2}))?(?:-([0-9A-F]{2}))?\s*$")
RE_DTC = re.compile(r"^([BCPU][0-9A-F]{4})(?::([0-9A-F]{2}))?(?:-([0-9A-F]{2}))?-\s*\(([^()]+)\)(?:\s*-\s*(.*?))?\s*$")
RE_ALL = re.compile(r"^All \((CMDTCs)\)\s*$")
RE_MODREAD = re.compile(r"^(.+?) \((ODDTCs|CMDTCs)\)\s*$")
RE_CLEARED = re.compile(r"^Cleared \(CMDTCs\)\s*$")
RE_PENDING = re.compile(r"^Pending \(DTC\)\s*$")
RE_PERMANENT = re.compile(r"^Permanent \(DTC\)")
RE_SNAPSHOT = re.compile(r"^(Snapshot Data|Freeze Frame - Mode \d+)\s*$")
RE_EQUIP_HDR = re.compile(r"^(Optional|Standard) [Ee]quipment Modules\s*$")
RE_PASSFAIL = re.compile(r"^(Pass|Fail) - \((.+)\)\s*$")
RE_NOTE = re.compile(r"^Note:\s*(.*)$")
RE_UDS_STATUS = re.compile(r"^(.*?) - (Current \(DTC\)|Not Current \(DTC\)|Pending \(DTC\)|Indeterminate|Failsafe|[A-Z][A-Za-z ()]*?)"
                           r"( - Warning Lamp On)?,((?:Fault|Some|This|The|No) .*)$")
RE_OLD_STATUS = re.compile(r"^(.*?) - ((?:No Additional Fault Symptom|No Status Available|Fault Symptom|.*?\(DTC\) present at time|"
                           r".*?Previously Set \(DTC\)).*)$")
RE_PID = re.compile(r"^(\([^()]+\)\d*|[A-Z0-9_#.]+(?: [#A-Z0-9_]+)*)(?: \([^()]+\))? : ")

FACT_PATTERNS = [
    (re.compile(r"^Module Update\s*:\s*(.+)$"), "module_update"),
    (re.compile(r"^Latest Assembly PN\s*:\s*(.+)$"), "latest_assembly_pn"),
    (re.compile(r"^Latest F188\s*:\s*(.+)$"), "latest_f188"),
    (re.compile(r"^\(([^()]+)\) Filename Used\s*=\s*(.+)$"), "filename_used"),
    (re.compile(r"^Mean Cranking \(RPM\)\s*=\s*(.+)$"), "mean_cranking_rpm"),
    (re.compile(r"^Transmission \(IDN\):\s*(.+)$"), "transmission_idn"),
    (re.compile(r"^Datalogger: selected\s*(.+)$"), "datalogger_selected"),
]

SKIP_DETAIL = re.compile(r"^(Keypad|Select Option|Hold \(saves recordings\)\.|Complete \(deletes recordings\)\.|"
                         r"Delete \(deletes session\)\.|Restoring Configuration Model|Trigger Event :|_+)\s*$")

VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2]
VIN_VALUES = dict(zip("ABCDEFGHJKLMNPRSTUVWXYZ", [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 7, 9, 2, 3, 4, 5, 6, 7, 8, 9]))
for _d in "0123456789":
    VIN_VALUES[_d] = int(_d)
RE_VIN = re.compile(r"(?<![A-Z0-9])([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])")


def _cmp_status(d):
    """Status for the before/after table: the IDS status text, else the raw status byte (labelled)."""
    if not d:
        return None
    if d["status"]:
        return d["status"]
    return ("status byte " + d["status_byte"]) if d["status_byte"] else None


RE_RESULT_KV = re.compile(r"^(?:Test\s+)?(?:Result|Status|Outcome)\s*[:=]\s*(.+?)\s*$", re.I)
RE_RESULT_WORD = re.compile(r"\b(PASS(?:ED)?|FAIL(?:ED|URE|S)?|SUCCESS(?:FUL(?:LY)?)?|UNSUCCESSFUL(?:LY)?|"
                            r"COMPLETED?|INCOMPLETE|NOT COMPLETED?|ABORTED|ERROR)\b", re.I)


def test_result_value(s):
    """A result the log itself writes inside a test block: 'Result: ...' / 'Status: ...' lines, or a
    line with a word like PASS, FAIL, Successful, Complete, Aborted. Returns the text as written."""
    m = RE_RESULT_KV.match(s)
    if m:
        return m.group(1)
    if RE_RESULT_WORD.search(s):
        return s
    return None


def test_category(name):
    n = name.lower()
    if n == "self test":
        return "self_test"
    if "programming" in n or "pmi" in n or "module update" in n:
        return "programming"
    if "pats" in n:
        return "pats"
    if "datalogger" in n:
        return "datalogger"
    if any(k in n for k in ("power balance", "relative compression", "injector", "misfire", "fuel system",
                            "cylinder", "compression")):
        return "engine_test"
    if any(k in n for k in ("calibration", "aiming", "idn", "characterization", "relearn", "reset", "learn")):
        return "calibration_routine"
    return "other"


def vin_check_digit_ok(vin):
    if not vin or len(vin) != 17 or not re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", vin):
        return None
    total = sum(VIN_VALUES[c] * w for c, w in zip(vin, VIN_WEIGHTS))
    r = total % 11
    expected = "X" if r == 10 else str(r)
    return vin[8] == expected


def to_iso(mo, d, y, h, mi, s, ampm):
    h = int(h) % 12 + (12 if ampm.upper() == "PM" else 0)
    try:
        return _dt.datetime(int(y), int(mo), int(d), h, int(mi), int(s)).strftime("%Y-%m-%dT%H:%M:%S")
    except ValueError:
        return None


def iso_diff_seconds(a, b):
    if not a or not b:
        return None
    da = _dt.datetime.strptime(a, "%Y-%m-%dT%H:%M:%S")
    db = _dt.datetime.strptime(b, "%Y-%m-%dT%H:%M:%S")
    return int((db - da).total_seconds())


# ----------------------------------------------------------------------------
# Input readers
# ----------------------------------------------------------------------------
def read_docx_text(data):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            xml = z.read("word/document.xml").decode("utf-8", "replace")
        return docx_xml_to_text(xml)
    except Exception:
        try:
            import docx  # optional python-docx
            doc = docx.Document(io.BytesIO(data))
            return "\n".join(p.text for p in doc.paragraphs)
        except Exception as e:  # pragma: no cover
            raise ValueError("Could not read .docx: %s" % e)


def _xml_unescape(s):
    s = re.sub(r"&#x([0-9a-fA-F]+);", lambda m: chr(int(m.group(1), 16)), s)
    s = re.sub(r"&#(\d+);", lambda m: chr(int(m.group(1))), s)
    return (s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
            .replace("&apos;", "'").replace("&amp;", "&"))


def docx_xml_to_text(xml):
    body = re.search(r"<w:body[^>]*>(.*)</w:body>", xml, re.S)
    body = body.group(1) if body else xml
    out = []
    for p in re.findall(r"<w:p[ >].*?</w:p>|<w:p/>", body, re.S):
        parts = []
        for tok in re.finditer(r"<w:t(?:\s[^>]*)?>(.*?)</w:t>|<w:tab\s*/>|<w:br\s*/>|<w:cr\s*/>", p, re.S):
            t = tok.group(0)
            if t.startswith("<w:tab"):
                parts.append("\t")
            elif t.startswith("<w:br") or t.startswith("<w:cr"):
                parts.append("\n")
            else:
                parts.append(_xml_unescape(tok.group(1)))
        out.append("".join(parts))
    return "\n".join(out)


def _pdf_objects(data):
    objs = {}
    for m in re.finditer(rb"(\d+)\s+(\d+)\s+obj\b(.*?)endobj", data, re.S):
        objs[int(m.group(1))] = m.group(3)
    return objs


def _pdf_stream(obj):
    m = re.search(rb"stream\r?\n(.*)endstream", obj, re.S)
    if not m:
        return b""
    raw = m.group(1)
    head = obj[:obj.find(b"stream")]
    if b"FlateDecode" in head:
        try:
            return zlib.decompress(raw)
        except zlib.error:
            try:
                return zlib.decompressobj().decompress(raw)
            except zlib.error:
                return b""
    return raw


def _parse_cmap(text):
    cmap = {}
    for block in re.findall(r"beginbfchar(.*?)endbfchar", text, re.S):
        for a, b in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
            cmap[int(a, 16)] = _utf16hex(b)
    for block in re.findall(r"beginbfrange(.*?)endbfrange", text, re.S):
        for m in re.finditer(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]+>|\[[^\]]*\])", block):
            lo, hi, dst = int(m.group(1), 16), int(m.group(2), 16), m.group(3)
            if dst.startswith("["):
                items = re.findall(r"<([0-9A-Fa-f]+)>", dst)
                for i, it in enumerate(items):
                    cmap[lo + i] = _utf16hex(it)
            else:
                base = int(dst[1:-1], 16)
                for c in range(lo, hi + 1):
                    cmap[c] = chr(base + (c - lo))
    return cmap


def _utf16hex(h):
    b = bytes.fromhex(h)
    try:
        return b.decode("utf-16-be")
    except Exception:
        return ""


def read_pdf_text(data):
    """Minimal text extractor for Google-Docs style PDFs (Type0 fonts with
    ToUnicode maps, one BT/ET block per text run). Returns text lines."""
    objs = _pdf_objects(data)
    # font resource name -> cmap
    fonts = {}
    for num, obj in objs.items():
        if b"/Type /Font" in obj and b"/ToUnicode" in obj:
            m = re.search(rb"/ToUnicode\s+(\d+)\s+0\s+R", obj)
            if m and int(m.group(1)) in objs:
                fonts[num] = (_parse_cmap(_pdf_stream(objs[int(m.group(1))]).decode("latin-1")),
                              b"Identity-H" in obj)
    # pages in order
    pages = []

    def walk(num):
        obj = objs.get(num, b"")
        if re.search(rb"/Type\s*/Pages\b", obj):
            kids = re.search(rb"/Kids\s*\[(.*?)\]", obj, re.S)
            if kids:
                for k in re.findall(rb"(\d+)\s+0\s+R", kids.group(1)):
                    walk(int(k))
        elif re.search(rb"/Type\s*/Page\b", obj):
            pages.append(obj)

    root = None
    for num, obj in objs.items():
        if re.search(rb"/Type\s*/Catalog", obj):
            m = re.search(rb"/Pages\s+(\d+)\s+0\s+R", obj)
            root = int(m.group(1)) if m else None
    if root is not None:
        walk(root)
    lines = []
    for page in pages:
        resmap = {}
        fm = re.search(rb"/Font\s*<<(.*?)>>", page, re.S)
        if fm:
            for name, ref in re.findall(rb"/([A-Za-z0-9_.+-]+)\s+(\d+)\s+0\s+R", fm.group(1)):
                resmap[name.decode()] = int(ref)
        contents = re.search(rb"/Contents\s*(\[.*?\]|\d+\s+0\s+R)", page, re.S)
        streams = []
        if contents:
            for ref in re.findall(rb"(\d+)\s+0\s+R", contents.group(1)):
                streams.append(_pdf_stream(objs.get(int(ref), b"")))
        content = b"\n".join(streams).decode("latin-1")
        lines.extend(_pdf_content_lines(content, resmap, fonts))
        lines.append("\f")
    # drop page separators: a page break is not a line break in the log
    out = [l for l in lines if l != "\f"]
    return "\n".join(out)


_TOKEN = re.compile(r"\[(?:[^\]\\]|\\.)*\]|<[0-9A-Fa-f\s]*>|\((?:[^()\\]|\\.)*\)|/[^\s/\[\]()<>]+|"
                    r"-?\d*\.?\d+(?:[eE]-?\d+)?|[A-Za-z'\"*]+", re.S)


_PDF_ESC = {"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f", "(": "(", ")": ")", "\\": "\\"}


def _pdf_unescape(m):
    g = m.group(1)
    return _PDF_ESC[g] if g in _PDF_ESC else chr(int(g, 8) & 0xFF)


def _decode_pdf_string(tok, cmap, two_byte):
    if tok.startswith("<"):
        h = re.sub(r"\s", "", tok[1:-1])
        if two_byte:
            codes = [int(h[i:i + 4], 16) for i in range(0, len(h) - 3, 4)]
        else:
            codes = [int(h[i:i + 2], 16) for i in range(0, len(h) - 1, 2)]
    else:
        s = tok[1:-1]
        s = re.sub(r"\\([nrtbf()\\]|[0-7]{1,3})", _pdf_unescape, s)
        codes = [ord(c) for c in s]
        if two_byte:
            codes = [(codes[i] << 8) + codes[i + 1] for i in range(0, len(codes) - 1, 2)]
    if cmap:
        return "".join(cmap.get(c, "") for c in codes)
    return "".join(chr(c) for c in codes)


def _pdf_content_lines(content, resmap, fonts):
    runs = []  # (y, x, text)
    ctm_stack = []
    ctm_f = 0.0
    ctm_e = 0.0
    cur_cmap, two_byte = None, False
    nums = []
    in_text = False
    ty = 0.0
    run_text = []

    def flush():
        if run_text:
            runs.append((ctm_f + ty, ctm_e, "".join(run_text)))
            del run_text[:]

    for m in _TOKEN.finditer(content):
        t = m.group(0)
        if re.match(r"^-?\d*\.?\d+", t):
            nums.append(float(t))
            continue
        if t.startswith("/"):
            nums.append(t)
            continue
        if t.startswith("(") or t.startswith("<"):
            nums.append(t)
            continue
        if t.startswith("["):
            nums.append(t)
            continue
        op = t
        if op == "q":
            ctm_stack.append((ctm_e, ctm_f))
        elif op == "Q":
            if ctm_stack:
                ctm_e, ctm_f = ctm_stack.pop()
        elif op == "cm" and len(nums) >= 6:
            a = nums[-6:]
            if all(isinstance(v, float) for v in a):
                ctm_e += a[4]
                ctm_f += a[5]
        elif op == "BT":
            in_text = True
            ty = 0.0
        elif op == "ET":
            flush()
            in_text = False
        elif op == "Tf" and len(nums) >= 2 and isinstance(nums[-2], str):
            ref = resmap.get(nums[-2][1:])
            if ref in fonts:
                cur_cmap, two_byte = fonts[ref]
            else:
                cur_cmap, two_byte = None, False
        elif op in ("Td", "TD") and len(nums) >= 2 and isinstance(nums[-1], float):
            if abs(nums[-1]) > 0.01 and run_text:
                # new line inside the same text block
                flush()
            ty += nums[-1]
        elif op == "Tm" and len(nums) >= 6:
            flush()
            ty = nums[-1] if isinstance(nums[-1], float) else 0.0
        elif op == "T*":
            flush()
        elif op in ("Tj", "'", '"') and nums and isinstance(nums[-1], str) and nums[-1][:1] in "(<":
            run_text.append(_decode_pdf_string(nums[-1], cur_cmap, two_byte))
        elif op == "TJ" and nums and isinstance(nums[-1], str) and nums[-1].startswith("["):
            for s in re.findall(r"<[0-9A-Fa-f\s]*>|\((?:[^()\\]|\\.)*\)", nums[-1]):
                run_text.append(_decode_pdf_string(s, cur_cmap, two_byte))
        nums = []
    flush()
    # group runs into lines by y (keeping content order)
    lines = []
    last_y = None
    for y, x, text in runs:
        if last_y is not None and abs(y - last_y) < 0.5 and lines:
            lines[-1] += text
        else:
            lines.append(text)
        last_y = y
    return lines


RE_LINE_START = re.compile(
    r"^(\s*(Vehicle|Engine Type|Capacity|Transmission|Transaxle Type|Fuel Type|Emission level|Model Year|Odometer|"
    r"\(VIN\)|\(RO\)):|[BCPU][0-9A-F]{4}[:\- ]|[BCPU][0-9A-F]{4}$|\((?!DTC\)|MIL\))[^()]+\)|Pass - |Fail - |"
    r"(Optional|Standard) [Ee]quipment|Select Option$|EXIT$|ABORT$|"
    r"All \(|Cleared \(|Pending \(DTC\)$|Permanent \(DTC\)|Snapshot Data$|Freeze Frame - |Note:|Trigger Event|"
    r"The (first|last) time since|This is the first time since|Session (Ended|Resumed) - |Self Test - |Software version|"
    r"System :|Strategy :|Filename :|Module (Programming|Part Number|Update)|Hold \(|Complete \(|Delete \(|Keypad$|"
    r"Restoring Configuration|Log Data$|RPM  |Cylinder \d|CYL \d|Mean Cranking|Datalogger:|Selected Parameters:|"
    r"Menu Selection$|Exit$|Exit \(From|Parameter Reset$|Latest |Confirm|Initial Trid|Current Trid|"
    r"\d{1,2}:\d{2} ?[AP]M, |\d[\d.]*(psi)?,[\d.]+|[A-Z0-9_ #]+ : |.+ - (Start|Exit) - \d|.+ \((ODDTCs|CMDTCs)\)$)")


def rejoin_wrapped_lines(lines):
    """PDF text wraps long lines. Re-join a line onto the previous one when the
    previous line is long and the next line does not look like the start of a
    new IDS log line."""
    out = []
    joined = 0
    for line in lines:
        s = line.strip()
        if out and s and len(out[-1]) >= 60 and not RE_LINE_START.match(s) and \
                (RE_DTC.match(out[-1]) or out[-1].startswith("Note:") or out[-1].startswith("Selected Parameters")):
            out[-1] = out[-1].rstrip() + " " + s
            joined += 1
        else:
            out.append(line)
    return out, joined


def load_file(path):
    with open(path, "rb") as fh:
        data = fh.read()
    return load_bytes(os.path.basename(path), data)


def load_bytes(name, data):
    lower = name.lower()
    if lower.endswith(".docx") or data[:2] == b"PK":
        return docx_xml_to_text_from_bytes(data), "docx"
    if lower.endswith(".pdf") or data[:5] == b"%PDF-":
        return read_pdf_text(data), "pdf"
    for enc in ("utf-8-sig", "utf-16", "cp1252", "latin-1"):
        try:
            if enc == "utf-16" and not (data[:2] in (b"\xff\xfe", b"\xfe\xff")):
                continue
            return data.decode(enc), "txt"
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1", "replace"), "txt"


def docx_xml_to_text_from_bytes(data):
    return read_docx_text(data)


# ----------------------------------------------------------------------------
# Parser
# ----------------------------------------------------------------------------
def normalize_lines(text):
    text = text.replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    text = text.replace("\u2028", "\n").replace("\u000b", "\n")
    return [l.rstrip() for l in text.split("\n")]


def parse_dtc_line(m, line_no, raw):
    code, ftb, sb, module, rest = m.group(1), m.group(2), m.group(3), m.group(4).strip(), m.group(5)
    d = {
        "code": code,
        "ftb": ftb,
        "status_byte": sb,
        "dtc": code + ((":" + ftb) if ftb else ""),
        "module": module,
        "description": None,
        "failure_type": None,
        "status": None,
        "warning_lamp": None,
        "mil": None,
        "status_text": None,
        "note": None,
        "line": line_no,
        "raw": raw.strip(),
    }
    if rest:
        u = RE_UDS_STATUS.match(rest)
        o = None if u else RE_OLD_STATUS.match(rest)
        if u:
            pre, status, lamp, expl = u.group(1), u.group(2).strip(), u.group(3), u.group(4)
            d["status"] = status
            d["warning_lamp"] = bool(lamp)
            d["status_text"] = expl.strip()
            if ftb is not None and " - " in pre:
                desc, ft = pre.rsplit(" - ", 1)
                d["description"], d["failure_type"] = desc.strip(), ft.strip()
            else:
                d["description"] = pre.strip()
        elif o:
            d["description"] = o.group(1).strip()
            st = o.group(2).strip()
            d["status_text"] = st
            if "No Status Available" in st:
                d["status"] = "No Status Available"
            elif re.search(r"Previously Set \(DTC\) Not Present", st):
                d["status"] = "Previously Set, Not Present"
            elif re.search(r"\(DTC\) present at time of request", st, re.I):
                d["status"] = "Present at time of request"
            mm = re.search(r"\(MIL\) (On|Off)", st)
            if mm:
                d["mil"] = mm.group(1)
        else:
            desc = rest.strip()
            if ftb is not None and desc.endswith(" - No Additional Failure Type Information for this (DTC)"):
                desc, ft = desc.rsplit(" - ", 1)
                d["failure_type"] = ft
            d["description"] = desc
    return d


def new_read(kind, label, line_no, prior_ts, module=None, dtc_type=None):
    return {
        "read_id": None,
        "kind": kind,  # network_test | all_cmdtcs | module_read | cleared_only
        "label": label,
        "module": module,
        "dtc_type": dtc_type,  # CMDTCs (continuous memory) / ODDTCs (on-demand)
        "line_start": line_no,
        "line_end": line_no,
        "prior_timestamp": prior_ts,
        "next_timestamp": None,
        "test_id": None,
        "passed_modules": [],
        "not_responding": [],
        "dtcs": [],
        "pending": [],
        "permanent": [],
        "cleared": [],
        "snapshots": [],
    }


RE_VIN_LINE = re.compile(r"^\s*\(VIN\):\s*(\S+)\s*$")


def collect_vins(lines, file_name):
    """Every VIN in the log. Full VINs from '(VIN):' lines, and from any other line when the
    check digit is valid. Masked VINs (#########XXXXXXXX) are matched to a full VIN on their last
    8 characters. The file name VIN is listed too, but the log's VIN is the default."""
    cands = []          # in order of first appearance

    def cand(v, masked=False):
        for c in cands:
            if c["vin"] == v:
                return c
        c = {"vin": v, "masked": masked, "in_log": False, "log_count": 0, "found_in": []}
        cands.append(c)
        return c

    masked_hits = []
    for n, line in enumerate(lines, 1):
        m = RE_VIN_LINE.match(line)
        if m:
            v = m.group(1).upper()
            if "#" in v:
                masked_hits.append((n, v))
                continue
            if re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", v):
                c = cand(v)
                c["in_log"] = True
                c["log_count"] += 1
                c["found_in"].append({"where": "vin_line", "line": n, "text": v})
            continue
        for mv in RE_VIN.finditer(line):
            v = mv.group(1)
            if re.search(r"[A-Z]", v) and re.search(r"[0-9]", v) and vin_check_digit_ok(v):
                c = cand(v)
                c["in_log"] = True
                c["log_count"] += 1
                c["found_in"].append({"where": "log_text", "line": n, "text": line.strip()[:120]})
    fn_vin = None
    mfv = RE_VIN.search(os.path.basename(file_name or "").upper())
    if mfv:
        fn_vin = mfv.group(1)
    full = [c for c in cands if c["in_log"]]
    for n, v in masked_hits:
        tail = v.replace("#", "")[-8:]
        match = [c for c in full if tail and c["vin"][-8:] == tail]
        if not match and fn_vin and tail and fn_vin[-8:] == tail:
            match = [cand(fn_vin)]
        if match:
            match[0]["found_in"].append({"where": "vin_line_masked", "line": n, "text": v})
            match[0]["log_count"] += 1
        else:
            c = cand(v, masked=True)
            c["in_log"] = True
            c["log_count"] += 1
            c["found_in"].append({"where": "vin_line_masked", "line": n, "text": v})
    if fn_vin:
        cand(fn_vin)["found_in"].append({"where": "file_name", "line": None, "text": os.path.basename(file_name)})
    for c in cands:
        c["found_in"].sort(key=lambda f: (f["line"] is None, f["line"] or 0))
    full = [c for c in cands if c["in_log"] and not c["masked"]]
    vin = None
    if full:
        vin = sorted(full, key=lambda c: -c["log_count"])[0]["vin"]     # stable: ties keep first seen
    elif fn_vin and any(f["where"] != "file_name" for f in cand(fn_vin)["found_in"]):
        vin = fn_vin                  # log only has a masked VIN, and it matches the file name
    masked = [v for _n, v in masked_hits]
    flags, conflicts = [], []

    where = describe_vin

    in_log = [c for c in cands if c["in_log"]]
    if len(in_log) > 1:
        conflicts.append("log_vins_differ")
        flags.append(("warn", "multiple_vins", "The log contains more than one VIN: %s. Confirm which VIN this "
                      "report is for." % ", ".join(where(c) for c in in_log)))
    if fn_vin and vin and fn_vin != vin:
        conflicts.append("file_name_differs")
        flags.append(("warn", "filename_vin_mismatch", "The file name says VIN %s but the log has VIN %s. The log's "
                      "VIN is used unless you choose otherwise." % (fn_vin, where(cand(vin)))))
    if not vin and masked:
        conflicts.append("only_masked_in_log")
        flags.append(("warn", "vin_masked_only", "Only a masked VIN is in the log (%s)" % masked[0]))
    elif vin and not full:
        conflicts.append("only_masked_in_log")
        flags.append(("warn", "vin_masked_only", "The log only has a masked VIN (%s). It matches the file name "
                      "VIN %s on the last 8 characters." % (masked[0], vin)))
    if not cands:
        flags.append(("warn", "no_vin", "No VIN found in the log"))
    return {"vin": vin, "vin_masked": masked[0] if masked else None, "vin_from_file_name": fn_vin,
            "candidates": cands, "conflicts": conflicts, "flags": flags}


def describe_vin(c):
    """'1FT... (log lines 15 (masked), 96, 105; file name)'"""
    parts = []
    lines_ = ["%d%s" % (f["line"], " (masked)" if f["where"] == "vin_line_masked" else "")
              for f in c["found_in"] if f["line"] is not None]
    if lines_:
        more = " +%d more" % (len(lines_) - 8) if len(lines_) > 8 else ""
        parts.append("log line%s %s%s" % ("s" if len(lines_) > 1 else "", ", ".join(lines_[:8]), more))
    if any(f["where"] == "file_name" for f in c["found_in"]):
        parts.append("file name")
    return "%s (%s)" % (c["vin"], "; ".join(parts))


def apply_vin_choice(res, vin, by="user", at=None):
    """Record which VIN the report is for (chosen in the app, or --vin on the command line)."""
    s = res["session"]
    vin = (vin or "").strip().upper()
    known = [c for c in s["vin_candidates"] if c["vin"] == vin]
    s["vin"] = vin
    s["vin_check_digit_ok"] = vin_check_digit_ok(vin)
    s["vin_needs_confirmation"] = False
    s["vin_selection"] = {"vin": vin, "by": by, "at": at}
    res["flags"] = [f for f in res["flags"] if f["code"] not in ("vin_check_digit", "vin_chosen", "vin_not_in_log")]
    who = "you" if by == "user" else "--vin on the command line"
    res["flags"].append({"level": "info", "code": "vin_chosen", "message": "VIN %s was chosen by %s%s" % (
        vin, who, (" on " + at) if at else ""), "line": None})
    if not known or not any(c["in_log"] for c in known):
        res["flags"].append({"level": "warn", "code": "vin_not_in_log", "message": "The chosen VIN %s does not appear "
                             "in the log" % vin, "line": None})
    if s["vin_check_digit_ok"] is False:
        res["flags"].append({"level": "warn", "code": "vin_check_digit", "message": "VIN %s fails the check-digit "
                             "test (position 9)" % vin, "line": None})
    return res


def parse_log(text, file_name="", source_format="txt"):
    lines = normalize_lines(text)
    flags = []
    rejoined = 0
    if source_format == "pdf":
        lines, rejoined = rejoin_wrapped_lines(lines)

    def flag(level, code, message, line=None):
        flags.append({"level": level, "code": code, "message": message, "line": line})

    header = {"ids_software_version": None, "strategy": None, "filename": None, "module_part_number": None}
    vehicle_blocks = []
    cur_vehicle = None
    modules = {}
    module_order = []
    events = []
    reads = []
    unparsed = 0
    unparsed_lines = []

    first_event_seen = False
    last_ts = None
    cur = None          # current read
    sub = None          # current sub-list: dtcs/pending/permanent/cleared/snapshot/equip
    equip_group = None
    last_dtc = None

    def close_read():
        nonlocal cur, sub, last_dtc
        if cur is not None:
            reads.append(cur)
        cur, sub, last_dtc = None, None, None

    def module_entry(name):
        if name not in modules:
            modules[name] = {"module": name, "equipment": None, "network_test": None, "attributes": {}}
            module_order.append(name)
        return modules[name]

    for idx, raw in enumerate(lines):
        n = idx + 1
        line = raw.strip()
        if not line:
            continue

        # --- time-stamped events ----------------------------------------
        m = RE_EVENT.match(line)
        ms = None if m else RE_SESSION.match(line)
        mc = None if (m or ms) else RE_CLOCK.match(line)
        if m or ms:
            close_read()
            if m:
                ts = to_iso(*m.groups()[2:])
                events.append({"type": "test", "name": m.group(1).strip(), "action": m.group(2).lower(),
                               "timestamp": ts, "precision": "second", "line": n, "raw": line})
            else:
                ts = to_iso(*ms.groups()[1:])
                events.append({"type": "session", "name": "Session", "action": ms.group(1).lower(),
                               "timestamp": ts, "precision": "second", "line": n, "raw": line})
            first_event_seen = True
            last_ts = ts
            continue
        if mc:
            hh, mi, ap, _wd, mon, dd, yy = mc.groups()
            ts = None
            if mon.lower() in MONTHS:
                ts = to_iso(MONTHS.index(mon.lower()) + 1, dd, yy, hh, mi, 0, ap)
            events.append({"type": "clock", "name": "Clock", "action": "note", "timestamp": ts,
                           "precision": "minute", "line": n, "raw": line})
            last_ts = ts or last_ts
            continue

        # --- vehicle block ---------------------------------------------------
        mv = RE_VEH_FIELD.match(raw if raw.startswith(" ") else line)
        if mv and (mv.group(1) == "Vehicle" or (cur_vehicle is not None and n - cur_vehicle["_last"] <= 2)):
            key = mv.group(1)
            if key == "Vehicle":
                close_read()
                cur_vehicle = {"_last": n, "line": n}
                vehicle_blocks.append(cur_vehicle)
            cur_vehicle[key] = mv.group(2)
            cur_vehicle["_last"] = n
            continue
        elif cur_vehicle is not None and n - cur_vehicle["_last"] > 2:
            cur_vehicle = None

        # --- header -----------------------------------------------------------
        mh = RE_SOFTWARE.match(line)
        if mh:
            if not header["ids_software_version"]:
                header["ids_software_version"] = mh.group(1)
            continue
        if not first_event_seen:
            mp = RE_PCM_HDR.match(line)
            if mp:
                key = {"Strategy": "strategy", "Filename": "filename", "Module Part Number": "module_part_number"}[mp.group(1)]
                if header[key] is None:
                    header[key] = mp.group(2) or None
                continue
            ma = RE_MOD_ATTR.match(line)
            if ma:
                module_entry(ma.group(1).strip())["attributes"][ma.group(2).strip()] = ma.group(3)
                continue
            mst = RE_MOD_STATUS.match(line)
            if mst:
                e = module_entry(mst.group(3).strip())
                e["equipment"] = mst.group(1).capitalize()
                e["network_test"] = mst.group(2)
                continue

        # --- network test bare codes -------------------------------------------
        mb = RE_BARE_DTC.match(line)
        if mb:
            if cur is None or cur["kind"] != "network_test":
                close_read()
                cur = new_read("network_test", "Network test DTC list", n, last_ts)
            cur["dtcs"].append({"code": mb.group(1), "ftb": mb.group(2), "status_byte": mb.group(3),
                                "dtc": mb.group(1) + ((":" + mb.group(2)) if mb.group(2) else ""),
                                "module": None, "description": None, "failure_type": None, "status": None,
                                "warning_lamp": None, "mil": None, "status_text": None, "note": None,
                                "line": n, "raw": line})
            cur["line_end"] = n
            continue

        # --- DTC read headers -----------------------------------------------
        if RE_ALL.match(line):
            close_read()
            cur = new_read("all_cmdtcs", "All (CMDTCs)", n, last_ts, dtc_type="CMDTCs")
            sub = "dtcs"
            continue
        if RE_CLEARED.match(line):
            if cur is None or cur["kind"] == "network_test":
                close_read()
                cur = new_read("cleared_only", "Cleared (CMDTCs)", n, last_ts)
            sub = "cleared"
            cur["line_end"] = n
            continue
        if RE_PENDING.match(line) and cur is not None:
            sub = "pending"
            cur["line_end"] = n
            continue
        if RE_PERMANENT.match(line) and cur is not None:
            sub = "permanent"
            cur["line_end"] = n
            continue
        if RE_SNAPSHOT.match(line) and cur is not None:
            sub = "snapshot"
            cur["line_end"] = n
            continue
        if RE_EQUIP_HDR.match(line) and cur is not None:
            sub = "equip"
            equip_group = line.split(" ")[0].capitalize()
            cur["line_end"] = n
            continue
        mr = RE_MODREAD.match(line)
        if mr and not line.startswith("All (") and not line.startswith("Cleared ("):
            close_read()
            prefix = mr.group(1).strip()
            mm = re.match(r"^\(([^()]+)\)(?: \((KOEO|KOER)\))?$", prefix)
            module = mm.group(1) if mm else None
            cur = new_read("module_read", line, n, last_ts, module=module, dtc_type=mr.group(2))
            sub = "dtcs"
            continue

        if cur is not None and cur["kind"] != "network_test":
            md = RE_DTC.match(line)
            if md:
                cur["line_end"] = n
                if sub == "snapshot":
                    cur["snapshots"].append({"dtc": md.group(1) + ((":" + md.group(2)) if md.group(2) else ""),
                                             "module": md.group(4).strip(), "line": n})
                    continue
                d = parse_dtc_line(md, n, line)
                target = sub if sub in ("dtcs", "pending", "permanent", "cleared") else "dtcs"
                cur[target].append(d)
                last_dtc = d
                continue
            mpf = RE_PASSFAIL.match(line)
            if mpf:
                cur["line_end"] = n
                result, mod = mpf.group(1), mpf.group(2).strip()
                if sub == "equip":
                    cur["not_responding"].append({"group": equip_group, "result": result, "module": mod})
                elif result == "Pass":
                    cur["passed_modules"].append(mod)
                else:
                    cur["not_responding"].append({"group": None, "result": result, "module": mod})
                continue
            mn = RE_NOTE.match(line)
            if mn and last_dtc is not None:
                last_dtc["note"] = mn.group(1).strip()
                cur["line_end"] = n
                continue
            if sub == "snapshot" and line != "Select Option":
                continue
            # "Select Option" or anything else ends the read
            close_read()

        if line in ("Select Option", "EXIT", "ABORT", "Keypad", "Hold (saves recordings).", "Complete (deletes recordings).",
                    "Delete (deletes session).", "Restoring Configuration Model", "System :"):
            continue
        unparsed += 1
        if len(unparsed_lines) < 200:
            unparsed_lines.append({"line": n, "text": line})

    close_read()

    # ---------------- post-processing -------------------------------------------
    for i, r in enumerate(reads):
        r["read_id"] = "R%d" % (i + 1)
    timed = [e for e in events if e["timestamp"]]

    def next_ts_after(line_no, after_ts=None):
        for e in timed:
            if e["line"] > line_no and (after_ts is None or e["timestamp"] > after_ts):
                return e["timestamp"]
        return None

    for r in reads:
        r["next_timestamp"] = next_ts_after(r["line_end"])

    # vehicle info
    vehicle = {"model": None, "engine_type": None, "capacity": None, "transmission": None, "transaxle_type": None,
               "fuel_type": None, "emission_level": None, "model_year": None, "odometer": None, "odometer_unit": None}
    keymap = {"Vehicle": "model", "Engine Type": "engine_type", "Capacity": "capacity", "Transmission": "transmission",
              "Transaxle Type": "transaxle_type", "Fuel Type": "fuel_type", "Emission level": "emission_level",
              "Model Year": "model_year"}
    vins, masked, ros, odos = [], [], [], []
    for b in vehicle_blocks:
        for k, v in keymap.items():
            if b.get(k) and not vehicle[v]:
                vehicle[v] = b[k]
        if b.get("(VIN)"):
            v = b["(VIN)"].strip()
            if "#" in v:
                if v not in masked:
                    masked.append(v)
            elif v not in vins:
                vins.append(v)
        if b.get("(RO)") and b["(RO)"] not in ros:
            ros.append(b["(RO)"])
        if b.get("Odometer"):
            odos.append(b["Odometer"])
    if vehicle["model_year"]:
        my = re.match(r"^(\d{4})", vehicle["model_year"])
        vehicle["model_year"] = my.group(1) if my else vehicle["model_year"]
    best_odo = None
    for o in odos:
        mo = re.match(r"^([\d.,]+)\s*(mi|km)$", o)
        if mo:
            best_odo = (mo.group(1), mo.group(2))
            break
    if best_odo:
        vehicle["odometer"], vehicle["odometer_unit"] = best_odo
    elif odos:
        vehicle["odometer"] = odos[0].rstrip(".")
        flag("info", "odometer_unit_missing", "Odometer has no unit in the log: %s" % odos[0])

    vi = collect_vins(lines, file_name)
    vin, fn_vin = vi["vin"], vi["vin_from_file_name"]
    for fl in vi["flags"]:
        flag(*fl)
    cd = vin_check_digit_ok(vin)
    if cd is False:
        flag("warn", "vin_check_digit", "VIN %s fails the check-digit test (position 9)" % vin)

    # tests
    tests = []
    open_starts = []
    for e in events:
        if e["type"] != "test":
            continue
        if e["action"] == "start":
            t = {"test_id": None, "name": e["name"], "category": test_category(e["name"]),
                 "start": e["timestamp"], "end": None, "duration_seconds": None, "end_logged": False,
                 "start_line": e["line"], "end_line": None,
                 "result": None, "result_line": None, "result_lines": [], "summary": None,
                 "facts": {}, "details": [], "dtc_read_ids": []}
            tests.append(t)
            open_starts.append(t)
        else:
            match = None
            for t in reversed(open_starts):
                if t["name"] == e["name"]:
                    match = t
                    break
            if match:
                match["end"] = e["timestamp"]
                match["end_logged"] = True
                match["end_line"] = e["line"]
                match["duration_seconds"] = iso_diff_seconds(match["start"], match["end"])
                open_starts.remove(match)
            else:
                t = {"test_id": None, "name": e["name"], "category": test_category(e["name"]),
                     "start": None, "end": e["timestamp"], "duration_seconds": None, "end_logged": True,
                     "start_line": None, "end_line": e["line"],
                     "result": None, "result_line": None, "result_lines": [], "summary": None,
                     "facts": {}, "details": [], "dtc_read_ids": []}
                tests.append(t)
                flag("warn", "exit_without_start", "'%s' has an Exit at line %d but no Start" % (e["name"], e["line"]),
                     e["line"])
    tests.sort(key=lambda t: t["start_line"] or t["end_line"])
    for i, t in enumerate(tests):
        t["test_id"] = "T%d" % (i + 1)

    test_starts = [e for e in events if (e["type"] == "test" and e["action"] == "start") or
                   (e["type"] == "session" and e["action"] == "ended")]
    read_lines = set()
    for r in reads:
        read_lines.update(range(r["line_start"], r["line_end"] + 1))
    veh_lines = set()
    for b in vehicle_blocks:
        veh_lines.update(range(b["line"], b["_last"] + 1))
    no_exit = []
    for t in tests:
        if t["start_line"] is None:
            continue
        if t["end_line"]:
            win_end = t["end_line"]
        else:
            nxt = [e["line"] for e in test_starts if e["line"] > t["start_line"]]
            win_end = (min(nxt) - 1) if nxt else len(lines)
            no_exit.append(t)
        for r in reads:
            # tests are in start order, so the latest-starting test that contains the read wins
            if t["start_line"] < r["line_start"] <= win_end:
                r["test_id"] = t["test_id"]
        details = []
        # the Exit line itself is not a detail; with no Exit, the window's last line is
        for ln in range(t["start_line"] + 1, win_end if t["end_line"] else win_end + 1):
            if ln in read_lines or ln in veh_lines:
                continue
            s = lines[ln - 1].strip()
            if not s or SKIP_DETAIL.match(s) or RE_EVENT.match(s) or RE_SESSION.match(s):
                continue
            if RE_CLOCK.match(s) or RE_PID.match(s) or s in ("EXIT", "ABORT"):
                continue
            if re.match(r"^(The (first|last) time|This is the first time)", s):
                continue
            for rx, key in FACT_PATTERNS:
                fm = rx.match(s)
                if fm:
                    val = fm.group(fm.lastindex)
                    if key == "filename_used":
                        val = "%s: %s" % (fm.group(1), fm.group(2))
                    t["facts"].setdefault(key, [])
                    if val not in t["facts"][key]:
                        t["facts"][key].append(val)
            res_val = test_result_value(s)
            if res_val is not None:
                t["result_lines"].append({"line": ln, "text": s})
                t["result"], t["result_line"] = res_val, ln          # the last result line in the block wins
            if s not in details:
                details.append(s)
        t["details"] = details[:60]
    for r in reads:
        if r["test_id"]:
            tests[int(r["test_id"][1:]) - 1]["dtc_read_ids"].append(r["read_id"])
    for t in tests:
        if t["category"] == "self_test":
            rr = [r for r in reads if r["read_id"] in t["dtc_read_ids"] and r["kind"] == "all_cmdtcs"]
            if rr:
                r0 = rr[0]
                mods = sorted(set(d["module"] for d in r0["dtcs"]))
                t["summary"] = "%d DTC(s) in %d module(s); %d module(s) passed" % (
                    len(r0["dtcs"]), len(mods), len(r0["passed_modules"]))
        elif t["facts"].get("module_update"):
            t["summary"] = "Module update: " + ", ".join(t["facts"]["module_update"])
    if no_exit:
        flag("info", "tests_without_exit",
             "%d test(s) have a Start but no Exit in the log, so their end time and duration are left blank: %s" % (
                 len(no_exit), ", ".join("%s (line %d)" % (t["name"], t["start_line"]) for t in no_exit)))

    # initial / final scans
    full = [r for r in reads if r["kind"] == "all_cmdtcs"]
    network = [r for r in reads if r["kind"] == "network_test"]
    initial = None
    first_test = next((t for t in tests if t["start_line"] is not None), None)
    first_full_is_first_work = bool(full) and (
        first_test is None or first_test["start_line"] > full[0]["line_start"] or
        (first_test["category"] == "self_test" and full[0]["test_id"] == first_test["test_id"]))
    if full and (first_full_is_first_work or not network):
        r0 = full[0]
        initial = {"source": "self_test", "read_id": r0["read_id"], "label": r0["label"],
                   "time_ref": r0["prior_timestamp"], "line": r0["line_start"], "dtcs": r0["dtcs"],
                   "pending": r0["pending"], "permanent": r0["permanent"]}
        if not first_full_is_first_work:
            flag("warn", "work_before_first_scan",
                 "'%s' ran before the first full self-test, so these initial DTCs may not be the vehicle's "
                 "as-received codes" % first_test["name"], first_test["start_line"])
        if network:
            ncodes = [d["dtc"] for d in network[0]["dtcs"]]
            scodes = set(d["dtc"] for d in r0["dtcs"])
            missing = [c for c in dict.fromkeys(ncodes) if c not in scodes]
            if missing:
                flag("info", "network_codes_not_in_first_scan",
                     "Network test listed %s, but the first full self-test (%s, line %d) did not report them" % (
                         ", ".join(missing), r0["read_id"], r0["line_start"]), r0["line_start"])
    elif network:
        r0 = network[0]
        dtcs = [dict(d, matched_from=None) for d in r0["dtcs"]]
        enriched = 0
        if full:
            pool = full[0]["dtcs"]
            for d in dtcs:
                cands = [p for p in pool if p["dtc"] == d["dtc"] and p["status_byte"] == d["status_byte"]]
                if len(cands) == 1:
                    c = cands[0]
                    for k in ("module", "description", "failure_type", "status", "warning_lamp", "mil", "status_text"):
                        d[k] = c[k]
                    d["matched_from"] = "%s line %d" % (full[0]["read_id"], c["line"])
                    enriched += 1
        initial = {"source": "network_test", "read_id": r0["read_id"], "label": r0["label"],
                   "time_ref": r0["prior_timestamp"], "line": r0["line_start"], "dtcs": dtcs,
                   "pending": [], "permanent": []}
        if full:
            flag("warn", "initial_from_network_test",
                 "'%s' ran before the first full self-test, so the initial DTCs are the network test list "
                 "(codes only). %d of %d were matched to a module and description from the later self-test %s "
                 "(same code and status byte)." % (first_test["name"], enriched, len(dtcs), full[0]["read_id"]),
                 r0["line_start"])
        else:
            flag("warn", "initial_from_network_test",
                 "No full self-test read in this log. Initial DTCs come from the network test list, which has no "
                 "module or description.", r0["line_start"])
    else:
        flag("warn", "no_initial_scan", "No DTC read found in this log")

    final = None
    if len(full) >= 2:
        rl = full[-1]
        final = {"source": "self_test", "read_id": rl["read_id"], "label": rl["label"],
                 "time_ref": rl["prior_timestamp"], "next_time_ref": rl["next_timestamp"], "line": rl["line_start"],
                 "dtcs": rl["dtcs"], "pending": rl["pending"], "permanent": rl["permanent"], "ids_cleared_list": rl["cleared"]}
        later = [r for r in reads if r["line_start"] > rl["line_end"] and r["kind"] in ("module_read", "cleared_only")]
        if later:
            flag("info", "module_reads_after_final",
                 "After the final full scan (%s) the log has %d module-only read(s): %s" % (
                     rl["read_id"], len(later), ", ".join("%s %s" % (r["read_id"], r["label"]) for r in later)))
    elif len(full) == 1 and initial and initial["source"] == "network_test":
        rl = full[0]
        final = {"source": "self_test", "read_id": rl["read_id"], "label": rl["label"],
                 "time_ref": rl["prior_timestamp"], "next_time_ref": rl["next_timestamp"], "line": rl["line_start"],
                 "dtcs": rl["dtcs"], "pending": rl["pending"], "permanent": rl["permanent"], "ids_cleared_list": rl["cleared"]}
    elif len(full) == 1:
        flag("warn", "no_final_scan",
             "Only one full self-test read (All CMDTCs) is in this log, so there is no separate final scan.")

    comparison = None
    if initial and final:
        def key(d, use_module):
            return ((d["module"] or "") + "|" if use_module else "") + d["dtc"]
        use_module = initial["source"] != "network_test"
        ik = {}
        for d in initial["dtcs"]:
            ik.setdefault(key(d, use_module), d)
        fk = {}
        for d in final["dtcs"]:
            fk.setdefault(key(d, use_module), d)
        comparison = {
            "match_on": "module + DTC (code and failure-type byte); status byte ignored" if use_module
            else "DTC code only (initial list has no modules)",
            "cleared": [_cmp_row(ik[k], None) for k in ik if k not in fk],
            "remaining": [_cmp_row(ik[k], fk[k]) for k in ik if k in fk],
            "new": [_cmp_row(None, fk[k]) for k in fk if k not in ik],
        }

    # session
    tss = [e["timestamp"] for e in events if e["timestamp"]]
    dates = sorted(set(t[:10] for t in tss))
    if len(dates) > 1:
        flag("info", "multi_day", "This log covers %d dates: %s" % (len(dates), ", ".join(dates)))
    if rejoined:
        flag("info", "pdf_rejoined_lines", "PDF input: %d wrapped line(s) were re-joined" % rejoined)
    sessions_resumed = sum(1 for e in events if e["type"] == "session" and e["action"] == "resumed")

    out = {
        "schema_version": SCHEMA_VERSION,
        "parser_version": PARSER_VERSION,
        "source": {"file_name": os.path.basename(file_name), "format": source_format, "line_count": len(lines),
                   "unrecognized_line_count": unparsed, "unrecognized_lines": unparsed_lines},
        "session": {
            "vin": vin,
            "vin_masked": vi["vin_masked"],
            "vin_from_file_name": fn_vin,
            "vin_check_digit_ok": cd,
            "vin_candidates": vi["candidates"],
            "vin_conflicts": vi["conflicts"],
            "vin_needs_confirmation": bool(vi["conflicts"]),
            "vin_selection": {"vin": vin, "by": "log" if vin else None, "at": None},
            "ro_number": ros[0] if ros else None,
            "ids_software_version": header["ids_software_version"],
            "pcm_strategy": header["strategy"],
            "pcm_filename": header["filename"],
            "pcm_module_part_number": header["module_part_number"],
            "first_timestamp": min(tss) if tss else None,
            "last_timestamp": max(tss) if tss else None,
            "dates": dates,
            "times_resumed": sessions_resumed,
        },
        "vehicle": vehicle,
        "modules": [modules[m] for m in module_order],
        "events": events,
        "dtc_reads": reads,
        "initial_scan": initial,
        "final_scan": final,
        "comparison": comparison,
        "tests": tests,
        "flags": flags,
    }
    for b in vehicle_blocks:
        b.pop("_last", None)
    return out


def _cmp_row(a, b):
    src = a or b
    return {
        "module": src["module"], "dtc": src["dtc"], "description": src["description"] or (b or {}).get("description"),
        "initial_status": _cmp_status(a),
        "final_status": _cmp_status(b),
        "initial_line": a["line"] if a else None, "final_line": b["line"] if b else None,
    }


# ----------------------------------------------------------------------------
# CSV / output
# ----------------------------------------------------------------------------
DTC_COLS = ["file", "vin", "scan", "read_id", "list", "module", "dtc", "code", "ftb", "status_byte", "description",
            "failure_type", "status", "warning_lamp", "mil", "status_text", "note", "line"]
TEST_COLS = ["file", "vin", "test_id", "name", "category", "start", "end", "duration_seconds", "end_logged",
             "result", "result_line", "summary", "facts", "dtc_read_ids", "start_line", "end_line"]
EVENT_COLS = ["file", "vin", "line", "timestamp", "precision", "type", "name", "action", "detail"]
SUMMARY_COLS = ["file", "vin", "vin_chosen_by", "vin_needs_confirmation", "vehicle", "model_year", "odometer", "ids_version", "ro_number", "first_timestamp",
                "last_timestamp", "initial_source", "initial_dtc_count", "final_dtc_count", "cleared", "remaining", "new",
                "tests_run", "warnings"]


def dtc_rows(res):
    f, vin = res["source"]["file_name"], res["session"]["vin"]
    rows = []
    for scan_name in ("initial_scan", "final_scan"):
        s = res.get(scan_name)
        if not s:
            continue
        for lst in ("dtcs", "pending", "permanent") + (("ids_cleared_list",) if scan_name == "final_scan" else ()):
            for d in s.get(lst) or []:
                rows.append(_dtc_row(f, vin, scan_name.replace("_scan", ""), s["read_id"], lst, d))
    return rows


def _dtc_row(f, vin, scan, read_id, lst, d):
    r = {"file": f, "vin": vin, "scan": scan, "read_id": read_id, "list": lst}
    for c in DTC_COLS[5:]:
        r[c] = d.get(c)
    return r


def test_rows(res):
    f, vin = res["source"]["file_name"], res["session"]["vin"]
    rows = []
    for t in res["tests"]:
        r = {"file": f, "vin": vin}
        for c in TEST_COLS[2:]:
            v = t.get(c)
            if c == "facts":
                v = "; ".join("%s=%s" % (k, " | ".join(vv)) for k, vv in t["facts"].items())
            elif c == "dtc_read_ids":
                v = " ".join(v)
            r[c] = v
        rows.append(r)
    return rows


def event_rows(res):
    f, vin = res["source"]["file_name"], res["session"]["vin"]
    rows = []
    for e in timeline(res):
        rows.append({"file": f, "vin": vin, **{k: e.get(k) for k in EVENT_COLS[2:]}})
    return rows


def timeline(res):
    items = []
    for e in res["events"]:
        if e["type"] == "test":
            detail = "%s %s" % (e["name"], "started" if e["action"] == "start" else "exited")
        elif e["type"] == "session":
            detail = "Session " + e["action"]
        else:
            detail = "Clock time logged"
        items.append({"line": e["line"], "timestamp": e["timestamp"], "precision": e["precision"], "type": e["type"],
                      "name": e["name"], "action": e["action"], "detail": detail})
    for r in res["dtc_reads"]:
        detail = "%s: %d DTC(s)" % (r["label"], len(r["dtcs"]))
        if r["cleared"]:
            detail += ", IDS cleared list %d" % len(r["cleared"])
        items.append({"line": r["line_start"], "timestamp": None, "precision": None, "type": "dtc_read",
                      "name": r["read_id"], "action": r["kind"], "detail": detail})
    items.sort(key=lambda x: x["line"])
    return items


def summary_row(res):
    s, v = res["session"], res["vehicle"]
    c = res["comparison"] or {}
    return {
        "file": res["source"]["file_name"], "vin": s["vin"] or s["vin_masked"],
        "vin_chosen_by": s["vin_selection"]["by"], "vin_needs_confirmation": s["vin_needs_confirmation"],
        "vehicle": v["model"], "model_year": v["model_year"],
        "odometer": ("%s %s" % (v["odometer"], v["odometer_unit"] or "")).strip() if v["odometer"] else None,
        "ids_version": s["ids_software_version"], "ro_number": s["ro_number"],
        "first_timestamp": s["first_timestamp"], "last_timestamp": s["last_timestamp"],
        "initial_source": (res["initial_scan"] or {}).get("source"),
        "initial_dtc_count": len(res["initial_scan"]["dtcs"]) if res["initial_scan"] else None,
        "final_dtc_count": len(res["final_scan"]["dtcs"]) if res["final_scan"] else None,
        "cleared": len(c["cleared"]) if c else None, "remaining": len(c["remaining"]) if c else None,
        "new": len(c["new"]) if c else None, "tests_run": len(res["tests"]),
        "warnings": sum(1 for f in res["flags"] if f["level"] == "warn"),
    }


def write_csv(path, cols, rows):
    with open(path, "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in cols})


def safe_stem(name):
    stem = os.path.splitext(os.path.basename(name))[0]
    return re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("_") or "log"


def collect_inputs(paths):
    files = []
    for p in paths:
        if os.path.isdir(p):
            for root, _dirs, names in os.walk(p):
                for nm in sorted(names):
                    if nm.lower().endswith((".txt", ".docx", ".pdf", ".log")) and not nm.startswith((".", "~$")):
                        files.append(os.path.join(root, nm))
        else:
            files.append(p)
    return files


def extract_file(path):
    text, fmt = load_file(path)
    return parse_log(text, file_name=path, source_format=fmt)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Extract DTCs, tests and timestamps from Ford IDS session logs.")
    ap.add_argument("inputs", nargs="+", help="log files (.txt .docx .pdf) or folders")
    ap.add_argument("-o", "--out", help="output folder (created if missing)")
    ap.add_argument("--stdout", action="store_true", help="print the JSON to the screen instead of writing files")
    ap.add_argument("--no-csv", action="store_true", help="only write JSON")
    ap.add_argument("--vin", action="append", default=[], metavar="[FILE=]VIN",
                    help="use this VIN for the report. With several logs, give FILE=VIN (file name, with or "
                         "without folder); repeat for each log. A bare VIN applies to every log.")
    args = ap.parse_args(argv)
    overrides, vin_all = {}, None
    for o in args.vin:
        if "=" in o:
            k, v = o.rsplit("=", 1)
            overrides[os.path.basename(k.strip())] = v.strip()
        else:
            vin_all = o.strip()
    files = collect_inputs(args.inputs)
    if not files:
        print("No log files found.", file=sys.stderr)
        return 1
    results, errors = [], []
    for f in files:
        try:
            res = extract_file(f)
            ov = overrides.get(os.path.basename(f)) or vin_all
            if ov:
                apply_vin_choice(res, ov, by="cli")
            results.append(res)
        except Exception as e:
            errors.append({"file": f, "error": str(e)})
            print("ERROR %s: %s" % (f, e), file=sys.stderr)
    for r in results:
        se = r["session"]
        if se["vin_needs_confirmation"]:
            print("WARNING %s: VIN needs confirming (%s). Using %s. VINs found:" % (
                r["source"]["file_name"], ", ".join(se["vin_conflicts"]), se["vin"] or "none"), file=sys.stderr)
            for c in se["vin_candidates"]:
                print("    " + describe_vin(c), file=sys.stderr)
            print('    To choose: --vin "%s=<VIN>"' % r["source"]["file_name"], file=sys.stderr)
        for fl in r["flags"]:
            if fl["code"] == "vin_not_in_log":
                print("WARNING %s: %s" % (r["source"]["file_name"], fl["message"]), file=sys.stderr)
    batch = {"schema_version": SCHEMA_VERSION, "parser_version": PARSER_VERSION,
             "generated_at": _dt.datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
             "logs": results, "errors": errors}
    if args.stdout or not args.out:
        json.dump(results[0] if len(results) == 1 and not args.out else batch, sys.stdout, indent=2, ensure_ascii=False)
        print()
        return 0 if not errors else 2
    os.makedirs(args.out, exist_ok=True)
    used = set()
    for res in results:
        stem = safe_stem(res["source"]["file_name"])
        base = stem
        i = 2
        while base in used:
            base = "%s_%d" % (stem, i)
            i += 1
        used.add(base)
        with open(os.path.join(args.out, base + ".json"), "w", encoding="utf-8") as fh:
            json.dump(res, fh, indent=2, ensure_ascii=False)
        if not args.no_csv:
            write_csv(os.path.join(args.out, base + "_dtcs.csv"), DTC_COLS, dtc_rows(res))
            write_csv(os.path.join(args.out, base + "_tests.csv"), TEST_COLS, test_rows(res))
            write_csv(os.path.join(args.out, base + "_timeline.csv"), EVENT_COLS, event_rows(res))
    with open(os.path.join(args.out, "batch.json"), "w", encoding="utf-8") as fh:
        json.dump(batch, fh, indent=2, ensure_ascii=False)
    if not args.no_csv:
        write_csv(os.path.join(args.out, "batch_summary.csv"), SUMMARY_COLS, [summary_row(r) for r in results])
        write_csv(os.path.join(args.out, "batch_dtcs.csv"), DTC_COLS, [x for r in results for x in dtc_rows(r)])
        write_csv(os.path.join(args.out, "batch_tests.csv"), TEST_COLS, [x for r in results for x in test_rows(r)])
    print("Read %d log(s), %d error(s). Output: %s" % (len(results), len(errors), os.path.abspath(args.out)))
    for r in results:
        s = summary_row(r)
        print("  %-45s VIN %-17s initial %-4s final %-4s tests %-3s warnings %s" % (
            s["file"][:45], s["vin"] or "?", s["initial_dtc_count"], s["final_dtc_count"], s["tests_run"], s["warnings"]))
    return 0 if not errors else 2


if __name__ == "__main__":
    sys.exit(main())
