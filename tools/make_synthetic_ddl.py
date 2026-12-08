#!/usr/bin/env python3
"""Write a SYNTHETIC Ford IDS datalogger recording (.ddl) for testing the IDS Viewer.

Nothing here comes from a real vehicle: the values are made-up curves (a pretend 60 s drive).
The byte layout follows what the viewer's .ddl reader expects (module name, PID descriptors,
a value series and a status series per PID). Used by tests/viewer_test.py and tools/make_viewer_shots.py.

    python3 tools/make_synthetic_ddl.py out.ddl            (enhanced, 14 PIDs)
    python3 tools/make_synthetic_ddl.py out.ddl --generic  (generic OBD-II style, 8 PIDs)
    python3 tools/make_synthetic_ddl.py out.zip --zip      (the same recording inside a .zip, like an IDS session archive)
"""
import math, struct, sys, zipfile

FILL = 0x8F8F8F8F
# mnemonic, long name, conversion, unit category, unit name, function(t) -> engineering value, engineering -> raw
PIDS = [
    ('RPM',          'Engine RPM',                                   'CV_RPM_1_4_0',        'RPM',   'RPM',        lambda t: 780 + 2400 * max(0, math.sin(t / 9.0)) ** 2 + 40 * math.sin(t * 2.1), lambda e: e * 4),
    ('LOAD',         'Engine load',                                  'CV_PERCENT_100_255',  'PER',   'Percentage', lambda t: 22 + 55 * max(0, math.sin(t / 9.0 - .3)) ** 2,                         lambda e: e * 255 / 100),
    ('MAF',          'Mass Air Flow',                                'SBDS_CONV_392',       'FLOW',  'g/s',        lambda t: 3.2 + 62 * max(0, math.sin(t / 9.0 - .2)) ** 2,                        lambda e: e * 100),
    ('SHRTFT1',      'Short term fuel trim 1',                       'SBDS_CONV_69',        'PER',   'Percentage', lambda t: 4 * math.sin(t * .9) + 1.5 * math.sin(t * 3.1),                         lambda e: e * 128 / 100 + 128),
    ('SHRTFT2',      'Short term fuel trim 2',                       'SBDS_CONV_69',        'PER',   'Percentage', lambda t: 3.2 * math.sin(t * .8 + 1) + 1.2 * math.sin(t * 2.7),                   lambda e: e * 128 / 100 + 128),
    ('LONGFT1',      'Long term fuel trim 1',                        'SBDS_CONV_69',        'PER',   'Percentage', lambda t: 2.1 + .2 * math.sin(t / 7),                                              lambda e: e * 128 / 100 + 128),
    ('LONGFT2',      'Long term fuel trim 2',                        'SBDS_CONV_69',        'PER',   'Percentage', lambda t: -1.4 + .2 * math.sin(t / 6),                                             lambda e: e * 128 / 100 + 128),
    ('EQ_RAT11',     'Equivalence Ratio (Lambda) (Bank 1, Sensor 1)', 'CV_EQRATIO',         'RATIO', 'Ratio',      lambda t: 1.0 + .05 * math.sin(t * 2.4) + (.9 if (t % 31) > 28.5 else 0),         lambda e: e * 32768),
    ('ECT',          'Engine coolant temperature',                   'CV_TEMP',             'TEMP',  'Temperature', lambda t: 62 + 28 * (1 - math.exp(-t / 40)),                                      lambda e: e + 40),
    ('IAT',          'Intake air temperature',                       'CV_TEMP',             'TEMP',  'Temperature', lambda t: 24 + 6 * (1 - math.exp(-t / 70)),                                      lambda e: e + 40),
    ('VSS',          'Vehicle speed',                                'CV_SPD_1_1_0',        'SPD',   'Speed',      lambda t: max(0, 2 + 70 * max(0, math.sin(t / 9.0 - .6)) ** 2),                  lambda e: e),
    ('SPARKADV',     'Spark advance',                                'SBDS_CONV_446',       'ANGL',  'Angle',      lambda t: 12 + 18 * max(0, math.sin(t / 9.0)) ** 2,                              lambda e: e * 4),
    ('VCT_INT_ACT1', 'Intake cam position actual (bank 1)',          'SBDS_CONV_383',       'ANGL',  'Angle',      lambda t: 2 + 24 * max(0, math.sin(t / 9.0 - .1)) ** 2,                          lambda e: e * 16),
    ('FUELSYS1',     'Fuel system status (bank 1)',                  'CV_INT_1_FUELSTAT',   'FAULT', 'State',      lambda t: 2 if t > 8 else 1,                                                    lambda e: e),
]
GENERIC = ['RPM', 'LOAD', 'MAF', 'SHRTFT1', 'LONGFT1', 'ECT', 'VSS', 'EQ_RAT11']


def s8(s):
    b = s.encode('latin-1')
    return bytes([len(b)]) + b


def descriptor():
    d = bytearray(428)
    struct.pack_into('<i', d, 28, 2)       # byte size
    struct.pack_into('<i', d, 36, 0)       # unsigned
    return bytes(d)


def series(ticks, vals, buf_ms):
    n = len(ticks)
    h = struct.pack('<IIIiiIIIIIII', 1, buf_ms, 0, -1, -1, n, 0, n + 100, n + 100, FILL, 1, n)
    body = b''.join(struct.pack('<IIi', t, v & 0xFFFFFFFF, -1 if v < 0 else 0) for t, v in zip(ticks, vals))
    return h + body + struct.pack('<IIIi', 0, 0, 0, 0)


def build(generic=False, seconds=60, hz=20, module=None, index=0):
    names = GENERIC if generic else [p[0] for p in PIDS]
    chosen = [p for p in PIDS if p[0] in names]
    trigger = 5_000_000                       # arbitrary tick base (ms)
    pre, post = 12000, 108000
    out = bytearray()
    out += s8(module or ('OBD2' if generic else 'Engine'))
    out += struct.pack('<IIIIiI', index, trigger, pre, post, -1, 5 if generic else 4)
    out += struct.pack('<I', len(chosen))
    for k, (mn, longname, conv, cat, uname, fn, raw) in enumerate(chosen):
        poll = 0.1 if generic else 1.0 / hz
        n = int(seconds / poll) if not generic else int(seconds / poll)
        ticks, vals = [], []
        for i in range(n):
            t = i * poll
            tick = trigger - pre + int(round(t * 1000 / 15.625) * 15.625) + k  # IDS tick resolution ~15.6 ms
            ticks.append(tick); vals.append(int(round(raw(fn(t)))))
        out += s8(longname)
        out += descriptor()
        strs = [longname + ' help', 'SYNTH', mn + '_SYN', '', conv, uname, cat, 'SYNTH', longname, mn]
        out += struct.pack('<I', len(strs))
        for s in strs: out += s8(s)
        out += struct.pack('<I', 0)           # no flag table
        out += bytes(264)                      # tail block
        out += s8('%6.2f')
        out += series(ticks, vals, 120000)
        out += series(ticks, [0] * n, 120000)  # status series
    return bytes(out)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args: sys.exit(__doc__)
    data = build(generic='--generic' in sys.argv)
    if '--zip' in sys.argv:
        with zipfile.ZipFile(args[0], 'w', zipfile.ZIP_DEFLATED) as z:
            z.writestr('#1#######SYNTH~1~TEST~0.0L~FILE_1~1~Synthetic drive~0.ddl', data)
    else:
        open(args[0], 'wb').write(data)
    print('wrote', args[0], len(data), 'bytes')
