/* IDS Viewer: the Ford IDS page of the Diagnostic Tool Analyzer (DTA), shown as a second view of this tool.
   The DTA page is not re-written here. build.py inlines the exact DTA build (vendor/dta-viewer.html.gz.b64, gzip + base64)
   and this file unpacks it the first time the IDS Viewer is opened, then runs it in an iframe (srcdoc) with the DTA's own
   page tabs hidden. Report view = .txt / .docx / .pdf logs. IDS Viewer = datalogger recordings (.ddl, or an IDS session .zip).
   Same-origin srcdoc frame, so no network access and nothing is uploaded (the page CSP has connect-src 'none'). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var VIEW_EXT = /\.(ddl|zip)$/i;
  var info = window.IDS_VIEWER_INFO || {};
  var st = { view: 'report', frame: null, ready: false, loading: false, queue: [], err: '' };

  /* Things hidden inside the DTA page so only the Ford IDS page is left (the DTA's page tabs, its title and Other Tools menu,
     and the Settings entries for the other DTA pages). Nothing else is changed. */
  var EMBED_CSS = [
    'header h1,#tabs,#dtaOther{display:none!important}',
    '#dtaSet [data-sp]:not([data-sp="5"]):not([data-sp="app"]){display:none!important}',
    'html,body{overscroll-behavior:contain}'
  ].join('\n');

  function status(msg) { var s = $('status'); if (s) s.textContent = msg; }
  function b64ToBytes(b64) { var bin = atob(b64), n = bin.length, u = new Uint8Array(n); for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; }
  function gunzipText(bytes) {
    var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter();
    w.write(bytes); w.close();
    return new Response(ds.readable).text();
  }
  function setMsg(text, isErr) { var m = $('viewerMsg'); m.textContent = text; m.hidden = !text; m.classList.toggle('err', !!isErr); }

  function flush() {
    if (!st.ready || !st.queue.length) return;
    var F = st.frame.contentWindow.__F, files = st.queue.splice(0);
    if (!F || !F.loadFiles) { setMsg('The IDS Viewer is not ready. Reload the page and try again.', true); return; }
    status('Reading ' + files.length + ' recording file(s) in the IDS Viewer…');
    Promise.resolve(F.loadFiles(files, false)).then(function (list) {
      var n = list && list.length || 0;
      status(n ? 'IDS Viewer: loaded ' + n + ' recording(s)' : 'IDS Viewer: no recording could be read (see the message in the viewer)');
    });
  }

  function onFrameLoad() {
    var w = st.frame.contentWindow, d = w.document, tries = 0;
    var st1 = d.createElement('style'); st1.id = 'idsEmbedCss'; st1.textContent = EMBED_CSS; d.head.appendChild(st1);
    (function wait() {   // the DTA wires itself up at the end of its own script; then switch it to its Ford IDS page
      var b = d.querySelector('button[data-tab="5"]');
      if (w.__F && b) {
        b.click(); st.ready = true; st.loading = false; setMsg('');
        try { w.__idsViewerEmbedded = true; } catch (e) { }
        flush(); return;
      }
      if (++tries > 200) { st.loading = false; setMsg('The IDS Viewer did not start. Reload the page and try again.', true); return; }
      setTimeout(wait, 50);
    })();
  }

  function ensureFrame() {
    if (st.frame || st.loading) return;
    var holder = $('dtaViewerGz');
    if (!holder || !holder.textContent.trim()) { setMsg('This build has no IDS Viewer inside it (vendor/ is missing). Run build.py again.', true); return; }
    if (typeof DecompressionStream === 'undefined') { setMsg('This browser cannot open the IDS Viewer (it needs a current Chrome, Edge, Safari or Firefox).', true); return; }
    st.loading = true; setMsg('Loading the IDS Viewer…');
    gunzipText(b64ToBytes(holder.textContent.trim())).then(function (html) {
      var f = document.createElement('iframe');
      f.id = 'viewerFrame'; f.title = 'IDS Viewer (Diagnostic Tool Analyzer, Ford IDS page)';
      f.addEventListener('load', onFrameLoad);
      st.frame = f; $('viewerPane').appendChild(f);
      f.srcdoc = html;
    }).catch(function (e) { st.loading = false; setMsg('The IDS Viewer could not be unpacked: ' + (e && e.message || e), true); });
  }

  function show(name) {
    name = name === 'viewer' ? 'viewer' : 'report';
    st.view = name;
    document.body.classList.toggle('vw', name === 'viewer');
    $('viewerPane').hidden = name !== 'viewer';
    $('main').hidden = name === 'viewer';
    $('vwReport').classList.toggle('on', name === 'report'); $('vwViewer').classList.toggle('on', name === 'viewer');
    $('vwReport').setAttribute('aria-selected', String(name === 'report')); $('vwViewer').setAttribute('aria-selected', String(name === 'viewer'));
    try { history.replaceState(null, '', name === 'viewer' ? '#viewer' : location.pathname + location.search); } catch (e) { }
    if (name === 'viewer') ensureFrame();
  }

  /* Called by app.js before it reads files. Takes the datalogger files (.ddl / .zip) for the IDS Viewer and returns the rest
     for the report. Files that come from "Open folder…" are never taken (a log folder may hold unrelated zips). */
  function takeFiles(files, fromFolder) {
    files = Array.prototype.slice.call(files || []);
    if (fromFolder) return files;
    var mine = files.filter(function (f) { return VIEW_EXT.test(f.name) && !/^~\$|^\./.test(f.name); });
    if (!mine.length) return files;
    var rest = files.filter(function (f) { return mine.indexOf(f) < 0; });
    st.queue = st.queue.concat(mine);
    var reportToo = rest.some(function (f) { return /\.(txt|text|log|docx|pdf)$/i.test(f.name); });
    show(reportToo ? 'report' : 'viewer');
    if (reportToo) ensureFrame();
    flush();
    return rest;
  }
  function addFiles(files) { st.queue = st.queue.concat(Array.prototype.slice.call(files || [])); show('viewer'); ensureFrame(); flush(); }

  $('vwReport').onclick = function () { show('report'); };
  $('vwViewer').onclick = function () { show('viewer'); };
  if (info.source) { $('vwNote').textContent = ' · IDS Viewer = ' + info.source + ' Ford IDS page'; $('vwViewer').title = 'Datalogger recordings (.ddl or a session .zip): the Ford IDS page of the Diagnostic Tool Analyzer (' + info.source + ')'; }

  window.IDSViewer = { show: show, takeFiles: takeFiles, addFiles: addFiles, state: st, info: info };
  if (/^#(viewer|ids-?viewer)/i.test(location.hash)) show('viewer');
})();
