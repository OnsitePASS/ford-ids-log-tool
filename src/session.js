/* IDS sessions: one way to open anything.
   Whatever is opened or dropped (a session .zip, a folder, loose files, or a mix) goes through intake():
     - text / Word / PDF logs  -> the Log Viewer (returned to app.js as File objects, read there as always)
     - .ddl / .pbl recordings  -> the Recordings page (classified by recordings.js: Datalogger, Power Balance, other)
     - the IDS session log (.trs): a session archive has no text log; its .trs file holds the same lines IDS prints in
       "IDS Log.txt". When a session has no text / Word / PDF log, its .trs is turned into that text and read as the log.
     - other setup files that IDS saves with recordings (.cfg .val .xml .fbk_xml .sav) are counted and otherwise ignored
     - a .zip is opened and its contents are sorted the same way; one level of zip inside a zip is opened too
   A "session" here is one container: a zip, a top-level folder, or the loose files of one drop.
   After the logs are read, commit() matches each recording to a log (VIN, then time, then "only one log") and hands the
   Datalogger recordings to the viewer. Nothing is uploaded; everything stays in this window. */
(function () {
  'use strict';
  var R = window.IDSRecordings;
  var LOG_RE = /\.(txt|text|log|docx|pdf)$/i, REC_RE = /\.(ddl|pbl)$/i, TRS_RE = /\.(trs|tro)$/i, ZIP_RE = /\.zip$/i, SIDE_RE = /\.(cfg|val|xml|trs|fbk_xml|sav)$/i;
  var S = { seq: 0, sessions: [], recs: [], listeners: [] };

  function base(p) { return String(p || '').replace(/^.*[\\/]/, ''); }
  function skip(name) { var b = base(name); return !b || /^\./.test(b) || /^~\$/.test(b) || /(^|\/)__MACOSX\//.test(name) || /\.DS_Store$/i.test(b) || b === 'Thumbs.db'; }
  function kindOf(name) { if (skip(name)) return 'skip'; if (LOG_RE.test(name)) return 'log'; if (REC_RE.test(name)) return 'rec'; if (TRS_RE.test(name)) return 'trs'; if (ZIP_RE.test(name)) return 'zip'; if (SIDE_RE.test(name)) return 'side'; return 'other'; }

  /* ---------- zip reading (central directory; stored or deflate; no zip64) ---------- */
  function zipList(u8) {
    var eocd = -1, i;
    for (i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) { eocd = i; break; }
    if (eocd < 0) throw new Error('not a zip file');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true), out = [];
    for (var e = 0; e < count; e++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var nl = dv.getUint16(off + 28, true), xl = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true), t = dv.getUint16(off + 12, true), d = dv.getUint16(off + 14, true);
      var name = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nl));
      out.push({ name: name, method: dv.getUint16(off + 10, true), csize: dv.getUint32(off + 20, true), usize: dv.getUint32(off + 24, true), lho: dv.getUint32(off + 42, true),
        mtime: new Date(1980 + (d >> 9), ((d >> 5) & 15) - 1, d & 31, t >> 11, (t >> 5) & 63, (t & 31) * 2).getTime() });
      off += 46 + nl + xl + cl;
    }
    return out;
  }
  async function zipRead(u8, e) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), lnl = dv.getUint16(e.lho + 26, true), lel = dv.getUint16(e.lho + 28, true), s = e.lho + 30 + lnl + lel, comp = u8.subarray(s, s + e.csize);
    if (e.method === 0) return comp;
    if (e.method !== 8) throw new Error('unsupported zip compression');
    if (typeof DecompressionStream !== 'undefined') {
      var ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(); w.write(comp); w.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    return window.IDSParser.inflateRaw(comp);
  }

  /* ---------- the IDS session log (.trs) ----------
     int32 record count, then that many records of two strings (tag, text). A string is one length byte (0xFF = a uint16
     length follows) then that many Windows-1252 bytes. The texts, one per line, are the lines of IDS Log.txt. */
  function trsLines(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = u8.length, count = dv.getUint32(0, true), p = 4, out = [], dec;
    try { dec = new TextDecoder('windows-1252'); } catch (e) { dec = new TextDecoder('latin1'); }
    function str() {
      if (p >= n) throw new Error('ends early');
      var L = u8[p++];
      if (L === 0xff) { if (p + 2 > n) throw new Error('ends early'); L = dv.getUint16(p, true); p += 2; if (L === 0xffff) { L = dv.getUint32(p, true); p += 4; } }
      if (p + L > n) throw new Error('ends early');
      var s = dec.decode(u8.subarray(p, p + L)); p += L; return s;
    }
    if (count < 1 || count > 2000000) throw new Error('not an IDS session log');
    for (var i = 0; i < count; i++) { var tag = str(), text = str(); if (i < 3 && !/^[A-Za-z_]{2,40}$/.test(tag)) throw new Error('not an IDS session log'); out.push(text); }
    if (p !== n) throw new Error('has ' + (n - p) + ' extra bytes');
    return out;
  }
  function trsToFile(u8, name, mtime) {
    var lines = trsLines(u8), b = base(name).replace(/\.(trs|tro)$/i, '');
    var f = new File([lines.join('\r\n') + '\r\n'], b + '_IDS session log.txt', { type: 'text/plain', lastModified: mtime || Date.now() });
    f.idsEntryPath = name; f.idsFromTrs = base(name); return f;
  }
  /* after a container is sorted: no text log in it -> its .trs becomes the log */
  function useTrs(c, ctx) {
    var t = c.trs || []; c.trs = [];
    if (!t.length) return;
    if (c.logNames.length) { c.side += t.length; return; }
    t.forEach(function (x) {
      try { var f = trsToFile(x.u8, x.name, x.mtime); f.idsContainer = c.id; c.logNames.push(f.name); c.fromTrs = (c.fromTrs || 0) + 1; ctx.logFiles.push(f); }
      catch (e) { c.side++; c.errors.push(base(x.name) + ': the session log could not be read (' + (e && e.message || e) + ')'); }
    });
  }

  /* ---------- engine of a session: "CM_ENGINE_SUB_TYPE,5.0L" in the .cfg IDS saves with it ---------- */
  function cfgEngine(u8) {
    try { var m = /^\s*CM_ENGINE_SUB_TYPE\s*,\s*([^\r\n]*)/mi.exec(new TextDecoder('latin1').decode(u8.subarray(0, Math.min(u8.length, 60000)))); return m ? m[1].trim() : ''; } catch (e) { return ''; }
  }
  function engineOf(r) {                      // "5.0L" for a recording: the session's .cfg first, then the file name (...~5.0L~...)
    var c = sessionOf(r), s = (c && c.engine) || (r.nameInfo && r.nameInfo.engine) || '';
    var m = /(\d+\.\d)\s*L/i.exec(s); return m ? m[1] + 'L' : s;
  }

  /* ---------- intake ---------- */
  function newContainer(name, kind) { var c = { id: ++S.seq, name: name, kind: kind, logNames: [], recIds: [], side: 0, other: 0, errors: [] }; S.sessions.push(c); return c; }
  function pathOf(f) { return f.webkitRelativePath || f.idsPath || ''; }
  function toFile(u8, name, mtime) { var f = new File([u8], base(name), { lastModified: mtime || Date.now() }); f.idsEntryPath = name; return f; }
  function addRec(c, name, u8, mtime, ctx) {
    var buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    var rec = { id: ++S.seq, name: base(name), path: name, size: u8.byteLength, mtime: mtime || null, buf: buf, containerId: c.id, state: 'pending', error: '', logId: null, matchBy: '' };
    R.classify(rec); S.recs.push(rec); c.recIds.push(rec.id); ctx.recs.push(rec);
  }
  async function sortBytes(c, name, u8, mtime, ctx, depth) {
    var k = kindOf(name);
    if (k === 'log') { var f = toFile(u8, name, mtime); f.idsContainer = c.id; c.logNames.push(base(name)); ctx.logFiles.push(f); }
    else if (k === 'rec') addRec(c, name, u8, mtime, ctx);
    else if (k === 'trs') (c.trs || (c.trs = [])).push({ name: name, u8: u8, mtime: mtime });
    else if (k === 'side') { c.side++; if (/\.cfg$/i.test(name) && !c.engine) c.engine = cfgEngine(u8); }
    else if (k === 'zip' && depth < 2) await openZip(c, u8, ctx, depth + 1);
    else if (k !== 'skip') c.other++;
  }
  async function openZip(c, u8, ctx, depth) {
    var list;
    try { list = zipList(u8); } catch (e) { c.errors.push('Could not open the zip: ' + e.message); return; }
    for (var i = 0; i < list.length; i++) {
      var e = list[i]; if (/\/$/.test(e.name) || skip(e.name)) continue;
      try { await sortBytes(c, e.name, await zipRead(u8, e), e.mtime, ctx, depth); } catch (er) { c.errors.push(base(e.name) + ': ' + (er && er.message || er)); }
    }
  }

  /* files: File objects from Open files / Open folder / a drop. Returns { logFiles, recs, sessions, empty }. */
  async function intake(files, fromFolder) {
    files = Array.prototype.slice.call(files || []);
    var ctx = { logFiles: [], recs: [], sessions: [], empty: false }, loose = null, folders = {};
    for (var i = 0; i < files.length; i++) {
      var f = files[i], path = pathOf(f).replace(/^\/+/, ''), parts = path ? path.split('/') : [], k = kindOf(f.name);
      if (k === 'skip') continue;
      var c;
      if (parts.length > 1) { var top = parts[0]; c = folders[top] || (folders[top] = newContainer(top, 'folder')); }
      else if (k === 'zip') c = newContainer(f.name.replace(/\.zip$/i, ''), 'zip');
      else c = loose || (loose = newContainer('Loose files', 'loose'));
      if (ctx.sessions.indexOf(c) < 0) ctx.sessions.push(c);
      if (k === 'zip') {                                  // a zip of its own (or inside a folder): its contents belong to this container
        await openZip(c, new Uint8Array(await f.arrayBuffer()), ctx, 0);
      } else if (k === 'log') { f.idsContainer = c.id; c.logNames.push(f.name); ctx.logFiles.push(f); }
      else if (k === 'rec') addRec(c, path || f.name, new Uint8Array(await f.arrayBuffer()), f.lastModified, ctx);
      else if (k === 'trs') (c.trs || (c.trs = [])).push({ name: path || f.name, u8: new Uint8Array(await f.arrayBuffer()), mtime: f.lastModified });
      else if (k === 'side') { c.side++; if (/\.cfg$/i.test(f.name) && !c.engine) c.engine = cfgEngine(new Uint8Array(await f.arrayBuffer())); }
      else c.other++;
    }
    ctx.sessions.forEach(function (c) { useTrs(c, ctx); });
    // drop containers that ended up with nothing in them
    ctx.sessions = ctx.sessions.filter(function (c) { var keep = c.logNames.length || c.recIds.length || c.side || c.errors.length; if (!keep) S.sessions.splice(S.sessions.indexOf(c), 1); return keep; });
    ctx.empty = !ctx.logFiles.length && !ctx.recs.length;
    if (ctx.recs.length) changed();
    return ctx;
  }

  /* ---------- matching a recording to a log ---------- */
  function last8(entry) {
    var s = entry && entry.res && entry.res.session; if (!s) return null;
    var v = s.vin || s.vin_masked || s.vin_from_file_name; return v && v.length >= 8 ? v.slice(-8).toUpperCase() : null;
  }
  function tsMs(iso) { var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)$/.exec(iso || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null; }
  var SLACK = 12 * 3600 * 1000;
  function matchOne(rec, logs, only) {
    var ok = logs.filter(function (l) { return l.res; });
    if (!ok.length) return;
    var v8 = rec.nameInfo && rec.nameInfo.vin8, hit;
    if (v8) { hit = ok.filter(function (l) { return last8(l) === v8; }); if (hit.length) { rec.logId = hit[0].id; rec.matchBy = 'VIN'; return; } }
    if (rec.mtime) {
      var best = null, bd = Infinity;
      ok.forEach(function (l) { var a = tsMs(l.res.session.first_timestamp), b = tsMs(l.res.session.last_timestamp); if (a == null || b == null) return; var d = rec.mtime < a ? a - rec.mtime : rec.mtime > b ? rec.mtime - b : 0; if (d <= SLACK && d < bd) { bd = d; best = l; } });
      if (best) { rec.logId = best.id; rec.matchBy = 'time'; return; }
    }
    if (ok.length === 1 && only) { rec.logId = ok[0].id; rec.matchBy = 'same session'; }
  }

  /* newEntries: the report's log entries read from ctx.logFiles ({id, name, res, error, container}); allEntries: every log now open.
     Called by app.js once the logs are read. Matching order: VIN (last 8 characters, like the report), then the time the file
     was saved against the log's time span (+/- 12 h), then "the only log there is". */
  function commit(ctx, newEntries, allEntries) {
    newEntries = newEntries || []; allEntries = allEntries || newEntries;
    ctx.sessions.forEach(function (c) {
      var mine = newEntries.filter(function (e) { return e.container === c.id; });
      c.entryIds = mine.map(function (e) { return e.id; });
      c.recIds.forEach(function (id) {
        var r = rec(id); if (!r || ctx.recs.indexOf(r) < 0) return;
        if (mine.length) matchOne(r, mine, mine.length === 1); else matchOne(r, allEntries, allEntries.length === 1);
      });
    });
    changed();
    if (window.IDSViewer && (ctx.recs.length || ctx.logFiles.length)) {
      if (ctx.recs.length) window.IDSViewer.loadRecordings(ctx.recs);
      var dl = ctx.recs.filter(function (r) { return r.type !== 'powerbalance'; }).length, pb = ctx.recs.length - dl;
      window.IDSViewer.show(ctx.logFiles.length ? 'log' : dl ? 'rec' : pb ? 'pb' : 'log');
    }
  }
  function rec(id) { for (var i = 0; i < S.recs.length; i++) if (S.recs[i].id === id) return S.recs[i]; return null; }
  function sessionOf(r) { for (var i = 0; i < S.sessions.length; i++) if (S.sessions[i].id === r.containerId) return S.sessions[i]; return null; }
  function remove(id) {
    var r = rec(id); if (!r) return; S.recs.splice(S.recs.indexOf(r), 1);
    var c = sessionOf(r); if (c) c.recIds = c.recIds.filter(function (x) { return x !== id; });
    changed();
  }
  function clear() { S.recs = []; S.sessions = []; changed(); }
  function changed() { S.listeners.forEach(function (fn) { try { fn(); } catch (e) { } }); }

  window.IDSSession = { state: S, intake: intake, commit: commit, kindOf: kindOf, rec: rec, sessionOf: sessionOf, remove: remove, clear: clear, onChange: function (fn) { S.listeners.push(fn); },
    count: function () { return S.recs.filter(function (r) { return r.type !== 'powerbalance'; }).length; }, countPb: function () { return S.recs.filter(function (r) { return r.type === 'powerbalance'; }).length; }, zipList: zipList, trsLines: trsLines, engineOf: engineOf };
})();
