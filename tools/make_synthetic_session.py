#!/usr/bin/env python3
"""Write a SYNTHETIC IDS session for testing: a .zip (or a folder) holding a made-up IDS log, made-up recordings and the
kind of setup files IDS saves next to recordings. Nothing here comes from a real vehicle.

    python3 tools/make_synthetic_session.py out.zip --recordings 3            (log + 3 datalogger recordings)
    python3 tools/make_synthetic_session.py out.zip --recordings 0            (log only: "Recordings (0)")
    python3 tools/make_synthetic_session.py out.zip --recordings 2 --power-balance 1   (adds 1 Power Balance recording)
    python3 tools/make_synthetic_session.py outdir --folder --recordings 2    (same files in a folder)
    python3 tools/make_synthetic_session.py out.zip --trs --pbl 2             (an IDS session archive: log only in the .trs, 2 .pbl)
Options: --no-log (no log at all), --trs (the log only as the IDS session file .trs, like a real IDS_SessionArchive zip),
         --pbl <n> (Power Balance recordings as .pbl files, the format IDS writes), --pbl-cyl <4|6|8|10>, --engine <e.g. 5.0L>, --vin <17 chars>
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

ORDERS = {4: [1, 3, 4, 2], 6: [1, 4, 2, 5, 3, 6], 8: [1, 3, 7, 2, 6, 5, 4, 8], 10: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9]}   # made-up IDS orders

def pbl_model(cyl=6, n=60, step=200, seed=0, order=None, irregular=False):
    """The values a synthetic .pbl holds (also what the tests compare the browser's reader against)."""
    order = list(order or ORDERS.get(cyl) or range(1, cyl + 1)); trig = n * 2 // 3
    t = [(k - trig) * step + ((k * 37) % 41 if irregular and k != trig else 0) for k in range(n)]
    vals = {}
    for j, c in enumerate(order):
        base = -8 if j == 2 else 0                                   # the third column sits lower than the others
        vals[c] = [int(round(3 * math.sin(k / 3 + j + seed) + base + (j % 3))) for k in range(n)]
    rpm = [650 + (k * 7 + seed) % 9 for k in range(n)]
    return {'order': order, 'trig': trig, 't': t, 'vals': vals, 'rpm': rpm, 'n': n, 'cyl': cyl}

def pbl(cyl=6, n=60, step=200, seed=0, order=None, irregular=False):
    """Power Balance recording (.pbl), the layout read from real IDS files: int32 N, cylinders, first ms, last ms, trigger index,
    then 13 blocks of N (value, time ms) pairs; after each block but the last one int32: the cylinder number of that block
    (-1 = unused slot). The last block is engine RPM (its times are 1)."""
    m = pbl_model(cyl, n, step, seed, order, irregular); t = m['t']
    out = struct.pack('<5i', n, cyl, t[0], t[-1], m['trig'])
    ids = m['order'] + [-1] * (12 - cyl)
    for j in range(13):
        if j < 12:
            vv = m['vals'][ids[j]] if ids[j] > 0 else [0] * n
            out += b''.join(struct.pack('<2i', v, tt) for v, tt in zip(vv, t)) + struct.pack('<i', ids[j])
        else:
            out += b''.join(struct.pack('<2i', v, 1) for v in m['rpm'])
    return out

def files(recordings=2, power_balance=0, log=True, vin=L.VIN, day='3/4/2026', as_trs=False, pbls=0, pbl_cyl=6, engine='3.5L', irregular=False):
    v8 = vin[-8:]; out = []
    if log and not as_trs: out.append((vin + '_IDS Log.txt', L.build(vin=vin, day=day).encode('utf-8')))
    if log and as_trs: out.append(('#1#######%s~12~SYN1~%s~FILE_1000~1.trs' % (v8, engine), trs(L.build(vin=vin, day=day))))
    for i in range(pbls):
        out.append(('#1#######%s~12~SYN1~%s~FILE_1000~1~PB TEST~%d.pbl' % (v8, engine, i), pbl(pbl_cyl, seed=i, irregular=irregular)))
    for i in range(recordings):
        generic = (i % 2 == 1)
        name = '#1#######%s~12~SYN1~%s~FILE_%d~1~%s~%d.ddl' % (v8, engine, 1000 + i, 'GENERIC' if generic else 'DATALOGGER', i)
        out.append((name, D.build(generic=generic, index=i)))
    for i in range(power_balance):
        name = '#1#######%s~12~SYN1~%s~FILE_%d~1~Power Balance~%d.ddl' % (v8, engine, 2000 + i, i)
        out.append((name, D.build(module='PowerBalance', seconds=8, hz=10, index=i)))
    for ext in ('cfg', 'val', 'xml', 'fbk_xml'):
        out.append(('#1#######%s~12~SYN1~%s~FILE_1000~1.%s' % (v8, engine, ext), (b'CM_ENGINE_SUB_TYPE,' + engine.encode() + b' \r\nCM_ENGINE_TYPE,SYN\r\n') if ext == 'cfg' else b'synthetic setup file\n'))
    return out

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args: sys.exit(__doc__)
    def opt(n, d=None):
        return sys.argv[sys.argv.index(n) + 1] if n in sys.argv else d
    fl = files(int(opt('--recordings', 2)), int(opt('--power-balance', 0)), '--no-log' not in sys.argv, opt('--vin', L.VIN),
               as_trs='--trs' in sys.argv, pbls=int(opt('--pbl', 0)), pbl_cyl=int(opt('--pbl-cyl', 6)), engine=opt('--engine', '3.5L'))
    if '--folder' in sys.argv:
        os.makedirs(args[0], exist_ok=True)
        for n, b in fl: open(os.path.join(args[0], n), 'wb').write(b)
    else:
        with zipfile.ZipFile(args[0], 'w', zipfile.ZIP_DEFLATED) as z:
            for n, b in fl: z.writestr(zipfile.ZipInfo(n, (2026, 3, 4, 10, 30, 0)), b, zipfile.ZIP_DEFLATED)
    print('wrote', args[0], len(fl), 'files')
