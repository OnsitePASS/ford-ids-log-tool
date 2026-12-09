#!/usr/bin/env python3
"""Write a SYNTHETIC IDS session for testing: a .zip (or a folder) holding a made-up IDS log, made-up recordings and the
kind of setup files IDS saves next to recordings. Nothing here comes from a real vehicle.

    python3 tools/make_synthetic_session.py out.zip --recordings 3            (log + 3 datalogger recordings)
    python3 tools/make_synthetic_session.py out.zip --recordings 0            (log only: "Recordings (0)")
    python3 tools/make_synthetic_session.py out.zip --recordings 2 --power-balance 1   (adds 1 Power Balance recording)
    python3 tools/make_synthetic_session.py outdir --folder --recordings 2    (same files in a folder)
    python3 tools/make_synthetic_session.py out.zip --trs --pbl 2             (an IDS session archive: log only in the .trs, 2 .pbl)
Options: --no-log (no log at all), --trs (the log only as the IDS session file .trs, like a real IDS_SessionArchive zip),
         --pbl <n> (Power Balance recordings as .pbl files, the format IDS writes), --vin <17 chars>
"""
import os, sys, zipfile, struct, math
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import make_synthetic_ddl as D, make_synthetic_log as L

def trs(text):
    """IDS session file (.trs): int32 record count, then per record two strings (tag, text); a string is one length byte
    (0xFF = a uint16 length follows) then Windows-1252 bytes. Made-up tags; the texts are the log lines."""
    def s(x):
        b = x.encode('cp1252', 'replace')
        return (bytes([len(b)]) if len(b) < 255 else b'\xff' + struct.pack('<H', len(b))) + b
    lines = text.rstrip('\n').split('\n')
    out = struct.pack('<I', len(lines))
    for ln in lines:
        tag = 'HeaderBlock' if ln.startswith(' ') else 'TestResults_TOOLS'
        out += s(tag) + s(ln)
    return out

def pbl(cyl=6, n=60, step=200, seed=0):
    """Power Balance recording (.pbl), the layout read from real IDS files: int32 N, cylinders, first ms, last ms, trigger index,
    then 13 blocks of N (value, time ms) pairs with one int32 between blocks (cylinder number, -1 = unused); last block = RPM."""
    trig = n * 2 // 3; t = [(k - trig) * step for k in range(n)]
    out = struct.pack('<5i', n, cyl, t[0], t[-1], trig)
    order = [1, 4, 2, 5, 3, 6, 7, 8][:cyl]
    slots = [[int(round(3 * math.sin(k / 3 + c + seed) + (c - 3))) for k in range(n)] for c in range(12)] + [[650 + (k * 7 + seed) % 9 for k in range(n)]]
    ids = order + [-1] * (12 - cyl)
    for j, vals in enumerate(slots):
        out += b''.join(struct.pack('<2i', v, (tt if j < 12 else 1)) for v, tt in zip(vals, t))
        if j < 12: out += struct.pack('<i', ids[j])
    return out

def files(recordings=2, power_balance=0, log=True, vin=L.VIN, day='3/4/2026', as_trs=False, pbls=0):
    v8 = vin[-8:]; out = []
    if log and not as_trs: out.append((vin + '_IDS Log.txt', L.build(vin=vin, day=day).encode('utf-8')))
    if log and as_trs: out.append(('#1#######%s~12~SYN1~3.5L~FILE_1000~1.trs' % v8, trs(L.build(vin=vin, day=day))))
    for i in range(pbls):
        out.append(('#1#######%s~12~SYN1~3.5L~FILE_1000~1~PB TEST~%d.pbl' % (v8, i), pbl(seed=i)))
    for i in range(recordings):
        generic = (i % 2 == 1)
        name = '#1#######%s~12~SYN1~3.5L~FILE_%d~1~%s~%d.ddl' % (v8, 1000 + i, 'GENERIC' if generic else 'DATALOGGER', i)
        out.append((name, D.build(generic=generic, index=i)))
    for i in range(power_balance):
        name = '#1#######%s~12~SYN1~3.5L~FILE_%d~1~Power Balance~%d.ddl' % (v8, 2000 + i, i)
        out.append((name, D.build(module='PowerBalance', seconds=8, hz=10, index=i)))
    for ext in ('cfg', 'val', 'xml', 'fbk_xml'):
        out.append(('#1#######%s~12~SYN1~3.5L~FILE_1000~1.%s' % (v8, ext), b'synthetic setup file\n'))
    return out

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args: sys.exit(__doc__)
    def opt(n, d=None):
        return sys.argv[sys.argv.index(n) + 1] if n in sys.argv else d
    fl = files(int(opt('--recordings', 2)), int(opt('--power-balance', 0)), '--no-log' not in sys.argv, opt('--vin', L.VIN),
               as_trs='--trs' in sys.argv, pbls=int(opt('--pbl', 0)))
    if '--folder' in sys.argv:
        os.makedirs(args[0], exist_ok=True)
        for n, b in fl: open(os.path.join(args[0], n), 'wb').write(b)
    else:
        with zipfile.ZipFile(args[0], 'w', zipfile.ZIP_DEFLATED) as z:
            for n, b in fl: z.writestr(zipfile.ZipInfo(n, (2026, 3, 4, 10, 30, 0)), b, zipfile.ZIP_DEFLATED)
    print('wrote', args[0], len(fl), 'files')
