/* Recording types for the Recordings page.
   Every recording file that comes with an IDS session is looked at here: what kind is it, and what do we know about it?
   Each kind is one entry in TYPES (first match wins):
       { id, label, status, detect(rec) -> true/false, [describe(rec) -> extra info], [render(rec, el, ctx)] }
     status 'viewer'      the DTA's Ford IDS page can draw it (Datalogger recordings)
     status 'placeholder' no viewer yet: the page shows the label and the basic info instead of failing
   Power Balance .pbl files that powerbalance.js can read get status 'viewer' (see viewer.js: they are mounted in the Power Balance
   section of the Recordings page). Other files that look like Power Balance (a .ddl with that name, or a .pbl that cannot be read)
   stay placeholders. To add a new kind: add an entry here, give it detect(), and mount it from viewer.js flush().
   `rec` = { name, path, size, mtime, buf (ArrayBuffer), info } as made by session.js. */
(function () {
  'use strict';
  var PB_NAME = /power[\s._-]*bal|pwr[\s._-]*bal/i;
  var PB_MODULE = /power|balance|pwrbal/i;

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* Header of an IDS datalogger .ddl: module name, then recording index, trigger tick, pre/post ms, two more words, PID count.
     Same layout the DTA's reader uses. Never throws; ok=false when the bytes do not look like that. */
  function sniffDdl(buf) {
    var o = { ok: false };
    try {
      var u = new Uint8Array(buf), dv = new DataView(buf), n = u[0];
      if (!n || n > 40 || 1 + n + 28 > u.length) return o;
      var mod = '';
      for (var i = 1; i <= n; i++) { if (u[i] < 32 || u[i] > 126) return o; mod += String.fromCharCode(u[i]); }
      var p = 1 + n;
      o.module = mod; o.index = dv.getUint32(p, true); o.preMs = dv.getUint32(p + 8, true); o.postMs = dv.getUint32(p + 12, true); o.pidCount = dv.getUint32(p + 24, true);
      if (o.pidCount < 1 || o.pidCount > 4096) return o;
      var lim = Math.min(u.length - 4, p + 28 + 12000), mark = false;     // the sample series carry a fixed 0x8F8F8F8F marker
      for (var k = p + 28; k < lim; k++) if (u[k] === 0x8f && u[k + 1] === 0x8f && u[k + 2] === 0x8f && u[k + 3] === 0x8f) { mark = true; break; }
      o.ok = mark;
    } catch (e) { }
    return o;
  }

  /* Power Balance recording (.pbl): read by powerbalance.js (format described there). Never throws. */
  function sniffPbl(buf) {
    var m = window.IDSPowerBalance ? window.IDSPowerBalance.parse(buf) : { ok: false };
    if (!m.ok) return { ok: false };
    return { ok: true, model: m, samples: m.n, cylinders: m.cols.length, order: m.order, startMs: m.startMs, endMs: m.endMs, trigger: m.trig, rateHz: m.rateHz,
      rpm: Math.round(m.rpm.reduce(function (a, b) { return a + b; }, 0) / m.n) };
  }

  /* IDS names a file  #<n>#######<last 8 of VIN>~<n>~<calibration>~<engine>~FILE_<n>~<n>~<RECORDING NAME>~<index>.ddl  */
  function nameInfo(name) {
    var b = String(name || '').replace(/^.*[\\/]/, '').replace(/\.(ddl|pbl)$/i, ''), m = /^#?\d*#*([A-Z0-9]{8})~(\d+)~([^~]*)~([^~]*)~FILE_(\d+)~(\d+)~(.*)~(\d+)$/i.exec(b), o = { vin8: null, label: '' };
    if (m) { o.vin8 = m[1].toUpperCase(); o.calibration = m[3]; o.engine = m[4]; o.label = m[7].replace(/[_~]+/g, ' ').trim(); o.index = +m[8]; }
    else { o.label = b; var v = /^#?\d*#*([A-Z0-9]{8})~/i.exec(b); if (v) o.vin8 = v[1].toUpperCase(); }
    return o;
  }

  var TYPES = [
    { id: 'powerbalance', label: 'Power Balance recording', status: 'placeholder', note: 'Power Balance \u2014 viewer coming soon',
      detect: function (rec) { return /\.pbl$/i.test(rec.name) || (rec.pbl && rec.pbl.ok) || PB_NAME.test(rec.name) || (rec.sniff && rec.sniff.module && PB_MODULE.test(rec.sniff.module)); } },
    { id: 'datalogger', label: 'Datalogger recording', status: 'viewer',
      detect: function (rec) { return !!(rec.sniff && rec.sniff.ok); } },
    { id: 'unknown', label: 'Recording (type not recognised yet)', status: 'placeholder', note: 'This kind of recording has no viewer yet',
      detect: function () { return true; } }
  ];

  function classify(rec) {
    rec.sniff = /\.pbl$/i.test(rec.name) ? { ok: false } : sniffDdl(rec.buf);
    rec.pbl = /\.pbl$/i.test(rec.name) || !rec.sniff.ok ? sniffPbl(rec.buf) : { ok: false };
    rec.nameInfo = nameInfo(rec.name);
    for (var i = 0; i < TYPES.length; i++) if (TYPES[i].detect(rec)) { rec.type = TYPES[i].id; rec.typeLabel = TYPES[i].label; rec.status = TYPES[i].status; rec.note = TYPES[i].note || ''; break; }
    if (rec.type === 'powerbalance' && rec.pbl && rec.pbl.ok) { rec.status = 'viewer'; rec.note = ''; rec.pbModel = rec.pbl.model; rec.pbl.model = null; }
    if (rec.type === 'powerbalance' && /\.pbl$/i.test(rec.name) && !(rec.pbl && rec.pbl.ok)) rec.note = 'Power Balance \u2014 this file could not be read';
    var s = rec.sniff, info = [], b = rec.pbl;
    if (b && b.ok) {
      info.push(b.cylinders + ' cylinders (' + b.order.join(' ') + ')', b.samples + ' samples (about ' + (Math.round(b.rateHz * 10) / 10) + ' per second)',
        'trigger window ' + (Math.round(-b.startMs / 100) / 10) + ' s before / ' + (Math.round(b.endMs / 100) / 10) + ' s after', 'engine about ' + b.rpm + ' rpm');
    }
    if (s && s.module) info.push('module ' + s.module + (s.index != null ? ' #' + (s.index + 1) : ''));
    if (s && s.ok) info.push(s.pidCount + ' PIDs');
    if (s && s.ok && (s.preMs || s.postMs)) info.push('trigger window ' + Math.round(s.preMs / 1000) + ' s before / ' + Math.round(s.postMs / 1000) + ' s after');
    info.push(rec.size >= 1048576 ? (rec.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(rec.size / 1024)) + ' KB');
    if (rec.mtime) info.push('saved ' + new Date(rec.mtime).toLocaleString());
    rec.basic = info;
    return rec;
  }
  function byId(id) { for (var i = 0; i < TYPES.length; i++) if (TYPES[i].id === id) return TYPES[i]; return null; }

  window.IDSRecordings = { TYPES: TYPES, classify: classify, sniffDdl: sniffDdl, sniffPbl: sniffPbl, nameInfo: nameInfo, byId: byId, esc: esc };
})();
