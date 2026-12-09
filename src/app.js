/* Ford IDS Diagnostic Report (IDS Log Extractor) - UI. Uses window.IDSParser (src/parser.js). Runs offline. */
(function () {
  'use strict';
  var P = window.IDSParser;
  var REPORT_NAME = 'Ford IDS Diagnostic Report';
  var $ = function (id) { return document.getElementById(id); };
  var state = { logs: [], sel: -1, tab: 'overview', seq: 0 };   // sel: -1 = batch view, else index
  var LOG_EXT = /\.(txt|text|log|docx|pdf)$/i;

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function dash(v) { return v === null || v === undefined || v === '' ? '<span class="muted">—</span>' : esc(v); }
  function status(msg) { $('status').textContent = msg; }
  function fmtTs(ts) {
    if (!ts) return '';
    var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)$/.exec(ts);
    if (!m) return ts;
    var h = +m[4], ap = h >= 12 ? 'PM' : 'AM', h12 = h % 12 || 12;
    return (+m[2]) + '/' + (+m[3]) + '/' + m[1] + ' ' + h12 + ':' + m[5] + ':' + m[6] + ' ' + ap;
  }
  function fmtTime(ts, prec) {
    if (!ts) return '';
    var m = /T(\d\d):(\d\d):(\d\d)$/.exec(ts); if (!m) return ts;
    var h = +m[1], ap = h >= 12 ? 'PM' : 'AM';
    return (h % 12 || 12) + ':' + m[2] + (prec === 'minute' ? '' : ':' + m[3]) + ' ' + ap;
  }
  function fmtDur(s) {
    if (s === null || s === undefined) return '';
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + 'h ' : '') + (h || m ? m + 'm ' : '') + x + 's';
  }
  function statusPill(d) {
    var s = d.status;
    if (!s) return '<span class="muted">not given</span>';
    var cls = /^Current|present at time/i.test(s) ? 'cur' : /Pending|Indeterminate|Failsafe/i.test(s) ? 'pen' : 'old';
    var out = '<span class="pill ' + cls + '">' + esc(s) + '</span>';
    if (d.warning_lamp) out += ' <span class="pill lamp">Warning lamp on</span>';
    if (d.mil === 'On') out += ' <span class="pill lamp">MIL on</span>';
    return out;
  }
  function safeStem(name) {
    var s = (name || 'log').replace(/\.(txt|text|log|docx|pdf)$/i, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
    return s || 'log';
  }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    status('Saved ' + name + ' to your Downloads folder');
  }
  function okLogs() { return state.logs.filter(function (l) { return l.res; }); }
  function stamp() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); }

  /* ---------------- loading ---------------- */
  function addParsed(name, fn) {
    var entry = { id: ++state.seq, name: name, res: null, error: null };
    try { entry.res = fn(); restoreVin(entry.res); } catch (e) { entry.error = String(e && e.message || e); }
    state.logs.push(entry);
    return entry;
  }
  async function addFiles(files, fromFolder) {
    // One way to open anything: session.js sorts a session .zip, a folder, or loose files into logs (read below, shown in the
    // Log Viewer) and .ddl recordings (shown on the Recordings page). Nothing to choose.
    var ctx = null;
    if (window.IDSSession) {
      status('Opening…');
      ctx = await window.IDSSession.intake(files, fromFolder);
      if (ctx.empty) { status('No IDS files found. Open a session .zip or folder, or log files (.txt, .docx, .pdf) and recordings (.ddl)'); return; }
      files = ctx.logFiles;
    }
    files = Array.prototype.filter.call(files, function (f) { return LOG_EXT.test(f.name) && !/^~\$|^\./.test(f.name); });
    if (!files.length) {
      if (ctx) { window.IDSSession.commit(ctx, [], state.logs); status('Added ' + ctx.recs.length + ' recording(s) to Recordings'); }
      else status('No .txt, .docx or .pdf files found');
      return;
    }
    files.sort(function (a, b) { var x = a.webkitRelativePath || a.idsPath || a.name, y = b.webkitRelativePath || b.idsPath || b.name; return x < y ? -1 : x > y ? 1 : 0; });
    var first = state.logs.length, n = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      status('Reading ' + f.name + ' (' + (i + 1) + ' of ' + files.length + ')…');
      var entry = { id: ++state.seq, name: f.name, res: null, error: null, container: f.idsContainer };
      try {
        var buf = new Uint8Array(await f.arrayBuffer());
        entry.res = await P.extractBytes(f.name, buf);
        restoreVin(entry.res);
      } catch (e) { entry.error = String(e && e.message || e); }
      state.logs.push(entry); n++;
    }
    state.sel = n === 1 || state.logs.length === 1 ? first : (state.logs.length > 1 ? -1 : first);
    if (state.sel === -1 && state.logs.length === 1) state.sel = 0;
    render();
    var bad = state.logs.slice(first).filter(function (l) { return l.error; }).length;
    status('Read ' + n + ' file(s)' + (bad ? ', ' + bad + ' could not be read' : '') + (ctx && ctx.recs.length ? ' · ' + ctx.recs.length + ' recording(s) added to Recordings' : ''));
    if (ctx) window.IDSSession.commit(ctx, state.logs.slice(first), state.logs);
  }
  function walkEntry(entry, out) {
    return new Promise(function (resolve) {
      if (entry.isFile) { entry.file(function (f) { try { f.idsPath = String(entry.fullPath || '').replace(/^\/+/, ''); } catch (e) { } out.push(f); resolve(); }, function () { resolve(); }); }
      else if (entry.isDirectory) {
        var rd = entry.createReader(), all = [];
        var next = function () {
          rd.readEntries(function (ents) {
            if (!ents.length) { Promise.all(all.map(function (e) { return walkEntry(e, out); })).then(resolve); return; }
            all = all.concat(Array.prototype.slice.call(ents)); next();
          }, function () { resolve(); });
        };
        next();
      } else resolve();
    });
  }
  async function onDrop(ev) {
    ev.preventDefault(); $('dropShade').hidden = true;
    var dt = ev.dataTransfer, files = [];
    if (dt.items && dt.items.length && dt.items[0].webkitGetAsEntry) {
      var ents = [];
      for (var i = 0; i < dt.items.length; i++) { var e = dt.items[i].webkitGetAsEntry && dt.items[i].webkitGetAsEntry(); if (e) ents.push(e); }
      for (var j = 0; j < ents.length; j++) await walkEntry(ents[j], files);
    } else files = Array.prototype.slice.call(dt.files || []);
    if (!files.length && dt.files && dt.files.length) files = Array.prototype.slice.call(dt.files);
    if (!files.length && dt.getData) {
      var txt = dt.getData('text/plain');
      if (txt) { addParsed('Dropped text', function () { return P.parseLog(txt, 'Dropped text', 'txt'); }); state.sel = state.logs.length - 1; render(); return; }
    }
    addFiles(files);
  }

  /* ---------------- rendering: sidebar ---------------- */
  function warnCount(res) { return res.flags.filter(function (f) { return f.level === 'warn'; }).length; }
  function renderList() {
    var h = '';
    if (state.logs.length > 1) {
      h += '<div class="li batch' + (state.sel === -1 ? ' on' : '') + '" data-i="-1"><div class="t">All logs (' + state.logs.length + ')</div><div class="s">Batch summary</div></div>';
    }
    state.logs.forEach(function (l, i) {
      var sub, badge = '';
      if (l.error) { sub = 'Could not read'; badge = '<span class="badge e">error</span>'; }
      else {
        var s = l.res.session, v = l.res.vehicle;
        sub = esc(s.vin || s.vin_masked || 'No VIN') + '<br>' + esc([v.model_year && v.model_year.replace(' (MY)', ''), v.model].filter(Boolean).join(' ') || '') +
          (s.first_timestamp ? ' · ' + esc(s.first_timestamp.slice(0, 10)) : '');
        var w = warnCount(l.res); if (w) badge = '<span class="badge w" title="Things to check">' + w + ' to check</span>';
        if (l.res.session.vin_needs_confirmation) badge = '<span class="badge e" title="Pick the VIN for this report">Confirm VIN</span>' + badge;
      }
      h += '<div class="li' + (state.sel === i ? ' on' : '') + '" data-i="' + i + '"><button class="x" data-rm="' + i + '" title="Remove">×</button><div class="t">' + esc(l.name) + badge + '</div><div class="s">' + sub + '</div></div>';
    });
    $('logList').innerHTML = h;
    $('sideHint').hidden = state.logs.length > 0;
  }

  /* ---------------- rendering: one log ---------------- */
  var TABS = [['overview', 'Overview'], ['initial', 'Initial DTCs'], ['tests', 'Tests'], ['final', 'Final scan'], ['compare', 'Before / after'], ['timeline', 'Timeline'], ['reads', 'All DTC reads'], ['modules', 'Modules']];

  function dtcTable(list, opts) {
    opts = opts || {};
    if (!list || !list.length) return '<div class="tw"><div class="empty">' + esc(opts.empty || 'No DTCs.') + '</div></div>';
    var h = '<div class="tw"><table class="t"><thead><tr><th>Module</th><th>DTC</th><th>Status</th><th>Description</th><th>Failure type</th>' + (opts.note ? '<th>Note</th>' : '') + '<th>Line</th></tr></thead><tbody>';
    list.forEach(function (d) {
      var desc = d.description ? esc(d.description) : '<span class="muted">not given in this list</span>';
      if (d.matched_from) desc += '<div class="muted small">Description and module taken from ' + esc(d.matched_from) + '</div>';
      h += '<tr><td class="nw">' + dash(d.module) + '</td><td class="code" title="' + esc(d.raw) + '">' + esc(d.dtc) + (d.status_byte ? '<span class="muted">-' + esc(d.status_byte) + '</span>' : '') + '</td><td>' + statusPill(d) + '</td><td>' + desc + '</td><td>' + dash(d.failure_type) + '</td>' + (opts.note ? '<td>' + dash(d.note) + '</td>' : '') + '<td class="ln">' + esc(d.line) + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  function sub(list, title, hint) {
    if (!list || !list.length) return '';
    return '<h3 class="sec">' + esc(title) + ' <span class="muted">' + esc(hint || '') + '</span></h3>' + dtcTable(list);
  }
  function scanHeader(sc, which) {
    var src = { self_test: 'Full self-test read, All (CMDTCs)', network_test: 'Network test DTC list (codes and status bytes only)' }[sc.source] || sc.source;
    return '<table class="kv"><tr><td>Taken from</td><td>' + esc(src) + ' · read ' + esc(sc.read_id) + ' · log line ' + esc(sc.line) + '</td></tr>' +
      '<tr><td>Time</td><td>' + (sc.time_ref ? esc(fmtTs(sc.time_ref)) + ' <span class="muted">(latest time logged before or at this read)</span>' : '<span class="muted">no time logged before this read</span>') + '</td></tr>' +
      '<tr><td>DTCs</td><td><b>' + sc.dtcs.length + '</b>' + (sc.pending.length ? ' · pending ' + sc.pending.length : '') + (sc.permanent.length ? ' · permanent ' + sc.permanent.length : '') + '</td></tr></table>';
  }
  function compareRows(c) {
    var rows = [];
    c.cleared.forEach(function (x) { rows.push(['cleared', 'Cleared', x]); });
    c.remaining.forEach(function (x) { rows.push(['remaining', 'Still present', x]); });
    c['new'].forEach(function (x) { rows.push(['new', 'New', x]); });
    return rows;
  }
  function compareTable(c) {
    var rows = compareRows(c);
    if (!rows.length) return '<div class="tw"><div class="empty">No DTCs in either scan.</div></div>';
    var h = '<div class="tw"><table class="t"><thead><tr><th>Result</th><th>Module</th><th>DTC</th><th>Description</th><th>Initial status</th><th>Final status</th><th>Lines</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var x = r[2];
      h += '<tr class="' + r[0] + '"><td class="res">' + r[1] + '</td><td class="nw">' + dash(x.module) + '</td><td class="code">' + esc(x.dtc) + '</td><td>' + dash(x.description) + '</td><td>' + dash(x.initial_status) + '</td><td>' + dash(x.final_status) + '</td><td class="ln">' + esc([x.initial_line, x.final_line].filter(function (v) { return v !== null; }).join(' → ')) + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  function statsBlock(r) {
    var c = r.comparison;
    var h = '<div class="stats">' +
      '<div class="stat"><b>' + (r.initial_scan ? r.initial_scan.dtcs.length : '—') + '</b><span>Initial DTCs</span></div>' +
      '<div class="stat"><b>' + r.tests.length + '</b><span>Tests run</span></div>' +
      '<div class="stat"><b>' + (r.final_scan ? r.final_scan.dtcs.length : '—') + '</b><span>Final DTCs</span></div>';
    if (c) h += '<div class="stat cl"><b>' + c.cleared.length + '</b><span>Cleared</span></div><div class="stat re"><b>' + c.remaining.length + '</b><span>Still present</span></div><div class="stat nw"><b>' + c['new'].length + '</b><span>New</span></div>';
    return h + '</div>';
  }
  function flagsBlock(r, levels) {
    var f = r.flags.filter(function (x) { return levels.indexOf(x.level) >= 0; });
    if (!f.length) return '';
    return '<ul class="flags">' + f.map(function (x) {
      return '<li class="' + esc(x.level) + '"><b>' + (x.level === 'warn' ? 'Check:' : 'Note:') + '</b>' + esc(x.message) + (x.line ? ' <span class="muted">(line ' + esc(x.line) + ')</span>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function testsTable(r) {
    if (!r.tests.length) return '<div class="tw"><div class="empty">No tests logged.</div></div>';
    var h = '<div class="tw"><table class="t"><thead><tr><th>#</th><th>Test</th><th>Start</th><th>End</th><th>Duration</th><th>Result</th><th>What the log shows</th></tr></thead><tbody>';
    r.tests.forEach(function (t) {
      var end = t.end ? esc(fmtTs(t.end)) : '';
      var facts = Object.keys(t.facts).map(function (k) { return '<div><span class="muted">' + esc(k) + ':</span> ' + esc(t.facts[k].join(' | ')) + '</div>'; }).join('');
      var det = t.details.length ? '<details class="raw"><summary>' + t.details.length + ' logged line(s)</summary><pre>' + esc(t.details.join('\n')) + '</pre></details>' : '';
      var tabs = window.IDSTestTables ? window.IDSTestTables.html(t, esc, r.tests) : '';
      var info = (t.summary ? '<div>' + esc(t.summary) + '</div>' : '') + facts + tabs + (t.dtc_read_ids.length ? '<div class="muted small">DTC reads: ' + esc(t.dtc_read_ids.join(', ')) + '</div>' : '') + det;
      h += '<tr><td class="ln">' + esc(t.test_id) + '</td><td><b>' + esc(t.name) + '</b><div class="muted small">' + esc(t.category.replace(/_/g, ' ')) + ' · line ' + esc(t.start_line) + '</div></td><td class="nw">' + esc(fmtTs(t.start)) + '</td><td class="nw">' + end + '</td><td class="nw">' + (t.duration_seconds !== null ? esc(fmtDur(t.duration_seconds)) : '') + '</td><td>' + (t.result ? '<b>' + esc(t.result) + '</b><div class="muted small">line ' + esc(t.result_line) + '</div>' : '') + '</td><td>' + (info || '<span class="muted">—</span>') + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  function timelineTable(r) {
    var items = P.timeline(r);
    if (!items.length) return '<div class="tw"><div class="empty">Nothing with a time in this log.</div></div>';
    var reads = {}; r.dtc_reads.forEach(function (x) { reads[x.read_id] = x; });
    var h = '<div class="tw"><table class="t tl"><thead><tr><th>Line</th><th>Time</th><th>Event</th><th>Detail</th></tr></thead><tbody>';
    var lastDate = null;
    items.forEach(function (e) {
      var ts = '';
      if (e.timestamp) {
        var d = e.timestamp.slice(0, 10);
        ts = (d !== lastDate ? esc(fmtTs(e.timestamp).split(' ')[0]) + ' ' : '') + esc(fmtTime(e.timestamp, e.precision));
        lastDate = d;
      }
      var ev = e.type === 'test' ? esc(e.name) + ' — ' + (e.action === 'start' ? 'Start' : 'Exit') : e.type === 'session' ? 'Session ' + esc(e.action) : e.type === 'clock' ? 'Clock' : 'DTC read ' + esc(e.name);
      var detail = e.type === 'dtc_read' ? esc(e.detail) + (reads[e.name] && reads[e.name].test_id ? ' <span class="muted">(during ' + esc(reads[e.name].test_id) + ')</span>' : '') : e.type === 'clock' ? '<span class="muted">time written in the log' + (e.precision === 'minute' ? ' (to the minute)' : '') + '</span>' : '';
      h += '<tr class="' + esc(e.type) + '"><td class="ln">' + esc(e.line) + '</td><td class="ts">' + ts + '</td><td class="ev">' + ev + '</td><td>' + detail + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  function readsView(r) {
    if (!r.dtc_reads.length) return '<div class="tw"><div class="empty">No DTC reads in this log.</div></div>';
    return r.dtc_reads.map(function (x) {
      var role = [];
      if (r.initial_scan && r.initial_scan.read_id === x.read_id) role.push('used as initial scan');
      if (r.final_scan && r.final_scan.read_id === x.read_id) role.push('used as final scan');
      var h = '<h3 class="sec">' + esc(x.read_id) + ' · ' + esc(x.label) + ' <span class="muted">lines ' + esc(x.line_start) + '–' + esc(x.line_end) +
        (x.prior_timestamp ? ' · after ' + esc(fmtTs(x.prior_timestamp)) : '') + (x.test_id ? ' · during ' + esc(x.test_id) : '') + (role.length ? ' · <b>' + role.join(', ') + '</b>' : '') + '</span></h3>';
      if (x.passed_modules.length) h += '<div class="muted small" style="margin-bottom:4px">Passed: ' + esc(x.passed_modules.join(', ')) + '</div>';
      if (x.not_responding.length) h += '<div class="small" style="margin-bottom:4px;color:var(--warntext)">Equipment modules marked Fail by IDS: ' + esc(x.not_responding.map(function (m) { return m.module + (m.group ? ' (' + m.group + ')' : '') + (m.result && m.result !== 'Fail' ? ' ' + m.result : ''); }).join(', ')) + '</div>';
      h += dtcTable(x.dtcs, { empty: 'No DTCs in this read.', note: x.dtcs.some(function (d) { return d.note; }) });
      if (x.pending.length) h += '<div class="muted small">Pending (DTC)</div>' + dtcTable(x.pending);
      if (x.permanent.length) h += '<div class="muted small">Permanent (DTC)</div>' + dtcTable(x.permanent);
      if (x.cleared.length) h += '<div class="muted small">Cleared (CMDTCs) list written by IDS</div>' + dtcTable(x.cleared);
      if (x.snapshots.length) h += '<details class="raw"><summary>' + x.snapshots.length + ' snapshot / freeze-frame block(s)</summary><pre>' + esc(x.snapshots.map(function (s) { return 'line ' + s.line + ': ' + s.dtc + ' (' + (s.module || '') + ')'; }).join('\n')) + '\n\nThe snapshot values themselves are in the original log.</pre></details>';
      return h;
    }).join('');
  }
  function modulesTable(r) {
    if (!r.modules.length) return '<div class="tw"><div class="empty">No module list in this log.</div></div>';
    var h = '<div class="tw"><table class="t"><thead><tr><th>Module</th><th>Equipment</th><th>Network test (IDS)</th><th>Attributes logged</th></tr></thead><tbody>';
    r.modules.forEach(function (m) {
      var at = Object.keys(m.attributes || {}).map(function (k) { return '<div><span class="muted">' + esc(k) + ':</span> <span class="mono">' + esc(m.attributes[k]) + '</span></div>'; }).join('');
      h += '<tr><td><b>' + esc(m.module) + '</b></td><td>' + dash(m.equipment) + '</td><td>' + (m.network_test === 'Fail' ? '<span class="pill pen">Fail</span>' : dash(m.network_test)) + '</td><td>' + (at || '<span class="muted">—</span>') + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  function overview(r) {
    var s = r.session, v = r.vehicle;
    var veh = [v.model_year && v.model_year.replace(' (MY)', ''), v.model].filter(Boolean).join(' ');
    var kv = function (k, val) { return val === null || val === undefined || val === '' ? '' : '<tr><td>' + esc(k) + '</td><td>' + esc(val) + '</td></tr>'; };
    var h = '<div class="cardrow"><div class="card grow"><h4>Vehicle</h4><div class="vin">' + esc(s.vin || s.vin_masked || 'No VIN in log') + '</div>' +
      '<div class="big" style="font-size:15px;margin:2px 0 6px">' + esc(veh) + '</div><table class="kv">' +
      kv('Engine', [v.engine_type, v.capacity].filter(Boolean).join(' · ')) + kv('Transmission', [v.transmission, v.transaxle_type].filter(Boolean).join(' · ')) +
      kv('Fuel / emissions', [v.fuel_type, v.emission_level].filter(Boolean).join(' · ')) +
      kv('Odometer', v.odometer ? v.odometer + (v.odometer_unit ? ' ' + v.odometer_unit : ' (no unit in log)') : null) +
      kv('VIN in file name', s.vin_from_file_name) +
      kv('VIN chosen', s.vin_selection && s.vin_selection.by === 'user' ? 'by you' + (s.vin_selection.at ? ' on ' + fmtTs(s.vin_selection.at) : '') : s.vin_selection && s.vin_selection.by === 'cli' ? 'with --vin' : null) +
      kv('Other VINs found', s.vin_candidates.filter(function (c) { return c.vin !== s.vin; }).map(function (c) { return c.vin + (c.in_log ? '' : ' (file name)'); }).join(', ')) + '</table></div>' +
      '<div class="card grow"><h4>Session</h4><table class="kv">' +
      kv('First time logged', fmtTs(s.first_timestamp)) + kv('Last time logged', fmtTs(s.last_timestamp)) +
      kv('Dates', s.dates.join(', ')) + kv('Session resumed', s.times_resumed ? s.times_resumed + ' time(s)' : null) +
      kv('IDS software', s.ids_software_version) + kv('RO number', s.ro_number) +
      kv('PCM strategy', s.pcm_strategy) + kv('PCM part number', s.pcm_module_part_number) + kv('PCM calibration file', s.pcm_filename) +
      kv('Source file', r.source.file_name + ' (' + r.source.format + ', ' + r.source.line_count + ' lines)') + '</table></div></div>';
    h += '<div class="card" style="margin-bottom:12px">' + statsBlock(r) + '</div>';
    h += flagsBlock(r, ['warn']);
    if (r.comparison) h += '<h3 class="sec">Before / after</h3>' + compareTable(r.comparison);
    h += '<h3 class="sec">Tests</h3>' + testsTable(r);
    h += flagsBlock(r, ['info']);
    if (r.source.unrecognized_line_count) h += '<details class="raw"><summary>' + r.source.unrecognized_line_count + ' line(s) the extractor did not recognise (kept for review)</summary><pre>' + esc(r.source.unrecognized_lines.map(function (u) { return u.line + ': ' + u.text; }).join('\n')) + '</pre></details>';
    return h;
  }
  function tabBody(r, tab) {
    switch (tab) {
      case 'initial':
        if (!r.initial_scan) return flagsBlock(r, ['warn']) + '<div class="tw"><div class="empty">No initial scan found in this log.</div></div>';
        return '<div class="card" style="margin-bottom:10px">' + scanHeader(r.initial_scan, 'initial') + '<div style="margin-top:8px"><button class="small primary" data-x="print-initial">Print Initial Scan</button></div></div>' + moduleListView(r, 'initial') +
          sub(r.initial_scan.pending, 'Pending (DTC)') + sub(r.initial_scan.permanent, 'Permanent (DTC)', 'IDS marks these Do_not_diagnose');
      case 'final':
        if (!r.final_scan) return flagsBlock(r, ['warn']) + '<div class="tw"><div class="empty">No final scan found in this log (no second full self-test read).</div></div>';
        return '<div class="card" style="margin-bottom:10px">' + scanHeader(r.final_scan, 'final') + '<div style="margin-top:8px"><button class="small primary" data-x="print-final">Print Final Scan</button></div></div>' + moduleListView(r, 'final') +
          sub(r.final_scan.pending, 'Pending (DTC)') + sub(r.final_scan.permanent, 'Permanent (DTC)', 'IDS marks these Do_not_diagnose') +
          sub(r.final_scan.ids_cleared_list, 'Cleared (CMDTCs) list', 'as written by IDS; meaning not stated in the log');
      case 'compare':
        if (!r.comparison) return flagsBlock(r, ['warn']) + '<div class="tw"><div class="empty">Needs both an initial and a final scan.</div></div>';
        return '<div class="card" style="margin-bottom:10px">' + statsBlock(r) + '<div class="muted small" style="margin-top:6px">Matched on ' + esc(r.comparison.match_on) + '.</div></div>' + compareTable(r.comparison);
      case 'tests': return testsTable(r);
      case 'timeline': return timelineTable(r);
      case 'reads': return readsView(r);
      case 'modules': return modulesTable(r);
      default: return overview(r);
    }
  }
  /* ---------------- VIN confirmation ---------------- */
  var CONFLICT_TEXT = {
    log_vins_differ: 'The VINs inside this log do not all match each other (for example a used PCM).',
    file_name_differs: 'The file name has a VIN that does not match the VIN inside the log.',
    only_masked_in_log: 'The log only shows a masked VIN.'
  };
  function whereText(c) {
    var out = [];
    var ls = c.found_in.filter(function (f) { return f.line !== null; });
    var full = ls.filter(function (f) { return f.where !== 'vin_line_masked'; }).map(function (f) { return f.line; });
    var mk = ls.filter(function (f) { return f.where === 'vin_line_masked'; });
    if (full.length) out.push('log line' + (full.length > 1 ? 's ' : ' ') + full.slice(0, 10).join(', ') + (full.length > 10 ? ' +' + (full.length - 10) + ' more' : ''));
    mk.forEach(function (f) { out.push('masked ' + f.text + ' at line ' + f.line); });
    if (c.found_in.some(function (f) { return f.where === 'file_name'; })) out.push('file name');
    return out.join(' · ');
  }
  function vinKey(r) { return 'ids-vin:' + r.source.file_name + '|' + r.session.vin_candidates.map(function (c) { return c.vin; }).join(','); }
  function rememberVin(r) {
    try { localStorage.setItem(vinKey(r), JSON.stringify(r.session.vin_selection)); } catch (e) { /* storage not available */ }
  }
  function restoreVin(r) {
    try {
      var v = JSON.parse(localStorage.getItem(vinKey(r)) || 'null');
      if (v && v.vin && v.by === 'user' && r.session.vin_candidates.some(function (c) { return c.vin === v.vin; })) P.applyVinChoice(r, v.vin, 'user', v.at);
    } catch (e) { /* ignore */ }
  }
  function vinBanner(l) {
    var r = l.res, s = r.session, sel = s.vin_selection || {};
    if (!s.vin_candidates.length) return '';
    var conflicted = s.vin_conflicts.length > 0;
    if (!conflicted && sel.by !== 'user') return '';
    if (!s.vin_needs_confirmation && !l.editVin) {
      if (sel.by !== 'user') return '';
      return '<div class="vinok">VIN for this report: <b class="mono">' + esc(s.vin) + '</b>, chosen by you' + (sel.at ? ' on ' + esc(fmtTs(sel.at)) : '') +
        '. <button class="small" data-vin="edit">Change</button></div>';
    }
    var h = '<div class="vinask" id="vinAsk"><h3>Confirm the VIN for this report</h3>';
    h += '<ul class="why">' + s.vin_conflicts.map(function (c) { return '<li>' + esc(CONFLICT_TEXT[c] || c) + '</li>'; }).join('') + '</ul>';
    h += '<div class="vinopts">';
    s.vin_candidates.forEach(function (c, i) {
      var pick = !c.masked;
      var checked = c.vin === s.vin;
      var tag = c.masked ? '<span class="pill old">masked, cannot be used</span>' : c.in_log ? '<span class="pill">in the log</span>' : '<span class="pill pen">file name only</span>';
      h += '<label class="vinopt' + (pick ? '' : ' dis') + '"><input type="radio" name="vinpick" value="' + esc(c.vin) + '"' + (checked ? ' checked' : '') + (pick ? '' : ' disabled') + '>' +
        '<span class="v mono">' + esc(c.vin) + '</span> ' + tag + (c.vin === sel.vin && sel.by === 'log' ? ' <span class="pill">default</span>' : '') +
        '<span class="w">Found in: ' + esc(whereText(c)) + '</span></label>';
    });
    h += '</div><div class="row"><button class="primary" data-vin="use">Use this VIN</button>' + (l.editVin ? ' <button data-vin="cancel">Cancel</button>' : '') +
      '<span class="muted small">The VIN inside the log is the default; the file name is only what was typed. Your choice is saved with this log\'s JSON, CSV and report.</span></div></div>';
    return h;
  }
  function vinGuard(logs, action) {
    var open = logs.filter(function (l) { return l.res && l.res.session.vin_needs_confirmation; });
    if (!open.length) return true;
    var msg = open.length === 1 ? 'The VIN for ' + open[0].name + ' has not been confirmed. Continue with ' + (open[0].res.session.vin || 'no VIN') + '?'
      : open.length + ' logs have a VIN that has not been confirmed. Continue with the VIN from each log?';
    return window.confirm(msg + '\n\nChoose Cancel to confirm the VIN first.');
  }

  function renderLog(l) {
    if (l.error) return '<h2>' + esc(l.name) + '</h2><ul class="flags"><li class="warn"><b>Could not read this file:</b>' + esc(l.error) + '</li></ul>';
    var r = l.res;
    var h = vinBanner(l) + '<div id="tabs">' + TABS.map(function (t) { return '<button data-tab="' + t[0] + '" class="' + (state.tab === t[0] ? 'on' : '') + '">' + t[1] + '</button>'; }).join('') +
      '<span class="sp"></span><span class="exports"><span class="muted">This log:</span><button class="small" data-x="json">JSON</button><button class="small" data-x="dtcs">DTCs CSV</button><button class="small" data-x="tests">Tests CSV</button><button class="small" data-x="timeline">Timeline CSV</button><details class="pmenu"><summary class="small primary">Print ▾</summary><div class="pm-list">' +
      '<button data-x="print-initial"' + (r.initial_scan ? '' : ' disabled') + '>Print Initial Scan</button>' +
      '<button data-x="print-final"' + (r.final_scan ? '' : ' disabled title="No final scan in this log"') + '>Print Final Scan</button>' +
      '<button data-x="print">Print Overview</button>' +
      '<div class="muted small">In the print window choose <b>Save as PDF</b>. The file is named ' + esc(vinForName(r)) + '_Initial Scan / _Final Scan.</div></div></details></span></div>';
    return h + tabBody(r, state.tab);
  }
  function renderBatch() {
    var logs = state.logs;
    var h = '<h2 style="margin:4px 0 10px">All logs <span class="muted" style="font-weight:400;font-size:14px">' + logs.length + ' file(s)</span></h2>';
    h += '<div class="tw"><table class="t"><thead><tr><th>File</th><th>VIN</th><th>Vehicle</th><th>Date</th><th>Initial</th><th>Tests</th><th>Final</th><th>Cleared</th><th>Still present</th><th>New</th><th>To check</th></tr></thead><tbody>';
    logs.forEach(function (l, i) {
      if (l.error) { h += '<tr data-open="' + i + '" style="cursor:pointer"><td>' + esc(l.name) + '</td><td colspan="10" style="color:var(--errtext)">Could not read: ' + esc(l.error) + '</td></tr>'; return; }
      var s = P.summaryRow(l.res);
      h += '<tr data-open="' + i + '" style="cursor:pointer"><td>' + esc(s.file) + '</td><td class="code">' + dash(s.vin) + (s.vin_needs_confirmation ? ' <span class="badge e">confirm</span>' : s.vin_chosen_by === 'user' ? ' <span class="badge w">chosen</span>' : '') + '</td><td>' + dash([s.model_year && s.model_year.replace(' (MY)', ''), s.vehicle].filter(Boolean).join(' ')) + '</td><td class="nw">' + dash(s.first_timestamp && s.first_timestamp.slice(0, 10)) +
        '</td><td>' + dash(s.initial_dtc_count) + (s.initial_source === 'network_test' ? ' <span class="muted small">(network)</span>' : '') + '</td><td>' + s.tests_run + '</td><td>' + dash(s.final_dtc_count) + '</td><td>' + dash(s.cleared) + '</td><td>' + dash(s.remaining) + '</td><td>' + dash(s['new']) + '</td><td>' + (s.warnings ? '<span class="badge w">' + s.warnings + '</span>' : '') + '</td></tr>';
    });
    h += '</tbody></table></div><p class="muted small">Click a row to open that log. Use the "All logs" buttons at the top to save the batch summary, every DTC, every test, or one JSON file with everything.</p>';
    return h;
  }
  function render() {
    var any = state.logs.length > 0, sess = !!(window.IDSSession && (window.IDSSession.state.sessions.length || window.IDSSession.state.recs.length));
    $('welcome').hidden = any || sess; $('view').hidden = !any;
    $('welcome').style.display = any || sess ? 'none' : '';
    $('nolog').hidden = any || !sess;
    $('batchBtns').style.visibility = okLogs().length ? 'visible' : 'hidden';
    if (window.IDSViewer && window.IDSViewer.chrome) window.IDSViewer.chrome();
    renderList();
    if (!any) return;
    if (state.sel >= state.logs.length) state.sel = state.logs.length - 1;
    if (state.sel === -1 && state.logs.length === 1) state.sel = 0;
    $('view').innerHTML = state.sel === -1 ? renderBatch() : renderLog(state.logs[state.sel]);
  }

  /* ---------------- exports ---------------- */
  function exportLog(kind) {
    var l = state.logs[state.sel]; if (!l || !l.res) return;
    var r = l.res, stem = safeStem(r.source.file_name);
    if (!vinGuard([l])) { var b = document.getElementById('vinAsk'); if (b) b.scrollIntoView(); return; }
    if (kind === 'json') download(stem + '.json', JSON.stringify(r, null, 2), 'application/json');
    else if (kind === 'dtcs') download(stem + '_dtcs.csv', P.toCsv(P.DTC_COLS, P.dtcRows(r)), 'text/csv;charset=utf-8');
    else if (kind === 'tests') download(stem + '_tests.csv', P.toCsv(P.TEST_COLS, P.testRows(r)), 'text/csv;charset=utf-8');
    else if (kind === 'timeline') download(stem + '_timeline.csv', P.toCsv(P.EVENT_COLS, P.eventRows(r)), 'text/csv;charset=utf-8');
    else if (kind === 'print') printReport(r);
    else if (kind === 'print-initial') printScan(r, 'initial');
    else if (kind === 'print-final') printScan(r, 'final');
  }
  function exportBatch(kind) {
    var rs = okLogs().map(function (l) { return l.res; });
    if (!rs.length) return;
    if (!vinGuard(okLogs())) return;
    var all = function (fn) { return rs.reduce(function (a, r) { return a.concat(fn(r)); }, []); };
    if (kind === 'summary') download('batch_summary.csv', P.toCsv(P.SUMMARY_COLS, rs.map(P.summaryRow)), 'text/csv;charset=utf-8');
    else if (kind === 'dtcs') download('batch_dtcs.csv', P.toCsv(P.DTC_COLS, all(P.dtcRows)), 'text/csv;charset=utf-8');
    else if (kind === 'tests') download('batch_tests.csv', P.toCsv(P.TEST_COLS, all(P.testRows)), 'text/csv;charset=utf-8');
    else if (kind === 'json') download('batch.json', JSON.stringify({ schema_version: P.SCHEMA_VERSION, parser_version: P.PARSER_VERSION, generated_at: stamp(), logs: rs,
      errors: state.logs.filter(function (l) { return l.error; }).map(function (l) { return { file: l.name, error: l.error }; }) }, null, 2), 'application/json');
  }


  /* ---------------- module list (scan tabs and scan reports) ---------------- */
  function statusText(d) {
    var t = d.status || (d.status_byte ? 'Status byte ' + d.status_byte : '');
    if (d.warning_lamp) t += (t ? ' · ' : '') + 'Warning lamp on';
    if (d.mil) t += (t ? ' · ' : '') + 'MIL ' + d.mil;
    return t;
  }
  var NONE_TEXT = { none: 'No DTCs present', none_identified: 'No DTCs identified for this module' };
  function moduleCounts(sm) {
    return '<div class="stats"><div class="stat"><b>' + sm.counts.modules_scanned + '</b><span>Modules scanned</span></div>' +
      '<div class="stat' + (sm.counts.modules_with_dtcs ? ' re' : ' cl') + '"><b>' + sm.counts.modules_with_dtcs + '</b><span>Modules with DTCs</span></div>' +
      '<div class="stat' + (sm.counts.total_dtcs ? ' re' : ' cl') + '"><b>' + sm.counts.total_dtcs + '</b><span>Total DTCs</span></div>' +
      (sm.counts.unidentified_dtcs ? '<div class="stat"><b>' + sm.counts.unidentified_dtcs + '</b><span>Module not identified</span></div>' : '') + '</div>';
  }
  function moduleListView(r, which) {
    var sm = P.scanModules(r, which);
    var h = '<div class="card" style="margin-bottom:10px">' + moduleCounts(sm) + '</div>';
    if (sm.source === 'network_test') h += '<ul class="flags"><li class="warn"><b>Note:</b>This scan is the network test DTC list, which gives codes without modules. Codes that also appear in the later self-test with the same status byte are shown under their module; the rest are under "Module not identified".</li></ul>';
    if (!sm.counts.total_dtcs) h += '<div class="nodtc">No DTCs found</div>';
    h += '<div class="tw"><table class="t ml"><colgroup><col style="width:16%"><col style="width:13%"><col><col style="width:26%"><col style="width:52px"></colgroup><thead><tr><th>Module</th><th>DTC</th><th>Description</th><th>Status</th><th>Line</th></tr></thead><tbody>';
    var groups = sm.modules.slice();
    if (sm.unidentified.length) groups.push({ module: 'Module not identified', dtcs: sm.unidentified, status: 'dtcs', unid: true });
    groups.forEach(function (g) {
      h += '<tr class="mod' + (g.dtcs.length ? ' has' : '') + '"><td colspan="5"><b>' + esc(g.module) + '</b>' + (g.dtcs.length ? ' <span class="muted">' + g.dtcs.length + ' DTC' + (g.dtcs.length > 1 ? 's' : '') + '</span>' : ' <span class="ok">' + esc(NONE_TEXT[g.status]) + '</span>') + '</td></tr>';
      g.dtcs.forEach(function (d) {
        h += '<tr><td></td><td class="code">' + esc(d.dtc) + '</td><td>' + (d.description ? esc(d.description) : '<span class="muted">not given in this list</span>') + '</td><td>' + esc(statusText(d)) + '</td><td class="ln">' + esc(d.line) + '</td></tr>';
      });
    });
    h += '</tbody></table></div>';
    if (sm.ids_fail.length) h += '<p class="muted small">Listed by IDS as Fail, no DTCs read: ' + esc(sm.ids_fail.join(', ')) + '</p>';
    return h;
  }

  /* ---------------- printing ---------------- */
  var printing = null;          // { title, prev } while our print is open
  function vinForName(r) {
    var v = r.session.vin || r.session.vin_masked || 'NO-VIN';
    return v.replace(/[^A-Za-z0-9#_-]/g, '').replace(/#/g, 'X');
  }
  function runPrint(html, title) {
    $('print').innerHTML = html;
    var prev = document.title;
    printing = { title: title, prev: prev };
    document.title = title;                      // browsers use the page title as the PDF file name
    status('Opening the print dialog. Choose "Save as PDF" to save ' + title + '.pdf');
    window.print();   // Chrome/Edge block here until the dialog closes; afterprint restores the title
  }
  function finishPrint() {
    if (!printing) return;
    document.title = printing.prev;
    printing = null;
  }
  window.addEventListener('beforeprint', function () {
    if (printing) { document.title = printing.title; return; }
    var l = state.logs[state.sel];              // ⌘P / Ctrl+P without our buttons: print the overview
    if (l && l.res) $('print').innerHTML = overviewReport(l.res);
  });
  window.addEventListener('afterprint', finishPrint);

  function fmtDateLong(ts) { return ts ? fmtTs(ts) : ''; }
  function scanTime(r, sc) {
    if (sc.time_ref) return fmtDateLong(sc.time_ref);
    var rd = r.dtc_reads.filter(function (x) { return x.read_id === sc.read_id; })[0];
    if (rd && rd.next_timestamp) return 'Before ' + fmtDateLong(rd.next_timestamp) + ' (no time logged at the scan)';
    return 'Not logged';
  }
  var PAGE_H_IN = 10.25, PAGE_W_IN = 7.8;     // letter, 0.35in margins (see @page in style.css)
  function scanPages(r, which) {
    var s = r.session, v = r.vehicle, sc = which === 'final' ? r.final_scan : r.initial_scan;
    var sm = P.scanModules(r, which);
    var title = which === 'final' ? 'Final Scan' : 'Initial Scan';
    var veh = [v.model_year, v.model].filter(Boolean).join(' ');
    var eng = [v.engine_type, v.capacity].filter(Boolean).join(' · ');
    var vinNote = s.vin_selection && (s.vin_selection.by === 'user' || s.vin_selection.by === 'cli') ? 'Confirmed' : (s.vin_needs_confirmation ? 'Not confirmed' : '');
    var src = sc.source === 'network_test' ? 'Network test DTC list' : 'Full self-test, All (CMDTCs)';
    var field = function (k, val, cls) { return '<div class="f' + (cls ? ' ' + cls : '') + '"><span>' + esc(k) + '</span><b>' + (val ? esc(val) : '—') + '</b></div>'; };
    var head = '<div class="sr-head"><div><div class="ttl">' + esc(REPORT_NAME) + '</div><div class="sub">' + esc(title) + '</div></div><div class="prep">Prepared by <b>OnsitePASS</b></div></div>';
    var top = head + '<div class="sr-veh">' +
      '<div class="f vin"><span>VIN' + (vinNote ? ' <i>' + esc(vinNote) + '</i>' : '') + '</span><b>' + esc(s.vin || s.vin_masked || 'No VIN in log') + '</b></div>' +
      field('Vehicle', veh) + field('Engine', eng) + field('Transmission', v.transmission || v.transaxle_type) +
      field('Odometer', v.odometer ? v.odometer + (v.odometer_unit ? ' ' + v.odometer_unit : '') : null) +
      field('Scan date / time', scanTime(r, sc)) + field('IDS software', s.ids_software_version) +
      (s.ro_number ? field('RO', s.ro_number) : '') + field('Scan source', src) + '</div>';
    top += '<div class="sr-counts"><div><b>' + sm.counts.modules_scanned + '</b>Modules scanned</div><div><b>' + sm.counts.modules_with_dtcs + '</b>Modules with DTCs</div><div class="' + (sm.counts.total_dtcs ? 'bad' : 'good') + '"><b>' + sm.counts.total_dtcs + '</b>Total DTCs</div></div>';
    var blocks = [];
    if (which === 'initial' && sc.source === 'network_test')
      blocks.push('<div class="sr-note"><b>Note:</b> ' + esc(r.tests.length && r.tests[0].name ? "'" + r.tests[0].name + "' ran before the first full self-test, so this" : 'This') + ' initial scan is the network test DTC list taken at the start of the session. That list gives codes and status bytes without modules or descriptions. Codes that also appear in the later self-test with the same status byte are shown under their module; the rest are listed under "Module not identified".</div>');
    if (which === 'final' && r.comparison) {
      var c = r.comparison;
      blocks.push('<div class="sr-cmp"><b>Compared with the initial scan:</b> <span>Cleared <b>' + c.cleared.length + '</b></span><span>Still present <b>' + c.remaining.length + '</b></span><span>New <b>' + c['new'].length + '</b></span></div>');
    }
    if (!sm.counts.total_dtcs) blocks.push('<div class="sr-none">No DTCs found</div>');
    // rows: module header rows and DTC rows
    var rows = [];
    var groups = sm.modules.slice();
    if (sm.unidentified.length) groups.push({ module: 'Module not identified', dtcs: sm.unidentified, status: 'dtcs' });
    groups.forEach(function (g) {
      var mh = '<tr class="m' + (g.dtcs.length ? '' : ' z') + '"><td colspan="3"><b>' + esc(g.module) + '</b>' + (g.dtcs.length ? '<span class="n">' + g.dtcs.length + ' DTC' + (g.dtcs.length > 1 ? 's' : '') + '</span>' : '<span class="ok">' + esc(NONE_TEXT[g.status]) + '</span>') + '</td></tr>';
      rows.push({ kind: 'mod', html: mh, module: g.module, cont: '<tr class="m"><td colspan="3"><b>' + esc(g.module) + '</b><span class="n">continued</span></td></tr>' });
      g.dtcs.forEach(function (d) {
        rows.push({ kind: 'dtc', module: g.module, html: '<tr class="d"><td class="code">' + esc(d.dtc) + '</td><td>' + (d.description ? esc(d.description) : '<i>Not given in the network test list</i>') + '</td><td>' + esc(statusText(d)) + '</td></tr>' });
      });
    });
    var tail = [];
    if (sm.ids_fail.length) tail.push('<div class="sr-small">Listed by IDS as Fail, no DTCs read: ' + esc(sm.ids_fail.join(', ')) + '</div>');
    if (sm.pending.length) tail.push('<div class="sr-small"><b>Pending (DTC) list as written by IDS:</b> ' + esc(sm.pending.map(function (d) { return d.dtc + (d.module ? ' (' + d.module + ')' : ''); }).join(', ')) + '</div>');
    if (sm.permanent.length) tail.push('<div class="sr-small"><b>Permanent (DTC) list as written by IDS:</b> ' + esc(sm.permanent.map(function (d) { return d.dtc + (d.module ? ' (' + d.module + ')' : ''); }).join(', ')) + '</div>');
    var thead = '<table class="sr-t"><colgroup><col style="width:17%"><col><col style="width:30%"></colgroup><thead><tr><th>DTC</th><th>Description</th><th>Status</th></tr></thead><tbody>';
    var contHead = '<div class="sr-head sm"><div><div class="ttl">' + esc(REPORT_NAME) + ' <span>' + esc(title) + ' · ' + esc(s.vin || '') + ' · continued</span></div></div><div class="prep">Prepared by <b>OnsitePASS</b></div></div>';
    var foot = function (i, n) { return '<div class="sr-foot"><span>Source log: ' + esc(r.source.file_name) + '</span><span>Page ' + i + ' of ' + n + '</span></div>'; };

    // measure everything at print width, off screen
    var m = document.createElement('div');
    m.className = 'sr-measure';
    m.innerHTML = '<div class="sr-inch"></div><div class="sr-page" style="height:auto"><div class="sr-body"><div id="mTop">' + top + '</div><div id="mCont">' + contHead + '</div>' +
      blocks.map(function (b, i) { return '<div id="mB' + i + '">' + b + '</div>'; }).join('') +
      tail.map(function (b, i) { return '<div id="mT' + i + '">' + b + '</div>'; }).join('') +
      thead + rows.map(function (x) { return x.html; }).join('') + rows.filter(function (x) { return x.kind === 'mod'; }).map(function (x) { return x.cont; }).join('') + '</tbody></table>' +
      foot(1, 1) + '</div></div>';
    document.body.appendChild(m);
    var px = function (el) { return el.getBoundingClientRect().height; };
    var inch = px(m.querySelector('.sr-inch'));
    var avail = PAGE_H_IN * inch - px(m.querySelector('.sr-foot')) - 0.25 * inch;
    var topH = px(m.querySelector('#mTop')), contH = px(m.querySelector('#mCont'));
    var bH = blocks.map(function (b, i) { return px(m.querySelector('#mB' + i)); });
    var tH = tail.map(function (b, i) { return px(m.querySelector('#mT' + i)); });
    var trs = m.querySelectorAll('.sr-t tbody tr');
    rows.forEach(function (x, i) { x.h = px(trs[i]); });
    var contRows = Array.prototype.slice.call(trs, rows.length);
    var mi = 0; rows.forEach(function (x) { if (x.kind === 'mod') x.contH = px(contRows[mi++]); });
    var theadH = px(m.querySelector('.sr-t thead'));
    m.remove();

    // fill pages
    var pages = [], cur = { parts: [top], h: topH, open: false };
    var newPage = function () { if (cur.open) { cur.parts.push('</tbody></table>'); cur.open = false; } pages.push(cur); cur = { parts: [contHead], h: contH, open: false }; };
    blocks.forEach(function (b, i) { if (cur.h + bH[i] > avail && cur.parts.length > 1) newPage(); cur.parts.push(b); cur.h += bH[i]; });
    rows.forEach(function (x, i) {
      var need = x.h + (cur.open ? 0 : theadH);
      if (x.kind === 'mod' && rows[i + 1] && rows[i + 1].kind === 'dtc') need += rows[i + 1].h;   // keep a module with its first DTC
      if (cur.h + need > avail) {
        newPage();
        if (x.kind === 'dtc') { cur.parts.push(thead); cur.open = true; cur.h += theadH; var g = rows.filter(function (y) { return y.kind === 'mod' && y.module === x.module; })[0]; cur.parts.push(g.cont); cur.h += g.contH; }
      }
      if (!cur.open) { cur.parts.push(thead); cur.open = true; cur.h += theadH; }
      cur.parts.push(x.html); cur.h += x.h;
    });
    if (cur.open) { cur.parts.push('</tbody></table>'); cur.open = false; }
    tail.forEach(function (b, i) { if (cur.h + tH[i] > avail) newPage(); cur.parts.push(b); cur.h += tH[i]; });
    pages.push(cur);
    var n = pages.length;
    return pages.map(function (pg, i) { return '<div class="sr-page"><div class="sr-body">' + pg.parts.join('') + '</div>' + foot(i + 1, n) + '</div>'; });
  }
  function scanReport(r, which) { return '<div class="sr">' + scanPages(r, which).join('') + '</div>'; }
  function printScan(r, which) {
    var sc = which === 'final' ? r.final_scan : r.initial_scan;
    if (!sc) { window.alert(which === 'final' ? 'This log has no final scan (no second full self-test read).' : 'This log has no initial scan.'); return; }
    runPrint(scanReport(r, which), vinForName(r) + '_' + (which === 'final' ? 'Final Scan' : 'Initial Scan'));
  }
  /* ---------------- printable one-page overview ---------------- */
  function printReport(r) { runPrint(overviewReport(r), vinForName(r) + '_Overview'); }
  function overviewReport(r) {
    var s = r.session, v = r.vehicle, c = r.comparison;
    var veh = [v.model_year && v.model_year.replace(' (MY)', ''), v.model].filter(Boolean).join(' ');
    var cell = function (k, val) { return '<div><b>' + esc(k) + '</b>' + (val === null || val === undefined || val === '' ? '—' : esc(val)) + '</div>'; };
    var h = '<div class="hdr"><div><h1>' + esc(REPORT_NAME) + '</h1><div class="sub">Overview</div><div>' + esc(veh) + ' · <b style="font-family:Menlo,Consolas,monospace">' + esc(s.vin || s.vin_masked || 'No VIN') + '</b></div></div>' +
      '<div class="r">Prepared by <b>OnsitePASS</b><br>Source: ' + esc(r.source.file_name) + '<br>Extracted ' + esc(fmtTs(stamp())) + ' · ' + esc(REPORT_NAME) + ' v' + esc(P.PARSER_VERSION) + '</div></div>';
    h += '<div class="grid">' + cell('Session start', fmtTs(s.first_timestamp)) + cell('Session end', fmtTs(s.last_timestamp)) + cell('Odometer', v.odometer ? v.odometer + (v.odometer_unit ? ' ' + v.odometer_unit : '') : null) + cell('RO', s.ro_number) +
      cell('Engine', [v.engine_type, v.capacity].filter(Boolean).join(' ')) + cell('Transmission', v.transmission || v.transaxle_type) + cell('IDS', s.ids_software_version) + cell('PCM strategy', s.pcm_strategy) + '</div>';
    var others = s.vin_candidates.filter(function (x) { return x.vin !== s.vin; });
    if (s.vin_selection && s.vin_selection.by === 'user') h += '<div>VIN confirmed by user' + (s.vin_selection.at ? ' on ' + esc(fmtTs(s.vin_selection.at)) : '') + (others.length ? '. Other VINs found: ' + esc(others.map(function (x) { return x.vin + (x.in_log ? ' (in log)' : ' (file name)'); }).join(', ')) : '') + '.</div>';
    else if (s.vin_needs_confirmation) h += '<div class="warn"><b>VIN not confirmed. </b>Other VINs found: ' + esc(others.map(function (x) { return x.vin + (x.in_log ? ' (in log)' : ' (file name)'); }).join(', ')) + '</div>';
    var warns = r.flags.filter(function (f) { return f.level === 'warn' && !(s.vin_selection && s.vin_selection.by === 'user' && ['multiple_vins', 'filename_vin_mismatch', 'vin_masked_only'].indexOf(f.code) >= 0); });
    if (warns.length) h += '<div class="warn"><b>Check: </b>' + warns.map(function (f) { return esc(f.message); }).join(' · ') + '</div>';
    // DTC before/after in one table
    h += '<h2>DTCs, initial vs final scan</h2>';
    if (r.initial_scan) {
      h += '<div class="counts"><span>Initial: <b>' + r.initial_scan.dtcs.length + '</b> (' + (r.initial_scan.source === 'network_test' ? 'network test list' : 'self-test') + (r.initial_scan.time_ref ? ', ' + esc(fmtTs(r.initial_scan.time_ref)) : '') + ')</span>' +
        (r.final_scan ? '<span>Final: <b>' + r.final_scan.dtcs.length + '</b>' + (r.final_scan.time_ref ? ' (' + esc(fmtTs(r.final_scan.time_ref)) + ')' : '') + '</span>' : '<span>Final: <b>no final scan in log</b></span>') +
        (c ? '<span>Cleared <b>' + c.cleared.length + '</b></span><span>Still present <b>' + c.remaining.length + '</b></span><span>New <b>' + c['new'].length + '</b></span>' : '') + '</div>';
      var rows = c ? compareRows(c) : r.initial_scan.dtcs.map(function (d) { return ['', 'Initial', { module: d.module, dtc: d.dtc, description: d.description, initial_status: d.status, final_status: null }]; });
      var MAX = 46;
      if (rows.length) {
        h += '<table><thead><tr><th>Result</th><th>Module</th><th>DTC</th><th>Description</th><th>Initial status</th><th>Final status</th></tr></thead><tbody>';
        rows.slice(0, MAX).forEach(function (x) { var d = x[2]; h += '<tr><td class="res">' + esc(x[1]) + '</td><td class="nw">' + esc(d.module || '—') + '</td><td class="code">' + esc(d.dtc) + '</td><td>' + esc(d.description || '—') + '</td><td>' + esc(d.initial_status || '—') + '</td><td>' + esc(d.final_status || '—') + '</td></tr>'; });
        h += '</tbody></table>';
        if (rows.length > MAX) h += '<div>+ ' + (rows.length - MAX) + ' more DTC row(s), see the DTCs CSV.</div>';
      } else h += '<div>No DTCs in either scan.</div>';
    } else h += '<div>No initial scan found in this log.</div>';
    h += '<h2>Tests run (' + r.tests.length + ')</h2>';
    if (r.tests.length) {
      var TMAX = 24;
      var anyRes = r.tests.some(function (t) { return t.result; });
      h += '<table><thead><tr><th>Test</th><th>Start</th><th>End</th><th>Duration</th>' + (anyRes ? '<th>Result</th>' : '') + '<th>Logged detail</th></tr></thead><tbody>';
      r.tests.slice(0, TMAX).forEach(function (t) {
        var facts = Object.keys(t.facts).map(function (k) { return k + ': ' + t.facts[k].join(' | '); }).join('; ');
        h += '<tr><td><b>' + esc(t.name) + '</b></td><td class="nw">' + esc(fmtTs(t.start)) + '</td><td class="nw">' + (t.end ? esc(fmtTime(t.end)) : '') + '</td><td class="nw">' + esc(t.duration_seconds !== null ? fmtDur(t.duration_seconds) : '') + '</td>' + (anyRes ? '<td>' + esc(t.result || '') + '</td>' : '') + '<td>' + esc([t.summary, facts].filter(Boolean).join('; ')) + '</td></tr>';
      });
      h += '</tbody></table>';
      if (r.tests.length > TMAX) h += '<div>+ ' + (r.tests.length - TMAX) + ' more test(s), see the Tests CSV.</div>';
    } else h += '<div>No tests logged.</div>';
    h += '<div class="foot">Extracted only from what the IDS log says. Times, descriptions and results are as IDS wrote them.</div>';
    return '<div class="ovw">' + h + '</div>';
  }

  /* ---------------- wiring ---------------- */
  function openFiles() { $('fileIn').value = ''; $('fileIn').click(); }
  function openFolder() { $('dirIn').value = ''; $('dirIn').click(); }
  function clearPaste() { $('pasteText').value = ''; $('pasteName').value = ''; }
  $('ver').textContent = P.PARSER_VERSION;
  function openSession() { $('sessIn').value = ''; $('sessIn').click(); }
  $('btnOpen').onclick = openFiles; $('btnOpen2').onclick = openSession;
  $('sessIn').onchange = function () { addFiles(this.files); };
  /* Advanced (folded away until clicked): Open files and Paste a log */
  $('advToggle').onclick = function () { setAdvanced($('advBody').hidden); };
  function setAdvanced(open) { $('advBody').hidden = !open; $('advToggle').setAttribute('aria-expanded', String(open)); $('advToggle').querySelector('.car').textContent = open ? '\u25BE' : '\u25B8'; }
  /* Settings (gear, far right): Open folder */
  function gearOpen(on) { $('gearMenu').hidden = !on; $('btnGear').setAttribute('aria-expanded', String(on)); }
  $('btnGear').onclick = function (ev) { ev.stopPropagation(); gearOpen($('gearMenu').hidden); };
  $('btnFolder').onclick = function () { gearOpen(false); openFolder(); };
  document.addEventListener('click', function (ev) { if (!$('gearMenu').hidden && !ev.target.closest('#gearWrap')) gearOpen(false); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { gearOpen(false); if (!$('dlgClose').hidden) $('dlgCancel').click(); } });
  $('pasteToggle').onclick = function () {
    var open = $('pasteBody').hidden;          // panel is open on page load; this only folds it
    $('pasteBody').hidden = !open; this.textContent = open ? '▾' : '▸';
    this.setAttribute('aria-expanded', String(open)); this.title = open ? 'Hide the paste panel' : 'Show the paste panel';
  };
  $('fileIn').onchange = function () { addFiles(this.files); };
  $('dirIn').onchange = function () { addFiles(this.files, true); };
  $('pasteCancel').onclick = clearPaste;
  $('pasteOk').onclick = function () {
    var txt = $('pasteText').value; if (!txt.trim()) return;
    var name = $('pasteName').value.trim() || 'Pasted log ' + (state.logs.length + 1);
    clearPaste();
    addParsed(name, function () { return P.parseLog(txt, name, 'txt'); });
    state.sel = state.logs.length - 1; state.tab = 'overview'; render(); status('Read pasted log "' + name + '"');
  };
  $('btnBatchCsv').onclick = function () { exportBatch('summary'); };
  $('btnBatchDtc').onclick = function () { exportBatch('dtcs'); };
  $('btnBatchTests').onclick = function () { exportBatch('tests'); };
  $('btnBatchJson').onclick = function () { exportBatch('json'); };
  /* Close Session: clears everything this window holds (logs, recordings, Power Balance, the recordings viewer's memory) after a confirm */
  function confirmClose() {
    return new Promise(function (res) {
      var d = $('dlgClose'), done = function (v) { d.hidden = true; $('dlgOk').onclick = $('dlgCancel').onclick = null; res(v); };
      d.hidden = false; $('dlgOk').onclick = function () { done(true); }; $('dlgCancel').onclick = function () { done(false); }; $('dlgCancel').focus();
    });
  }
  function sessionOpen() { return !!(state.logs.length || (window.IDSSession && (window.IDSSession.state.sessions.length || window.IDSSession.state.recs.length))); }
  function closeSession() {
    state.logs = []; state.sel = -1; state.tab = 'overview'; clearPaste();
    if (window.IDSSession) window.IDSSession.clear();
    if (window.IDSViewer) window.IDSViewer.reset();
    setAdvanced(false); render(); status('Session closed');
  }
  $('btnClose').onclick = async function () {
    if (!sessionOpen()) return;
    var nl = state.logs.length, nr = window.IDSSession ? window.IDSSession.state.recs.length : 0;
    $('dlgText').textContent = 'This clears the ' + (nl ? nl + ' log' + (nl === 1 ? '' : 's') : 'log') + (nr ? ', the ' + nr + ' recording' + (nr === 1 ? '' : 's') + ' and Power Balance' : '') + ' from this window and from memory, and returns to the start screen. Your files are not touched.';
    if (await confirmClose()) closeSession();
  };
  $('logList').onclick = function (ev) {
    var rm = ev.target.closest('[data-rm]');
    if (rm) { var k = +rm.getAttribute('data-rm'); state.logs.splice(k, 1); if (state.sel >= k) state.sel = Math.max(state.logs.length > 1 ? -1 : 0, state.sel - 1); render(); return; }
    var li = ev.target.closest('[data-i]'); if (!li) return;
    state.sel = +li.getAttribute('data-i'); render(); $('content').scrollTop = 0;
  };
  $('view').onclick = function (ev) {
    var t = ev.target.closest('[data-tab]'); if (t) { state.tab = t.getAttribute('data-tab'); render(); return; }
    var vb = ev.target.closest('[data-vin]');
    if (vb) {
      var lg = state.logs[state.sel], act = vb.getAttribute('data-vin');
      if (act === 'edit') lg.editVin = true;
      else if (act === 'cancel') lg.editVin = false;
      else if (act === 'use') {
        var pick = document.querySelector('input[name=vinpick]:checked');
        if (!pick) { status('Pick a VIN first'); return; }
        P.applyVinChoice(lg.res, pick.value, 'user', stamp()); lg.editVin = false; rememberVin(lg.res);
        status('VIN ' + pick.value + ' will be used for ' + lg.name);
      }
      render(); return;
    }
    var x = ev.target.closest('[data-x]');
    if (x) { var dm = x.closest('details'); if (dm) dm.open = false; exportLog(x.getAttribute('data-x')); return; }
    var o = ev.target.closest('[data-open]'); if (o) { state.sel = +o.getAttribute('data-open'); state.tab = 'overview'; render(); $('content').scrollTop = 0; }
  };
  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) { e.preventDefault(); dragDepth++; $('dropShade').hidden = false; });
  window.addEventListener('dragleave', function (e) { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; $('dropShade').hidden = true; } });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { dragDepth = 0; onDrop(e); });
  document.addEventListener('click', function (e) { document.querySelectorAll('details.pmenu[open]').forEach(function (d) { if (!d.contains(e.target)) d.open = false; }); });
  function showDrop() { dragDepth = 0; $('dropShade').hidden = false; }
  window.IDSApp = { openSession: openSession, closeSession: closeSession, sessionOpen: sessionOpen, openFiles: openFiles, openFolder: openFolder, onDrop: onDrop, showDrop: showDrop, state: state, addFiles: addFiles, render: render, printReport: printReport, printScan: printScan, scanPages: scanPages, overviewReport: overviewReport, exportBatch: exportBatch, exportLog: exportLog };
  render();
})();
