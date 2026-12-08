// Node tests for src/parser.js (the parser inside the HTML app).   node tests/parser.test.js
// Checks the JS parser gives exactly the same JSON as the expected files (made with the Python CLI).
const fs = require('fs'), path = require('path'), zlib = require('zlib'), assert = require('assert');
const P = require('../src/parser.js');
const HERE = __dirname, ROOT = path.join(HERE, '..');
let pass = 0, fail = 0, skip = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + String(e.message).slice(0, 400)); }
}
async function folder(dir, exp) {
  if (!fs.existsSync(dir) || !fs.existsSync(exp)) { skip++; console.log('skip ' + dir + ' (not on this computer)'); return; }
  for (const jn of fs.readdirSync(exp).sort()) {
    await check(path.basename(dir) + '/' + jn.slice(0, -5), async () => {
      const name = jn.slice(0, -5);
      const got = await P.extractBytes(name, new Uint8Array(fs.readFileSync(path.join(dir, name))));
      assert.deepStrictEqual(JSON.parse(JSON.stringify(got)), JSON.parse(fs.readFileSync(path.join(exp, jn), 'utf8')));
    });
  }
}
(async () => {
  await folder(path.join(HERE, 'fixtures'), path.join(HERE, 'fixtures', 'expected'));
  await folder(path.join(ROOT, 'samples'), path.join(HERE, 'expected'));
  await check('pure-JS inflate matches zlib', async () => {
    const src = Buffer.from(fs.readFileSync(path.join(HERE, 'fixtures', 'DEMO2_IDS Log_12292025.txt')));
    for (const lvl of [0, 1, 6, 9]) {
      const out = P.inflateRaw(new Uint8Array(zlib.deflateRawSync(src, { level: lvl })));
      assert.strictEqual(Buffer.from(out).compare(src), 0, 'level ' + lvl);
    }
  });
  await check('docx read without DecompressionStream', async () => {
    const saved = global.DecompressionStream; global.DecompressionStream = undefined;
    try {
      const f = path.join(HERE, 'fixtures', '4M2CU81G99K900001_IDS Log.docx');
      const r = await P.extractBytes(path.basename(f), new Uint8Array(fs.readFileSync(f)));
      assert.strictEqual(r.initial_scan.dtcs.length, 8);
      assert.deepStrictEqual(r.comparison['new'].map(x => x.dtc), ['P1000:00']);
    } finally { global.DecompressionStream = saved; }
  });
  const SAMP = path.join(ROOT, 'samples');
  const binSamples = fs.existsSync(SAMP) ? fs.readdirSync(SAMP).filter(n => /\.(pdf|docx)$/i.test(n) && fs.existsSync(path.join(HERE, 'expected', n + '.json'))) : [];
  if (binSamples.length) {
    await check('private PDF/docx samples without DecompressionStream', async () => {
      const saved = global.DecompressionStream; global.DecompressionStream = undefined;
      try {
        for (const n of binSamples) {
          const r = await P.extractBytes(n, new Uint8Array(fs.readFileSync(path.join(ROOT, 'samples', n))));
          assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), JSON.parse(fs.readFileSync(path.join(HERE, 'expected', n + '.json'), 'utf8')), n);
        }
      } finally { global.DecompressionStream = saved; }
    });
  }
  await check('VIN choice: same as Python apply_vin_choice', async () => {
    const f = path.join(HERE, 'fixtures', 'SYNTHETIC_mixed_VIN_IDS Log.txt');
    const r = P.parseLog(fs.readFileSync(f, 'utf8'), path.basename(f), 'txt');
    assert.deepStrictEqual(r.session.vin_conflicts, ['log_vins_differ']);
    P.applyVinChoice(r, '1ftrw14wx6fa00099', 'user', '2026-11-29T09:30:00');
    assert.strictEqual(r.session.vin, '1FTRW14WX6FA00099');
    assert.deepStrictEqual(r.session.vin_selection, { vin: '1FTRW14WX6FA00099', by: 'user', at: '2026-11-29T09:30:00' });
    assert.ok(r.flags.some(x => x.code === 'vin_chosen'));
    assert.ok(P.dtcRows(r).every(x => x.vin === '1FTRW14WX6FA00099'));
  });
  await check('scanModules: module list for the scan reports', async () => {
    const rd = f => P.parseLog(fs.readFileSync(path.join(HERE, 'fixtures', f), 'utf8'), f, 'txt');
    let m = P.scanModules(rd('4M2CU81G99K900001_IDS Log.txt'), 'initial');
    assert.deepStrictEqual(m.counts, { modules_scanned: 13, modules_with_dtcs: 4, total_dtcs: 8, unidentified_dtcs: 0 });
    assert.deepStrictEqual(m.modules.filter(x => x.dtcs.length).map(x => x.module + ':' + x.dtcs.length), ['ABS:1', 'GEM / SJB:3', 'HVAC:1', 'PCM:3']);
    assert.strictEqual(m.modules[1].module, 'ACM'); assert.strictEqual(m.modules[1].status, 'none');   // log (network test) order
    assert.deepStrictEqual(m.ids_fail, ['4X4', 'PAM']);
    m = P.scanModules(rd('1FDAF57Y89E900004_IDS Log_PCM Programmed.txt'), 'initial');
    assert.strictEqual(m.source, 'network_test');
    assert.strictEqual(m.unidentified.length, 21);
    assert.strictEqual(m.modules.find(x => x.module === 'ABS').status, 'none_identified');
    m = P.scanModules(rd('DEMO2_IDS Log_12292025.txt'), 'final');
    assert.strictEqual(m.counts.total_dtcs, 0); assert.ok(m.modules.every(x => x.status === 'none'));
    assert.strictEqual(P.scanModules(rd('DEMO4_Initial IDS Log.txt'), 'final'), null);
  });
  await check('CSV export: BOM, header, quoting', async () => {
    const f = path.join(HERE, 'fixtures', 'DEMO6_IDS Log.txt');
    const r = P.parseLog(fs.readFileSync(f, 'utf8'), 'DEMO6_IDS Log.txt', 'txt');
    const csv = P.toCsv(P.DTC_COLS, P.dtcRows(r));
    assert.ok(csv.startsWith('\ufeff' + P.DTC_COLS.join(',') + '\r\n'));
    assert.ok(csv.includes('Ignition key in circuit fault'));
    assert.strictEqual(P.summaryRow(r).initial_dtc_count, 12);
  });
  console.log(`\n${pass} passed, ${fail} failed, ${skip} skipped`);
  process.exit(fail ? 1 : 0);
})();
