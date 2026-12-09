/* ZioPDF v1.0 — Write On It tools.
 * Six tools (group: edit): 'add-text', 'highlight', 'add-image',
 * 'watermark', 'page-numbers', 'crop'.
 * Plain-label dictionary:
 *   page-numbers — Add Page Numbers, Header & Footer: put a header line
 *   at the top, a footer line at the bottom, and "Page X of Y" numbers.
 * The canvas tools (add-text, highlight, add-image) render the chosen
 * page with PDF.js, let you work on it, then rebuild the PDF with
 * pdf-lib, swapping that page for a picture of the edited page. The
 * screen always warns first: changed pages become pictures, so the
 * words on them can't be selected afterwards.
 * 'watermark' and 'page-numbers' draw real text with pdf-lib, and
 * 'crop' sets the pdf-lib crop box — those pages stay real text.
 * Everything runs locally. Page size and portrait/landscape way round
 * are kept exactly as the original. */
(function () {
  'use strict';

  var DPI = 150;
  var PICTURE_WARN = 'The pages you change become pictures — the words on them can\'t be selected afterwards.';

  function renderPage(doc, pageNum, dpi) {
    return doc.getPage(pageNum).then(function (page) {
      var viewport = page.getViewport({ scale: dpi / 72 });
      var canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      return page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise
        .then(function () { return canvas; });
    });
  }

  function canvasPngBytes(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) {
        if (!b) { reject(new Error('Could not make a picture of the page.')); return; }
        var r = new FileReader();
        r.onload = function () { resolve(new Uint8Array(r.result)); };
        r.onerror = function () { reject(new Error('Could not make a picture of the page.')); };
        r.readAsArrayBuffer(b);
      }, 'image/png');
    });
  }

  /* Rebuild a PDF, swapping the pages in `edited` (0-based index ->
   * canvas) for pictures. Other pages are copied as-is, so their size
   * and portrait/landscape way round stay exactly the same. */
  async function rebuildPdf(ctx, origBytes, edited) {
    var src = await ctx.loadPdf(origBytes);
    var out = await PDFLib.PDFDocument.create();
    var total = src.getPageCount();
    for (var i = 0; i < total; i++) {
      var srcPage = src.getPage(i);
      var w = srcPage.getWidth();
      var h = srcPage.getHeight();
      if (edited.has(i)) {
        var png = await out.embedPng(await canvasPngBytes(edited.get(i)));
        var p = out.addPage([w, h]);
        p.drawImage(png, { x: 0, y: 0, width: w, height: h });
      } else {
        var copied = await out.copyPages(src, [i]);
        out.addPage(copied[0]);
      }
    }
    return await ctx.savePdf(out);
  }

  function posOnCanvas(e, canvas) {
    var r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (canvas.width / r.width),
      y: (e.clientY - r.top) * (canvas.height / r.height)
    };
  }

  /* Small page pictures to pick from. Caps at the first 40 pages. */
  function pagePicker(el, ctx, doc, onPick) {
    var grid = ctx.el('div', 'ptk-thumb-grid');
    el.appendChild(grid);
    var boxes = [];
    var shown = Math.min(doc.numPages, 40);
    for (var i = 0; i < shown; i++) {
      (function (idx) {
        var box = ctx.el('button', 'ptk-thumb', 'Page ' + (idx + 1));
        box.type = 'button';
        box.addEventListener('click', function () { select(idx); });
        grid.appendChild(box);
        boxes.push(box);
        renderPage(doc, idx + 1, 40).then(function (cv) { box.appendChild(cv); }).catch(function () { /* thumb skipped */ });
      })(i);
    }
    if (doc.numPages > shown) {
      el.appendChild(ctx.el('p', 'ptk-note', 'Showing the first ' + shown + ' pages.'));
    }
    function select(idx) {
      boxes.forEach(function (b, n) { b.classList.toggle('selected', n === idx); });
      onPick(idx);
    }
    return { select: select };
  }

  function selectField(label, options, value) {
    var wrap = document.createElement('div');
    wrap.className = 'ptk-field';
    var lab = document.createElement('label');
    lab.textContent = label;
    wrap.appendChild(lab);
    var sel = document.createElement('select');
    options.forEach(function (o) {
      var op = document.createElement('option');
      op.value = o[0]; op.textContent = o[1];
      sel.appendChild(op);
    });
    if (value !== undefined) sel.value = value;
    wrap.appendChild(sel);
    return { wrap: wrap, sel: sel };
  }

  /* A wrapper that holds a page picture with a see-through sheet on top
   * for drawing. Returns the sheet canvas. */
  function overlayOn(wrap, pageCanvas) {
    wrap.innerHTML = '';
    wrap.appendChild(pageCanvas);
    var sheet = document.createElement('canvas');
    sheet.width = pageCanvas.width;
    sheet.height = pageCanvas.height;
    sheet.style.position = 'absolute';
    sheet.style.left = '0';
    sheet.style.top = '0';
    sheet.style.touchAction = 'none';
    wrap.appendChild(sheet);
    return sheet;
  }

  /* ---------------- Add Words to a Page ---------------- */
  PTK.registerTool({
    id: 'add-text',
    group: 'edit',
    title: 'Add Words to a Page',
    icon: 'T',
    accept: '.pdf',
    keywords: 'add text write type',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note', PICTURE_WARN));
      el.appendChild(ctx.el('p', 'ptk-note', 'Type your words, pick a size and colour, then tap the page where they should go.'));

      var file = ctx.files[0];
      var doc = null;
      var current = 0;
      var states = {}; // page index -> { canvas, base, texts: [{x,y,size,color,text}] }

      var textField = ctx.el('div', 'ptk-field');
      textField.appendChild(ctx.el('label', null, 'Words to add'));
      var textInput = document.createElement('input');
      textInput.type = 'text';
      textInput.placeholder = 'Type here, then tap the page';
      textField.appendChild(textInput);
      el.appendChild(textField);

      var row = ctx.el('div', 'ptk-two-col');
      var size = selectField('Size', [['12', 'Small'], ['16', 'Medium'], ['22', 'Large'], ['30', 'Very large']], '16');
      var color = selectField('Colour', [['#000000', 'Black'], ['#1e3a8a', 'Dark blue'], ['#b91c1c', 'Red'], ['#166534', 'Green']], '#000000');
      row.appendChild(size.wrap);
      row.appendChild(color.wrap);
      el.appendChild(row);

      var wrap = ctx.el('div');
      wrap.style.position = 'relative';
      wrap.style.display = 'inline-block';
      wrap.style.maxWidth = '100%';
      el.appendChild(wrap);

      var undoBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Take back the last words');
      undoBtn.type = 'button';
      el.appendChild(undoBtn);
      var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My PDF');
      saveBtn.type = 'button';
      el.appendChild(saveBtn);

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        pagePicker(el, ctx, doc, function (idx) { showPage(idx); });
        showPage(0);
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      function redraw(idx) {
        var s = states[idx];
        var c = s.canvas.getContext('2d');
        c.drawImage(s.base, 0, 0);
        s.texts.forEach(function (t) {
          c.fillStyle = t.color;
          c.font = Math.round(t.size * DPI / 72) + 'px sans-serif';
          c.fillText(t.text, t.x, t.y);
        });
      }

      function showPage(idx) {
        current = idx;
        if (states[idx]) { wrap.innerHTML = ''; wrap.appendChild(states[idx].canvas); return; }
        ctx.progress('Loading page ' + (idx + 1) + '…', 0);
        renderPage(doc, idx + 1, DPI).then(function (canvas) {
          var base = document.createElement('canvas');
          base.width = canvas.width;
          base.height = canvas.height;
          base.getContext('2d').drawImage(canvas, 0, 0);
          states[idx] = { canvas: canvas, base: base, texts: [] };
          canvas.style.cursor = 'text';
          canvas.addEventListener('pointerdown', function (e) {
            var p = posOnCanvas(e, canvas);
            var text = textInput.value.trim();
            if (!text) { ctx.error('Type your words first, then tap the page.'); return; }
            states[idx].texts.push({ x: p.x, y: p.y, size: Number(size.sel.value), color: color.sel.value, text: text });
            redraw(idx);
            textInput.value = '';
            textInput.focus();
          });
          wrap.innerHTML = '';
          wrap.appendChild(canvas);
          ctx.hideProgress();
        }).catch(function (err) {
          ctx.hideProgress();
          ctx.error('That page could not be shown. ' + (err && err.message ? err.message : ''));
        });
      }

      undoBtn.addEventListener('click', function () {
        var s = states[current];
        if (s && s.texts.length) { s.texts.pop(); redraw(current); }
      });

      saveBtn.addEventListener('click', function () {
        var edited = new Map();
        Object.keys(states).forEach(function (k) {
          if (states[k].texts.length) edited.set(Number(k), states[k].canvas);
        });
        if (!edited.size) { ctx.error('Tap the page and add some words first.'); return; }
        saveBtn.disabled = true;
        rebuildPdf(ctx, file.bytes, edited).then(function (bytes) {
          ctx.done({
            bytes: bytes, filename: ctx.cleanName(file.name, 'edited'),
            note: 'Your words are on the page. ' + PICTURE_WARN,
            before: file.size, after: bytes.length
          });
        }).catch(function (err) {
          saveBtn.disabled = false;
          ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
        });
      });
    }
  });

  /* ---------------- Highlight & Draw ---------------- */
  PTK.registerTool({
    id: 'highlight',
    group: 'edit',
    title: 'Highlight & Draw',
    icon: '✎',
    accept: '.pdf',
    keywords: 'highlight draw pen underline note',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note', PICTURE_WARN));
      el.appendChild(ctx.el('p', 'ptk-note', 'Pick a tool, then draw on the page. The note tool puts your words in a yellow box where you tap.'));

      var file = ctx.files[0];
      var doc = null;
      var current = 0;
      var sheets = {};   // page index -> sheet canvas (kept when you change page)
      var pageCanvas = null;
      var sheet = null;
      var mode = 'highlight';
      var drawing = false;

      var toolRow = ctx.el('div');
      var modeBtns = {};
      [['highlight', 'Highlighter'], ['pen', 'Pen'], ['note', 'Note']].forEach(function (m) {
        var b = ctx.el('button', 'ptk-btn ptk-btn-ghost', m[1]);
        b.type = 'button';
        b.addEventListener('click', function () {
          mode = m[0];
          Object.keys(modeBtns).forEach(function (k) { modeBtns[k].classList.toggle('selected', k === mode); });
        });
        modeBtns[m[0]] = b;
        toolRow.appendChild(b);
      });
      modeBtns.highlight.classList.add('selected');
      el.appendChild(toolRow);

      var noteField = ctx.el('div', 'ptk-field');
      noteField.appendChild(ctx.el('label', null, 'Note words (for the Note tool)'));
      var noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.placeholder = 'Type a short note, then tap the page';
      noteField.appendChild(noteInput);
      el.appendChild(noteField);

      var wrap = ctx.el('div');
      wrap.style.position = 'relative';
      wrap.style.display = 'inline-block';
      wrap.style.maxWidth = '100%';
      el.appendChild(wrap);

      var clearBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Clear this page');
      clearBtn.type = 'button';
      el.appendChild(clearBtn);
      var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My PDF');
      saveBtn.type = 'button';
      el.appendChild(saveBtn);

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        pagePicker(el, ctx, doc, function (idx) { showPage(idx); });
        showPage(0);
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      function showPage(idx) {
        current = idx;
        ctx.progress('Loading page ' + (idx + 1) + '…', 0);
        renderPage(doc, idx + 1, DPI).then(function (canvas) {
          pageCanvas = canvas;
          sheet = overlayOn(wrap, canvas);
          if (sheets[idx]) sheet.getContext('2d').drawImage(sheets[idx], 0, 0);
          sheets[idx] = sheet;
          wireSheet();
          ctx.hideProgress();
        }).catch(function (err) {
          ctx.hideProgress();
          ctx.error('That page could not be shown. ' + (err && err.message ? err.message : ''));
        });
      }

      function strokeStyle() {
        return mode === 'highlight' ? 'rgba(255, 235, 59, 0.45)' : '#1e3a8a';
      }

      function wireSheet() {
        sheet.style.cursor = 'crosshair';
        sheet.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          var p = posOnCanvas(e, sheet);
          if (mode === 'note') {
            var text = noteInput.value.trim();
            if (!text) { ctx.error('Type your note first, then tap the page.'); return; }
            var c = sheet.getContext('2d');
            c.font = Math.round(14 * DPI / 72) + 'px sans-serif';
            var w = Math.min(c.measureText(text).width + 20, sheet.width - p.x - 8);
            c.fillStyle = 'rgba(255, 243, 176, 0.95)';
            c.fillRect(p.x, p.y, w, 34);
            c.strokeStyle = '#f59e0b';
            c.strokeRect(p.x, p.y, w, 34);
            c.fillStyle = '#111827';
            c.fillText(text, p.x + 10, p.y + 23);
            noteInput.value = '';
            return;
          }
          sheet.setPointerCapture(e.pointerId);
          drawing = true;
          var c2 = sheet.getContext('2d');
          c2.strokeStyle = strokeStyle();
          c2.lineWidth = mode === 'highlight' ? 26 : 3;
          c2.lineCap = 'round';
          c2.beginPath();
          c2.moveTo(p.x, p.y);
        });
        sheet.addEventListener('pointermove', function (e) {
          if (!drawing || mode === 'note') return;
          var p = posOnCanvas(e, sheet);
          var c = sheet.getContext('2d');
          c.lineTo(p.x, p.y);
          c.stroke();
        });
        sheet.addEventListener('pointerup', function () { drawing = false; });
        sheet.addEventListener('pointercancel', function () { drawing = false; });
      }

      clearBtn.addEventListener('click', function () {
        if (!sheet) return;
        sheet.getContext('2d').clearRect(0, 0, sheet.width, sheet.height);
      });

      saveBtn.addEventListener('click', function () {
        var edited = new Map();
        Object.keys(sheets).forEach(function (k) {
          var idx = Number(k);
          var s = sheets[idx];
          var blank = document.createElement('canvas');
          blank.width = s.width; blank.height = s.height;
          if (s.toDataURL() === blank.toDataURL()) return; // nothing drawn on this page
          edited.set(idx, s);
        });
        if (!edited.size) { ctx.error('Draw something on the page first.'); return; }
        saveBtn.disabled = true;
        saveAll(edited).catch(function (err) {
          saveBtn.disabled = false;
          ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
        });
      });

      async function saveAll(edited) {
        var out = new Map();
        var keys = Array.from(edited.keys());
        for (var n = 0; n < keys.length; n++) {
          var idx = keys[n];
          ctx.progress('Saving page ' + (idx + 1) + '…', Math.round((n / keys.length) * 90));
          var canvas = await renderPage(doc, idx + 1, DPI);
          canvas.getContext('2d').drawImage(edited.get(idx), 0, 0);
          out.set(idx, canvas);
        }
        var bytes = await rebuildPdf(ctx, file.bytes, out);
        ctx.done({
          bytes: bytes, filename: ctx.cleanName(file.name, 'marked'),
          note: 'Your highlighting and drawing are on the page. ' + PICTURE_WARN,
          before: file.size, after: bytes.length
        });
      }
    }
  });

  /* ---------------- Add a Picture or Stamp ---------------- */
  PTK.registerTool({
    id: 'add-image',
    group: 'edit',
    title: 'Add a Picture or Stamp',
    icon: '★',
    accept: '.pdf',
    keywords: 'add image picture logo stamp paid approved',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note', PICTURE_WARN));
      el.appendChild(ctx.el('p', 'ptk-note', 'Pick a picture or a stamp, then tap the page where it should go. Drag it to move it.'));

      var file = ctx.files[0];
      var doc = null;
      var current = 0;
      var items = {};   // page index -> [{kind, x, y, w, h, img, label, color}]
      var sheets = {};
      var sheet = null;
      var picked = null; // {kind:'stamp',label,color} or {kind:'image',img}
      var dragItem = null;
      var dragOff = null;

      var stampRow = ctx.el('div');
      [['PAID', '#166534'], ['APPROVED', '#1e40af'], ['DRAFT', '#6b7280']].forEach(function (s) {
        var b = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Stamp: ' + s[0]);
        b.type = 'button';
        b.addEventListener('click', function () {
          picked = { kind: 'stamp', label: s[0], color: s[1] };
          stampRow.querySelectorAll('button').forEach(function (x) { x.classList.remove('selected'); });
          b.classList.add('selected');
        });
        stampRow.appendChild(b);
      });
      el.appendChild(stampRow);

      var upField = ctx.el('div', 'ptk-field');
      upField.appendChild(ctx.el('label', null, 'Or pick a picture (logo, photo, signature)'));
      var upInput = document.createElement('input');
      upInput.type = 'file';
      upInput.accept = 'image/*';
      upInput.addEventListener('change', function () {
        var f = upInput.files && upInput.files[0];
        if (!f) return;
        var r = new FileReader();
        r.onload = function () {
          var img = new Image();
          img.onload = function () {
            picked = { kind: 'image', img: img };
            stampRow.querySelectorAll('button').forEach(function (x) { x.classList.remove('selected'); });
          };
          img.onerror = function () { ctx.error('That picture could not be read. Try a different picture.'); };
          img.src = r.result;
        };
        r.onerror = function () { ctx.error('That picture could not be read.'); };
        r.readAsDataURL(f);
      });
      upField.appendChild(upInput);
      el.appendChild(upField);

      var midBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Put it in the middle');
      midBtn.type = 'button';
      el.appendChild(midBtn);

      var wrap = ctx.el('div');
      wrap.style.position = 'relative';
      wrap.style.display = 'inline-block';
      wrap.style.maxWidth = '100%';
      el.appendChild(wrap);

      var clearBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Take off this page');
      clearBtn.type = 'button';
      el.appendChild(clearBtn);
      var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My PDF');
      saveBtn.type = 'button';
      el.appendChild(saveBtn);

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        pagePicker(el, ctx, doc, function (idx) { showPage(idx); });
        showPage(0);
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      function stampSize() {
        return { w: 200, h: 64 };
      }

      function drawItems() {
        var c = sheet.getContext('2d');
        c.clearRect(0, 0, sheet.width, sheet.height);
        (items[current] || []).forEach(function (it) {
          if (it.kind === 'image') {
            c.drawImage(it.img, it.x, it.y, it.w, it.h);
          } else {
            c.save();
            c.strokeStyle = it.color;
            c.lineWidth = 4;
            c.fillStyle = it.color + '22';
            c.fillRect(it.x, it.y, it.w, it.h);
            c.strokeRect(it.x, it.y, it.w, it.h);
            c.fillStyle = it.color;
            c.font = 'bold 34px sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(it.label, it.x + it.w / 2, it.y + it.h / 2 + 1);
            c.restore();
          }
        });
      }

      function placeAt(x, y) {
        if (!picked) { ctx.error('Pick a stamp or a picture first.'); return; }
        var it;
        if (picked.kind === 'image') {
          var scale = Math.min(220 / picked.img.width, 220 / picked.img.height, 1);
          it = { kind: 'image', img: picked.img, x: x - (picked.img.width * scale) / 2, y: y - (picked.img.height * scale) / 2, w: picked.img.width * scale, h: picked.img.height * scale };
        } else {
          var s = stampSize();
          it = { kind: 'stamp', label: picked.label, color: picked.color, x: x - s.w / 2, y: y - s.h / 2, w: s.w, h: s.h };
        }
        if (!items[current]) items[current] = [];
        items[current].push(it);
        drawItems();
      }

      function showPage(idx) {
        current = idx;
        ctx.progress('Loading page ' + (idx + 1) + '…', 0);
        renderPage(doc, idx + 1, DPI).then(function (canvas) {
          sheet = overlayOn(wrap, canvas);
          sheets[idx] = sheet;
          drawItems();
          wireSheet();
          ctx.hideProgress();
        }).catch(function (err) {
          ctx.hideProgress();
          ctx.error('That page could not be shown. ' + (err && err.message ? err.message : ''));
        });
      }

      function hitItem(p) {
        var list = items[current] || [];
        for (var i = list.length - 1; i >= 0; i--) {
          var it = list[i];
          if (p.x >= it.x && p.x <= it.x + it.w && p.y >= it.y && p.y <= it.y + it.h) return it;
        }
        return null;
      }

      function wireSheet() {
        sheet.style.cursor = 'pointer';
        sheet.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          sheet.setPointerCapture(e.pointerId);
          var p = posOnCanvas(e, sheet);
          var it = hitItem(p);
          if (it) { dragItem = it; dragOff = { x: p.x - it.x, y: p.y - it.y }; }
          else placeAt(p.x, p.y);
        });
        sheet.addEventListener('pointermove', function (e) {
          if (!dragItem) return;
          var p = posOnCanvas(e, sheet);
          dragItem.x = p.x - dragOff.x;
          dragItem.y = p.y - dragOff.y;
          drawItems();
        });
        sheet.addEventListener('pointerup', function () { dragItem = null; });
        sheet.addEventListener('pointercancel', function () { dragItem = null; });
      }

      midBtn.addEventListener('click', function () {
        if (!sheet) return;
        placeAt(sheet.width / 2, sheet.height / 2);
      });

      clearBtn.addEventListener('click', function () {
        items[current] = [];
        if (sheet) drawItems();
      });

      saveBtn.addEventListener('click', function () {
        var edited = new Map();
        Object.keys(items).forEach(function (k) {
          if (items[k].length) edited.set(Number(k), sheets[Number(k)]);
        });
        if (!edited.size) { ctx.error('Put a picture or a stamp on a page first.'); return; }
        saveBtn.disabled = true;
        saveAll(edited).catch(function (err) {
          saveBtn.disabled = false;
          ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
        });
      });

      async function saveAll(edited) {
        var out = new Map();
        var keys = Array.from(edited.keys());
        for (var n = 0; n < keys.length; n++) {
          var idx = keys[n];
          ctx.progress('Saving page ' + (idx + 1) + '…', Math.round((n / keys.length) * 90));
          var canvas = await renderPage(doc, idx + 1, DPI);
          canvas.getContext('2d').drawImage(edited.get(idx), 0, 0);
          out.set(idx, canvas);
        }
        var bytes = await rebuildPdf(ctx, file.bytes, out);
        ctx.done({
          bytes: bytes, filename: ctx.cleanName(file.name, 'stamped'),
          note: 'Your picture or stamp is on the page. ' + PICTURE_WARN,
          before: file.size, after: bytes.length
        });
      }
    }
  });

  /* ---------------- Add Words Behind Pages ---------------- */
  PTK.registerTool({
    id: 'watermark',
    group: 'edit',
    title: 'Add Words Behind Pages',
    icon: '≈',
    accept: '.pdf',
    keywords: 'watermark',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Puts pale words across the pages — for example DRAFT or CONFIDENTIAL. The words sit behind your text, and the pages stay real text.'));

      var file = ctx.files[0];

      var textField = ctx.el('div', 'ptk-field');
      textField.appendChild(ctx.el('label', null, 'Words'));
      var textInput = document.createElement('input');
      textInput.type = 'text';
      textInput.placeholder = 'For example: DRAFT';
      textInput.value = 'DRAFT';
      textField.appendChild(textInput);
      el.appendChild(textField);

      var opField = ctx.el('div', 'ptk-field');
      opField.appendChild(ctx.el('label', null, 'How dark (10 = very pale, 80 = strong)'));
      var opInput = document.createElement('input');
      opInput.type = 'range';
      opInput.min = '10';
      opInput.max = '80';
      opInput.value = '25';
      opField.appendChild(opInput);
      var opLabel = ctx.el('span', 'ptk-note', '25');
      opInput.addEventListener('input', function () { opLabel.textContent = opInput.value; });
      opField.appendChild(opLabel);
      el.appendChild(opField);

      var rot = selectField('Tilt', [['45', 'Slanted (diagonal)'], ['0', 'Straight across'], ['-45', 'Slanted the other way'], ['90', 'Up the side']], '45');
      el.appendChild(rot.wrap);

      var scope = selectField('Which pages?', [['all', 'All pages'], ['range', 'Some pages (pick below)']], 'all');
      el.appendChild(scope.wrap);

      var rangeRow = ctx.el('div', 'ptk-two-col');
      rangeRow.style.display = 'none';
      var fromField = ctx.el('div', 'ptk-field');
      fromField.appendChild(ctx.el('label', null, 'From page'));
      var fromInput = document.createElement('input');
      fromInput.type = 'number';
      fromInput.min = '1';
      fromInput.value = '1';
      fromField.appendChild(fromInput);
      rangeRow.appendChild(fromField);
      var toField = ctx.el('div', 'ptk-field');
      toField.appendChild(ctx.el('label', null, 'To page'));
      var toInput = document.createElement('input');
      toInput.type = 'number';
      toInput.min = '1';
      toInput.value = '1';
      toField.appendChild(toInput);
      rangeRow.appendChild(toField);
      el.appendChild(rangeRow);
      scope.sel.addEventListener('change', function () {
        rangeRow.style.display = scope.sel.value === 'range' ? '' : 'none';
      });

      var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Add the Watermark');
      btn.type = 'button';
      el.appendChild(btn);

      btn.addEventListener('click', function () {
        var words = textInput.value.trim();
        if (!words) { ctx.error('Type the words first.'); return; }
        btn.disabled = true;
        run().catch(function (err) {
          btn.disabled = false;
          ctx.error('Sorry, the watermark could not be added. ' + (err && err.message ? err.message : ''));
        });
      });

      async function run() {
        var doc = await ctx.loadPdf(file.bytes);
        var total = doc.getPageCount();
        var from = 1;
        var to = total;
        if (scope.sel.value === 'range') {
          from = Math.max(1, Number(fromInput.value) || 1);
          to = Math.min(total, Number(toInput.value) || total);
          if (from > to) { ctx.error('The "from" page must come before the "to" page.'); btn.disabled = false; return; }
        }
        var font = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
        var opacity = Number(opInput.value) / 100;
        var angle = Number(rot.sel.value);
        for (var i = from - 1; i < to; i++) {
          ctx.progress('Adding the words to page ' + (i + 1) + '…', Math.round(((i - from + 1) / (to - from + 1)) * 90));
          var page = doc.getPage(i);
          var w = page.getWidth();
          var h = page.getHeight();
          var size = 54;
          var tw = font.widthOfTextAtSize(textInput.value.trim(), size);
          while (tw > w * 0.85 && size > 12) {
            size -= 4;
            tw = font.widthOfTextAtSize(textInput.value.trim(), size);
          }
          page.drawText(textInput.value.trim(), {
            x: (w - tw) / 2,
            y: (h - size) / 2,
            size: size,
            font: font,
            color: PDFLib.rgb(0.55, 0.55, 0.55),
            opacity: opacity,
            rotate: PDFLib.degrees(angle)
          });
        }
        var bytes = await ctx.savePdf(doc);
        ctx.done({
          bytes: bytes, filename: ctx.cleanName(file.name, 'watermarked'),
          note: 'The words are on pages ' + from + ' to ' + to + '.',
          before: file.size, after: bytes.length
        });
      }
    }
  });

  /* ---------------- Add Page Numbers, Header & Footer ---------------- */
  PTK.registerTool({
    id: 'page-numbers',
    group: 'edit',
    title: 'Add Page Numbers, Header & Footer',
    icon: '#',
    accept: '.pdf',
    keywords: 'page numbers footer header',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Put a header line at the top of every page, a footer line at the bottom, and "Page X of Y" numbers. Leave a box empty to skip it. The pages stay real text.'));

      var file = ctx.files[0];

      var headerField = ctx.el('div', 'ptk-field');
      headerField.appendChild(ctx.el('label', null, 'Header words (top of every page, optional)'));
      var headerInput = document.createElement('input');
      headerInput.type = 'text';
      headerInput.placeholder = 'For example: My Company — Private';
      headerField.appendChild(headerInput);
      el.appendChild(headerField);

      var footerField = ctx.el('div', 'ptk-field');
      footerField.appendChild(ctx.el('label', null, 'Footer words (bottom of every page, optional)'));
      var footerInput = document.createElement('input');
      footerInput.type = 'text';
      footerInput.placeholder = 'For example: Page footer note';
      footerField.appendChild(footerInput);
      el.appendChild(footerField);

      var checkField = ctx.el('div', 'ptk-field');
      var checkLabel = document.createElement('label');
      checkLabel.style.display = 'flex';
      checkLabel.style.alignItems = 'center';
      checkLabel.style.gap = '10px';
      checkLabel.style.cursor = 'pointer';
      var checkInput = document.createElement('input');
      checkInput.type = 'checkbox';
      checkInput.checked = true;
      checkInput.style.width = '22px';
      checkInput.style.height = '22px';
      checkLabel.appendChild(checkInput);
      checkLabel.appendChild(document.createTextNode('Add Page X of Y'));
      checkField.appendChild(checkLabel);
      el.appendChild(checkField);

      var pos = selectField('Where do the page numbers go?', [
        ['bottom-centre', 'Bottom, in the middle'],
        ['bottom-right', 'Bottom, on the right'],
        ['top-centre', 'Top, in the middle']
      ], 'bottom-centre');
      el.appendChild(pos.wrap);

      var startField = ctx.el('div', 'ptk-field');
      startField.appendChild(ctx.el('label', null, 'First number'));
      var startInput = document.createElement('input');
      startInput.type = 'number';
      startInput.min = '1';
      startInput.value = '1';
      startField.appendChild(startInput);
      el.appendChild(startField);

      var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Add the Header & Footer');
      btn.type = 'button';
      el.appendChild(btn);

      btn.addEventListener('click', function () {
        if (!checkInput.checked && !headerInput.value.trim() && !footerInput.value.trim()) {
          ctx.error('Type some header or footer words, or tick "Add Page X of Y", first.');
          return;
        }
        btn.disabled = true;
        run().catch(function (err) {
          btn.disabled = false;
          ctx.error('Sorry, the header and footer could not be added. ' + (err && err.message ? err.message : ''));
        });
      });

      async function run() {
        var doc = await ctx.loadPdf(file.bytes);
        var total = doc.getPageCount();
        var start = Math.max(1, Number(startInput.value) || 1);
        var font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
        var size = 11;
        var header = headerInput.value.trim();
        var footer = footerInput.value.trim();
        var showNumbers = checkInput.checked;
        for (var i = 0; i < total; i++) {
          ctx.progress('Working on page ' + (i + 1) + ' of ' + total + '…', Math.round((i / total) * 90));
          var page = doc.getPage(i);
          var w = page.getWidth();
          var h = page.getHeight();
          var grey = PDFLib.rgb(0.35, 0.35, 0.35);
          // Header: always at the top, in the middle.
          if (header) {
            var hw = font.widthOfTextAtSize(header, size);
            while (hw > w - 72 && size > 8) { size = size - 1; hw = font.widthOfTextAtSize(header, size); }
            page.drawText(header, { x: (w - hw) / 2, y: h - 30, size: size, font: font, color: grey });
            size = 11;
          }
          // Footer: always at the bottom, in the middle.
          if (footer) {
            var fw = font.widthOfTextAtSize(footer, size);
            while (fw > w - 72 && size > 8) { size = size - 1; fw = font.widthOfTextAtSize(footer, size); }
            page.drawText(footer, { x: (w - fw) / 2, y: 30, size: size, font: font, color: grey });
            size = 11;
          }
          // Page numbers, where the user picked. If a footer line is
          // already at the bottom, the number sits just above it so
          // the two lines never overlap.
          if (showNumbers) {
            var label = 'Page ' + (start + i) + ' of ' + (start + total - 1);
            var tw = font.widthOfTextAtSize(label, size);
            var x = (w - tw) / 2;
            var y = 30;
            if (pos.sel.value === 'bottom-right') { x = w - tw - 36; y = 30; }
            else if (pos.sel.value === 'top-centre') { x = (w - tw) / 2; y = h - 30; }
            if (footer && pos.sel.value !== 'top-centre') y = 48;
            if (header && pos.sel.value === 'top-centre') y = h - 48;
            page.drawText(label, { x: x, y: y, size: size, font: font, color: grey });
          }
        }
        var bytes = await ctx.savePdf(doc);
        var parts = [];
        if (header) parts.push('header');
        if (footer) parts.push('footer');
        if (showNumbers) parts.push('page numbers');
        ctx.done({
          bytes: bytes, filename: ctx.cleanName(file.name, 'numbered'),
          note: 'Added ' + parts.join(', ') + ' on all ' + total + ' pages.',
          before: file.size, after: bytes.length
        });
      }
    }
  });

  /* ---------------- Cut the Edges Off Pages ---------------- */
  PTK.registerTool({
    id: 'crop',
    group: 'edit',
    title: 'Cut the Edges Off Pages',
    icon: '◧',
    accept: '.pdf',
    keywords: 'crop cut edges trim',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Drag a box on the page to keep just that part — or type how much to cut off each edge in millimetres. ' +
        'The pages stay real text; nothing is turned into a picture.'));

      var file = ctx.files[0];
      var doc = null;
      var current = 0;
      var pageCanvas = null;
      var sheet = null;
      var box = null; // {x,y,w,h} in canvas pixels
      var drag = null;

      var marginRow = ctx.el('div', 'ptk-two-col');
      var marginInputs = {};
      [['top', 'Top (mm)'], ['bottom', 'Bottom (mm)'], ['left', 'Left (mm)'], ['right', 'Right (mm)']].forEach(function (m) {
        var f = ctx.el('div', 'ptk-field');
        f.appendChild(ctx.el('label', null, m[1]));
        var inp = document.createElement('input');
        inp.type = 'number';
        inp.min = '0';
        inp.value = '0';
        f.appendChild(inp);
        marginInputs[m[0]] = inp;
        marginRow.appendChild(f);
      });
      el.appendChild(marginRow);
      var applyMarginsBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Use these edges');
      applyMarginsBtn.type = 'button';
      el.appendChild(applyMarginsBtn);

      var wrap = ctx.el('div');
      wrap.style.position = 'relative';
      wrap.style.display = 'inline-block';
      wrap.style.maxWidth = '100%';
      el.appendChild(wrap);

      var scope = selectField('Cut which pages?', [
        ['this', 'Just this page'],
        ['all', 'All pages']
      ], 'this');
      el.appendChild(scope.wrap);

      var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My PDF');
      saveBtn.type = 'button';
      el.appendChild(saveBtn);

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        pagePicker(el, ctx, doc, function (idx) { showPage(idx); });
        showPage(0);
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      function drawBox() {
        var c = sheet.getContext('2d');
        c.clearRect(0, 0, sheet.width, sheet.height);
        if (!box) return;
        c.fillStyle = 'rgba(37, 99, 235, 0.15)';
        c.fillRect(box.x, box.y, box.w, box.h);
        c.strokeStyle = '#2563eb';
        c.lineWidth = 3;
        c.strokeRect(box.x, box.y, box.w, box.h);
      }

      function showPage(idx) {
        current = idx;
        box = null;
        ctx.progress('Loading page ' + (idx + 1) + '…', 0);
        renderPage(doc, idx + 1, DPI).then(function (canvas) {
          pageCanvas = canvas;
          sheet = overlayOn(wrap, canvas);
          sheet.style.cursor = 'crosshair';
          sheet.addEventListener('pointerdown', function (e) {
            e.preventDefault();
            sheet.setPointerCapture(e.pointerId);
            var p = posOnCanvas(e, sheet);
            drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
          });
          sheet.addEventListener('pointermove', function (e) {
            if (!drag) return;
            var p = posOnCanvas(e, sheet);
            drag.x1 = p.x;
            drag.y1 = p.y;
            box = {
              x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1),
              w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0)
            };
            drawBox();
          });
          sheet.addEventListener('pointerup', function () {
            drag = null;
            if (box && (box.w < 10 || box.h < 10)) { box = null; drawBox(); }
          });
          ctx.hideProgress();
        }).catch(function (err) {
          ctx.hideProgress();
          ctx.error('That page could not be shown. ' + (err && err.message ? err.message : ''));
        });
      }

      applyMarginsBtn.addEventListener('click', function () {
        if (!pageCanvas) return;
        var pxPerMm = DPI / 25.4;
        var t = Math.max(0, Number(marginInputs.top.value) || 0) * pxPerMm;
        var b = Math.max(0, Number(marginInputs.bottom.value) || 0) * pxPerMm;
        var l = Math.max(0, Number(marginInputs.left.value) || 0) * pxPerMm;
        var r = Math.max(0, Number(marginInputs.right.value) || 0) * pxPerMm;
        if (t + b >= pageCanvas.height || l + r >= pageCanvas.width) {
          ctx.error('Those edges cut away the whole page. Use smaller numbers.');
          return;
        }
        box = { x: l, y: t, w: pageCanvas.width - l - r, h: pageCanvas.height - t - b };
        drawBox();
      });

      saveBtn.addEventListener('click', function () {
        var hasMargins = ['top', 'bottom', 'left', 'right'].some(function (k) {
          return (Number(marginInputs[k].value) || 0) > 0;
        });
        if (!box && !hasMargins) { ctx.error('Drag a box on the page, or type the edges to cut off, first.'); return; }
        saveBtn.disabled = true;
        run().catch(function (err) {
          saveBtn.disabled = false;
          ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
        });
      });

      async function run() {
        var pdf = await ctx.loadPdf(file.bytes);
        var total = pdf.getPageCount();
        var targets = scope.sel.value === 'all' ? Array.from({ length: total }, function (_, i) { return i; }) : [current];
        var mmToPt = 72 / 25.4;
        for (var n = 0; n < targets.length; n++) {
          var idx = targets[n];
          var page = pdf.getPage(idx);
          var w = page.getWidth();
          var h = page.getHeight();
          var crop;
          if (box && (scope.sel.value === 'all' || idx === current)) {
            var scale = 72 / DPI; // canvas pixels -> PDF points
            var bx = box.x * scale;
            var byTop = box.y * scale;
            var bw = box.w * scale;
            var bh = box.h * scale;
            crop = { x: bx, y: h - byTop - bh, width: bw, height: bh };
          } else {
            var t = Math.max(0, Number(marginInputs.top.value) || 0) * mmToPt;
            var b = Math.max(0, Number(marginInputs.bottom.value) || 0) * mmToPt;
            var l = Math.max(0, Number(marginInputs.left.value) || 0) * mmToPt;
            var r = Math.max(0, Number(marginInputs.right.value) || 0) * mmToPt;
            crop = { x: l, y: b, width: Math.max(1, w - l - r), height: Math.max(1, h - t - b) };
          }
          page.setCropBox(crop.x, crop.y, crop.width, crop.height);
        }
        var bytes = await ctx.savePdf(pdf);
        ctx.done({
          bytes: bytes, filename: ctx.cleanName(file.name, 'cropped'),
          note: scope.sel.value === 'all' ? 'The edges are cut off all pages.' : 'The edges are cut off page ' + (current + 1) + '.',
          before: file.size, after: bytes.length
        });
      }
    }
  });
})();
