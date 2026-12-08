/* Test data tables (Log Viewer). Some IDS tests write their data into the log as rows, for example
       Relative Compression:   CYL 1, Difference = 0 %      CYL 2, Difference = 0 %   ...   Mean Cranking (RPM) = 259
   This file finds obvious tables in a test's logged lines and returns them as plain data; html() draws them as plain tables.
   It reads only what the log says and never changes the parsed result.

   HOOK for a nicer view of one specific test (needs a real example from Robby, see README "Test data tables"):
       IDSTestTables.renderers.push({ match: /relative compression/i, render: function (test, tables, esc) { return '<html or null>'; } });
   The first renderer whose `match` fits the test name and returns a string replaces the plain tables for that test. */
(function () {
  'use strict';
  var NUM = /^[-+]?\d+(?:[.,]\d+)?$/;
  // "CYL 1, Difference = 0 %"  ->  item "CYL 1", measure "Difference", value 0, unit "%"
  var MEASURE = /^\s*([^,=]{1,40}?)\s*,\s*([A-Za-z][A-Za-z0-9 ._()\/%\-]{0,40}?)\s*=\s*([-+]?\d+(?:\.\d+)?)\s*([%A-Za-z°\/]{0,8})\s*$/;
  // "Mean Cranking (RPM) = 259"
  var SCALAR = /^\s*([A-Za-z][A-Za-z0-9 ._()\/%\-]{0,40}?)\s*=\s*([-+]?\d+(?:\.\d+)?)\s*([%A-Za-z°\/]{0,8})\s*$/;

  function measureTable(lines) {
    var items = [], measures = [], cell = {}, used = [], scalars = [];
    lines.forEach(function (ln, i) {
      var m = MEASURE.exec(ln);
      if (m) {
        var it = m[1].trim(), me = m[2].trim();
        if (items.indexOf(it) < 0) items.push(it);
        if (measures.indexOf(me) < 0) measures.push(me);
        cell[it + '\u0001' + me] = m[3] + (m[4] ? ' ' + m[4] : ''); used.push(i);
      } else {
        var s = SCALAR.exec(ln);
        if (s) scalars.push([s[1].trim(), s[2] + (s[3] ? ' ' + s[3] : '')]);
      }
    });
    if (items.length < 2) return null;
    var cols = ['Item'].concat(measures);
    var rows = items.map(function (it) { return [it].concat(measures.map(function (me) { var v = cell[it + '\u0001' + me]; return v === undefined ? '' : v; })); });
    var out = [{ kind: 'measure', title: 'Logged values', cols: cols, rows: rows }];
    if (scalars.length) out.push({ kind: 'values', title: 'Other logged values', cols: ['Name', 'Value'], rows: scalars });
    out.used = used;
    return out;
  }

  function splitCells(ln) { return ln.trim().split(/\t+|\s{2,}|\s*\|\s*|;\s*/).filter(function (c) { return c !== ''; }); }
  function delimitedTables(lines, skip) {
    var out = [], run = [];
    function flush() {
      if (run.length >= 3) {
        var first = run[0], head = first.every(function (c) { return !NUM.test(c); });
        out.push({ kind: 'delimited', title: 'Logged table', cols: head ? first : first.map(function (_, i) { return 'Col ' + (i + 1); }), rows: head ? run.slice(1) : run });
      }
      run = [];
    }
    lines.forEach(function (ln, i) {
      if (skip[i]) { flush(); return; }
      var c = splitCells(ln);
      if (c.length >= 3 && (!run.length || run[0].length === c.length)) run.push(c); else { flush(); if (c.length >= 3) run.push(c); }
    });
    flush();
    return out;
  }

  /* detect(test) -> [ {kind, title, cols, rows} ]  (empty when nothing table-like is in the test's logged lines) */
  function detect(test) {
    var lines = (test && test.details || []).filter(function (l) { return String(l).trim() !== ''; });
    if (lines.length < 3) return [];
    var out = [], skip = {};
    var m = measureTable(lines);
    if (m) { out = out.concat(m); lines.forEach(function (l, i) { if (MEASURE.test(l) || SCALAR.test(l)) skip[i] = 1; }); }
    return out.concat(delimitedTables(lines, skip));
  }

  var renderers = [];
  function tableHtml(t, esc) {
    return '<table class="ttab"><caption>' + esc(t.title) + '</caption><thead><tr>' + t.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + t.rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return '<td' + (i && NUM.test(String(c).split(' ')[0]) ? ' class="num"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
  }
  function html(test, esc) {
    var tables = detect(test);
    if (!tables.length) return '';
    for (var i = 0; i < renderers.length; i++) {
      var r = renderers[i];
      if (r.match && r.match.test(test.name || '')) { var h = r.render(test, tables, esc); if (typeof h === 'string') return h; }
    }
    return '<div class="ttabs">' + tables.map(function (t) { return tableHtml(t, esc); }).join('') + '</div>';
  }
  window.IDSTestTables = { detect: detect, html: html, renderers: renderers };
})();
