/* Power Balance recordings (.pbl): reader, playback, summary maths, and the viewer drawn on the Recordings page.

   FILE FORMAT (read from real IDS files, Dec 2026; all little-endian int32):
       N  cylinders  firstMs  lastMs  triggerIndex                       header (5 ints)
       13 times:  N x (value, timeMs)   then, for every block but the last, one int32 = the CYLINDER NUMBER of that block (-1 = unused slot)
   The last block is engine RPM (its times are not used). Block 0's times are the time axis (ms, 0 = the trigger).
   So the file DOES say which cylinder each channel is: the number stored after each block. The order of those numbers is the
   order IDS lists the cylinders in (called "IDS cylinder order" here, not claimed to be a firing order).
   The header holds no unit, so the axis is labelled "Balance (IDS units)".
   Works for any cylinder count that fits the 12 slots (4, 6, 8, 10 ...): unused slots are -1. */
(function () {
  'use strict';

  /* ---------- reader ---------- */
  function parse(buf) {
    var fail = function (why) { return { ok: false, why: why }; };
    try {
      var len = buf.byteLength, dv = new DataView(buf);
      if (len < 28 || len % 4) return fail('size');
      var n = dv.getInt32(0, true), cyl = dv.getInt32(4, true), t0 = dv.getInt32(8, true), t1 = dv.getInt32(12, true), trig = dv.getInt32(16, true);
      if (n < 2 || n > 200000 || cyl < 1 || cyl > 16 || trig < 0 || trig >= n || t1 <= t0) return fail('header');
      var S = (len - 20 + 4) / (8 * n + 4);
      if (S !== Math.floor(S) || S < 2) return fail('blocks');
      var pos = 20, blocks = [], ids = [], s, k;
      for (s = 0; s < S; s++) {
        var v = new Int32Array(n), t = new Int32Array(n);
        for (k = 0; k < n; k++) { v[k] = dv.getInt32(pos + 8 * k, true); t[k] = dv.getInt32(pos + 8 * k + 4, true); }
        pos += 8 * n; blocks.push({ v: v, t: t });
        if (s < S - 1) { ids.push(dv.getInt32(pos, true)); pos += 4; }
      }
      var time = blocks[0].t, ok = time[0] === t0 && time[n - 1] === t1;
      for (k = 1; ok && k < n; k++) if (time[k] <= time[k - 1]) ok = false;
      if (!ok) { time = new Int32Array(n); for (k = 0; k < n; k++) time[k] = Math.round(t0 + (t1 - t0) * k / (n - 1)); }
      var cols = [], seen = {}, warn = [];
      ids.forEach(function (id, j) { if (id > 0 && id < 100 && !seen[id]) { seen[id] = 1; cols.push({ cyl: id, v: blocks[j].v }); } else if (id > 0) warn.push('cylinder ' + id + ' listed twice'); });
      if (!cols.length) return fail('no cylinders');
      if (cols.length !== cyl) warn.push('the header says ' + cyl + ' cylinders, the channels name ' + cols.length);
      return { ok: true, n: n, cylCount: cyl, slots: S, t: time, trig: trig, cols: cols, rpm: blocks[S - 1].v, unit: null, warn: warn, order: cols.map(function (c) { return c.cyl; }),
        rateHz: (n - 1) * 1000 / (t1 - t0), startMs: t0, endMs: t1 };
    } catch (e) { return fail(String(e && e.message || e)); }
  }

  /* ---------- time -> sample ---------- */
  function indexAtTime(t, ms) {            // the last sample at or before ms (0 before the start)
    var lo = 0, hi = t.length - 1;
    if (ms <= t[0]) return 0; if (ms >= t[hi]) return hi;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (t[mid] <= ms) lo = mid; else hi = mid - 1; }
    return lo;
  }

  /* ---------- playback: real time from the stored timestamps ---------- */
  function Player(t) { this.t = t; this.n = t.length; this.i = 0; this.ms = t[0]; this.speed = 1; this.playing = false; }
  Player.prototype.seek = function (i) { i = Math.max(0, Math.min(this.n - 1, Math.round(i))); this.i = i; this.ms = this.t[i]; };
  Player.prototype.play = function () { if (this.i >= this.n - 1) this.seek(0); this.playing = true; };
  Player.prototype.pause = function () { this.playing = false; };
  Player.prototype.step = function (d) { this.playing = false; this.seek(this.i + d); };
  /* advance(realMs): moves the clock by realMs x speed; returns true when the current sample changed */
  Player.prototype.advance = function (dt) {
    if (!this.playing) return false;
    var end = this.t[this.n - 1], was = this.i;
    this.ms = Math.min(end, this.ms + dt * this.speed);
    this.i = indexAtTime(this.t, this.ms);
    if (this.ms >= end) { this.i = this.n - 1; this.playing = false; }
    return this.i !== was;
  };

  /* ---------- summary over a range of samples (i0..i1 inclusive) ---------- */
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  function summary(model, i0, i1) {
    i0 = Math.max(0, Math.min(model.n - 1, i0)); i1 = Math.max(i0, Math.min(model.n - 1, i1));
    var rows = model.cols.map(function (c) {
      var mn = Infinity, mx = -Infinity, sum = 0, k;
      for (k = i0; k <= i1; k++) { var x = c.v[k]; sum += x; if (x < mn) mn = x; if (x > mx) mx = x; }
      return { cyl: c.cyl, avg: sum / (i1 - i0 + 1), min: mn, max: mx, spread: mx - mn, n: i1 - i0 + 1, dev: 0, flag: '' };
    });
    if (rows.length >= 3) {
      var med = median(rows.map(function (r) { return r.avg; })), far = 0;
      rows.forEach(function (r) { r.dev = r.avg - med; far = Math.max(far, Math.abs(r.dev)); });
      if (far >= 1) rows.forEach(function (r) { if (Math.abs(r.dev) >= 0.8 * far) r.flag = r.dev < 0 ? 'lowest contribution' : 'highest contribution'; });
    }
    return { i0: i0, i1: i1, rows: rows };
  }

  /* ---------- column order ----------
     The .pbl names the cylinder of every channel, in the order IDS wrote them: the "IDS order" (the default here). The file does
     NOT say it is a firing order. ENGINES is a small built-in table of firing orders (a reference, e.g. from ALLDATA) keyed by
     the engine size IDS saves in the session's .cfg ("5.0L"). An engine that is not in it: the viewer lets the user type a firing
     order and remembers it in localStorage for that engine. */
  var ENGINES = {
    '5.0L': { label: '5.0L V8 (Coyote)', cyl: 8, firing: [1, 3, 7, 2, 6, 5, 4, 8] }
  };
  function normEngine(s) { var m = /(\d+\.\d)\s*L/i.exec(String(s || '')); return m ? m[1] + 'L' : String(s || '').trim(); }
  function parseOrder(text, cylNums) {        // "1-3-7-2-6-5-4-8" -> [..] when it names exactly the cylinders in the file, else null
    var a = String(text || '').split(/[^0-9]+/).filter(Boolean).map(Number);
    if (a.length !== cylNums.length) return null;
    var want = cylNums.slice().sort(function (x, y) { return x - y; }), got = a.slice().sort(function (x, y) { return x - y; });
    for (var i = 0; i < want.length; i++) if (want[i] !== got[i]) return null;
    return a;
  }
  function storeKey(engine) { return 'idsFiringOrder:' + engine; }
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  /* orderFor(model, mode, engine) -> { order: [cyl...], label, known, same }   mode: 'ids' | 'firing' */
  function orderFor(model, mode, engine) {
    var ids = model.cols.map(function (c) { return c.cyl; }), E = ENGINES[engine], saved = engine ? parseOrder(lsGet(storeKey(engine)), ids) : null, o, src;
    var same = function (a) { return a.join('-') === ids.join('-'); };
    if (mode === 'firing') {
      if (saved) { o = saved; src = 'typed by you for ' + engine; }
      else if (E && (o = parseOrder(E.firing.join('-'), ids))) src = 'built-in table, ' + engine;
      if (o) return { order: o, known: true, same: same(o), label: 'Firing order ' + o.join('-') + ' (' + src + ')' + (same(o) ? ' \u2014 same as the IDS order stored in this file' : '') };
      return { order: ids, known: false, same: false, label: 'Firing order not set for ' + (engine || 'this engine') + ' \u2014 showing the IDS order ' + ids.join('-') };
    }
    var f = saved || (E && parseOrder(E.firing.join('-'), ids));
    return { order: ids, known: true, same: !!(f && same(f)), label: 'IDS order ' + ids.join('-') + ' (as stored in the .pbl)' + (f && same(f) ? ' \u2014 same as the firing order for ' + engine : '') };
  }

  /* ---------- the viewer ---------- */
  var CSS = [
    '#idsPbWrap .pbtabs{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 8px}',
    '#idsPbWrap .pbtab{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line,#dde1e7);border-radius:14px;padding:2px 4px 2px 10px;background:var(--panel,#fff);cursor:pointer;font-size:12.5px}',
    '#idsPbWrap .pbtab.on{background:#e6efff;border-color:#2f6fed;font-weight:600}',
    '#idsPbWrap .pbtab button{border:0;background:transparent;cursor:pointer;font-size:14px;line-height:1;padding:0 4px;color:inherit}',
    '#idsPbWrap .pbv{display:none}#idsPbWrap .pbv.on{display:block}',
    '#idsPbWrap .pbctl{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin:6px 0}',
    '#idsPbWrap .pbctl button,#idsPbWrap .pbctl select,#idsPbWrap .pbctl input[type=number]{font:inherit;font-size:12.5px;padding:3px 8px}',
    '#idsPbWrap .pbctl label{font-size:12.5px;display:inline-flex;align-items:center;gap:4px}',
    '#idsPbWrap .pbplay{min-width:74px;font-weight:600}',
    '#idsPbWrap .pbscrub{position:relative;margin:2px 0 6px;padding-bottom:16px}',
    '#idsPbWrap .pbscrub input[type=range]{width:100%;margin:0}',
    '#idsPbWrap .pbtrig{position:absolute;top:18px;font-size:11px;color:#b42318;transform:translateX(-50%);white-space:nowrap}',
    '#idsPbWrap .pbtrig:before{content:"";position:absolute;left:50%;top:-6px;height:6px;border-left:2px solid #b42318}',
    '#idsPbWrap canvas{display:block;width:100%;background:#fff;border:1px solid var(--line,#dde1e7);border-radius:6px}',
    '#idsPbWrap .pbrpm{display:flex;align-items:center;gap:10px;margin:8px 0}',
    '#idsPbWrap .pbrpm b{min-width:34px}',
    '#idsPbWrap .pbrpmv{min-width:64px;text-align:right;border:1px solid var(--line,#c9ced6);border-radius:4px;padding:2px 8px;background:#fff;font-variant-numeric:tabular-nums}',
    '#idsPbWrap .pbgauge{position:relative;flex:1;height:14px;border:1px solid var(--line,#c9ced6);border-radius:3px;background:#f3f5f8;margin-bottom:14px}',
    '#idsPbWrap .pbgauge i{position:absolute;left:0;top:0;bottom:0;background:#2f6fed;border-radius:2px 0 0 2px}',
    '#idsPbWrap .pbgauge span{position:absolute;top:15px;font-size:11px;color:var(--mut,#6b7a8a);transform:translateX(-50%)}',
    '#idsPbWrap .pbsum{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start;margin-top:8px}',
    '#idsPbWrap .pbsum canvas{width:340px;max-width:100%}',
    '#idsPbWrap .pbsum table{border-collapse:collapse;font-size:12.5px}',
    '#idsPbWrap .pbsum th,#idsPbWrap .pbsum td{padding:2px 9px;border-bottom:1px solid var(--line,#eef0f3);text-align:right}',
    '#idsPbWrap .pbsum th:first-child,#idsPbWrap .pbsum td:first-child,#idsPbWrap .pbsum th:last-child,#idsPbWrap .pbsum td:last-child{text-align:left}',
    '#idsPbWrap tr.flag td{background:#fff4d6}',
    '#idsPbWrap .pbnote{font-size:12px;color:var(--mut,#6b7a8a);margin:4px 0}',
    '#idsPbWrap .pbfo{display:inline-flex;gap:4px;align-items:center}#idsPbWrap .pbfo[hidden]{display:none}#idsPbWrap .pbfo input{font:inherit;font-size:12.5px;padding:2px 6px;width:130px}',
    '#idsPbWrap .pbordlabel{font-weight:600;color:#1d4ed8}'
  ].join('\n');

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var f1 = function (x) { return (Math.round(x * 10) / 10).toFixed(1).replace('-', '\u2212'); };
  var sg = function (x) { return x > 0 ? '+' + x : String(x).replace('-', '\u2212'); };
  function niceStep(span) { var s = [1, 2, 5, 10, 20, 50, 100], i; for (i = 0; i < s.length; i++) if (span / s[i] <= 8) return s[i]; return 200; }
  var IDS_Y = { lo: -60, hi: 40, ticks: [40, 20, 0, -20, -40, -60] };

  /* mountViewer(rec, model, doc, win, opts) -> { el, show(on), destroy(), api } ; opts.id is a unique tag */
  function mountViewer(model, doc, win, opts) {
    opts = opts || {};
    var el = doc.createElement('div'); el.className = 'pbv';
    el.innerHTML =
      '<div class="pbctl"><button class="pbback" title="Back one sample">\u25C0\u258F</button><button class="pbplay" title="Play / Pause">\u25B6 Play</button><button class="pbfwd" title="Forward one sample">\u2595\u25B6</button>' +
      '<label>Speed <select class="pbspeed"><option value="0.5">0.5\u00D7</option><option value="1" selected>1\u00D7</option><option value="2">2\u00D7</option><option value="4">4\u00D7</option></select></label>' +
      '<span class="pbtime"></span></div>' +
      '<div class="pbscrub"><input type="range" class="pbslider" min="0" max="' + (model.n - 1) + '" step="1" value="0" aria-label="Position in the recording"><span class="pbtrig" title="Trigger (time 0)">trigger</span></div>' +
      '<canvas class="pbgraph" height="330"></canvas>' +
      '<div class="pbctl"><label>Older samples shown <input type="number" class="pbn" min="0" max="9999" value="30" style="width:64px"></label><label><input type="checkbox" class="pball"> all</label>' +
      '<label>Vertical range <select class="pbyr"><option value="ids">IDS (\u221260 to +40)</option><option value="auto">Auto-zoom</option></select></label>' +
      '<label>Column order <select class="pbord"><option value="ids">IDS order</option><option value="firing">Firing order</option></select></label>' +
      '<span class="pbfo" hidden><label>firing order <input class="pbfoin" placeholder="e.g. 1-3-7-2-6-5-4-8"></label><button class="pbfosave">Save</button></span></div>' +
      '<div class="pbnote">Showing: <span class="pbordlabel"></span></div>' +
      '<div class="pbrpm"><b>RPM</b><span class="pbrpmv">\u2013</span><div class="pbgauge"><i></i><span style="left:0%">0</span><span style="left:33.33%">2000</span><span style="left:66.66%">4000</span><span style="left:100%">6000</span></div></div>' +
      '<div class="pbctl"><b>Summary</b><label>Range <select class="pbrange"><option value="all">Whole recording</option><option value="pre">Before trigger</option><option value="post">From trigger on</option><option value="shown">Samples shown now</option><option value="custom">Custom (seconds)</option></select></label>' +
      '<span class="pbcust" hidden><label>from <input type="number" class="pbt0" step="0.1" style="width:72px"></label><label>to <input type="number" class="pbt1" step="0.1" style="width:72px"></label></span><span class="pbrangeinfo pbnote"></span></div>' +
      '<div class="pbsum"><canvas class="pbbars" height="170"></canvas><div class="pbtable"></div></div>' +
      '<div class="pbnote pbwarn"></div>';
    var q = function (s) { return el.querySelector(s); };
    var P = new Player(model.t), raf = 0, last = 0, destroyed = false, visible = false;
    var tSec = function (i) { return model.t[i] / 1000; };
    var trigFrac = model.n > 1 ? model.trig / (model.n - 1) : 0;
    q('.pbtrig').style.left = 'calc(7px + (100% - 14px) * ' + trigFrac + ')';
    q('.pbt0').value = (model.t[0] / 1000).toFixed(1); q('.pbt1').value = (model.t[model.n - 1] / 1000).toFixed(1);
    var warn = model.warn.slice(); warn.push('The file holds no unit for these values, so the axis says "Balance (IDS units)".');
    q('.pbwarn').textContent = warn.join(' \u00B7 ');

    var engine = normEngine(opts.engine || '');
    function curOrder() { return orderFor(model, q('.pbord').value, engine); }
    function cols() { var o = curOrder().order; return o.map(function (n) { return model.cols.filter(function (c) { return c.cyl === n; })[0]; }); }
    function orderUi() {
      var mode = q('.pbord').value, oi = curOrder(), fo = q('.pbfo'); q('.pbordlabel').textContent = oi.label;
      fo.hidden = mode !== 'firing';
      if (mode === 'firing') { q('.pbfoin').value = oi.known ? oi.order.join('-') : q('.pbfoin').value; q('.pbfoin').title = 'Saved for ' + (engine || 'this engine') + ' in this browser'; }
    }
    function persist() { return q('.pball').checked ? model.n : Math.max(0, Math.min(9999, parseInt(q('.pbn').value, 10) || 0)); }
    function yRange(cs, a, b) {
      if (q('.pbyr').value === 'ids') return IDS_Y;
      var lo = 0, hi = 0, i, j;
      for (j = 0; j < cs.length; j++) for (i = a; i <= b; i++) { var x = cs[j].v[i]; if (x < lo) lo = x; if (x > hi) hi = x; }
      lo = Math.min(lo, -5); hi = Math.max(hi, 5); var st = niceStep(hi - lo), l = Math.floor((lo - 1) / st) * st, h = Math.ceil((hi + 1) / st) * st, ticks = [];
      for (var v = h; v >= l; v -= st) ticks.push(v);
      return { lo: l, hi: h, ticks: ticks };
    }
    function setup(cv, h) { var dpr = win.devicePixelRatio || 1, w = cv.clientWidth; if (!w) return null; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return { g: g, w: w, h: h }; }

    function drawGraph() {
      var cv = q('.pbgraph'), s = setup(cv, 330); if (!s) return; var g = s.g, cs = cols(), cur = P.i, N = persist(), a = Math.max(0, cur - N);
      var yr = yRange(cs, a, cur), L = 54, R = 12, T = 30, B = 10, pw = s.w - L - R, ph = s.h - T - B, nc = cs.length;
      var X = function (j) { return L + (j + 0.5) * pw / nc; }, Y = function (v) { return T + (yr.hi - v) / (yr.hi - yr.lo) * ph; };
      g.font = '12px sans-serif'; g.textBaseline = 'middle';
      yr.ticks.forEach(function (v) { g.strokeStyle = '#e6e9ee'; g.lineWidth = 1; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(s.w - R, Y(v)); g.stroke(); g.fillStyle = '#5b6573'; g.textAlign = 'right'; g.fillText(sg(v), L - 6, Y(v)); });
      g.save(); g.translate(12, T + ph / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillStyle = '#5b6573'; g.fillText('Balance (IDS units)', 0, 0); g.restore();
      cs.forEach(function (c, j) { g.strokeStyle = '#46b86a'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(j), T); g.lineTo(X(j), T + ph); g.stroke(); g.fillStyle = '#1d2330'; g.textAlign = 'center'; g.font = 'bold 13px sans-serif'; g.fillText(String(c.cyl), X(j), T - 14); });
      if (0 >= yr.lo && 0 <= yr.hi) { g.strokeStyle = '#8fd9a8'; g.lineWidth = 2; g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(s.w - R, Y(0)); g.stroke(); }
      var line = function (i, color, w) { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); cs.forEach(function (c, j) { var x = X(j), y = Y(c.v[i]); if (j) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); };
      g.lineJoin = 'round';
      for (var i = a; i < cur; i++) line(i, 'rgba(120,128,140,' + (0.12 + 0.5 * (i - a + 1) / Math.max(1, cur - a)).toFixed(3) + ')', 1);
      line(cur, '#1f5fe0', 3);
      g.fillStyle = '#1f5fe0'; cs.forEach(function (c, j) { g.beginPath(); g.arc(X(j), Y(c.v[cur]), 3.5, 0, 6.2832); g.fill(); });
    }
    function drawRpm() {
      var v = model.rpm ? model.rpm[P.i] : null, box = q('.pbrpmv'), bar = q('.pbgauge i');
      box.textContent = v == null ? '\u2013' : String(v); bar.style.width = v == null ? '0%' : Math.max(0, Math.min(100, v / 60)) + '%';
    }
    function range() {
      var m = q('.pbrange').value, last = model.n - 1, a = 0, b = last;
      if (m === 'pre') { a = 0; b = Math.max(0, model.trig - 1); } else if (m === 'post') { a = model.trig; } else if (m === 'shown') { a = Math.max(0, P.i - persist()); b = P.i; }
      else if (m === 'custom') { var x = parseFloat(q('.pbt0').value), y = parseFloat(q('.pbt1').value); if (isFinite(x) && isFinite(y)) { a = indexAtTime(model.t, Math.min(x, y) * 1000); b = indexAtTime(model.t, Math.max(x, y) * 1000); } }
      return [a, b];
    }
    var lastRange = '';
    function drawSummary(force) {
      var r = range(), key = r.join(',') + '|' + q('.pbord').value; if (!force && key === lastRange) return; lastRange = key;
      var sm = summary(model, r[0], r[1]), order = cols().map(function (c) { return c.cyl; });
      sm.rows.sort(function (x, y) { return order.indexOf(x.cyl) - order.indexOf(y.cyl); });
      q('.pbrangeinfo').textContent = sm.rows[0].n + ' samples, ' + (tSec(sm.i0)).toFixed(2) + ' s to ' + (tSec(sm.i1)).toFixed(2) + ' s';
      q('.pbtable').innerHTML = '<table><thead><tr><th>Cyl</th><th>Average</th><th>Min</th><th>Max</th><th>Spread</th><th>Note</th></tr></thead><tbody>' +
        sm.rows.map(function (x) { return '<tr' + (x.flag ? ' class="flag"' : '') + '><td>' + x.cyl + '</td><td>' + f1(x.avg) + '</td><td>' + x.min + '</td><td>' + x.max + '</td><td>' + x.spread + '</td><td>' + esc(x.flag) + '</td></tr>'; }).join('') +
        '</tbody></table><div class="pbnote">Marked: furthest from the middle of the other averages. This only compares the cylinders with each other; it is not a diagnosis.</div>';
      var cv = q('.pbbars'), s = setup(cv, 170); if (!s) return; var g = s.g, nc = sm.rows.length, L = 34, B = 22, T = 8, ph = s.h - B - T, pw = s.w - L - 6, lo = 0, hi = 0;
      sm.rows.forEach(function (x) { lo = Math.min(lo, x.min); hi = Math.max(hi, x.max); }); lo = Math.min(lo, -5); hi = Math.max(hi, 5);
      var Y = function (v) { return T + (hi - v) / (hi - lo) * ph; }, bw = Math.min(30, pw / nc * 0.6);
      g.font = '11px sans-serif'; g.textBaseline = 'middle'; g.fillStyle = '#5b6573'; g.textAlign = 'right'; [hi, 0, lo].forEach(function (v) { g.fillText(sg(Math.round(v)), L - 4, Y(v)); });
      g.strokeStyle = '#8fd9a8'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(s.w - 6, Y(0)); g.stroke();
      sm.rows.forEach(function (x, j) {
        var cx = L + (j + 0.5) * pw / nc; g.fillStyle = x.flag ? '#e0a100' : '#6d8fd8'; g.fillRect(cx - bw / 2, Math.min(Y(0), Y(x.avg)), bw, Math.abs(Y(x.avg) - Y(0)));
        g.strokeStyle = '#1d2330'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, Y(x.max)); g.lineTo(cx, Y(x.min)); g.moveTo(cx - 4, Y(x.max)); g.lineTo(cx + 4, Y(x.max)); g.moveTo(cx - 4, Y(x.min)); g.lineTo(cx + 4, Y(x.min)); g.stroke();
        g.fillStyle = '#1d2330'; g.textAlign = 'center'; g.fillText(String(x.cyl), cx, s.h - 10);
      });
    }
    function label() {
      var i = P.i, tt = tSec(i); q('.pbtime').textContent = 't = ' + (tt >= 0 ? '+' : '\u2212') + Math.abs(tt).toFixed(2) + ' s \u00B7 sample ' + (i + 1) + ' of ' + model.n + (i === model.trig ? ' \u00B7 trigger' : '');
      q('.pbslider').value = String(i); q('.pbplay').textContent = P.playing ? '\u275A\u275A Pause' : '\u25B6 Play';
    }
    function draw() { if (destroyed || !visible) return; label(); drawGraph(); drawRpm(); drawSummary(q('.pbrange').value === 'shown'); }
    function loop(now) {
      raf = 0; if (destroyed || !P.playing) return;
      var dt = last ? Math.min(250, now - last) : 0; last = now;
      if (P.advance(dt)) draw(); else if (!P.playing) draw();
      if (P.playing) raf = win.requestAnimationFrame(loop); else label();
    }
    function play() { P.play(); last = 0; label(); if (!raf) raf = win.requestAnimationFrame(loop); }
    function pause() { P.pause(); if (raf) { win.cancelAnimationFrame(raf); raf = 0; } label(); }

    q('.pbplay').onclick = function () { if (P.playing) pause(); else play(); draw(); };
    q('.pbback').onclick = function () { pause(); P.step(-1); draw(); };
    q('.pbfwd').onclick = function () { pause(); P.step(1); draw(); };
    q('.pbspeed').onchange = function () { P.speed = parseFloat(q('.pbspeed').value) || 1; };
    q('.pbslider').oninput = function () { P.seek(parseInt(q('.pbslider').value, 10) || 0); last = 0; draw(); };
    ['.pbn', '.pball', '.pbyr'].forEach(function (s) { q(s).onchange = q(s).oninput = function () { draw(); drawSummary(true); }; });
    q('.pbord').onchange = function () { orderUi(); draw(); drawSummary(true); if (opts.onOrder) opts.onOrder(q('.pbord').value); };
    q('.pbfosave').onclick = function () {
      var o = parseOrder(q('.pbfoin').value, model.cols.map(function (c) { return c.cyl; }));
      if (!o) { q('.pbordlabel').textContent = 'That is not a firing order for these cylinders (' + model.cols.map(function (c) { return c.cyl; }).sort(function (a, b) { return a - b; }).join(' ') + ') \u2014 type each one once, e.g. ' + model.cols.map(function (c) { return c.cyl; }).join('-'); return; }
      if (engine) lsSet(storeKey(engine), o.join('-'));
      orderUi(); draw(); drawSummary(true);
    };
    q('.pbrange').onchange = function () { q('.pbcust').hidden = q('.pbrange').value !== 'custom'; drawSummary(true); };
    ['.pbt0', '.pbt1'].forEach(function (s) { q(s).oninput = function () { drawSummary(true); }; });
    var onResize = function () { if (visible) { lastRange = ''; draw(); } };
    win.addEventListener('resize', onResize);
    P.seek(0); orderUi();

    var api = { model: model, player: P, play: play, pause: pause, draw: draw, summary: function (a, b) { return summary(model, a, b); }, columns: function () { return cols().map(function (c) { return c.cyl; }); }, order: curOrder, setOrder: function (m) { q('.pbord').value = m; q('.pbord').onchange(); }, engine: engine,
      persistCount: function () { var cur = P.i; return cur - Math.max(0, cur - persist()); }, yRange: function () { return yRange(cols(), Math.max(0, P.i - persist()), P.i); }, setPersist: function (n) { q('.pbn').value = n; q('.pball').checked = false; draw(); } };
    return { el: el, api: api, show: function (on) { visible = on; el.classList.toggle('on', on); if (on) { lastRange = ''; win.requestAnimationFrame(draw); draw(); } else pause(); },
      destroy: function () { destroyed = true; pause(); win.removeEventListener('resize', onResize); if (el.parentNode) el.parentNode.removeChild(el); } };
  }

  /* ---------- the "Power Balance" section on the Recordings page: one tab per .pbl ---------- */
  function createSection(doc, win, hooks) {
    var wrap = doc.createElement('div'); wrap.id = 'idsPbWrap'; wrap.className = 'card'; wrap.hidden = true;
    wrap.innerHTML = '<h2>Power Balance <span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0"></span></h2><div class="pbtabs"></div><div class="pbbody"></div>';
    var tabs = wrap.querySelector('.pbtabs'), body = wrap.querySelector('.pbbody'), items = [], activeId = null;
    function refresh() {
      wrap.hidden = !items.length; wrap.querySelector('.hint').textContent = items.length + ' recording' + (items.length === 1 ? '' : 's');
      tabs.innerHTML = '';
      items.forEach(function (it) {
        var b = doc.createElement('span'); b.className = 'pbtab' + (it.id === activeId ? ' on' : ''); b.setAttribute('data-pb', it.id);
        b.innerHTML = '<span class="pbname">' + esc(it.title) + '</span><button title="Close this recording" aria-label="Close">\u00D7</button>';
        b.querySelector('.pbname').onclick = function () { activate(it.id); };
        b.querySelector('button').onclick = function (ev) { ev.stopPropagation(); remove(it.id); if (hooks && hooks.onClose) hooks.onClose(it.id); };
        tabs.appendChild(b);
      });
      items.forEach(function (it) { it.v.show(it.id === activeId); });
    }
    function activate(id) { activeId = id; refresh(); }
    function add(id, title, model, o) {
      var v = mountViewer(model, doc, win, { id: id, engine: o && o.engine }); body.appendChild(v.el); items.push({ id: id, title: title, v: v, model: model });
      if (activeId == null) activeId = id; refresh(); return v.api;
    }
    function remove(id) {
      var k = items.findIndex(function (x) { return x.id === id; }); if (k < 0) return;
      items[k].v.destroy(); items.splice(k, 1); if (activeId === id) activeId = items.length ? items[Math.min(k, items.length - 1)].id : null; refresh();
    }
    function clear() { items.splice(0).forEach(function (it) { it.v.destroy(); }); activeId = null; refresh(); }
    return { el: wrap, add: add, remove: remove, clear: clear, activate: activate, refresh: refresh, count: function () { return items.length; }, ids: function () { return items.map(function (i) { return i.id; }); }, api: function (id) { var it = items.filter(function (x) { return x.id === id; })[0]; return it && it.v.api; } };
  }

  window.IDSPowerBalance = { ENGINES: ENGINES, orderFor: orderFor, parseOrder: parseOrder, normEngine: normEngine, parse: parse, indexAtTime: indexAtTime, Player: Player, summary: summary, mountViewer: mountViewer, createSection: createSection, CSS: CSS };
})();
