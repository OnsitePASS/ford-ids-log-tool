/* Test data tables (Log Viewer). Some IDS tests write their data into the log as rows, for example
       Relative Compression:   CYL 1, Difference = 0 %      CYL 2, Difference = 0 %   ...   Mean Cranking (RPM) = 259
   This file finds obvious tables in a test's logged lines and returns them as plain data; html() draws them as plain tables.
   It reads only what the log says and never changes the parsed result.

   HOOK for a nicer view of one specific test (needs a real example from Robby, see README "Test data tables"):
       IDSTestTables.renderers.push({ match: /relative compression/i, render: function (test, tables, esc) { return '<html or null>'; } });
   The first renderer whose `match` fits the test name and returns a string replaces the plain tables for that test.

   Blocks seen in real IDS logs (Dec 2026):
       Relative Compression   CYL 1, Difference = 0 %   ...   Mean Cranking (RPM) = 259
       Power Balance          Log Data / RPM      652 / Cylinder 1.   Value   3   ...
   IDS often leaves tests open (no "Exit" line), so the same lines can sit inside several tests. Each block is shown once,
   under the test it belongs to: a known kind goes to its own test (a Relative Compression block to Relative Compression,
   even a re-run that IDS logged without a new Start line); anything else goes to the test that started last. */
(function () {
  'use strict';
  var NUM = /^[-+]?\d+(?:[.,]\d+)?$/;
  // "CYL 1, Difference = 0 %"  ->  item "CYL 1", measure "Difference", value 0, unit "%"
  var MEASURE = /^\s*([^,=]{1,40}?)\s*,\s*([A-Za-z][A-Za-z0-9 ._()\/%\-]{0,40}?)\s*=\s*([-+]?\d+(?:\.\d+)?)\s*([%A-Za-z°\/]{0,8})\s*$/;
  // "Cylinder 1.   Value   3"  (columns split by 2+ spaces)
  var SPACED = /^\s*((?:Cylinder|Cyl|CYL)\.?\s*\d+)\.?\s{2,}([A-Za-z][A-Za-z0-9 ._()\/%\-]{0,30}?)\s{2,}([-+]?\d+(?:\.\d+)?)\s*([%A-Za-z°\/]{0,8})\s*$/;
  // "Mean Cranking (RPM) = 259"
  var SCALAR = /^\s*([A-Za-z][A-Za-z0-9 ._()\/%\-]{0,40}?)\s*=\s*([-+]?\d+(?:\.\d+)?)\s*([%A-Za-z°\/]{0,8})\s*$/;
  // "RPM      652"
  var SPACED_SCALAR = /^\s*([A-Za-z][A-Za-z0-9._()\/%\-]{0,20}(?: [A-Za-z][A-Za-z0-9._()\/%\-]{0,20})?)\s{3,}([-+]?\d+(?:\.\d+)?)\s*([%A-Za-z°\/]{0,8})\s*$/;
  var HEADER_LINE = /^\s*Log Data\s*$/i;
  var KINDS = [
    { id: 'relcomp', test: /relative\s*compression/i, rows: function (b) { return b.measures.some(function (m) { return /difference/i.test(m); }); } },
    { id: 'powerbal', test: /power\s*balance/i, rows: function (b) { return b.spaced; } }
  ];

  function lineOf(ln) {
    var m = MEASURE.exec(ln) || SPACED.exec(ln);
    if (m) return { t: 'm', item: m[1].replace(/\s+/g, ' ').trim(), measure: m[2].trim(), value: m[3] + (m[4] ? ' ' + m[4] : ''), spaced: !MEASURE.test(ln) };
    var s = SCALAR.exec(ln) || SPACED_SCALAR.exec(ln);
    if (s) return { t: 's', name: s[1].trim(), value: s[2] + (s[3] ? ' ' + s[3] : '') };
    return null;
  }
  /* consecutive measure rows (with the single values next to them) make one block */
  function measureBlocks(lines, used) {
    var out = [], cur = null, pend = [];
    function close() {
      if (cur && cur.items.length >= 2) {
        var cols = ['Item'].concat(cur.measures);
        var rows = cur.items.map(function (it) { return [it].concat(cur.measures.map(function (me) { var v = cur.cell[it + '\u0001' + me]; return v === undefined ? '' : v; })); });
        var tables = [{ kind: 'measure', title: 'Logged values', cols: cols, rows: rows }];
        if (cur.scalars.length) tables.push({ kind: 'values', title: 'Other logged values', cols: ['Name', 'Value'], rows: cur.scalars });
        cur.tables = tables; cur.key = cur.lines.join('\n'); out.push(cur);
        cur.lineIdx.forEach(function (i) { used[i] = 1; });
      }
      cur = null; pend = [];
    }
    lines.forEach(function (ln, i) {
      if (HEADER_LINE.test(ln)) { close(); return; }
      var o = lineOf(ln);
      if (!o) { close(); return; }
      if (o.t === 's') {
        if (cur) { cur.scalars.push([o.name, o.value]); cur.lines.push(ln); cur.lineIdx.push(i); } else pend.push([o, ln, i]);
        return;
      }
      if (cur && (cur.spaced !== !!o.spaced || cur.cell[o.item + '\u0001' + o.measure] !== undefined)) close();   // a new block starts
      if (!cur) {
        cur = { items: [], measures: [], cell: {}, scalars: [], lines: [], lineIdx: [], spaced: !!o.spaced };
        pend.forEach(function (p) { cur.scalars.push([p[0].name, p[0].value]); cur.lines.push(p[1]); cur.lineIdx.push(p[2]); }); pend = [];
      }
      if (cur.items.indexOf(o.item) < 0) cur.items.push(o.item);
      if (cur.measures.indexOf(o.measure) < 0) cur.measures.push(o.measure);
      cur.cell[o.item + '\u0001' + o.measure] = o.value; cur.lines.push(ln); cur.lineIdx.push(i);
    });
    close();
    out.forEach(function (b) { b.kind = null; for (var k = 0; k < KINDS.length; k++) if (KINDS[k].rows(b)) { b.kind = KINDS[k]; break; } });
    return out;
  }

  function splitCells(ln) { return ln.trim().split(/\t+|\s{2,}|\s*\|\s*|;\s*/).filter(function (c) { return c !== ''; }); }
  function delimitedBlocks(lines, skip) {
    var out = [], run = [], runLines = [];
    function flush() {
      if (run.length >= 3) {
        var first = run[0], head = first.every(function (c) { return !NUM.test(c); });
        out.push({ kind: null, key: runLines.join('\n'), tables: [{ kind: 'delimited', title: 'Logged table', cols: head ? first : first.map(function (_, i) { return 'Col ' + (i + 1); }), rows: head ? run.slice(1) : run }] });
      }
      run = []; runLines = [];
    }
    lines.forEach(function (ln, i) {
      if (skip[i]) { flush(); return; }
      var c = splitCells(ln);
      if (c.length >= 3 && (!run.length || run[0].length === c.length)) { run.push(c); runLines.push(ln); }
      else { flush(); if (c.length >= 3) { run.push(c); runLines.push(ln); } }
    });
    flush();
    return out;
  }
  function blocks(test) {
    var lines = (test && test.details || []).filter(function (l) { return String(l).trim() !== ''; });
    if (lines.length < 2) return [];
    var used = {}, m = measureBlocks(lines, used);
    return m.concat(delimitedBlocks(lines, used));
  }
  /* detect(test) -> [ {kind, title, cols, rows} ]  every table-like block in the test's own logged lines */
  function detect(test) { var o = []; blocks(test).forEach(function (b) { o = o.concat(b.tables); }); return o; }

  /* which test a block belongs to, given all tests of the log */
  function latest(ts) { return ts.reduce(function (a, t) { return (t.start_line || 0) > (a.start_line || 0) ? t : a; }); }
  function ownerOf(b, containers, all) {
    var maxStart = Math.max.apply(null, containers.map(function (t) { return t.start_line || 0; }));
    if (b.kind) {
      var own = all.filter(function (t) { return b.kind.test.test(t.name || ''); });
      if (own.length) { var before = own.filter(function (t) { return (t.start_line || 0) <= maxStart; }); return before.length ? latest(before) : own[0]; }
    }
    return latest(containers);
  }
  /* blocksFor(test, allTests) -> the blocks shown under this test. Each block of the log is shown under one test only, and a
     block whose lines all appear in other blocks of the same test (the parser lists a repeated line once) is left out. */
  function blocksFor(test, all) {
    all = all && all.length ? all : [test];
    var map = {}, order = [];
    all.forEach(function (t) {
      blocks(t).forEach(function (b) { if (!map[b.key]) { map[b.key] = { b: b, in: [] }; order.push(b.key); } map[b.key].in.push(t); });
    });
    var mine = order.filter(function (k) { return ownerOf(map[k].b, map[k].in, all) === test; }).map(function (k) { return map[k].b; });
    var keep = mine.slice().sort(function (x, y) { return y.key.split('\n').length - x.key.split('\n').length; });
    keep.slice().forEach(function (b) {
      var others = keep.filter(function (o) { return o !== b; }), have = {};
      others.forEach(function (o) { o.key.split('\n').forEach(function (l) { have[l] = 1; }); });
      if (others.length && b.key.split('\n').every(function (l) { return have[l]; })) keep.splice(keep.indexOf(b), 1);
    });
    mine = mine.filter(function (b) { return keep.indexOf(b) >= 0; });
    return mine;
  }

  var renderers = [];
  function tableHtml(t, esc, cap) {
    return '<table class="ttab"><caption>' + esc(cap || t.title) + '</caption><thead><tr>' + t.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + t.rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return '<td' + (i && NUM.test(String(c).split(' ')[0]) ? ' class="num"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
  }
  /* html(test, esc, allTests): plain tables for this test (allTests = every test of the same log, so a block is shown once) */
  function html(test, esc, all) {
    var bl = blocksFor(test, all), tables = [];
    if (!bl.length) return '';
    var runs = bl.length > 1;
    bl.forEach(function (b, n) { b.tables.forEach(function (t) { tables.push({ t: t, cap: (runs ? 'Run ' + (n + 1) + ' \u00b7 ' : '') + t.title }); }); });
    for (var i = 0; i < renderers.length; i++) {
      var r = renderers[i];
      if (r.match && r.match.test(test.name || '')) { var h = r.render(test, tables.map(function (x) { return x.t; }), esc, bl); if (typeof h === 'string') return h; }
    }
    return '<div class="ttabs">' + tables.map(function (x) { return tableHtml(x.t, esc, x.cap); }).join('') + '</div>';
  }
  window.IDSTestTables = { detect: detect, blocks: blocks, blocksFor: blocksFor, html: html, renderers: renderers };
})();
