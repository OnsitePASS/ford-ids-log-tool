#!/usr/bin/env python3
"""Write a SYNTHETIC IDS session for testing: a .zip (or a folder) holding a made-up IDS log, made-up recordings and the
kind of setup files IDS saves next to recordings. Nothing here comes from a real vehicle.

    python3 tools/make_synthetic_session.py out.zip --recordings 3            (log + 3 datalogger recordings)
    python3 tools/make_synthetic_session.py out.zip --recordings 0            (log only: "Recordings (0)")
    python3 tools/make_synthetic_session.py out.zip --recordings 2 --power-balance 1   (adds 1 Power Balance recording)
    python3 tools/make_synthetic_session.py outdir --folder --recordings 2    (same files in a folder)
Options: --no-log (recordings only), --vin <17 chars>
"""
import os, sys, zipfile
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import make_synthetic_ddl as D, make_synthetic_log as L

def files(recordings=2, power_balance=0, log=True, vin=L.VIN, day='3/4/2026'):
    v8 = vin[-8:]; out = []
    if log: out.append((vin + '_IDS Log.txt', L.build(vin=vin, day=day).encode('utf-8')))
    for i in range(recordings):
        generic = (i % 2 == 1)
        name = '#1#######%s~12~SYN1~3.5L~FILE_%d~1~%s~%d.ddl' % (v8, 1000 + i, 'GENERIC' if generic else 'DATALOGGER', i)
        out.append((name, D.build(generic=generic, index=i)))
    for i in range(power_balance):
        name = '#1#######%s~12~SYN1~3.5L~FILE_%d~1~Power Balance~%d.ddl' % (v8, 2000 + i, i)
        out.append((name, D.build(module='PowerBalance', seconds=8, hz=10, index=i)))
    for ext in ('cfg', 'val', 'xml', 'trs', 'fbk_xml'):
        out.append(('#1#######%s~12~SYN1~3.5L~FILE_1000~1.%s' % (v8, ext), b'synthetic setup file\n'))
    return out

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args: sys.exit(__doc__)
    def opt(n, d=None):
        return sys.argv[sys.argv.index(n) + 1] if n in sys.argv else d
    fl = files(int(opt('--recordings', 2)), int(opt('--power-balance', 0)), '--no-log' not in sys.argv, opt('--vin', L.VIN))
    if '--folder' in sys.argv:
        os.makedirs(args[0], exist_ok=True)
        for n, b in fl: open(os.path.join(args[0], n), 'wb').write(b)
    else:
        with zipfile.ZipFile(args[0], 'w', zipfile.ZIP_DEFLATED) as z:
            for n, b in fl: z.writestr(zipfile.ZipInfo(n, (2026, 3, 4, 10, 30, 0)), b, zipfile.ZIP_DEFLATED)
    print('wrote', args[0], len(fl), 'files')
