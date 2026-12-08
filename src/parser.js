/* IDS Log Extractor - parser. Mirrors ids_extract.py exactly (tests check that
   both produce the same JSON). Runs in the browser and in Node. No network. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IDSParser = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var PARSER_VERSION = '1.1.0';
  var SCHEMA_VERSION = 2;

  var DATE_TIME = '(\\d{1,2})/(\\d{1,2})/(\\d{4}) - (\\d{1,2}):(\\d{2}):(\\d{2}) ?([AP]M)';
  var RE_EVENT = new RegExp('^(.+?) - (Start|Exit) - ' + DATE_TIME + '\\s*$');
  var RE_SESSION = new RegExp('^Session (Ended|Resumed) - ' + DATE_TIME + '\\s*$');
  var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  var RE_CLOCK = /^(\d{1,2}):(\d{2}) ?([AP]M), (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), ([A-Za-z]+) (\d{1,2}), (\d{4})\b/;
  var RE_VEH_FIELD = /^\s*(Vehicle|Engine Type|Capacity|Transmission|Transaxle Type|Fuel Type|Emission level|Model Year|Odometer|\(VIN\)|\(RO\)):\s*(.*?)\s*$/;
  var RE_SOFTWARE = /^Software version\s*:\s*(.*?)\s*$/;
  var RE_PCM_HDR = /^(Strategy|Filename|Module Part Number)\s*:\s*(.*?)\s*$/;
  var RE_MOD_ATTR = /^\(([^()]+)\)[ _](.+?)\s=\s(.*?)\s*$/;
  var RE_MOD_STATUS = /^(Optional|Standard) [Ee]quipment Modules - (Pass|Fail) - \((.+)\)\s*$/;
  var RE_BARE_DTC = /^([BCPU][0-9A-F]{4})(?::([0-9A-F]{2}))?(?:-([0-9A-F]{2}))?\s*$/;
  var RE_DTC = /^([BCPU][0-9A-F]{4})(?::([0-9A-F]{2}))?(?:-([0-9A-F]{2}))?-\s*\(([^()]+)\)(?:\s*-\s*(.*?))?\s*$/;
  var RE_ALL = /^All \((CMDTCs)\)\s*$/;
  var RE_MODREAD = /^(.+?) \((ODDTCs|CMDTCs)\)\s*$/;
  var RE_CLEARED = /^Cleared \(CMDTCs\)\s*$/;
  var RE_PENDING = /^Pending \(DTC\)\s*$/;
  var RE_PERMANENT = /^Permanent \(DTC\)/;
  var RE_SNAPSHOT = /^(Snapshot Data|Freeze Frame - Mode \d+)\s*$/;
  var RE_EQUIP_HDR = /^(Optional|Standard) [Ee]quipment Modules\s*$/;
  var RE_PASSFAIL = /^(Pass|Fail) - \((.+)\)\s*$/;
  var RE_NOTE = /^Note:\s*(.*)$/;
  var RE_UDS_STATUS = /^(.*?) - (Current \(DTC\)|Not Current \(DTC\)|Pending \(DTC\)|Indeterminate|Failsafe|[A-Z][A-Za-z ()]*?)( - Warning Lamp On)?,((?:Fault|Some|This|The|No) .*)$/;
  var RE_OLD_STATUS = /^(.*?) - ((?:No Additional Fault Symptom|No Status Available|Fault Symptom|.*?\(DTC\) present at time|.*?Previously Set \(DTC\)).*)$/;
  var RE_PID = /^(\([^()]+\)\d*|[A-Z0-9_#.]+(?: [#A-Z0-9_]+)*)(?: \([^()]+\))? : /;
  var FACT_PATTERNS = [
    [/^Module Update\s*:\s*(.+)$/, 'module_update'],
    [/^Latest Assembly PN\s*:\s*(.+)$/, 'latest_assembly_pn'],
    [/^Latest F188\s*:\s*(.+)$/, 'latest_f188'],
    [/^\(([^()]+)\) Filename Used\s*=\s*(.+)$/, 'filename_used'],
    [/^Mean Cranking \(RPM\)\s*=\s*(.+)$/, 'mean_cranking_rpm'],
    [/^Transmission \(IDN\):\s*(.+)$/, 'transmission_idn'],
    [/^Datalogger: selected\s*(.+)$/, 'datalogger_selected']
  ];
  var SKIP_DETAIL = /^(Keypad|Select Option|Hold \(saves recordings\)\.|Complete \(deletes recordings\)\.|Delete \(deletes session\)\.|Restoring Configuration Model|Trigger Event :|_+)\s*$/;
  var RE_VIN = /(?<![A-Z0-9])([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])/;
  var VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  var VIN_VALUES = {};
  'ABCDEFGHJKLMNPRSTUVWXYZ'.split('').forEach(function (c, i) {
    VIN_VALUES[c] = [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 7, 9, 2, 3, 4, 5, 6, 7, 8, 9][i];
  });
  for (var _d = 0; _d < 10; _d++) VIN_VALUES[String(_d)] = _d;

  var RE_LINE_START = new RegExp(
    '^(\\s*(Vehicle|Engine Type|Capacity|Transmission|Transaxle Type|Fuel Type|Emission level|Model Year|Odometer|' +
    '\\(VIN\\)|\\(RO\\)):|[BCPU][0-9A-F]{4}[:\\- ]|[BCPU][0-9A-F]{4}$|\\((?!DTC\\)|MIL\\))[^()]+\\)|Pass - |Fail - |' +
    '(Optional|Standard) [Ee]quipment|Select Option$|EXIT$|ABORT$|' +
    'All \\(|Cleared \\(|Pending \\(DTC\\)$|Permanent \\(DTC\\)|Snapshot Data$|Freeze Frame - |Note:|Trigger Event|' +
    'The (first|last) time since|This is the first time since|Session (Ended|Resumed) - |Self Test - |Software version|' +
    'System :|Strategy :|Filename :|Module (Programming|Part Number|Update)|Hold \\(|Complete \\(|Delete \\(|Keypad$|' +
    'Restoring Configuration|Log Data$|RPM  |Cylinder \\d|CYL \\d|Mean Cranking|Datalogger:|Selected Parameters:|' +
    'Menu Selection$|Exit$|Exit \\(From|Parameter Reset$|Latest |Confirm|Initial Trid|Current Trid|' +
    '\\d{1,2}:\\d{2} ?[AP]M, |\\d[\\d.]*(psi)?,[\\d.]+|[A-Z0-9_ #]+ : |.+ - (Start|Exit) - \\d|.+ \\((ODDTCs|CMDTCs)\\)$)');

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toIso(mo, d, y, h, mi, s, ampm) {
    var hh = (parseInt(h, 10) % 12) + (ampm.toUpperCase() === 'PM' ? 12 : 0);
    var Y = parseInt(y, 10), M = parseInt(mo, 10), D = parseInt(d, 10), MI = parseInt(mi, 10), S = parseInt(s, 10);
    var dt = new Date(Date.UTC(Y, M - 1, D, hh, MI, S));
    if (dt.getUTCFullYear() !== Y || dt.getUTCMonth() !== M - 1 || dt.getUTCDate() !== D || MI > 59 || S > 59) return null;
    return Y + '-' + pad(M) + '-' + pad(D) + 'T' + pad(hh) + ':' + pad(MI) + ':' + pad(S);
  }
  function isoMs(a) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(a);
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }
  function isoDiffSeconds(a, b) { if (!a || !b) return null; return Math.round((isoMs(b) - isoMs(a)) / 1000); }
  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s; }
  function rsplitOnce(s, sep) { var i = s.lastIndexOf(sep); return [s.slice(0, i), s.slice(i + sep.length)]; }
  function uniq(arr) { var o = []; arr.forEach(function (x) { if (o.indexOf(x) < 0) o.push(x); }); return o; }
  function basename(p) { return String(p || '').split(/[\\/]/).pop(); }

  var RE_VIN_LINE = /^\s*\(VIN\):\s*(\S+)\s*$/;
  var RE_VIN_G = /(?<![A-Z0-9])([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])/g;
  function collectVins(lines, fileName) {
    var cands = [];
    function cand(v, masked) {
      for (var i = 0; i < cands.length; i++) if (cands[i].vin === v) return cands[i];
      var c = { vin: v, masked: !!masked, in_log: false, log_count: 0, found_in: [] };
      cands.push(c); return c;
    }
    var maskedHits = [];
    lines.forEach(function (line, idx) {
      var n = idx + 1, m = RE_VIN_LINE.exec(line), c;
      if (m) {
        var v = m[1].toUpperCase();
        if (v.indexOf('#') >= 0) { maskedHits.push([n, v]); return; }
        if (/^[A-HJ-NPR-Z0-9]{17}$/.test(v)) { c = cand(v); c.in_log = true; c.log_count++; c.found_in.push({ where: 'vin_line', line: n, text: v }); }
        return;
      }
      RE_VIN_G.lastIndex = 0;
      var mv;
      while ((mv = RE_VIN_G.exec(line)) !== null) {
        var v2 = mv[1];
        if (/[A-Z]/.test(v2) && /[0-9]/.test(v2) && vinCheckDigitOk(v2)) {
          c = cand(v2); c.in_log = true; c.log_count++; c.found_in.push({ where: 'log_text', line: n, text: line.trim().slice(0, 120) });
        }
      }
    });
    var fnVin = null, mfv = RE_VIN.exec(basename(fileName || '').toUpperCase());
    if (mfv) fnVin = mfv[1];
    var full = cands.filter(function (c) { return c.in_log; });
    maskedHits.forEach(function (h) {
      var n = h[0], v = h[1], tail = v.replace(/#/g, '').slice(-8);
      var match = full.filter(function (c) { return tail && c.vin.slice(-8) === tail; });
      if (!match.length && fnVin && tail && fnVin.slice(-8) === tail) match = [cand(fnVin)];
      if (match.length) { match[0].found_in.push({ where: 'vin_line_masked', line: n, text: v }); match[0].log_count++; }
      else { var c = cand(v, true); c.in_log = true; c.log_count++; c.found_in.push({ where: 'vin_line_masked', line: n, text: v }); }
    });
    if (fnVin) cand(fnVin).found_in.push({ where: 'file_name', line: null, text: basename(fileName) });
    cands.forEach(function (c) {
      c.found_in = c.found_in.map(function (f, i) { return [f, i]; }).sort(function (a, b) {
        var ka = a[0].line === null ? 1 : 0, kb = b[0].line === null ? 1 : 0;
        if (ka !== kb) return ka - kb;
        var la = a[0].line || 0, lb = b[0].line || 0;
        return la !== lb ? la - lb : a[1] - b[1];
      }).map(function (x) { return x[0]; });
    });
    full = cands.filter(function (c) { return c.in_log && !c.masked; });
    var vin = null;
    if (full.length) { var best = full[0]; full.forEach(function (c) { if (c.log_count > best.log_count) best = c; }); vin = best.vin; }
    else if (fnVin && cand(fnVin).found_in.some(function (f) { return f.where !== 'file_name'; })) vin = fnVin;
    var masked = maskedHits.map(function (h) { return h[1]; });
    var flags = [], conflicts = [];
    var inLog = cands.filter(function (c) { return c.in_log; });
    if (inLog.length > 1) {
      conflicts.push('log_vins_differ');
      flags.push(['warn', 'multiple_vins', 'The log contains more than one VIN: ' + inLog.map(describeVin).join(', ') + '. Confirm which VIN this report is for.']);
    }
    if (fnVin && vin && fnVin !== vin) {
      conflicts.push('file_name_differs');
      flags.push(['warn', 'filename_vin_mismatch', 'The file name says VIN ' + fnVin + ' but the log has VIN ' + describeVin(cand(vin)) + ". The log's VIN is used unless you choose otherwise."]);
    }
    if (!vin && masked.length) { conflicts.push('only_masked_in_log'); flags.push(['warn', 'vin_masked_only', 'Only a masked VIN is in the log (' + masked[0] + ')']); }
    else if (vin && !full.length) { conflicts.push('only_masked_in_log'); flags.push(['warn', 'vin_masked_only', 'The log only has a masked VIN (' + masked[0] + '). It matches the file name VIN ' + vin + ' on the last 8 characters.']); }
    if (!cands.length) flags.push(['warn', 'no_vin', 'No VIN found in the log']);
    return { vin: vin, vin_masked: masked.length ? masked[0] : null, vin_from_file_name: fnVin, candidates: cands, conflicts: conflicts, flags: flags };
  }
  function describeVin(c) {
    var parts = [];
    var ls = c.found_in.filter(function (f) { return f.line !== null; }).map(function (f) { return f.line + (f.where === 'vin_line_masked' ? ' (masked)' : ''); });
    if (ls.length) parts.push('log line' + (ls.length > 1 ? 's' : '') + ' ' + ls.slice(0, 8).join(', ') + (ls.length > 8 ? ' +' + (ls.length - 8) + ' more' : ''));
    if (c.found_in.some(function (f) { return f.where === 'file_name'; })) parts.push('file name');
    return c.vin + ' (' + parts.join('; ') + ')';
  }
  function applyVinChoice(res, vin, by, at) {
    var s = res.session;
    by = by || 'user'; at = at === undefined ? null : at;
    vin = (vin || '').trim().toUpperCase();
    var known = s.vin_candidates.filter(function (c) { return c.vin === vin; });
    s.vin = vin; s.vin_check_digit_ok = vinCheckDigitOk(vin); s.vin_needs_confirmation = false;
    s.vin_selection = { vin: vin, by: by, at: at };
    res.flags = res.flags.filter(function (f) { return ['vin_check_digit', 'vin_chosen', 'vin_not_in_log'].indexOf(f.code) < 0; });
    var who = by === 'user' ? 'you' : '--vin on the command line';
    res.flags.push({ level: 'info', code: 'vin_chosen', message: 'VIN ' + vin + ' was chosen by ' + who + (at ? ' on ' + at : ''), line: null });
    if (!known.length || !known.some(function (c) { return c.in_log; }))
      res.flags.push({ level: 'warn', code: 'vin_not_in_log', message: 'The chosen VIN ' + vin + ' does not appear in the log', line: null });
    if (s.vin_check_digit_ok === false)
      res.flags.push({ level: 'warn', code: 'vin_check_digit', message: 'VIN ' + vin + ' fails the check-digit test (position 9)', line: null });
    return res;
  }
  var RE_RESULT_KV = /^(?:Test\s+)?(?:Result|Status|Outcome)\s*[:=]\s*(.+?)\s*$/i;
  var RE_RESULT_WORD = /\b(PASS(?:ED)?|FAIL(?:ED|URE|S)?|SUCCESS(?:FUL(?:LY)?)?|UNSUCCESSFUL(?:LY)?|COMPLETED?|INCOMPLETE|NOT COMPLETED?|ABORTED|ERROR)\b/i;
  function testResultValue(s) {
    var m = RE_RESULT_KV.exec(s);
    if (m) return m[1];
    if (RE_RESULT_WORD.test(s)) return s;
    return null;
  }
  function testCategory(name) {
    var n = name.toLowerCase();
    if (n === 'self test') return 'self_test';
    if (n.indexOf('programming') >= 0 || n.indexOf('pmi') >= 0 || n.indexOf('module update') >= 0) return 'programming';
    if (n.indexOf('pats') >= 0) return 'pats';
    if (n.indexOf('datalogger') >= 0) return 'datalogger';
    if (['power balance', 'relative compression', 'injector', 'misfire', 'fuel system', 'cylinder', 'compression'].some(function (k) { return n.indexOf(k) >= 0; })) return 'engine_test';
    if (['calibration', 'aiming', 'idn', 'characterization', 'relearn', 'reset', 'learn'].some(function (k) { return n.indexOf(k) >= 0; })) return 'calibration_routine';
    return 'other';
  }

  function vinCheckDigitOk(vin) {
    if (!vin || vin.length !== 17 || !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return null;
    var total = 0;
    for (var i = 0; i < 17; i++) total += VIN_VALUES[vin[i]] * VIN_WEIGHTS[i];
    var r = total % 11;
    return vin[8] === (r === 10 ? 'X' : String(r));
  }

  function normalizeLines(text) {
    text = text.replace(/\ufeff/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\u00a0/g, ' ');
    text = text.replace(/\u2028/g, '\n').replace(/\u000b/g, '\n');
    return text.split('\n').map(function (l) { return l.replace(/\s+$/, ''); });
  }

  function rejoinWrappedLines(lines) {
    var out = [], joined = 0;
    lines.forEach(function (line) {
      var s = line.trim();
      var prev = out.length ? out[out.length - 1] : null;
      if (prev !== null && s && prev.length >= 60 && !RE_LINE_START.test(s) &&
        (RE_DTC.test(prev) || prev.indexOf('Note:') === 0 || prev.indexOf('Selected Parameters') === 0)) {
        out[out.length - 1] = prev.replace(/\s+$/, '') + ' ' + s;
        joined++;
      } else out.push(line);
    });
    return [out, joined];
  }

  function emptyDtc() {
    return { code: null, ftb: null, status_byte: null, dtc: null, module: null, description: null, failure_type: null,
      status: null, warning_lamp: null, mil: null, status_text: null, note: null, line: null, raw: null };
  }

  function parseDtcLine(m, n, raw) {
    var code = m[1], ftb = m[2] === undefined ? null : m[2], sb = m[3] === undefined ? null : m[3];
    var rest = m[5] === undefined ? null : m[5];
    var d = emptyDtc();
    d.code = code; d.ftb = ftb; d.status_byte = sb; d.dtc = code + (ftb ? ':' + ftb : ''); d.module = m[4].trim();
    d.line = n; d.raw = raw.trim();
    if (rest) {
      var u = RE_UDS_STATUS.exec(rest);
      var o = u ? null : RE_OLD_STATUS.exec(rest);
      if (u) {
        var pre = u[1];
        d.status = u[2].trim(); d.warning_lamp = !!u[3]; d.status_text = u[4].trim();
        if (ftb !== null && pre.indexOf(' - ') >= 0) {
          var sp = rsplitOnce(pre, ' - ');
          d.description = sp[0].trim(); d.failure_type = sp[1].trim();
        } else d.description = pre.trim();
      } else if (o) {
        d.description = o[1].trim();
        var st = o[2].trim();
        d.status_text = st;
        if (st.indexOf('No Status Available') >= 0) d.status = 'No Status Available';
        else if (/Previously Set \(DTC\) Not Present/.test(st)) d.status = 'Previously Set, Not Present';
        else if (/\(DTC\) present at time of request/i.test(st)) d.status = 'Present at time of request';
        var mm = /\(MIL\) (On|Off)/.exec(st);
        if (mm) d.mil = mm[1];
      } else {
        var desc = rest.trim();
        var tail = ' - No Additional Failure Type Information for this (DTC)';
        if (ftb !== null && desc.length >= tail.length && desc.slice(-tail.length) === tail) {
          var sp2 = rsplitOnce(desc, ' - ');
          desc = sp2[0]; d.failure_type = sp2[1];
        }
        d.description = desc;
      }
    }
    return d;
  }

  function cmpStatus(d) { if (!d) return null; if (d.status) return d.status; return d.status_byte ? 'status byte ' + d.status_byte : null; }
  function newRead(kind, label, n, priorTs, module, dtcType) {
    return { read_id: null, kind: kind, label: label, module: module === undefined ? null : module,
      dtc_type: dtcType === undefined ? null : dtcType, line_start: n, line_end: n, prior_timestamp: priorTs,
      next_timestamp: null, test_id: null, passed_modules: [], not_responding: [], dtcs: [], pending: [],
      permanent: [], cleared: [], snapshots: [] };
  }

  function cmpRow(a, b) {
    var src = a || b;
    return { module: src.module, dtc: src.dtc, description: src.description || (b ? b.description : null) || null,
      initial_status: cmpStatus(a), final_status: cmpStatus(b),
      initial_line: a ? a.line : null, final_line: b ? b.line : null };
  }

  function parseLog(text, fileName, sourceFormat) {
    fileName = fileName || ''; sourceFormat = sourceFormat || 'txt';
    var lines = normalizeLines(text);
    var flags = [], rejoined = 0;
    if (sourceFormat === 'pdf') { var rj = rejoinWrappedLines(lines); lines = rj[0]; rejoined = rj[1]; }
    function flag(level, code, message, line) { flags.push({ level: level, code: code, message: message, line: line === undefined ? null : line }); }

    var header = { ids_software_version: null, strategy: null, filename: null, module_part_number: null };
    var vehicleBlocks = [], curVehicle = null, modules = {}, moduleOrder = [], events = [], reads = [];
    var unparsed = 0, unparsedLines = [];
    var firstEventSeen = false, lastTs = null, cur = null, sub = null, equipGroup = null, lastDtc = null;

    function closeRead() { if (cur !== null) reads.push(cur); cur = null; sub = null; lastDtc = null; }
    function moduleEntry(name) {
      if (!Object.prototype.hasOwnProperty.call(modules, name)) {
        modules[name] = { module: name, equipment: null, network_test: null, attributes: {} };
        moduleOrder.push(name);
      }
      return modules[name];
    }
    var IGNORE = ['Select Option', 'EXIT', 'ABORT', 'Keypad', 'Hold (saves recordings).', 'Complete (deletes recordings).',
      'Delete (deletes session).', 'Restoring Configuration Model', 'System :'];

    for (var idx = 0; idx < lines.length; idx++) {
      var n = idx + 1, raw = lines[idx], line = raw.trim();
      if (!line) continue;
      var m = RE_EVENT.exec(line);
      var ms = m ? null : RE_SESSION.exec(line);
      var mc = (m || ms) ? null : RE_CLOCK.exec(line);
      var ts;
      if (m || ms) {
        closeRead();
        if (m) {
          ts = toIso(m[3], m[4], m[5], m[6], m[7], m[8], m[9]);
          events.push({ type: 'test', name: m[1].trim(), action: m[2].toLowerCase(), timestamp: ts, precision: 'second', line: n, raw: line });
        } else {
          ts = toIso(ms[2], ms[3], ms[4], ms[5], ms[6], ms[7], ms[8]);
          events.push({ type: 'session', name: 'Session', action: ms[1].toLowerCase(), timestamp: ts, precision: 'second', line: n, raw: line });
        }
        firstEventSeen = true; lastTs = ts;
        continue;
      }
      if (mc) {
        ts = null;
        var mon = mc[5].toLowerCase();
        if (MONTHS.indexOf(mon) >= 0) ts = toIso(MONTHS.indexOf(mon) + 1, mc[6], mc[7], mc[1], mc[2], 0, mc[3]);
        events.push({ type: 'clock', name: 'Clock', action: 'note', timestamp: ts, precision: 'minute', line: n, raw: line });
        lastTs = ts || lastTs;
        continue;
      }
      var mv = RE_VEH_FIELD.exec(raw.charAt(0) === ' ' ? raw : line);
      if (mv && (mv[1] === 'Vehicle' || (curVehicle !== null && n - curVehicle._last <= 2))) {
        if (mv[1] === 'Vehicle') { closeRead(); curVehicle = { _last: n, line: n }; vehicleBlocks.push(curVehicle); }
        curVehicle[mv[1]] = mv[2]; curVehicle._last = n;
        continue;
      } else if (curVehicle !== null && n - curVehicle._last > 2) curVehicle = null;

      var mh = RE_SOFTWARE.exec(line);
      if (mh) { if (!header.ids_software_version) header.ids_software_version = mh[1]; continue; }
      if (!firstEventSeen) {
        var mp = RE_PCM_HDR.exec(line);
        if (mp) {
          var key = { 'Strategy': 'strategy', 'Filename': 'filename', 'Module Part Number': 'module_part_number' }[mp[1]];
          if (header[key] === null) header[key] = mp[2] || null;
          continue;
        }
        var ma = RE_MOD_ATTR.exec(line);
        if (ma) { moduleEntry(ma[1].trim()).attributes[ma[2].trim()] = ma[3]; continue; }
        var mst = RE_MOD_STATUS.exec(line);
        if (mst) { var e = moduleEntry(mst[3].trim()); e.equipment = capitalize(mst[1]); e.network_test = mst[2]; continue; }
      }
      var mb = RE_BARE_DTC.exec(line);
      if (mb) {
        if (cur === null || cur.kind !== 'network_test') { closeRead(); cur = newRead('network_test', 'Network test DTC list', n, lastTs); }
        var bd = emptyDtc();
        bd.code = mb[1]; bd.ftb = mb[2] === undefined ? null : mb[2]; bd.status_byte = mb[3] === undefined ? null : mb[3];
        bd.dtc = mb[1] + (bd.ftb ? ':' + bd.ftb : ''); bd.line = n; bd.raw = line;
        cur.dtcs.push(bd); cur.line_end = n;
        continue;
      }
      if (RE_ALL.test(line)) { closeRead(); cur = newRead('all_cmdtcs', 'All (CMDTCs)', n, lastTs, null, 'CMDTCs'); sub = 'dtcs'; continue; }
      if (RE_CLEARED.test(line)) {
        if (cur === null || cur.kind === 'network_test') { closeRead(); cur = newRead('cleared_only', 'Cleared (CMDTCs)', n, lastTs); }
        sub = 'cleared'; cur.line_end = n; continue;
      }
      if (RE_PENDING.test(line) && cur !== null) { sub = 'pending'; cur.line_end = n; continue; }
      if (RE_PERMANENT.test(line) && cur !== null) { sub = 'permanent'; cur.line_end = n; continue; }
      if (RE_SNAPSHOT.test(line) && cur !== null) { sub = 'snapshot'; cur.line_end = n; continue; }
      if (RE_EQUIP_HDR.test(line) && cur !== null) { sub = 'equip'; equipGroup = capitalize(line.split(' ')[0]); cur.line_end = n; continue; }
      var mr = RE_MODREAD.exec(line);
      if (mr && line.indexOf('All (') !== 0 && line.indexOf('Cleared (') !== 0) {
        closeRead();
        var prefix = mr[1].trim();
        var mm2 = /^\(([^()]+)\)(?: \((KOEO|KOER)\))?$/.exec(prefix);
        cur = newRead('module_read', line, n, lastTs, mm2 ? mm2[1] : null, mr[2]);
        sub = 'dtcs';
        continue;
      }
      if (cur !== null && cur.kind !== 'network_test') {
        var md = RE_DTC.exec(line);
        if (md) {
          cur.line_end = n;
          if (sub === 'snapshot') {
            cur.snapshots.push({ dtc: md[1] + (md[2] ? ':' + md[2] : ''), module: md[4].trim(), line: n });
            continue;
          }
          var dd = parseDtcLine(md, n, line);
          var target = ['dtcs', 'pending', 'permanent', 'cleared'].indexOf(sub) >= 0 ? sub : 'dtcs';
          cur[target].push(dd); lastDtc = dd;
          continue;
        }
        var mpf = RE_PASSFAIL.exec(line);
        if (mpf) {
          cur.line_end = n;
          var result = mpf[1], mod = mpf[2].trim();
          if (sub === 'equip') cur.not_responding.push({ group: equipGroup, result: result, module: mod });
          else if (result === 'Pass') cur.passed_modules.push(mod);
          else cur.not_responding.push({ group: null, result: result, module: mod });
          continue;
        }
        var mn = RE_NOTE.exec(line);
        if (mn && lastDtc !== null) { lastDtc.note = mn[1].trim(); cur.line_end = n; continue; }
        if (sub === 'snapshot' && line !== 'Select Option') continue;
        closeRead();
      }
      if (IGNORE.indexOf(line) >= 0) continue;
      unparsed++;
      if (unparsedLines.length < 200) unparsedLines.push({ line: n, text: line });
    }
    closeRead();

    reads.forEach(function (r, i) { r.read_id = 'R' + (i + 1); });
    var timed = events.filter(function (e) { return e.timestamp; });
    function nextTsAfter(lineNo, afterTs) {
      for (var i = 0; i < timed.length; i++) {
        var e = timed[i];
        if (e.line > lineNo && (afterTs == null || e.timestamp > afterTs)) return e.timestamp;
      }
      return null;
    }
    reads.forEach(function (r) { r.next_timestamp = nextTsAfter(r.line_end); });

    var vehicle = { model: null, engine_type: null, capacity: null, transmission: null, transaxle_type: null,
      fuel_type: null, emission_level: null, model_year: null, odometer: null, odometer_unit: null };
    var keymap = [['Vehicle', 'model'], ['Engine Type', 'engine_type'], ['Capacity', 'capacity'], ['Transmission', 'transmission'],
      ['Transaxle Type', 'transaxle_type'], ['Fuel Type', 'fuel_type'], ['Emission level', 'emission_level'], ['Model Year', 'model_year']];
    var vins = [], masked = [], ros = [], odos = [];
    vehicleBlocks.forEach(function (b) {
      keymap.forEach(function (kv) { if (b[kv[0]] && !vehicle[kv[1]]) vehicle[kv[1]] = b[kv[0]]; });
      if (b['(VIN)']) {
        var v = b['(VIN)'].trim();
        if (v.indexOf('#') >= 0) { if (masked.indexOf(v) < 0) masked.push(v); }
        else if (vins.indexOf(v) < 0) vins.push(v);
      }
      if (b['(RO)'] && ros.indexOf(b['(RO)']) < 0) ros.push(b['(RO)']);
      if (b.Odometer) odos.push(b.Odometer);
    });
    if (vehicle.model_year) { var my = /^(\d{4})/.exec(vehicle.model_year); if (my) vehicle.model_year = my[1]; }
    var bestOdo = null;
    for (var oi = 0; oi < odos.length; oi++) { var mo = /^([\d.,]+)\s*(mi|km)$/.exec(odos[oi]); if (mo) { bestOdo = [mo[1], mo[2]]; break; } }
    if (bestOdo) { vehicle.odometer = bestOdo[0]; vehicle.odometer_unit = bestOdo[1]; }
    else if (odos.length) { vehicle.odometer = odos[0].replace(/\.+$/, ''); flag('info', 'odometer_unit_missing', 'Odometer has no unit in the log: ' + odos[0]); }

    var vi = collectVins(lines, fileName);
    var vin = vi.vin, fnVin = vi.vin_from_file_name;
    vi.flags.forEach(function (fl) { flag(fl[0], fl[1], fl[2]); });
    var cd = vinCheckDigitOk(vin);
    if (cd === false) flag('warn', 'vin_check_digit', 'VIN ' + vin + ' fails the check-digit test (position 9)');

    function newTest(name, start, end, startLine, endLine) {
      return { test_id: null, name: name, category: testCategory(name), start: start, end: end, duration_seconds: null,
        end_logged: end !== null, start_line: startLine, end_line: endLine, result: null,
        result_line: null, result_lines: [], summary: null, facts: {}, details: [], dtc_read_ids: [] };
    }
    var tests = [], openStarts = [];
    events.forEach(function (e) {
      if (e.type !== 'test') return;
      if (e.action === 'start') { var t = newTest(e.name, e.timestamp, null, e.line, null); tests.push(t); openStarts.push(t); }
      else {
        var match = null;
        for (var i = openStarts.length - 1; i >= 0; i--) if (openStarts[i].name === e.name) { match = openStarts[i]; break; }
        if (match) {
          match.end = e.timestamp; match.end_logged = true; match.end_line = e.line;
          match.duration_seconds = isoDiffSeconds(match.start, match.end);
          openStarts.splice(openStarts.indexOf(match), 1);
        } else {
          tests.push(newTest(e.name, null, e.timestamp, null, e.line));
          flag('warn', 'exit_without_start', "'" + e.name + "' has an Exit at line " + e.line + ' but no Start', e.line);
        }
      }
    });
    tests.sort(function (a, b) { return (a.start_line || a.end_line) - (b.start_line || b.end_line); });
    tests.forEach(function (t, i) { t.test_id = 'T' + (i + 1); });

    var testStarts = events.filter(function (e) { return (e.type === 'test' && e.action === 'start') || (e.type === 'session' && e.action === 'ended'); });
    var readLines = {}, vehLines = {};
    reads.forEach(function (r) { for (var l = r.line_start; l <= r.line_end; l++) readLines[l] = 1; });
    vehicleBlocks.forEach(function (b) { for (var l = b.line; l <= b._last; l++) vehLines[l] = 1; });
    var noExit = [];
    tests.forEach(function (t) {
      if (t.start_line === null) return;
      var winEnd;
      if (t.end_line) winEnd = t.end_line;
      else {
        var nxt = testStarts.filter(function (e) { return e.line > t.start_line; }).map(function (e) { return e.line; });
        winEnd = nxt.length ? Math.min.apply(null, nxt) - 1 : lines.length;
        noExit.push(t);
      }
      reads.forEach(function (r) { if (t.start_line < r.line_start && r.line_start <= winEnd) r.test_id = t.test_id; });
      var details = [];
      for (var ln = t.start_line + 1; ln < (t.end_line ? winEnd : winEnd + 1); ln++) {
        if (readLines[ln] || vehLines[ln]) continue;
        var s = lines[ln - 1].trim();
        if (!s || SKIP_DETAIL.test(s) || RE_EVENT.test(s) || RE_SESSION.test(s)) continue;
        if (RE_CLOCK.test(s) || RE_PID.test(s) || s === 'EXIT' || s === 'ABORT') continue;
        if (/^(The (first|last) time|This is the first time)/.test(s)) continue;
        FACT_PATTERNS.forEach(function (fp) {
          var fm = fp[0].exec(s);
          if (fm) {
            var val = fm[fm.length - 1];
            if (fp[1] === 'filename_used') val = fm[1] + ': ' + fm[2];
            if (!t.facts[fp[1]]) t.facts[fp[1]] = [];
            if (t.facts[fp[1]].indexOf(val) < 0) t.facts[fp[1]].push(val);
          }
        });
        var resVal = testResultValue(s);
        if (resVal !== null) { t.result_lines.push({ line: ln, text: s }); t.result = resVal; t.result_line = ln; }
        if (details.indexOf(s) < 0) details.push(s);
      }
      t.details = details.slice(0, 60);
    });
    reads.forEach(function (r) { if (r.test_id) tests[parseInt(r.test_id.slice(1), 10) - 1].dtc_read_ids.push(r.read_id); });
    tests.forEach(function (t) {
      if (t.category === 'self_test') {
        var rr = reads.filter(function (r) { return t.dtc_read_ids.indexOf(r.read_id) >= 0 && r.kind === 'all_cmdtcs'; });
        if (rr.length) {
          var r0 = rr[0];
          var mods = uniq(r0.dtcs.map(function (d) { return d.module; }));
          t.summary = r0.dtcs.length + ' DTC(s) in ' + mods.length + ' module(s); ' + r0.passed_modules.length + ' module(s) passed';
        }
      } else if (t.facts.module_update) t.summary = 'Module update: ' + t.facts.module_update.join(', ');
    });
    if (noExit.length) flag('info', 'tests_without_exit', noExit.length + ' test(s) have a Start but no Exit in the log, so their end time and duration are left blank: ' +
      noExit.map(function (t) { return t.name + ' (line ' + t.start_line + ')'; }).join(', '));

    var full = reads.filter(function (r) { return r.kind === 'all_cmdtcs'; });
    var network = reads.filter(function (r) { return r.kind === 'network_test'; });
    var initial = null;
    var firstTest = null;
    for (var ti = 0; ti < tests.length; ti++) if (tests[ti].start_line !== null) { firstTest = tests[ti]; break; }
    var firstFullIsFirstWork = full.length > 0 && (firstTest === null || firstTest.start_line > full[0].line_start ||
      (firstTest.category === 'self_test' && full[0].test_id === firstTest.test_id));
    var r0;
    if (full.length && (firstFullIsFirstWork || !network.length)) {
      r0 = full[0];
      initial = { source: 'self_test', read_id: r0.read_id, label: r0.label, time_ref: r0.prior_timestamp, line: r0.line_start,
        dtcs: r0.dtcs, pending: r0.pending, permanent: r0.permanent };
      if (!firstFullIsFirstWork) flag('warn', 'work_before_first_scan', "'" + firstTest.name + "' ran before the first full self-test, so these initial DTCs may not be the vehicle's as-received codes", firstTest.start_line);
      if (network.length) {
        var scodes = r0.dtcs.map(function (d) { return d.dtc; });
        var missing = uniq(network[0].dtcs.map(function (d) { return d.dtc; })).filter(function (c) { return scodes.indexOf(c) < 0; });
        if (missing.length) flag('info', 'network_codes_not_in_first_scan', 'Network test listed ' + missing.join(', ') + ', but the first full self-test (' + r0.read_id + ', line ' + r0.line_start + ') did not report them', r0.line_start);
      }
    } else if (network.length) {
      r0 = network[0];
      var dtcs = r0.dtcs.map(function (d) { var c = Object.assign({}, d); c.matched_from = null; return c; });
      var enriched = 0;
      if (full.length) {
        var pool = full[0].dtcs;
        dtcs.forEach(function (d) {
          var cands = pool.filter(function (p) { return p.dtc === d.dtc && p.status_byte === d.status_byte; });
          if (cands.length === 1) {
            var c = cands[0];
            ['module', 'description', 'failure_type', 'status', 'warning_lamp', 'mil', 'status_text'].forEach(function (k) { d[k] = c[k]; });
            d.matched_from = full[0].read_id + ' line ' + c.line;
            enriched++;
          }
        });
      }
      initial = { source: 'network_test', read_id: r0.read_id, label: r0.label, time_ref: r0.prior_timestamp, line: r0.line_start,
        dtcs: dtcs, pending: [], permanent: [] };
      if (full.length) flag('warn', 'initial_from_network_test', "'" + firstTest.name + "' ran before the first full self-test, so the initial DTCs are the network test list (codes only). " +
        enriched + ' of ' + dtcs.length + ' were matched to a module and description from the later self-test ' + full[0].read_id + ' (same code and status byte).', r0.line_start);
      else flag('warn', 'initial_from_network_test', 'No full self-test read in this log. Initial DTCs come from the network test list, which has no module or description.', r0.line_start);
    } else flag('warn', 'no_initial_scan', 'No DTC read found in this log');

    function finalFrom(rl) {
      return { source: 'self_test', read_id: rl.read_id, label: rl.label, time_ref: rl.prior_timestamp, next_time_ref: rl.next_timestamp,
        line: rl.line_start, dtcs: rl.dtcs, pending: rl.pending, permanent: rl.permanent, ids_cleared_list: rl.cleared };
    }
    var final = null;
    if (full.length >= 2) {
      var rl = full[full.length - 1];
      final = finalFrom(rl);
      var later = reads.filter(function (r) { return r.line_start > rl.line_end && (r.kind === 'module_read' || r.kind === 'cleared_only'); });
      if (later.length) flag('info', 'module_reads_after_final', 'After the final full scan (' + rl.read_id + ') the log has ' + later.length + ' module-only read(s): ' +
        later.map(function (r) { return r.read_id + ' ' + r.label; }).join(', '));
    } else if (full.length === 1 && initial && initial.source === 'network_test') final = finalFrom(full[0]);
    else if (full.length === 1) flag('warn', 'no_final_scan', 'Only one full self-test read (All CMDTCs) is in this log, so there is no separate final scan.');

    var comparison = null;
    if (initial && final) {
      var useModule = initial.source !== 'network_test';
      var key2 = function (d) { return (useModule ? (d.module || '') + '|' : '') + d.dtc; };
      var ik = {}, ikOrder = [], fk = {}, fkOrder = [];
      initial.dtcs.forEach(function (d) { var k = key2(d); if (!(k in ik)) { ik[k] = d; ikOrder.push(k); } });
      final.dtcs.forEach(function (d) { var k = key2(d); if (!(k in fk)) { fk[k] = d; fkOrder.push(k); } });
      comparison = {
        match_on: useModule ? 'module + DTC (code and failure-type byte); status byte ignored' : 'DTC code only (initial list has no modules)',
        cleared: ikOrder.filter(function (k) { return !(k in fk); }).map(function (k) { return cmpRow(ik[k], null); }),
        remaining: ikOrder.filter(function (k) { return k in fk; }).map(function (k) { return cmpRow(ik[k], fk[k]); }),
        'new': fkOrder.filter(function (k) { return !(k in ik); }).map(function (k) { return cmpRow(null, fk[k]); })
      };
    }

    var tss = events.filter(function (e) { return e.timestamp; }).map(function (e) { return e.timestamp; });
    var dates = uniq(tss.map(function (t) { return t.slice(0, 10); })).sort();
    if (dates.length > 1) flag('info', 'multi_day', 'This log covers ' + dates.length + ' dates: ' + dates.join(', '));
    if (rejoined) flag('info', 'pdf_rejoined_lines', 'PDF input: ' + rejoined + ' wrapped line(s) were re-joined');
    var resumed = events.filter(function (e) { return e.type === 'session' && e.action === 'resumed'; }).length;
    var sorted = tss.slice().sort();
    return {
      schema_version: SCHEMA_VERSION, parser_version: PARSER_VERSION,
      source: { file_name: basename(fileName), format: sourceFormat, line_count: lines.length, unrecognized_line_count: unparsed, unrecognized_lines: unparsedLines },
      session: { vin: vin, vin_masked: vi.vin_masked, vin_from_file_name: fnVin, vin_check_digit_ok: cd,
        vin_candidates: vi.candidates, vin_conflicts: vi.conflicts, vin_needs_confirmation: vi.conflicts.length > 0,
        vin_selection: { vin: vin, by: vin ? 'log' : null, at: null },
        ro_number: ros.length ? ros[0] : null, ids_software_version: header.ids_software_version,
        pcm_strategy: header.strategy, pcm_filename: header.filename, pcm_module_part_number: header.module_part_number,
        first_timestamp: sorted.length ? sorted[0] : null, last_timestamp: sorted.length ? sorted[sorted.length - 1] : null,
        dates: dates, times_resumed: resumed },
      vehicle: vehicle,
      modules: moduleOrder.map(function (k) { return modules[k]; }),
      events: events, dtc_reads: reads, initial_scan: initial, final_scan: final, comparison: comparison, tests: tests, flags: flags
    };
  }

  /* ------------------------------------------------------------------ */
  /* Input readers: docx (zip + XML) and Google-Docs style PDF            */
  /* ------------------------------------------------------------------ */
  function bytesToLatin1(u8) {
    var out = [], CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) out.push(String.fromCharCode.apply(null, u8.subarray(i, i + CH)));
    return out.join('');
  }
  function latin1ToBytes(s) { var u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xFF; return u; }

  /* Small pure-JS inflate (RFC 1951), used when DecompressionStream is missing. */
  function inflateRaw(data) {
    var pos = 0, bitBuf = 0, bitCnt = 0, out = new Uint8Array(Math.max(1024, data.length * 4)), outLen = 0;
    function need(n) { while (bitCnt < n) { if (pos >= data.length) throw new Error('inflate: unexpected end'); bitBuf |= data[pos++] << bitCnt; bitCnt += 8; } }
    function bits(n) { need(n); var v = bitBuf & ((1 << n) - 1); bitBuf >>>= n; bitCnt -= n; return v; }
    function put(b) { if (outLen >= out.length) { var o = new Uint8Array(out.length * 2); o.set(out); out = o; } out[outLen++] = b; }
    function build(lengths) {
      var counts = new Uint16Array(16), offs = new Uint16Array(16), syms = new Uint16Array(lengths.length);
      for (var i = 0; i < lengths.length; i++) counts[lengths[i]]++;
      counts[0] = 0;
      for (var j = 1; j < 16; j++) offs[j] = offs[j - 1] + counts[j - 1];
      for (var k = 0; k < lengths.length; k++) if (lengths[k]) syms[offs[lengths[k]]++] = k;
      return { counts: counts, syms: syms };
    }
    function decode(h) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len < 16; len++) {
        code |= bits(1); var count = h.counts[len];
        if (code - count < first) return h.syms[index + (code - first)];
        index += count; first += count; first <<= 1; code <<= 1;
      }
      throw new Error('inflate: bad code');
    }
    var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    var fixedL, fixedD;
    var last;
    do {
      last = bits(1); var type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        var len = data[pos] | (data[pos + 1] << 8); pos += 4;
        for (var i = 0; i < len; i++) put(data[pos++]);
      } else {
        var lh, dh;
        if (type === 1) {
          if (!fixedL) {
            var l = new Uint8Array(288), q;
            for (q = 0; q < 144; q++) l[q] = 8; for (; q < 256; q++) l[q] = 9; for (; q < 280; q++) l[q] = 7; for (; q < 288; q++) l[q] = 8;
            fixedL = build(l); var dl = new Uint8Array(30); for (q = 0; q < 30; q++) dl[q] = 5; fixedD = build(dl);
          }
          lh = fixedL; dh = fixedD;
        } else if (type === 2) {
          var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
          var ORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
          var cl = new Uint8Array(19);
          for (var a = 0; a < hclen; a++) cl[ORD[a]] = bits(3);
          var ch = build(cl), lens = new Uint8Array(hlit + hdist), z = 0;
          while (z < hlit + hdist) {
            var sym = decode(ch);
            if (sym < 16) lens[z++] = sym;
            else if (sym === 16) { var prev = lens[z - 1], r = 3 + bits(2); while (r--) lens[z++] = prev; }
            else if (sym === 17) { var r2 = 3 + bits(3); while (r2--) lens[z++] = 0; }
            else { var r3 = 11 + bits(7); while (r3--) lens[z++] = 0; }
          }
          lh = build(lens.subarray(0, hlit)); dh = build(lens.subarray(hlit));
        } else throw new Error('inflate: bad block type');
        for (;;) {
          var s = decode(lh);
          if (s < 256) put(s);
          else if (s === 256) break;
          else {
            s -= 257; var length = LBASE[s] + bits(LEXT[s]);
            var ds = decode(dh); var dist = DBASE[ds] + bits(DEXT[ds]);
            for (var c = 0; c < length; c++) put(out[outLen - dist]);
          }
        }
      }
    } while (!last);
    return out.subarray(0, outLen);
  }
  function inflateZlib(data) { return inflateRaw(data.subarray(2)); }

  async function inflate(data, raw) {
    if (typeof DecompressionStream !== 'undefined') {
      try {
        var ds = new DecompressionStream(raw ? 'deflate-raw' : 'deflate');
        var stream = new Blob([data]).stream().pipeThrough(ds);
        var buf = await new Response(stream).arrayBuffer();
        return new Uint8Array(buf);
      } catch (e) { /* fall back */ }
    }
    return raw ? inflateRaw(data) : inflateZlib(data);
  }

  async function unzipEntry(u8, wanted) {
    // find end of central directory
    var eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a zip / .docx file');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
    for (var e = 0; e < count; e++) {
      var nameLen = dv.getUint16(off + 28, true), extraLen = dv.getUint16(off + 30, true), comLen = dv.getUint16(off + 32, true);
      var method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), lho = dv.getUint32(off + 42, true);
      var name = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nameLen));
      if (name === wanted) {
        var lnl = dv.getUint16(lho + 26, true), lel = dv.getUint16(lho + 28, true);
        var start = lho + 30 + lnl + lel, comp = u8.subarray(start, start + csize);
        if (method === 0) return comp;
        if (method === 8) return await inflate(comp, true);
        throw new Error('Unsupported zip compression');
      }
      off += 46 + nameLen + extraLen + comLen;
    }
    throw new Error(wanted + ' not found in .docx');
  }

  function xmlUnescape(s) {
    return s.replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function docxXmlToText(xml) {
    var bm = /<w:body[^>]*>([\s\S]*)<\/w:body>/.exec(xml);
    var body = bm ? bm[1] : xml, out = [];
    var pre = /<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g, pm;
    while ((pm = pre.exec(body))) {
      var p = pm[0], parts = [], tre = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g, tm;
      while ((tm = tre.exec(p))) {
        var t = tm[0];
        if (t.indexOf('<w:tab') === 0) parts.push('\t');
        else if (t.indexOf('<w:br') === 0 || t.indexOf('<w:cr') === 0) parts.push('\n');
        else parts.push(xmlUnescape(tm[1]));
      }
      out.push(parts.join(''));
    }
    return out.join('\n');
  }
  async function readDocx(u8) { var x = await unzipEntry(u8, 'word/document.xml'); return docxXmlToText(new TextDecoder('utf-8').decode(x)); }

  function utf16hex(h) {
    var s = '';
    for (var i = 0; i + 3 < h.length; i += 4) s += String.fromCharCode(parseInt(h.substr(i, 4), 16));
    return s;
  }
  function parseCmap(text) {
    var cmap = {}, m, b;
    var bc = /beginbfchar([\s\S]*?)endbfchar/g;
    while ((b = bc.exec(text))) { var re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g; while ((m = re.exec(b[1]))) cmap[parseInt(m[1], 16)] = utf16hex(m[2]); }
    var br = /beginbfrange([\s\S]*?)endbfrange/g;
    while ((b = br.exec(text))) {
      var re2 = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]+>|\[[^\]]*\])/g;
      while ((m = re2.exec(b[1]))) {
        var lo = parseInt(m[1], 16), hi = parseInt(m[2], 16), dst = m[3];
        if (dst.charAt(0) === '[') { var items = dst.match(/<([0-9A-Fa-f]+)>/g) || []; items.forEach(function (it, i) { cmap[lo + i] = utf16hex(it.slice(1, -1)); }); }
        else { var base = parseInt(dst.slice(1, -1), 16); for (var c = lo; c <= hi; c++) cmap[c] = String.fromCharCode(base + (c - lo)); }
      }
    }
    return cmap;
  }
  var PDF_ESC = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
  function decodePdfString(tok, cmap, twoByte) {
    var codes = [], i;
    if (tok.charAt(0) === '<') {
      var h = tok.slice(1, -1).replace(/\s/g, '');
      if (twoByte) for (i = 0; i + 3 < h.length; i += 4) codes.push(parseInt(h.substr(i, 4), 16));
      else for (i = 0; i + 1 < h.length; i += 2) codes.push(parseInt(h.substr(i, 2), 16));
    } else {
      var s = tok.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, function (_, g) { return g in PDF_ESC ? PDF_ESC[g] : String.fromCharCode(parseInt(g, 8) & 0xFF); });
      for (i = 0; i < s.length; i++) codes.push(s.charCodeAt(i));
      if (twoByte) { var c2 = []; for (i = 0; i + 1 < codes.length; i += 2) c2.push((codes[i] << 8) + codes[i + 1]); codes = c2; }
    }
    if (cmap) return codes.map(function (c) { return cmap[c] || ''; }).join('');
    return codes.map(function (c) { return String.fromCharCode(c); }).join('');
  }
  var TOKEN = /\[(?:[^\]\\]|\\[\s\S])*\]|<[0-9A-Fa-f\s]*>|\((?:[^()\\]|\\[\s\S])*\)|\/[^\s\/\[\]()<>]+|-?\d*\.?\d+(?:[eE]-?\d+)?|[A-Za-z'"*]+/g;
  function pdfContentLines(content, resmap, fonts) {
    var runs = [], stack = [], ctmE = 0, ctmF = 0, curCmap = null, twoByte = false, nums = [], ty = 0, runText = [], m;
    function flush() { if (runText.length) { runs.push([ctmF + ty, ctmE, runText.join('')]); runText = []; } }
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(content))) {
      var t = m[0];
      if (/^-?\d*\.?\d+/.test(t)) { nums.push(parseFloat(t)); continue; }
      var c0 = t.charAt(0);
      if (c0 === '/' || c0 === '(' || c0 === '<' || c0 === '[') { nums.push(t); continue; }
      var op = t, L = nums.length;
      if (op === 'q') stack.push([ctmE, ctmF]);
      else if (op === 'Q') { if (stack.length) { var p = stack.pop(); ctmE = p[0]; ctmF = p[1]; } }
      else if (op === 'cm' && L >= 6) { var a = nums.slice(-6); if (a.every(function (v) { return typeof v === 'number'; })) { ctmE += a[4]; ctmF += a[5]; } }
      else if (op === 'BT') ty = 0;
      else if (op === 'ET') flush();
      else if (op === 'Tf' && L >= 2 && typeof nums[L - 2] === 'string') {
        var ref = resmap[nums[L - 2].slice(1)];
        if (ref !== undefined && fonts[ref]) { curCmap = fonts[ref][0]; twoByte = fonts[ref][1]; } else { curCmap = null; twoByte = false; }
      } else if ((op === 'Td' || op === 'TD') && L >= 2 && typeof nums[L - 1] === 'number') {
        if (Math.abs(nums[L - 1]) > 0.01 && runText.length) flush();
        ty += nums[L - 1];
      } else if (op === 'Tm' && L >= 6) { flush(); ty = typeof nums[L - 1] === 'number' ? nums[L - 1] : 0; }
      else if (op === 'T*') flush();
      else if ((op === 'Tj' || op === "'" || op === '"') && L && typeof nums[L - 1] === 'string' && '(<'.indexOf(nums[L - 1].charAt(0)) >= 0)
        runText.push(decodePdfString(nums[L - 1], curCmap, twoByte));
      else if (op === 'TJ' && L && typeof nums[L - 1] === 'string' && nums[L - 1].charAt(0) === '[') {
        var parts = nums[L - 1].match(/<[0-9A-Fa-f\s]*>|\((?:[^()\\]|\\[\s\S])*\)/g) || [];
        parts.forEach(function (s) { runText.push(decodePdfString(s, curCmap, twoByte)); });
      }
      nums = [];
    }
    flush();
    var lines = [], lastY = null;
    runs.forEach(function (r) {
      if (lastY !== null && Math.abs(r[0] - lastY) < 0.5 && lines.length) lines[lines.length - 1] += r[2];
      else lines.push(r[2]);
      lastY = r[0];
    });
    return lines;
  }
  async function readPdf(u8) {
    var data = bytesToLatin1(u8);
    var objs = {}, m, re = /(\d+)\s+(\d+)\s+obj\b([\s\S]*?)endobj/g;
    while ((m = re.exec(data))) objs[parseInt(m[1], 10)] = m[3];
    async function stream(obj) {
      var sm = /stream\r?\n([\s\S]*)endstream/.exec(obj || '');
      if (!sm) return '';
      var rawS = sm[1], head = obj.slice(0, obj.indexOf('stream'));
      if (head.indexOf('FlateDecode') >= 0) {
        try { return bytesToLatin1(await inflate(latin1ToBytes(rawS), false)); } catch (e) { return ''; }
      }
      return rawS;
    }
    var fonts = {};
    for (var num in objs) {
      var obj = objs[num];
      if (obj.indexOf('/Type /Font') >= 0 && obj.indexOf('/ToUnicode') >= 0) {
        var tm = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj);
        if (tm && objs[parseInt(tm[1], 10)] !== undefined) fonts[num] = [parseCmap(await stream(objs[parseInt(tm[1], 10)])), obj.indexOf('Identity-H') >= 0];
      }
    }
    var pages = [];
    function walk(nm) {
      var o = objs[nm] || '';
      if (/\/Type\s*\/Pages\b/.test(o)) {
        var kids = /\/Kids\s*\[([\s\S]*?)\]/.exec(o);
        if (kids) (kids[1].match(/(\d+)\s+0\s+R/g) || []).forEach(function (k) { walk(parseInt(k, 10)); });
      } else if (/\/Type\s*\/Page\b/.test(o)) pages.push(o);
    }
    var rootRef = null;
    for (var n2 in objs) if (/\/Type\s*\/Catalog/.test(objs[n2])) { var pm = /\/Pages\s+(\d+)\s+0\s+R/.exec(objs[n2]); rootRef = pm ? parseInt(pm[1], 10) : null; }
    if (rootRef !== null) walk(rootRef);
    var lines = [];
    for (var pi = 0; pi < pages.length; pi++) {
      var page = pages[pi], resmap = {};
      var fm = /\/Font\s*<<([\s\S]*?)>>/.exec(page);
      if (fm) { var fr = /\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+0\s+R/g, x; while ((x = fr.exec(fm[1]))) resmap[x[1]] = x[2]; }
      var cm = /\/Contents\s*(\[[\s\S]*?\]|\d+\s+0\s+R)/.exec(page), streams = [];
      if (cm) { var refs = cm[1].match(/(\d+)\s+0\s+R/g) || []; for (var ri = 0; ri < refs.length; ri++) streams.push(await stream(objs[parseInt(refs[ri], 10)])); }
      lines = lines.concat(pdfContentLines(streams.join('\n'), resmap, fonts));
    }
    return lines.join('\n');
  }

  function decodeText(u8) {
    if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8);
    if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); }
    catch (e) { return new TextDecoder('windows-1252').decode(u8); }
  }

  async function loadBytes(name, u8) {
    var lower = (name || '').toLowerCase();
    if (lower.slice(-5) === '.docx' || (u8[0] === 0x50 && u8[1] === 0x4B)) return [await readDocx(u8), 'docx'];
    if (lower.slice(-4) === '.pdf' || bytesToLatin1(u8.subarray(0, 5)) === '%PDF-') return [await readPdf(u8), 'pdf'];
    return [decodeText(u8), 'txt'];
  }
  async function extractBytes(name, u8) { var r = await loadBytes(name, u8); return parseLog(r[0], name, r[1]); }

  /* ------------------------------------------------------------------ */
  /* Tables for CSV export (same columns as the CLI)                       */
  /* ------------------------------------------------------------------ */
  var DTC_COLS = ['file', 'vin', 'scan', 'read_id', 'list', 'module', 'dtc', 'code', 'ftb', 'status_byte', 'description',
    'failure_type', 'status', 'warning_lamp', 'mil', 'status_text', 'note', 'line'];
  var TEST_COLS = ['file', 'vin', 'test_id', 'name', 'category', 'start', 'end', 'duration_seconds', 'end_logged',
    'result', 'result_line', 'summary', 'facts', 'dtc_read_ids', 'start_line', 'end_line'];
  var EVENT_COLS = ['file', 'vin', 'line', 'timestamp', 'precision', 'type', 'name', 'action', 'detail'];
  var SUMMARY_COLS = ['file', 'vin', 'vin_chosen_by', 'vin_needs_confirmation', 'vehicle', 'model_year', 'odometer', 'ids_version', 'ro_number', 'first_timestamp',
    'last_timestamp', 'initial_source', 'initial_dtc_count', 'final_dtc_count', 'cleared', 'remaining', 'new', 'tests_run', 'warnings'];

  function dtcRows(res) {
    var f = res.source.file_name, vin = res.session.vin, rows = [];
    [['initial_scan', 'initial'], ['final_scan', 'final']].forEach(function (sc) {
      var s = res[sc[0]]; if (!s) return;
      var lists = ['dtcs', 'pending', 'permanent'].concat(sc[0] === 'final_scan' ? ['ids_cleared_list'] : []);
      lists.forEach(function (lst) {
        (s[lst] || []).forEach(function (d) {
          var r = { file: f, vin: vin, scan: sc[1], read_id: s.read_id, list: lst };
          DTC_COLS.slice(5).forEach(function (c) { r[c] = d[c] === undefined ? null : d[c]; });
          rows.push(r);
        });
      });
    });
    return rows;
  }
  function testRows(res) {
    var f = res.source.file_name, vin = res.session.vin;
    return res.tests.map(function (t) {
      var r = { file: f, vin: vin };
      TEST_COLS.slice(2).forEach(function (c) {
        var v = t[c];
        if (c === 'facts') v = Object.keys(t.facts).map(function (k) { return k + '=' + t.facts[k].join(' | '); }).join('; ');
        else if (c === 'dtc_read_ids') v = v.join(' ');
        r[c] = v === undefined ? null : v;
      });
      return r;
    });
  }
  function timeline(res) {
    var items = [];
    res.events.forEach(function (e) {
      var detail = e.type === 'test' ? e.name + ' ' + (e.action === 'start' ? 'started' : 'exited') : e.type === 'session' ? 'Session ' + e.action : 'Clock time logged';
      items.push({ line: e.line, timestamp: e.timestamp, precision: e.precision, type: e.type, name: e.name, action: e.action, detail: detail });
    });
    res.dtc_reads.forEach(function (r) {
      var detail = r.label + ': ' + r.dtcs.length + ' DTC(s)';
      if (r.cleared.length) detail += ', IDS cleared list ' + r.cleared.length;
      items.push({ line: r.line_start, timestamp: null, precision: null, type: 'dtc_read', name: r.read_id, action: r.kind, detail: detail });
    });
    items.sort(function (a, b) { return a.line - b.line; });
    return items;
  }
  function eventRows(res) {
    var f = res.source.file_name, vin = res.session.vin;
    return timeline(res).map(function (e) { var r = { file: f, vin: vin }; EVENT_COLS.slice(2).forEach(function (c) { r[c] = e[c]; }); return r; });
  }
  function summaryRow(res) {
    var s = res.session, v = res.vehicle, c = res.comparison;
    return { file: res.source.file_name, vin: s.vin || s.vin_masked, vin_chosen_by: s.vin_selection.by, vin_needs_confirmation: s.vin_needs_confirmation, vehicle: v.model, model_year: v.model_year,
      odometer: v.odometer ? (v.odometer + ' ' + (v.odometer_unit || '')).trim() : null, ids_version: s.ids_software_version,
      ro_number: s.ro_number, first_timestamp: s.first_timestamp, last_timestamp: s.last_timestamp,
      initial_source: res.initial_scan ? res.initial_scan.source : null,
      initial_dtc_count: res.initial_scan ? res.initial_scan.dtcs.length : null,
      final_dtc_count: res.final_scan ? res.final_scan.dtcs.length : null,
      cleared: c ? c.cleared.length : null, remaining: c ? c.remaining.length : null, 'new': c ? c['new'].length : null,
      tests_run: res.tests.length, warnings: res.flags.filter(function (f) { return f.level === 'warn'; }).length };
  }

  /* Module list for the Initial / Final scan reports: every module the scan covered, in log order,
     with its DTCs. Built only from the extracted JSON. */
  function scanModules(res, which) {
    var sc = which === 'final' ? res.final_scan : res.initial_scan;
    if (!sc) return null;
    var read = res.dtc_reads.filter(function (x) { return x.read_id === sc.read_id; })[0] || { passed_modules: [], not_responding: [] };
    var network = sc.source === 'network_test';
    var covered = [], failed = [];
    var add = function (list, m) { if (m && list.indexOf(m) < 0) list.push(m); };
    if (network) {
      res.modules.forEach(function (m) { if (m.network_test === 'Pass') add(covered, m.module); else if (m.network_test === 'Fail') add(failed, m.module); });
    } else {
      read.passed_modules.forEach(function (m) { add(covered, m); });
      read.not_responding.forEach(function (m) { add(failed, m.module); });
    }
    sc.dtcs.forEach(function (d) { add(covered, d.module); });
    failed = failed.filter(function (m) { return covered.indexOf(m) < 0; });
    var order = res.modules.map(function (m) { return m.module; });
    var rank = function (m) { var i = order.indexOf(m); return i < 0 ? order.length + covered.indexOf(m) : i; };
    covered.sort(function (a, b) { return rank(a) - rank(b); });
    failed.sort(function (a, b) { return rank(a) - rank(b); });
    var unidentified = sc.dtcs.filter(function (d) { return !d.module; });
    var mods = covered.map(function (m) {
      var ds = sc.dtcs.filter(function (d) { return d.module === m; });
      return { module: m, dtcs: ds, status: ds.length ? 'dtcs' : (network && unidentified.length ? 'none_identified' : 'none') };
    });
    return {
      which: which, source: sc.source, read_id: sc.read_id, modules: mods, unidentified: unidentified, ids_fail: failed,
      pending: sc.pending || [], permanent: sc.permanent || [],
      counts: { modules_scanned: covered.length, modules_with_dtcs: mods.filter(function (m) { return m.dtcs.length; }).length,
        total_dtcs: sc.dtcs.length, unidentified_dtcs: unidentified.length }
    };
  }
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    if (v === true) return 'True';
    if (v === false) return 'False';
    var s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(cols, rows) {
    return '\ufeff' + [cols.join(',')].concat(rows.map(function (r) { return cols.map(function (c) { return csvCell(r[c]); }).join(','); })).join('\r\n') + '\r\n';
  }

  return { PARSER_VERSION: PARSER_VERSION, SCHEMA_VERSION: SCHEMA_VERSION, parseLog: parseLog, loadBytes: loadBytes,
    applyVinChoice: applyVinChoice, describeVin: describeVin, scanModules: scanModules,
    extractBytes: extractBytes, readPdf: readPdf, readDocx: readDocx, inflateRaw: inflateRaw,
    dtcRows: dtcRows, testRows: testRows, eventRows: eventRows, timeline: timeline, summaryRow: summaryRow, toCsv: toCsv,
    DTC_COLS: DTC_COLS, TEST_COLS: TEST_COLS, EVENT_COLS: EVENT_COLS, SUMMARY_COLS: SUMMARY_COLS };
}));
