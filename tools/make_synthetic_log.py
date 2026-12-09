#!/usr/bin/env python3
"""Write a SYNTHETIC Ford IDS log (made-up vehicle, made-up VIN, made-up numbers) for testing the Log Viewer + session routing.
Nothing here comes from a real vehicle or customer. It has a vehicle block, two DTC reads, a Relative Compression test and a
Power Balance test (both with logged data rows, in the layout IDS writes), plus a
Relative Compression re-run that IDS logs without a new Start line, so the tests table hook has something to show.

    python3 tools/make_synthetic_log.py out.txt [--vin 1FTSN1E4xKK900010]
"""
import sys
sys.path.insert(0, __import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)), '..'))
import ids_extract as X

def fix_vin(base):
    v = base[:8] + '0' + base[9:]
    tot = sum(X.VIN_VALUES[c] * w for c, w in zip(v, X.VIN_WEIGHTS)) % 11
    return v[:8] + ('X' if tot == 10 else str(tot)) + v[9:]

VIN = fix_vin('1FTSN1E4_KK900010')

def build(vin=VIN, cyl=6, day='3/4/2026'):
    veh = [' Vehicle:  F-150', ' Engine Type:  EcoBoost - Gas Turbocharged Direct Injection', ' Capacity:  3.5L', ' Transmission:  Automatic',
           ' Fuel Type:  Gasoline', ' Emission level:  50 State Emission', ' Model Year:  2019 (MY)', ' Odometer:  100000.0mi']
    L = ['________________', '', 'System :', 'Software version : IDS-132.04', 'Select Option', 'Hold (saves recordings).', 'Complete (deletes recordings).', 'Delete (deletes session).']
    L += veh[:-1] + [' Odometer:  100000.', ' (VIN):  ' + '#' * 9 + vin[-8:], '', '', 'Strategy : SYN1-', 'Filename : SYN1-14C204-AA', 'Module Part Number : SYN1-12A650-AA', '']
    L += veh + [' (VIN):  ' + vin]
    L += ['Self Test - Start - %s - 10:25:35 AM' % day, 'All (CMDTCs)', 'Pass - (ABS)',
          'P0303-FF- (PCM) - Cylinder 3 Misfire Detected - No Status Available for this (DTC)',
          'P0171-FF- (PCM) - System Too Lean (Bank 1) - No Status Available for this (DTC)', 'Fail - (DSM)', 'Select Option', 'EXIT']
    L += ['Relative Compression - Start - %s - 10:29:06 AM' % day, '(PCM) Part Number = SYN1-12A650-AA', '(PCM) Filename Used = SYN1-14C204-AA']
    for c in range(1, cyl + 1): L.append('CYL %d, Difference = %d %%' % (c, 0 if c != 3 else -9))
    L += ['Mean Cranking (RPM) = 259', 'Relative Compression - Exit - %s - 10:29:24 AM' % day] + veh + [' (VIN):  ' + vin]
    # Power Balance: the same layout IDS writes (Log Data, RPM, then one line per cylinder with 3+ spaces between columns)
    L += ['Power Balance - Start - %s - 10:31:26 AM' % day, '(PCM) Part Number = SYN1-12A650-AA', '(PCM) Filename Used = SYN1-14C204-AA', 'Log Data', 'RPM      652']
    for c, v in zip(range(1, cyl + 1), (3, -2, -11, 1, 2, 4, 0, 1)): L.append('Cylinder %d.   Value   %d' % (c, v))
    # IDS logs a re-run of Relative Compression without a new Start line (here while Power Balance is still open, as seen)
    L += ['', '10:33 AM, Wednesday, March 4, 2026', '(PCM) Part Number = SYN1-12A650-AA', '(PCM) Filename Used = SYN1-14C204-AA']
    for c in range(1, cyl + 1): L.append('CYL %d, Difference = %d %%' % (c, 0 if c != 3 else -8))
    L += ['Mean Cranking (RPM) = 262', '']
    L += ['Power Balance - Exit - %s - 10:34:43 AM' % day] + veh + [' (VIN):  ' + vin]
    L += ['All (CMDTCs)', 'Pass - (ABS)', 'P0303-FF- (PCM) - Cylinder 3 Misfire Detected - No Status Available for this (DTC)', 'Fail - (DSM)', 'Select Option', 'EXIT']
    L += ['Cleared (CMDTCs)', 'P0171-FF- (PCM) - System Too Lean (Bank 1) - No Status Available for this (DTC)']
    return '\n'.join(L) + '\n'

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args: sys.exit(__doc__)
    open(args[0], 'w', encoding='utf-8').write(build())   # (tools/make_synthetic_session.py --trs writes it as an IDS .trs)
    print('wrote', args[0], 'VIN', VIN)
