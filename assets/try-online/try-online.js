/* ZioPDF "Try online" glue.
 *
 * Reuses the extension's own core + tool modules (see js/ next to this
 * file) inside a normal web page. It only:
 *   - shims the two Chrome APIs the tools touch (runtime.getURL, storage),
 *   - allows the 6 web-enabled tools and marks the other 21 as
 *     "In the Chrome extension",
 *   - makes the home drop zone accept dropped PDFs.
 * No PDF logic is reimplemented here. No network calls.
 */
(function () {
  'use strict';

  /* ---------- Chrome API shim ---------- */
  var memStore = {};

  function storeGet(key) {
    try {
      var v = window.localStorage.getItem('ziopdf.' + key);
      if (v !== null) return v;
    } catch (e) { /* private mode or file:// without storage */ }
    return memStore[key];
  }

  function storeSet(key, value) {
    memStore[key] = value;
    try { window.localStorage.setItem('ziopdf.' + key, value); } catch (e) { /* keep it in memory */ }
  }

  window.chrome = window.chrome || {};
  window.chrome.runtime = window.chrome.runtime || {};
  window.chrome.runtime.getURL = function (p) {
    return 'assets/vendor/' + String(p || '').replace(/^lib\//, '');
  };
  window.chrome.storage = window.chrome.storage || {};
  window.chrome.storage.local = {
    get: function (key, cb) {
      var res = {};
      var v = storeGet(key);
      if (v !== undefined) res[key] = v;
      setTimeout(function () { cb(res); }, 0);
    },
    set: function (obj, cb) {
      Object.keys(obj).forEach(function (k) { storeSet(k, obj[k]); });
      if (cb) setTimeout(cb, 0);
    }
  };

  /* ---------- which tools run on this page ---------- */
  var WEB_TOOLS = {
    'merge': true,
    'split': true,
    'compress': true,
    'pdf-to-word': true,
    'pdf-to-images': true,
    'sign': true
  };

  var headerCta = document.querySelector('.btn-header');
  var STORE = headerCta ? headerCta.getAttribute('href') : 'https://chromewebstore.google.com/detail/ziopdf/dmfddfhbaphlnbfffojpiflnldehfebl';

  var byTitle = {};
  Object.keys(PTK.tools).forEach(function (id) {
    var t = PTK.tools[id];
    byTitle[t.title] = t;
  });

  /* ---------- mark cards ---------- */
  function decorateCards() {
    var cards = document.querySelectorAll('#ptk-cards .ptk-card');
    Array.prototype.forEach.call(cards, function (card) {
      var label = card.querySelector('.ptk-card-label');
      if (!label) return;
      var title = (label.childNodes[0].nodeValue || '').trim();
      var tool = byTitle[title];
      if (!tool) return;
      card.setAttribute('data-tool-id', tool.id);
      if (WEB_TOOLS[tool.id]) {
        card.classList.add('ptk-card-web');
        return;
      }
      card.classList.add('ptk-card-ext');
      if (!label.querySelector('.ptk-ext-tag')) {
        var tag = document.createElement('span');
        tag.className = 'ptk-ext-tag';
        tag.textContent = 'In the Chrome extension';
        label.appendChild(tag);
      }
    });
  }

  var origRenderCards = PTK.renderCards;
  PTK.renderCards = function (query) {
    origRenderCards.call(PTK, query);
    decorateCards();
  };

  /* ---------- extension-only tool panel ---------- */
  function showExtensionOnly(id) {
    var tool = PTK.tools[id];
    if (!tool) return;
    PTK.state.tool = tool;
    PTK.freeMemory();
    PTK.clearError();
    PTK.hideProgress();
    document.getElementById('ptk-home').style.display = 'none';
    var section = document.getElementById('ptk-tool');
    section.style.display = 'block';
    section.classList.add('ptk-ext-only');
    var title = document.getElementById('ptk-tool-title');
    title.textContent = tool.title;
    title.style.setProperty('--group-color', PTK.groupOf(tool.group).color);
    var body = document.getElementById('ptk-tool-body');
    body.innerHTML = '';
    var panel = document.createElement('div');
    panel.className = 'ptk-ext-panel';
    var note = document.createElement('p');
    note.className = 'ptk-note';
    note.textContent = 'This tool is in the Chrome extension for now. The extension runs 100% offline, with no upload.';
    panel.appendChild(note);
    var install = document.createElement('a');
    install.className = 'ptk-btn ptk-btn-primary';
    install.href = STORE;
    install.textContent = 'Install the extension for offline use';
    panel.appendChild(install);
    var back = document.createElement('button');
    back.type = 'button';
    back.className = 'ptk-btn ptk-btn-ghost';
    back.textContent = '← Back to all tools';
    back.addEventListener('click', function () { PTK.showHome(); });
    panel.appendChild(back);
    body.appendChild(panel);
  }

  var origOpenTool = PTK.openTool;
  PTK.openTool = function (id) {
    var section = document.getElementById('ptk-tool');
    if (section) section.classList.remove('ptk-ext-only');
    if (!WEB_TOOLS[id]) { showExtensionOnly(id); return; }
    return origOpenTool.call(PTK, id);
  };

  var origShowHome = PTK.showHome;
  PTK.showHome = function () {
    var section = document.getElementById('ptk-tool');
    if (section) section.classList.remove('ptk-ext-only');
    return origShowHome.call(PTK);
  };

  /* ---------- home drop zone ---------- */
  var homeDrop = document.getElementById('ptk-home-drop');
  if (homeDrop) {
    ['dragenter', 'dragover'].forEach(function (ev) {
      homeDrop.addEventListener(ev, function (e) { e.preventDefault(); homeDrop.classList.add('drag'); });
    });
    homeDrop.addEventListener('dragleave', function () { homeDrop.classList.remove('drag'); });
    homeDrop.addEventListener('drop', function (e) {
      e.preventDefault();
      homeDrop.classList.remove('drag');
      var files = Array.prototype.slice.call(e.dataTransfer.files || []).filter(function (f) {
        return /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
      });
      if (!files.length) return;
      PTK.pendingFiles = files;
      PTK.openTool(files.length > 1 ? 'merge' : 'split');
    });
  }

  /* ---------- keyboard support for drop zones ---------- */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var el = e.target;
    if (el && el.classList && el.classList.contains('ptk-drop')) {
      e.preventDefault();
      el.click();
    }
  });

  /* ---------- back button ---------- */
  var backBtn = document.getElementById('ptk-back');
  if (backBtn) backBtn.addEventListener('click', function () { PTK.showHome(); });
})();
