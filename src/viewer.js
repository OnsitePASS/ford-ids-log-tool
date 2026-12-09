/* Pages: Log Viewer (the report) and Recordings (the DTA 2.5.2 Ford IDS page, for the recordings that come with a session).
   The DTA page is not re-written here. build.py inlines the exact DTA build (vendor/dta-viewer.html.gz.b64, gzip + base64);
   this file unpacks it the first time it is needed, runs it in an iframe (srcdoc) and hides the DTA's own page tabs, title, Other Tools
   menu and Add button, because opening is done once, for everything, by this page (session.js). Same-origin frame with no network
   (the page CSP has connect-src 'none'): nothing is uploaded.
   Recording types (recordings.js): Datalogger recordings are loaded into the DTA page; others (Power Balance, unknown) are listed with
   their basic info in the "Session recordings" card at the top of the Recordings page. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var info = window.IDS_VIEWER_INFO || {};
  var R = window.IDSRecordings, esc = R.esc;
  var st = { page: 'log', frame: null, ready: false, loading: false, queue: [], merged: false, pb: null };
  var MERGE_MIN_WIDTH = 1200;      // below this the header and the DTA bar stack (two rows) instead of sharing one row
  var W = function () { return st.frame && st.frame.contentWindow; };

  /* Hidden / adjusted inside the DTA page. Nothing else is changed. */
  var EMBED_CSS = [
    (window.IDSPowerBalance ? window.IDSPowerBalance.CSS : ''),
    'header h1,#tabs,#dtaOther,#f_btnOpen,#f_err{display:none!important}',
    '#dtaSet [data-sp]:not([data-sp="5"]):not([data-sp="app"]){display:none!important}',
    'html,body{overscroll-behavior:contain}',
    '.f-ltitle{text-overflow:ellipsis}',
    '.ids-merged header .dta-row1{padding-left:var(--hostw,0px)!important}',
    '.ids-norec #tab5>aside,.ids-norec #tab5 section>:not(#idsRecCard):not(#idsPbWrap){display:none!important}',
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
    '#idsRecCard .mut{color:var(--mut,#6b7a8a)}'
  ].join('\n');

  function status(msg) { var s = $('status'); if (s) s.textContent = msg; }
  function b64ToBytes(b64) { var bin = atob(b64), n = bin.length, u = new Uint8Array(n); for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; }
  function gunzipText(bytes) { var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter(); w.write(bytes); w.close(); return new Response(ds.readable).text(); }
  function setMsg(text, isErr) { var m = $('viewerMsg'); m.textContent = text; m.hidden = !text; m.classList.toggle('err', !!isErr); }
  function updateCount() { $('recCount').textContent = String(window.IDSSession ? window.IDSSession.count() : 0); if (st.merged) layout(); }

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
    // Power Balance recordings (.pbl) get their own section right under the card, one tab each
    st.pb = window.IDSPowerBalance.createSection(d, w, { onClose: function (id) { window.IDSSession.remove(id); updateCount(); renderCard(); } });
    sec.insertBefore(st.pb.el, card.nextSibling);
    // one way to open: the DTA's own "add a recording" buttons use this page's Open files instead
    d.getElementById('f_fileIn').click = function () { host.IDSApp.openFiles(); };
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
      if (r.status === 'viewer') { r.state = 'pending'; st.queue.push(r); } else r.state = 'placeholder';
    });
    updateCount(); ensureFrame(); flush();
  }
  function flush() {
    if (!st.ready) { renderCard(); return; }
    var F = W().__F, all = st.queue.splice(0), recs = all.filter(function (r) { return r.type !== 'powerbalance'; });
    var pbs = all.filter(function (r) { return r.type === 'powerbalance'; });
    pbs.forEach(function (r) {
      try {
        if (!r.pbModel) throw new Error('not readable');
        var title = (r.nameInfo && r.nameInfo.label || r.name) + (r.nameInfo && r.nameInfo.index != null ? ' #' + (r.nameInfo.index + 1) : '');
        r.pbApi = st.pb.add(r.id, title, r.pbModel, { engine: window.IDSSession.engineOf(r) }); r.state = 'loaded';
      } catch (e) { r.state = 'error'; r.error = String(e && e.message || e); }
    });
    if (pbs.length) status('Power Balance: ' + pbs.filter(function (r) { return r.state === 'loaded'; }).length + ' of ' + pbs.length + ' recording(s) loaded');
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
    var w = W(); if (w && st.ready) { try { w.__F.closeSession(); } catch (e) { } if (st.pb) st.pb.clear(); }
    updateCount(); renderCard();
  }

  /* ---------- the "Session recordings" card ---------- */
  function renderCard() {
    var w = W(); if (!w || !st.ready) return;
    var card = w.document.getElementById('idsRecCard'); if (!card) return;
    var S = window.IDSSession.state, logs = (window.IDSApp && window.IDSApp.state.logs) || [], n = S.recs.length, h;
    h = '<h2>Session recordings <span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">' + n + ' recording' + (n === 1 ? '' : 's') + '</span></h2>';
    if (!S.sessions.length) {
      h += '<div class="hint" style="padding:6px 2px 10px">No session open yet. Drop an IDS session (a .zip, a folder, or the log plus its .ddl files) anywhere on this window, or use <b>Open files…</b> / <b>Open folder…</b> at the top.</div>';
    } else {
      h += '<div class="tablewrap"><table><thead><tr><th>Session</th><th>Log</th><th>Recording</th><th>Type</th><th>Details</th><th>Status</th></tr></thead><tbody>';
      S.sessions.forEach(function (c) {
        var recs = c.recIds.map(window.IDSSession.rec).filter(Boolean);
        var bits = [];
        if (c.fromTrs) bits.push('log read from the session file (.trs)');
        if (c.side) bits.push(c.side + ' setup file' + (c.side === 1 ? '' : 's') + ' not shown');
        if (c.errors.length) bits.push(esc(c.errors.join('; ')));
        var extra = bits.join(' · ');
        if (!recs.length) { h += '<tr><td>' + esc(c.name) + '</td><td class="mut">' + esc(c.logNames.join(', ') || '—') + '</td><td colspan="4"><b>No recordings in this session.</b> <span class="mut">' + extra + '</span></td></tr>'; return; }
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

  /* ---------- pages ---------- */
  function show(name) {
    name = name === 'rec' ? 'rec' : 'log';
    st.page = name;
    document.body.classList.toggle('pg-rec', name === 'rec');
    $('viewerPane').hidden = name !== 'rec';
    $('main').hidden = name === 'rec';
    $('pgLog').classList.toggle('on', name === 'log'); $('pgRec').classList.toggle('on', name === 'rec');
    $('pgLog').setAttribute('aria-selected', String(name === 'log')); $('pgRec').setAttribute('aria-selected', String(name === 'rec'));
    try { history.replaceState(null, '', name === 'rec' ? '#recordings' : location.pathname + location.search); } catch (e) { }
    if (name === 'rec') { ensureFrame(); if (!st.ready && st.frame) setMsg('Loading the recordings viewer…'); }
    layout();
    if (name === 'rec' && st.ready) renderCard();
  }

  $('pgLog').onclick = function () { show('log'); };
  $('pgRec').onclick = function () { show('rec'); };
  if (info.source) { $('vwNote').textContent = ' · Recordings = ' + info.source + ' Ford IDS page'; $('pgRec').title = 'Recordings that come with an IDS session (the Ford IDS page of the Diagnostic Tool Analyzer, ' + info.source + ')'; }
  if (window.IDSSession) window.IDSSession.onChange(function () { updateCount(); renderCard(); });

  window.IDSViewer = { show: show, loadRecordings: loadRecordings, closeAll: closeAll, renderCard: renderCard, state: st, info: info };
  updateCount();
  if (/^#(recordings|viewer|ids-?viewer)/i.test(location.hash)) show('rec');
})();
