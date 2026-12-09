/* ZioPDF v1.0 — shared core. One core, no copy-pasted tool logic.
 * Every tool is a small module that calls PTK.registerTool(def).
 * Core owns: home screen, 3-step tool shell, file loading, download,
 * progress / error / Done screens, PDF.js lazy init, memory cleanup.
 * No network calls. No analytics. No account. */
(function () {
  'use strict';

  var GROUPS = [
    { id: 'organise', title: 'Fix Pages', color: '#2563EB' },
    { id: 'compress', title: 'Make Smaller', color: '#16A34A' },
    { id: 'convert', title: 'Change Into', color: '#7C3AED' },
    { id: 'edit', title: 'Write On It', color: '#EA580C' },
    { id: 'sign', title: 'Fill & Sign', color: '#0D9488' },
    { id: 'protect', title: 'Lock It', color: '#B91C1C' }
  ];

  var PTK = {
    tools: {},
    groups: GROUPS,
    state: { files: [], tool: null },
    _pdfjs: null,

    registerTool: function (def) {
      if (!def || !def.id || typeof def.render !== 'function') {
        console.error('ZioPDF: bad tool definition', def);
        return;
      }
      PTK.tools[def.id] = def;
    },

    groupOf: function (id) {
      for (var i = 0; i < GROUPS.length; i++) if (GROUPS[i].id === id) return GROUPS[i];
      return GROUPS[0];
    },

    /* ---------- formatting ---------- */
    fmtSize: function (n) {
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / (1024 * 1024)).toFixed(2) + ' MB';
    },
    cleanName: function (name, suffix) {
      var base = name.replace(/\.pdf$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
      if (!base) base = 'file';
      return base + '-' + suffix + '.pdf';
    },

    /* ---------- PDF libs ---------- */
    loadPdf: async function (bytes) {
      return await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
    },
    savePdf: async function (doc) {
      return await doc.save();
    },
    getPdfjs: function () {
      if (!PTK._pdfjs) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
        PTK._pdfjs = pdfjsLib;
      }
      return PTK._pdfjs;
    },
    loadPdfjsDoc: async function (bytes, password) {
      var pdfjs = PTK.getPdfjs();
      // PDF.js transfers (detaches) the buffer it is given, which would
      // empty the caller's copy and break any later pdf-lib save.
      // Hand it a copy and keep the original intact.
      var copy = bytes.slice();
      var task = pdfjs.getDocument({ data: copy, password: password || undefined });
      return await task.promise;
    },

    /* ---------- download ---------- */
    download: function (bytes, filename, mime) {
      var blob = new Blob([bytes], { type: mime || 'application/pdf' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 5000);
    },

    /* ---------- UI helpers ---------- */
    el: function (tag, cls, text) {
      var n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined && text !== null) n.textContent = text;
      return n;
    },
    showError: function (msg, nextStep) {
      var box = document.getElementById('ptk-error');
      box.innerHTML = '';
      box.appendChild(PTK.el('strong', null, 'That did not work. '));
      box.appendChild(document.createTextNode(msg + (nextStep ? ' ' + nextStep : ' Try again with a different file.')));
      box.style.display = 'block';
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    clearError: function () {
      var box = document.getElementById('ptk-error');
      if (box) { box.style.display = 'none'; box.innerHTML = ''; }
    },
    showProgress: function (text, pct) {
      var bar = document.getElementById('ptk-progress');
      var fill = document.getElementById('ptk-progress-fill');
      var label = document.getElementById('ptk-progress-text');
      label.textContent = text;
      fill.style.width = Math.max(0, Math.min(100, pct || 0)) + '%';
      bar.style.display = 'block';
    },
    hideProgress: function () {
      document.getElementById('ptk-progress').style.display = 'none';
    },
    setStep: function (n) {
      var steps = document.querySelectorAll('#ptk-steps .ptk-step');
      steps.forEach(function (s, i) {
        s.classList.toggle('active', i === n - 1);
        s.classList.toggle('done', i < n - 1);
      });
    },

    /* ---------- Done screen (step 3) ---------- */
    done: function (opts) {
      // opts: { bytes, filename, mime, note, before, after, extraButtons }
      PTK.hideProgress();
      PTK.setStep(3);
      var view = document.getElementById('ptk-tool-body');
      view.innerHTML = '';
      var box = PTK.el('div', 'ptk-done');
      box.appendChild(PTK.el('div', 'ptk-done-tick', '✓'));
      box.appendChild(PTK.el('h2', null, 'Done!'));
      if (opts.before !== undefined && opts.after !== undefined) {
        box.appendChild(PTK.el('p', 'ptk-done-size',
          'Before: ' + PTK.fmtSize(opts.before) + '  →  After: ' + PTK.fmtSize(opts.after)));
      }
      if (opts.note) box.appendChild(PTK.el('p', 'ptk-note', opts.note));
      var dl = PTK.el('button', 'ptk-btn ptk-btn-primary', 'Download your file');
      dl.addEventListener('click', function () { PTK.download(opts.bytes, opts.filename, opts.mime); });
      box.appendChild(dl);
      var again = PTK.el('button', 'ptk-btn ptk-btn-ghost', 'Do another one');
      again.addEventListener('click', function () { PTK.openTool(PTK.state.tool.id); });
      box.appendChild(again);
      var home = PTK.el('button', 'ptk-btn ptk-btn-ghost', 'Back to all tools');
      home.addEventListener('click', PTK.showHome);
      box.appendChild(home);
      view.appendChild(box);
      if (opts.bytes && opts.filename) PTK.download(opts.bytes, opts.filename, opts.mime);
      PTK.freeMemory();
    },

    freeMemory: function () {
      PTK.state.files = [];
    },

    /* ---------- file intake ---------- */
    readFiles: function (fileList, accept) {
      return new Promise(function (resolve, reject) {
        var out = [];
        var list = Array.prototype.slice.call(fileList || []);
        if (!list.length) { reject(new Error('No file picked.')); return; }
        var pending = list.length;
        list.forEach(function (f, idx) {
          var r = new FileReader();
          r.onload = function () {
            // Keep the user's pick order, not FileReader completion order.
            out[idx] = { name: f.name, bytes: new Uint8Array(r.result), type: f.type, size: f.size };
            if (--pending === 0) resolve(out);
          };
          r.onerror = function () { reject(new Error('Could not read ' + f.name + '.')); };
          r.readAsArrayBuffer(f);
        });
      });
    },

    /* ---------- home ---------- */
    showHome: function () {
      PTK.state.tool = null;
      PTK.freeMemory();
      document.getElementById('ptk-home').style.display = 'block';
      document.getElementById('ptk-tool').style.display = 'none';
      document.getElementById('ptk-search').value = '';
      PTK.renderCards('');
    },
    renderCards: function (query) {
      var wrap = document.getElementById('ptk-cards');
      wrap.innerHTML = '';
      var q = (query || '').trim().toLowerCase();
      GROUPS.forEach(function (g) {
        var tools = Object.keys(PTK.tools).map(function (k) { return PTK.tools[k]; })
          .filter(function (t) { return t.group === g.id; })
          .filter(function (t) {
            if (!q) return true;
            return (t.title + ' ' + (t.keywords || '')).toLowerCase().indexOf(q) !== -1;
          });
        if (!tools.length) return;
        var section = PTK.el('section', 'ptk-group');
        var h = PTK.el('h2', null, g.title);
        h.style.setProperty('--group-color', g.color);
        section.appendChild(h);
        var grid = PTK.el('div', 'ptk-grid');
        tools.forEach(function (t) {
          var card = PTK.el('button', 'ptk-card');
          card.style.setProperty('--group-color', g.color);
          var icon = PTK.el('span', 'ptk-card-icon', t.icon || '▣');
          var label = PTK.el('span', 'ptk-card-label', t.title);
          if (t.basic) label.appendChild(PTK.el('span', 'ptk-basic-tag', 'Basic'));
          card.appendChild(icon);
          card.appendChild(label);
          card.addEventListener('click', function () { PTK.openTool(t.id); });
          grid.appendChild(card);
        });
        section.appendChild(grid);
        wrap.appendChild(section);
      });
      if (!wrap.children.length) {
        wrap.appendChild(PTK.el('p', 'ptk-note', 'No tool matches that word. Try "join", "smaller", "sign" or "word".'));
      }
    },

    /* ---------- tool shell ---------- */
    openTool: function (id) {
      var tool = PTK.tools[id];
      if (!tool) return;
      PTK.state.tool = tool;
      PTK.freeMemory();
      PTK.clearError();
      PTK.hideProgress();
      document.getElementById('ptk-home').style.display = 'none';
      document.getElementById('ptk-tool').style.display = 'block';
      document.getElementById('ptk-tool-title').textContent = tool.title;
      var g = PTK.groupOf(tool.group);
      document.getElementById('ptk-tool-title').style.setProperty('--group-color', g.color);
      var body = document.getElementById('ptk-tool-body');
      body.innerHTML = '';
      PTK.setStep(1);
      var ctx = {
        files: PTK.state.files,
        download: PTK.download,
        done: PTK.done,
        error: PTK.showError,
        progress: PTK.showProgress,
        hideProgress: PTK.hideProgress,
        setStep: PTK.setStep,
        loadPdf: PTK.loadPdf,
        savePdf: PTK.savePdf,
        getPdfjs: PTK.getPdfjs,
        loadPdfjsDoc: PTK.loadPdfjsDoc,
        cleanName: PTK.cleanName,
        fmtSize: PTK.fmtSize,
        el: PTK.el,
        readFiles: PTK.readFiles
      };
      // Step 1: file picker (shared, per-tool accept)
      var step1 = PTK.el('div', 'ptk-step1');
      var drop = PTK.el('div', 'ptk-drop', 'Drop your file here, or tap to pick it');
      var input = document.createElement('input');
      input.type = 'file';
      input.multiple = !!tool.multi;
      input.accept = tool.accept || '.pdf';
      input.style.display = 'none';
      drop.addEventListener('click', function () { input.click(); });
      drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('drag'); });
      drop.addEventListener('dragleave', function () { drop.classList.remove('drag'); });
      drop.addEventListener('drop', function (e) {
        e.preventDefault(); drop.classList.remove('drag');
        onFiles(e.dataTransfer.files);
      });
      input.addEventListener('change', function () { onFiles(input.files); });
      var fileList = PTK.el('div', 'ptk-filelist');
      step1.appendChild(drop);
      step1.appendChild(input);
      step1.appendChild(fileList);
      body.appendChild(step1);
      var body2 = PTK.el('div', 'ptk-tool-work');
      body.appendChild(body2);

      function onFiles(list) {
        PTK.clearError();
        PTK.readFiles(list).then(function (files) {
          PTK.state.files = files;
          ctx.files = files;
          fileList.innerHTML = '';
          files.forEach(function (f) {
            fileList.appendChild(PTK.el('div', 'ptk-fileitem', f.name + ' — ' + PTK.fmtSize(f.size)));
          });
          PTK.setStep(2);
          body2.innerHTML = '';
          try { tool.render(body2, ctx); } catch (err) { PTK.showError(err.message || String(err)); }
        }).catch(function (err) { PTK.showError(err.message || String(err)); });
      }
      // If the tool needs no file, render straight away.
      if (tool.noFile) { PTK.setStep(2); step1.style.display = 'none'; tool.render(body2, ctx); }
      // Files dropped on the home drop zone are handed to the tool that opens.
      if (PTK.pendingFiles && PTK.pendingFiles.length) {
        var pending = PTK.pendingFiles;
        PTK.pendingFiles = null;
        onFiles(pending);
      }
    }
  };

  window.PTK = PTK;

  document.addEventListener('DOMContentLoaded', function () {
    var search = document.getElementById('ptk-search');
    if (search) search.addEventListener('input', function () { PTK.renderCards(search.value); });
    var homeDrop = document.getElementById('ptk-home-drop');
    if (homeDrop) {
      homeDrop.addEventListener('click', function () {
        var first = PTK.tools['merge'];
        if (first) PTK.openTool('merge');
      });
    }
    var how = document.getElementById('ptk-how');
    if (how) how.addEventListener('click', function () {
      var box = document.getElementById('ptk-how-box');
      box.style.display = box.style.display === 'none' ? 'block' : 'none';
    });
    PTK.renderCards('');
    var params = new URLSearchParams(location.search);
    var tool = params.get('tool');
    if (tool && PTK.tools[tool]) PTK.openTool(tool);
  });
})();
