/* Pages: Log Viewer (the report) and Recordings (the DTA 2.5.2 Ford IDS page, for the recordings that come with a session).
   The DTA page is not re-written here. build.py inlines the exact DTA build (vendor/dta-viewer.html.gz.b64, gzip + base64);
   this file unpacks it the first time it is needed, runs it in an iframe (srcdoc) and hides the DTA's own page tabs, title, Other Tools
   menu and Add button, because opening is done once, for everything, by this page (session.js). Same-origin frame with no network
   (the page CSP has connect-src 'none'): nothing is uploaded.
   Recording types (recordings.js): Datalogger recordings are loaded into the DTA page; Power Balance recordings (.pbl) have their own page
   (Power Balance, drawn by powerbalance.js right in this page, no DTA frame needed); other types are listed with their basic info in the
   "Session recordings" card at the top of the Recordings page. This file also keeps the header honest: tab counts, muted / orange states,
   the Close Session button, the session info line (VIN is read from the session, never typed). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var info = window.IDS_VIEWER_INFO || {};
  var R = window.IDSRecordings, esc = R.esc;
  var st = { page: 'log', frame: null, ready: false, loading: false, queue: [], merged: false, pb: null };
  var esc2 = esc;
  var MERGE_MIN_WIDTH = 1200;      // below this the header and the DTA bar stack (two rows) instead of sharing one row
  var W = function () { return st.frame && st.frame.contentWindow; };

  /* Hidden / adjusted inside the DTA page. Nothing else is changed. */
  var EMBED_CSS = [
    'header h1,#tabs,#dtaOther,#f_btnOpen,#f_err,#dtaVinWrap{display:none!important}',
    '#dtaSet [data-sp]:not([data-sp="5"]):not([data-sp="app"]){display:none!important}',
    'html,body{overscroll-behavior:contain}',
    '.f-ltitle{text-overflow:ellipsis}',
    '.ids-merged header .dta-row1{padding-left:var(--hostw,0px)!important}',
    '.ids-norec #tab5>aside,.ids-norec #tab5 section>:not(#idsRecCard){display:none!important}',
    '.ids-norec #tab5{display:block!important}',
    '#idsRecCard table{width:100%;border-collapse:collapse;font-size:12.5px}',
    '#idsRecCard th{text-align:left;color:var(--mut,#6b7a8a);font-weight:600;padding:3px 8px;border-bottom:1px solid var(--line,#dde1e7)}',
    '#idsRecCard td{padding:5px 8px;border-bottom:1px solid var(--line,#eef0f3);vertical-align:top;text-align:left;white-space:normal;overflow-wrap:break-word}',
    '#idsRecCard th:nth-child(1),#idsRecCard td:nth-child(1){min-width:150px}',
    '#idsRecCard th:nth-child(3),#idsRecCard td:nth-child(3){min-width:120px}',
    '#idsRecCard th:nth-child(5),#idsRecCard td:nth-child(5){min-width:260px}',
    '#idsRecCard th,#idsRecCard td{text-align:left!important}',
    '#idsRecCard .pill{display:inline-block;border-radius:9px;padding:0 8px;font-size:11.5px;line-height:18px;background:#e6efff;color:#1d4ed8;white-space:nowrap}',
    '#idsRecCard .pill.soon{background:#fff4d6;color:#8a5a00}',
    '#idsRecCard .pill.bad{background:#fde2e2;color:#b42318}',
    '#idsRecCard .pill.ok{background:#e3f5ea;color:#0f7b3f}',
    '#idsRecCard .mut{color:var(--mut,#6b7a8a)}',
    '#idsOpenFolder .hint{margin-top:6px}',
    'header .dta-row1>#dtaSettings{margin-left:auto}'
  ].join('\n');

  function status(msg) { var s = $('status'); if (s) s.textContent = msg; }
  function b64ToBytes(b64) { var bin = atob(b64), n = bin.length, u = new Uint8Array(n); for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; }
  function gunzipText(bytes) { var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter(); w.write(bytes); w.close(); return new Response(ds.readable).text(); }
  function setMsg(text, isErr) { var m = $('viewerMsg'); m.textContent = text; m.hidden = !text; m.classList.toggle('err', !!isErr); }
  function updateCount() { chrome(); if (st.merged) layout(); }

  /* ---------- layout: one header row ---------- */
  function layout() {
    var merged = st.page === 'rec' && window.innerWidth >= MERGE_MIN_WIDTH;
    st.merged = merged;
    document.body.classList.toggle('merged', merged);
    var w = W();
    if (w && st.ready) {
      var de = w.document.documentElement;
      de.classList.toggle('ids-merged', merged);
      if (merged) de.style.setProperty('--hostw', Math.ceil($('hdr').getBoundingClientRect().width + 10) + 'px'); else de.style.removeProperty('--hostw');
    }
  }
  window.addEventListener('resize', layout);

  /* ---------- frame ---------- */
  function ensureFrame() {
    if (st.frame || st.loading) return;
    var holder = $('dtaViewerGz');
    if (!holder || !holder.textContent.trim()) { setMsg('This build has no Recordings viewer inside it (vendor/ is missing). Run build.py again.', true); return; }
    if (typeof DecompressionStream === 'undefined') { setMsg('This browser cannot open the Recordings page (it needs a current Chrome, Edge, Safari or Firefox).', true); return; }
    if (st.page === 'rec') setMsg('Loading the recordings viewer…');
    st.loading = true;
    gunzipText(b64ToBytes(holder.textContent.trim())).then(function (html) {
      var f = document.createElement('iframe');
      f.id = 'viewerFrame'; f.title = 'Recordings (Diagnostic Tool Analyzer, Ford IDS page)';
      f.addEventListener('load', onFrameLoad);
      st.frame = f; $('viewerPane').appendChild(f);
      f.srcdoc = html;
    }).catch(function (e) { st.loading = false; setMsg('The recordings viewer could not be unpacked: ' + (e && e.message || e), true); });
  }

  /* The frame fires 'load' more than once: first for the empty about:blank page it starts with (Chrome fires that as soon as
     the frame is put in the page), then for the DTA page (about:srcdoc). Only the DTA page is wired. The start-up check
     looks at the frame's current document every time, waits for the DTA's own start, and only reports a problem if the DTA
     page itself is loaded and still has not started after START_LIMIT_MS (busy pages keep getting more time). It is cancelled
     the moment the viewer is wired, so it can never fire over a running viewer. */
  var START_LIMIT_MS = 30000;
  function onFrameLoad() {
    var w = W(); if (!w) return;
    var d; try { d = w.document; } catch (e) { return; }
    if (!d || (d.URL !== 'about:srcdoc' && !d.getElementById('tab5'))) return;    // the initial about:blank page
    if (d.__idsWired || d.__idsWaiting) return;
    if (st.ready) { st.ready = false; requeue(); }                                   // the DTA page was loaded again: wire it again
    d.__idsWaiting = true;
    if (!d.getElementById('idsEmbedCss')) { var s = d.createElement('style'); s.id = 'idsEmbedCss'; s.textContent = EMBED_CSS; (d.head || d.documentElement).appendChild(s); }
    var t0 = Date.now(), last = t0;
    (function wait() {
      if (W() !== w || w.document !== d || d.__idsWired) return;                       // replaced or already wired
      var b = d.querySelector('button[data-tab="5"]');
      if (w.__F && b) { clearTimeout(st.startTimer); wire(w, d, b); return; }
      var now = Date.now();
      if (now - last > 1000) t0 += now - last;                                         // the page was busy: do not count that time
      last = now;
      if (now - t0 > (st.startLimit || START_LIMIT_MS)) { st.loading = false; setMsg('The recordings viewer did not start. Reload the page and try again.', true); return; }
      st.startTimer = setTimeout(wait, 50);
    })();
  }
  /* recordings that were shown go back in the queue (used if the DTA page has to be wired again) */
  function requeue() {
    window.IDSSession.state.recs.forEach(function (r) { if (r.type === 'datalogger' && (r.state === 'loaded' || r.state === 'pending') && r.buf && st.queue.indexOf(r) < 0) { r.state = 'pending'; st.queue.push(r); } });
  }

  function wire(w, d, tabBtn) {
    var F = w.__F, host = window;
    d.__idsWired = true;
    tabBtn.click();
    var sec = d.querySelector('#tab5 section'), card = d.createElement('div'); card.id = 'idsRecCard'; card.className = 'card'; sec.insertBefore(card, sec.firstChild);
    // one way to open: the DTA's own "add a recording" buttons use this page's Open files instead
    d.getElementById('f_fileIn').click = function () { host.IDSApp.openFiles(); };
    // Settings gear to the far right of the bar; the VIN menu is hidden (the VIN is read from the session and shown in the session line)
    try { var row = d.querySelector('header .dta-row1'), gear = d.getElementById('dtaSettings'); if (row && gear) row.appendChild(gear); } catch (e) { }
    // "Open folder" lives in Settings (under every page's settings, like Export package)
    try {
      var body = d.getElementById('dtaSetBody');
      if (body && !d.getElementById('idsOpenFolder')) {
        var sec = d.createElement('div'); sec.id = 'idsOpenFolder'; sec.className = 'sec';
        sec.innerHTML = '<h3>Open a folder</h3><div class="row"><button type="button" id="idsOpenFolderBtn">Open folder\u2026</button></div><div class="hint">Open a folder that contains an IDS session or several files.</div>';
        body.insertBefore(sec, body.firstChild);
        sec.querySelector('button').onclick = function () {
          var done = [].filter.call(d.querySelectorAll('#dtaSet button'), function (b) { return /^\s*Done\s*$/i.test(b.textContent); })[0]; if (done) done.click();
          host.IDSApp.openFolder();
        };
      }
    } catch (e) { }
    // dropping files on the viewer goes through this page's drop handling, same as dropping on the Log Viewer
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(function (t) {
      w.addEventListener(t, function (ev) {
        ev.preventDefault(); ev.stopImmediatePropagation();
        if (t === 'dragenter') host.IDSApp.showDrop(); else if (t === 'drop') host.IDSApp.onDrop(ev);
      }, true);
    });
    // keep this page in step when a recording is closed with its X, or the DTA session is closed
    var rf = F.renderFiles; F.renderFiles = function () { var r = rf.apply(this, arguments); try { sync(); } catch (e) { } return r; };
    st.ready = true; st.loading = false; setMsg('');
    try { w.__idsViewerEmbedded = true; } catch (e) { }
    layout(); sync(); flush();
  }

  /* ---------- recordings in / out ---------- */
  function loadRecordings(recs) {
    recs.forEach(function (r) {
      if (r.type === 'powerbalance') addPb(r);
      else if (r.status === 'viewer') { r.state = 'pending'; st.queue.push(r); } else r.state = 'placeholder';
    });
    updateCount();
    if (recs.some(function (r) { return r.type !== 'powerbalance'; }) || st.page === 'rec') ensureFrame();
    flush();
  }
  /* Power Balance recordings are drawn in this page (the Power Balance page), not in the DTA frame */
  function addPb(r) {
    if (!r.pbModel) {                       // a Power Balance file that is not a readable .pbl (or an old-style placeholder): listed on the page, not drawn
      r.state = r.status === 'placeholder' ? 'placeholder' : 'error'; r.error = r.error || r.note || 'This file could not be read as a Power Balance recording.'; return;
    }
    try {
      var title = (r.nameInfo && r.nameInfo.label || r.name) + (r.nameInfo && r.nameInfo.index != null ? ' #' + (r.nameInfo.index + 1) : '');
      r.pbApi = st.pb.add(r.id, title, r.pbModel, { engine: window.IDSSession.engineOf(r) }); r.state = 'loaded';
    } catch (e) { r.state = 'error'; r.error = String(e && e.message || e); }
    status('Power Balance: ' + window.IDSSession.state.recs.filter(function (x) { return x.type === 'powerbalance' && x.state === 'loaded'; }).length + ' recording(s) loaded');
  }
  function flush() {
    if (!st.ready) { renderCard(); return; }
    var F = W().__F, recs = st.queue.splice(0);
    if (recs.length) {
      var items = recs.map(function (r) { return { name: r.name, buffer: r.buf, src: r }; }), out = [];
      try { out = F.parseBuffers(items, false) || []; } catch (e) { recs.forEach(function (r) { r.state = 'error'; r.error = String(e && e.message || e); }); }
      var msg = (W().document.getElementById('f_err') || {}).textContent || '';
      recs.forEach(function (r) {
        var ps = out.filter(function (p) { return p._src === r; })[0];
        if (ps) {
          r.state = 'loaded'; r.loadInfo = ps;
          r.basic = [ps.module + ' #' + (ps.index + 1), ps.pidCount + ' PIDs', (ps.kind === 'generic' ? 'generic OBD-II' : 'enhanced PCM'), Math.round(ps.tLast - ps.tFirst) + ' s'];
        } else if (r.state !== 'error') {
          r.state = 'error'; var seg = msg.split(' \u00b7 ').filter(function (x) { return x.indexOf(r.name + ':') === 0; })[0];
          r.error = seg ? seg.slice(r.name.length + 1).trim() : 'This file could not be read as a datalogger recording.';
        }
      });
      status('Recordings: ' + recs.filter(function (r) { return r.state === 'loaded'; }).length + ' of ' + recs.length + ' datalogger recording(s) loaded');
    }
    sync();
  }
  /* drop recordings the DTA page no longer holds (closed with the X), flag "no datalogger recording" mode, redraw the card */
  function sync() {
    var w = W(); if (!w || !st.ready) { updateCount(); return; }
    var F = w.__F, present = F.sessions.map(function (s) { return s._src; });
    window.IDSSession.state.recs.slice().forEach(function (r) { if (r.state === 'loaded' && r.type === 'datalogger' && present.indexOf(r) < 0) window.IDSSession.remove(r.id); });
    w.document.documentElement.classList.toggle('ids-norec', !F.sessions.length);
    updateCount(); renderCard();
  }
  function closeAll() {
    st.queue = [];
    var w = W(); if (w && st.ready) { try { w.__F.closeSession(); } catch (e) { } }
    if (st.pb) st.pb.clear();
    updateCount(); renderCard();
  }
  /* Close Session: drop everything (the DTA page is removed from the window so its memory is freed; it is unpacked again for the next session) */
  function reset() {
    st.queue = []; clearTimeout(st.startTimer);
    if (st.pb) st.pb.clear();
    var f = st.frame;
    if (f) { try { var w = f.contentWindow; if (w && st.ready) w.__F.closeSession(); } catch (e) { } try { f.src = 'about:blank'; } catch (e) { } if (f.parentNode) f.parentNode.removeChild(f); }
    st.frame = null; st.ready = false; st.loading = false; setMsg('');
    show('log'); updateCount();
  }

  /* ---------- the "Session recordings" card ---------- */
  function renderCard() {
    var w = W(); if (!w || !st.ready) return;
    var card = w.document.getElementById('idsRecCard'); if (!card) return;
    var S = window.IDSSession.state, logs = (window.IDSApp && window.IDSApp.state.logs) || [], n = S.recs.filter(isRec).length, npb = S.recs.length - n, h;
    h = '<h2>Session recordings <span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">' + n + ' recording' + (n === 1 ? '' : 's') + '</span></h2>';
    var si = sessionInfo(); if (si) h += '<div class="hint" id="idsSessLine" style="padding:0 2px 8px;color:var(--text)">' + si.html + '</div>';
    if (!S.sessions.length) {
      h += '<div class="hint" style="padding:6px 2px 10px">No session open yet. Drop an IDS session (a .zip, a folder, or the log plus its .ddl files) anywhere on this window, or use <b>Open IDS Session</b> on the start screen.</div>';
    } else {
      h += '<div class="tablewrap"><table><thead><tr><th>Session</th><th>Log</th><th>Recording</th><th>Type</th><th>Details</th><th>Status</th></tr></thead><tbody>';
      S.sessions.forEach(function (c) {
        var recs = c.recIds.map(window.IDSSession.rec).filter(Boolean).filter(isRec), pbn = c.recIds.length - recs.length;
        var bits = [];
        if (c.fromTrs) bits.push('log read from the session file (.trs)');
        if (pbn) bits.push(pbn + ' Power Balance recording' + (pbn === 1 ? '' : 's') + ' on the Power Balance page');
        if (c.side) bits.push(c.side + ' setup file' + (c.side === 1 ? '' : 's') + ' not shown');
        if (c.errors.length) bits.push(esc(c.errors.join('; ')));
        var extra = bits.join(' · ');
        if (!recs.length) { h += '<tr><td>' + esc(c.name) + '</td><td class="mut">' + esc(c.logNames.join(', ') || '—') + '</td><td colspan="4"><b>No datalogger recordings in this session.</b> <span class="mut">' + extra + '</span></td></tr>'; return; }
        recs.forEach(function (r, i) {
          var lg = r.logId != null ? logs.filter(function (l) { return l.id === r.logId; })[0] : null;
          var pill = r.status === 'placeholder' ? '<span class="pill soon">' + esc(r.note || r.typeLabel) + '</span>' : '<span class="pill">' + esc(r.typeLabel) + '</span>';
          var stat = r.state === 'loaded' ? '<span class="pill ok">Shown below</span>' : r.state === 'error' ? '<span class="pill bad">Could not be read</span><div class="mut">' + esc(r.error) + '</div>' :
            r.state === 'pending' ? '<span class="mut">Loading…</span>' : '<span class="mut">Not shown yet</span>';
          h += '<tr><td>' + (i === 0 ? esc(c.name) + (extra ? '<div class="mut">' + extra + '</div>' : '') : '') + '</td><td>' + (lg ? esc(/_IDS session log\.txt$/.test(lg.name) ? 'IDS session log (.trs)' : lg.name) + '<div class="mut">matched by ' + esc(r.matchBy) + '</div>' : '<span class="mut">' + (r.matchBy ? esc(r.matchBy) : 'not matched to a log') + '</span>') +
            '</td><td title="' + esc(r.path) + '">' + esc(r.nameInfo && r.nameInfo.label || r.name) + '</td><td>' + pill + '</td><td class="mut">' + esc((r.basic || []).join(' · ')) + '</td><td>' + stat + '</td></tr>';
        });
      });
      h += '</tbody></table></div>';
    }
    card.innerHTML = h;
  }

  /* ---------- header: tab counts, muted / orange states, Close Session, session line ---------- */
  function isRec(r) { return r.type !== 'powerbalance'; }
  function sessionInfo() {
    var S = window.IDSSession && window.IDSSession.state, logs = (window.IDSApp && window.IDSApp.state.logs) || [];
    if (!S || (!logs.length && !S.sessions.length && !S.recs.length)) return null;
    var vins = [], full = [];
    function add(list, v) { if (v && list.indexOf(v) < 0) list.push(v); }
    logs.forEach(function (l) { var s = l.res && l.res.session; if (!s) return; if (s.vin) { add(vins, s.vin); add(full, s.vin); } else if (s.vin_masked) add(vins, s.vin_masked); else if (s.vin_from_file_name) add(vins, s.vin_from_file_name); });
    var ends = [];
    if (!vins.length) S.recs.forEach(function (r) { if (r.nameInfo && r.nameInfo.vin8) add(ends, r.nameInfo.vin8); });
    var eng = ''; S.sessions.forEach(function (c) { if (!eng && c.engine) eng = c.engine; }); if (!eng) S.recs.forEach(function (r) { if (!eng && r.nameInfo && r.nameInfo.engine) eng = r.nameInfo.engine; });
    var nl = logs.length, nr = S.recs.filter(isRec).length, np = S.recs.length - nr, bits = [];
    var vh = vins.length ? 'VIN <span class="svin">' + vins.map(esc).join(' / ') + '</span>' : ends.length ? 'VIN ends <span class="svin">' + ends.map(esc).join(' / ') + '</span> (from the file names)' : 'VIN not found in this session';
    bits.push(vh); if (eng) bits.push(esc(eng));
    bits.push(nl + ' log' + (nl === 1 ? '' : 's')); bits.push(nr + ' recording' + (nr === 1 ? '' : 's')); bits.push(np + ' Power Balance');
    return { html: bits.join(' \u00b7 '), vin: full.length === 1 ? full[0] : null, vins: vins, ends: ends };
  }
  function chrome() {
    var S = window.IDSSession, logs = (window.IDSApp && window.IDSApp.state.logs) || [], nrec = S ? S.count() : 0, npb = S ? S.countPb() : 0;
    var any = logs.length > 0 || !!(S && (S.state.sessions.length || S.state.recs.length));
    $('recCount').textContent = String(nrec); $('pbCount').textContent = String(npb);
    $('pgRec').classList.toggle('zero', nrec === 0); $('pgPb').classList.toggle('zero', npb === 0);
    var nolog = !logs.length;
    $('pgLog').classList.toggle('nosess', nolog);
    $('pgLogLabel').textContent = !any ? 'Log Viewer \u00b7 No session' : nolog ? 'Log Viewer \u00b7 No log' : 'Log Viewer';
    $('pgLog').title = !any ? 'No session is open, so there is no log to view. Use Open IDS Session, or drop a session .zip or folder on this window.' : nolog ? 'This session has no IDS log. Its recordings are on the Recordings and Power Balance pages.' : 'The IDS log: initial and final scans, tests, timeline, before / after, print and export';
    $('btnClose').hidden = !any;
    document.body.classList.toggle('nosess', !any);
    var si = any ? sessionInfo() : null, el = $('sessInfo'); el.hidden = !si; if (si) el.innerHTML = si.html;
    var pbr = S ? S.state.recs.filter(function (r) { return r.type === 'powerbalance'; }) : [], pe = $('pbEmpty'); if (pe) pe.hidden = pbr.length > 0;
    var sk = pbr.filter(function (r) { return r.state !== 'loaded' && r.state !== 'pending'; }), box = $('pbSkipped');
    if (!box) { box = document.createElement('div'); box.id = 'pbSkipped'; box.className = 'pbskip'; $('pbPane').appendChild(box); }
    box.hidden = !sk.length; box.innerHTML = sk.map(function (r) { return '<div><b>' + esc(r.nameInfo && r.nameInfo.label || r.name) + '</b> \u2014 ' + esc(r.state === 'error' ? r.error : (r.note || 'not drawn')) + '</div>'; }).join('');
    var pl = $('pbSessLine'); if (si) { if (!pl) { pl = document.createElement('div'); pl.id = 'pbSessLine'; pl.className = 'sessline'; $('pbPane').insertBefore(pl, $('pbPane').firstChild); } pl.innerHTML = si.html; } else if (pl) pl.remove();
    setDtaVin(si && si.vin);
    if (st.merged) layout();
  }
  /* the DTA page keeps a VIN for its exports; fill it from the session (a full VIN only), the user never types it here */
  function setDtaVin(vin) {
    var w = W(); if (!w || !st.ready || !vin || st.vinSet === vin) return;
    try { var i = w.document.getElementById('cbVin'); if (i && i.value !== vin) { i.value = vin; i.dispatchEvent(new w.Event('input', { bubbles: true })); i.dispatchEvent(new w.Event('change', { bubbles: true })); } st.vinSet = vin; } catch (e) { }
  }

  /* ---------- pages ---------- */
  var PAGES = { log: ['pgLog', ''], rec: ['pgRec', '#recordings'], pb: ['pgPb', '#power-balance'] };
  function show(name) {
    name = PAGES[name] ? name : 'log';
    st.page = name;
    document.body.classList.toggle('pg-rec', name === 'rec'); document.body.classList.toggle('pg-pb', name === 'pb');
    $('viewerPane').hidden = name !== 'rec'; $('pbPane').hidden = name !== 'pb';
    $('main').hidden = name !== 'log';
    Object.keys(PAGES).forEach(function (k) { var b = $(PAGES[k][0]); b.classList.toggle('on', k === name); b.setAttribute('aria-selected', String(k === name)); });
    try { history.replaceState(null, '', PAGES[name][1] || location.pathname + location.search); } catch (e) { }
    if (name === 'rec') { ensureFrame(); if (!st.ready && st.frame) setMsg('Loading the recordings viewer…'); }
    if (name === 'pb' && st.pb) st.pb.refresh();
    layout();
    if (name === 'rec' && st.ready) renderCard();
  }

  $('pgLog').onclick = function () { show('log'); };
  $('pgRec').onclick = function () { show('rec'); };
  $('pgPb').onclick = function () { show('pb'); };
  // the Power Balance viewer is mounted in this page (its own page), not in the recordings frame
  (function () {
    var s = document.createElement('style'); s.id = 'pbCss'; s.textContent = window.IDSPowerBalance.CSS; document.head.appendChild(s);
    st.pb = window.IDSPowerBalance.createSection(document, window, { onClose: function (id) { window.IDSSession.remove(id); updateCount(); renderCard(); } });
    $('pbPane').insertBefore(st.pb.el, $('pbEmpty'));
  })();
  if (info.source) { $('vwNote').textContent = ' · Recordings = ' + info.source + ' Ford IDS page'; $('pgRec').title = 'Recordings that come with an IDS session (the Ford IDS page of the Diagnostic Tool Analyzer, ' + info.source + ')'; }
  if (window.IDSSession) window.IDSSession.onChange(function () { updateCount(); renderCard(); });

  window.IDSViewer = { show: show, loadRecordings: loadRecordings, closeAll: closeAll, reset: reset, chrome: chrome, sessionInfo: sessionInfo, renderCard: renderCard, state: st, info: info };
  updateCount();
  if (/^#(recordings|viewer|ids-?viewer)/i.test(location.hash)) show('rec'); else if (/^#(power-?balance|pb)/i.test(location.hash)) show('pb');
})();
