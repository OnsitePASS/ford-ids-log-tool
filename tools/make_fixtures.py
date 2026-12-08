"""Make redacted test fixtures from real IDS logs so tests and screenshots can ship without
customer data. Every VIN (full and masked) is replaced by a made-up VIN of the same make/model
pattern with serial 9xxxxx and a recomputed check digit; odometer digits are replaced; RO numbers
are replaced. Everything else (codes, descriptions, times) is kept as IDS wrote it.

    python3 tools/make_fixtures.py SAMPLES_DIR OUT_DIR file1.txt [file2.txt ...]
"""
import os, re, sys, zipfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import ids_extract as X

def check_digit(v):
    tot = sum(X.VIN_VALUES[c] * w for c, w in zip(v, X.VIN_WEIGHTS))
    r = tot % 11
    return "X" if r == 10 else str(r)

def fake_vin(real, n):
    v = real[:11] + "9%05d" % n
    v = v[:8] + check_digit(v) + v[9:]
    assert X.vin_check_digit_ok(v) if hasattr(X, "vin_check_digit_ok") else True
    return v

def redact(text, fname, counter):
    vins = []
    for m in X.RE_VIN.finditer(text + "\n" + fname):
        v = m.group(1)
        if any(c.isalpha() for c in v) and any(c.isdigit() for c in v) and v not in vins:
            vins.append(v)
    mp = {}
    for v in vins:
        counter[0] += 1
        mp[v] = fake_vin(v, counter[0])
    for real, fake in mp.items():
        text = text.replace(real, fake).replace("#########" + real[9:], "#########" + fake[9:])
        fname = fname.replace(real, fake)
    seq = "1234567890"
    def odo(m):
        k = [0]
        def dig(_):
            k[0] += 1
            return seq[(k[0] - 1) % 10]
        return m.group(1) + re.sub(r"\d", dig, m.group(2))
    text = re.sub(r"(?m)^( Odometer:\s+)(\S+)", odo, text)
    text = re.sub(r"(?m)^( \(RO\):\s+)(\S+)", lambda m: m.group(1) + "RO-TEST", text)
    return text, fname, mp

def write_docx(path, text):
    from xml.sax.saxutils import escape
    paras = "".join('<w:p><w:r><w:t xml:space="preserve">%s</w:t></w:r></w:p>' % escape(l) for l in text.split("\n"))
    doc = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>%s</w:body></w:document>' % paras)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/document.xml", doc)

def main():
    src, out, names = sys.argv[1], sys.argv[2], sys.argv[3:]
    os.makedirs(out, exist_ok=True)
    counter = [0]
    for i, nm in enumerate(names):
        docx = nm.endswith("+docx")
        nm = nm.replace("+docx", "")
        text = open(os.path.join(src, nm), encoding="utf-8").read()
        t2, f2, mp = redact(text, nm, counter)
        f2 = "DEMO%d_" % (i + 1) + f2 if f2 == nm else f2
        with open(os.path.join(out, f2), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(t2)
        print("%-50s -> %s  (%d VIN(s) replaced)" % (nm, f2, len(mp)))
        if docx:
            write_docx(os.path.join(out, f2[:-4] + ".docx"), t2)
            print("%-50s -> %s" % ("", f2[:-4] + ".docx"))

if __name__ == "__main__":
    main()
