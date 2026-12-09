/* ZioPDF v1.0 — Fill & Sign tools.
 * Two tools: 'fill-form' and 'sign' (group: sign).
 * 'fill-form' fills real form boxes with pdf-lib where they exist; on a
 * page with no real boxes (for example a scanned form) it lets you tap
 * anywhere and type, and the words are flattened onto the page.
 * 'sign' takes a signature drawn on a pad, typed in a script style, or
 * uploaded as a picture, saves it on this device for reuse, and puts it
 * on the page you pick. Everything runs locally. */
(function () {
  'use strict';

  var DPI = 150;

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
      el.appendChild(ctx.el('p', 'ptk-note', 'Showing the first ' + shown + ' pages. Pick one above, or use the page buttons below.'));
    }
    function select(idx) {
      boxes.forEach(function (b, n) { b.classList.toggle('selected', n === idx); });
      onPick(idx);
    }
    return { select: select };
  }

  /* ---------------- Fill In a Form ---------------- */
  PTK.registerTool({
    id: 'fill-form',
    group: 'sign',
    title: 'Fill In a Form',
    icon: '✎',
    accept: '.pdf',
    keywords: 'fill form fields',
    render: function (el, ctx) {
      var file = ctx.files[0];
      ctx.loadPdf(file.bytes).then(function (doc) {
        var form;
        try { form = doc.getForm(); } catch (e) { form = null; }
        var fields = form ? form.getFields() : [];
        if (fields.length) renderRealForm(doc, form, fields);
        else renderTapToType();
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      /* --- Real form boxes --- */
      function renderRealForm(doc, form, fields) {
        el.appendChild(ctx.el('p', 'ptk-note',
          'This file has ' + fields.length + (fields.length === 1 ? ' box' : ' boxes') +
          ' to fill in. Type in each one, then save.'));
        var inputs = [];
        fields.forEach(function (f) {
          var name = f.getName() || 'Box';
          var wrap = ctx.el('div', 'ptk-field');
          wrap.appendChild(ctx.el('label', null, name));
          if (f instanceof PDFLib.PDFTextField) {
            var t = document.createElement('input');
            t.type = 'text';
            t.value = f.getText() || '';
            wrap.appendChild(t);
            inputs.push({ field: f, get: function () { return t.value; } });
          } else if (f instanceof PDFLib.PDFCheckBox) {
            var c = document.createElement('input');
            c.type = 'checkbox';
            c.checked = f.isChecked();
            wrap.appendChild(c);
            wrap.appendChild(document.createTextNode(' Tick this box'));
            inputs.push({ field: f, get: function () { return c.checked; } });
          } else if (f instanceof PDFLib.PDFDropdown || f instanceof PDFLib.PDFOptionList || f instanceof PDFLib.PDFRadioGroup) {
            var s = document.createElement('select');
            var opts = [];
            try { opts = f.getOptions() || []; } catch (e) { opts = []; }
            opts.forEach(function (o) {
              var op = document.createElement('option');
              op.value = o; op.textContent = o;
              s.appendChild(op);
            });
            try {
              var cur = f instanceof PDFLib.PDFDropdown ? f.getSelected() : null;
              if (cur && cur.length) s.value = cur[0];
            } catch (e) { /* leave first option */ }
            wrap.appendChild(s);
            inputs.push({ field: f, get: function () { return s.value; } });
          } else {
            wrap.appendChild(ctx.el('span', 'ptk-note', 'This box cannot be filled here.'));
          }
          el.appendChild(wrap);
        });

        var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My PDF');
        saveBtn.type = 'button';
        el.appendChild(saveBtn);
        saveBtn.addEventListener('click', function () {
          saveBtn.disabled = true;
          saveReal().catch(function (err) {
            saveBtn.disabled = false;
            ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
          });
        });

        async function saveReal() {
          inputs.forEach(function (item) {
            var v = item.get();
            var f = item.field;
            if (f instanceof PDFLib.PDFTextField) f.setText(v == null ? '' : String(v));
            else if (f instanceof PDFLib.PDFCheckBox) { if (v) f.check(); else f.uncheck(); }
            else if (f instanceof PDFLib.PDFDropdown) { if (v) f.select(v); }
            else if (f instanceof PDFLib.PDFRadioGroup) { if (v) f.select(v); }
            else if (f instanceof PDFLib.PDFOptionList) { if (v) f.select(v); }
          });
          var font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
          try { form.updateFieldAppearances(font); } catch (e) { /* appearances stay as-is */ }
          var bytes = await ctx.savePdf(doc);
          ctx.done({
            bytes: bytes,
            filename: ctx.cleanName(file.name, 'filled'),
            note: 'Your form is filled in.',
            before: file.size,
            after: bytes.length
          });
        }
      }

      /* --- No real boxes: tap anywhere and type --- */
      function renderTapToType() {
        el.appendChild(ctx.el('p', 'ptk-note',
          'Scanned forms have no real boxes — tap anywhere and type.'));
        el.appendChild(ctx.el('p', 'ptk-note',
          'The pages you change become pictures — the words on them can\'t be selected afterwards.'));

        var doc = null;
        var current = 0;
        var states = {};   // page index -> { canvas, base, texts: [{x,y,size,color,text}] }

        var textField = ctx.el('div', 'ptk-field');
        textField.appendChild(ctx.el('label', null, 'Words to add'));
        var textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.placeholder = 'Type here, then tap the page';
        textField.appendChild(textInput);
        el.appendChild(textField);

        var row = ctx.el('div', 'ptk-two-col');
        var sizeField = ctx.el('div', 'ptk-field');
        sizeField.appendChild(ctx.el('label', null, 'Size'));
        var sizeSel = document.createElement('select');
        [['12', 'Small'], ['16', 'Medium'], ['22', 'Large'], ['30', 'Very large']].forEach(function (o) {
          var op = document.createElement('option');
          op.value = o[0]; op.textContent = o[1];
          sizeSel.appendChild(op);
        });
        sizeSel.value = '16';
        sizeField.appendChild(sizeSel);
        row.appendChild(sizeField);
        var colorField = ctx.el('div', 'ptk-field');
        colorField.appendChild(ctx.el('label', null, 'Colour'));
        var colorSel = document.createElement('select');
        [['#000000', 'Black'], ['#1e3a8a', 'Dark blue'], ['#b91c1c', 'Red'], ['#166534', 'Green']].forEach(function (o) {
          var op = document.createElement('option');
          op.value = o[0]; op.textContent = o[1];
          colorSel.appendChild(op);
        });
        colorField.appendChild(colorSel);
        row.appendChild(colorField);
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
              states[idx].texts.push({
                x: p.x, y: p.y,
                size: Number(sizeSel.value),
                color: colorSel.value,
                text: text
              });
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
              bytes: bytes,
              filename: ctx.cleanName(file.name, 'filled'),
              note: 'Your words are on the page. Changed pages are pictures now, so the words can\'t be selected afterwards.',
              before: file.size,
              after: bytes.length
            });
          }).catch(function (err) {
            saveBtn.disabled = false;
            ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
          });
        });
      }
    }
  });

  /* ---------------- Sign a PDF ---------------- */
  PTK.registerTool({
    id: 'sign',
    group: 'sign',
    title: 'Sign a PDF',
    icon: '✒',
    accept: '.pdf',
    keywords: 'sign signature',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Draw your signature below, type your name, or upload a picture of your signature. ' +
        'It is saved on this device so you can use it again.'));

      var file = ctx.files[0];
      var doc = null;
      var current = 0;

      /* --- signature pad --- */
      var pad = document.createElement('canvas');
      pad.width = 520;
      pad.height = 180;
      pad.className = 'ptk-sign-pad';
      el.appendChild(pad);
      var pctx = pad.getContext('2d');
      var drawing = false;
      var hasInk = false;

      function padPos(e) {
        var r = pad.getBoundingClientRect();
        return {
          x: (e.clientX - r.left) * (pad.width / r.width),
          y: (e.clientY - r.top) * (pad.height / r.height)
        };
      }
      pad.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        pad.setPointerCapture(e.pointerId);
        drawing = true;
        var p = padPos(e);
        pctx.strokeStyle = '#111827';
        pctx.lineWidth = 3;
        pctx.lineCap = 'round';
        pctx.beginPath();
        pctx.moveTo(p.x, p.y);
      });
      pad.addEventListener('pointermove', function (e) {
        if (!drawing) return;
        var p = padPos(e);
        pctx.lineTo(p.x, p.y);
        pctx.stroke();
        hasInk = true;
      });
      pad.addEventListener('pointerup', function () { drawing = false; });
      pad.addEventListener('pointercancel', function () { drawing = false; });

      function clearPad() {
        pctx.clearRect(0, 0, pad.width, pad.height);
        hasInk = false;
      }

      var padRow = ctx.el('div');
      var clearBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Clear the pad');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', clearPad);
      padRow.appendChild(clearBtn);

      var savedBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Use my saved signature');
      savedBtn.type = 'button';
      savedBtn.style.display = 'none';
      padRow.appendChild(savedBtn);
      el.appendChild(padRow);

      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get('ptkSignature', function (res) {
          if (res && res.ptkSignature) savedBtn.style.display = '';
        });
      }
      savedBtn.addEventListener('click', function () {
        chrome.storage.local.get('ptkSignature', function (res) {
          if (!res || !res.ptkSignature) { ctx.error('No saved signature was found on this device.'); return; }
          loadImageOntoPad(res.ptkSignature);
        });
      });

      function loadImageOntoPad(src) {
        var img = new Image();
        img.onload = function () {
          clearPad();
          var scale = Math.min(pad.width / img.width, pad.height / img.height, 1);
          var w = img.width * scale;
          var h = img.height * scale;
          pctx.drawImage(img, (pad.width - w) / 2, (pad.height - h) / 2, w, h);
          hasInk = true;
        };
        img.onerror = function () { ctx.error('That picture could not be read. Try a different picture.'); };
        img.src = src;
      }

      /* --- type a name --- */
      var typeField = ctx.el('div', 'ptk-field');
      typeField.appendChild(ctx.el('label', null, 'Or type your name'));
      var nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.placeholder = 'Your name';
      typeField.appendChild(nameInput);
      var typeBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Write it on the pad');
      typeBtn.type = 'button';
      typeBtn.addEventListener('click', function () {
        var name = nameInput.value.trim();
        if (!name) { ctx.error('Type your name first.'); return; }
        clearPad();
        pctx.fillStyle = '#111827';
        pctx.font = 'italic 54px "Segoe Script", "Brush Script MT", cursive';
        pctx.textBaseline = 'middle';
        pctx.fillText(name, 24, pad.height / 2);
        hasInk = true;
      });
      typeField.appendChild(typeBtn);
      el.appendChild(typeField);

      /* --- upload a picture --- */
      var upField = ctx.el('div', 'ptk-field');
      upField.appendChild(ctx.el('label', null, 'Or upload a picture of your signature'));
      var upInput = document.createElement('input');
      upInput.type = 'file';
      upInput.accept = 'image/*';
      upInput.addEventListener('change', function () {
        var f = upInput.files && upInput.files[0];
        if (!f) return;
        var r = new FileReader();
        r.onload = function () { loadImageOntoPad(r.result); };
        r.onerror = function () { ctx.error('That picture could not be read.'); };
        r.readAsDataURL(f);
      });
      upField.appendChild(upInput);
      el.appendChild(upField);

      /* --- where to put it --- */
      var posField = ctx.el('div', 'ptk-field');
      posField.appendChild(ctx.el('label', null, 'Where on the page?'));
      var posSel = document.createElement('select');
      [['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'],
       ['top-right', 'Top right'], ['middle', 'In the middle']].forEach(function (o) {
        var op = document.createElement('option');
        op.value = o[0]; op.textContent = o[1];
        posSel.appendChild(op);
      });
      posField.appendChild(posSel);
      el.appendChild(posField);

      el.appendChild(ctx.el('p', 'ptk-note', 'Pick the page to sign:'));

      var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My Signed PDF');
      saveBtn.type = 'button';
      el.appendChild(saveBtn);

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        pagePicker(el, ctx, doc, function (idx) { current = idx; });
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      saveBtn.addEventListener('click', function () {
        if (!hasInk) { ctx.error('Draw, type or upload your signature first.'); return; }
        if (!doc) { ctx.error('Your file is still loading. Wait a moment and try again.'); return; }
        saveBtn.disabled = true;
        saveSigned().catch(function (err) {
          saveBtn.disabled = false;
          ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
        });
      });

      async function saveSigned() {
        var sigBytes = await canvasPngBytes(pad);
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          try { chrome.storage.local.set({ ptkSignature: pad.toDataURL('image/png') }); } catch (e) { /* saving the signature is a bonus */ }
        }
        var src = await ctx.loadPdf(file.bytes);
        var out = await PDFLib.PDFDocument.create();
        var total = src.getPageCount();
        var sigImg = await out.embedPng(sigBytes);
        var sigW = 180;
        var sigH = sigW * (pad.height / pad.width);
        // Copy every page as-is (real text stays real text), then draw
        // the signature picture on top of the chosen page only.
        var pages = await out.copyPages(src, Array.from({ length: total }, function (_, i) { return i; }));
        pages.forEach(function (p) { out.addPage(p); });
        var page = pages[current];
        var w = page.getWidth();
        var h = page.getHeight();
        var pos = posSel.value;
        var x = w - sigW - 36;
        var y = 36;
        if (pos === 'bottom-left') x = 36;
        else if (pos === 'top-right') y = h - sigH - 36;
        else if (pos === 'middle') { x = (w - sigW) / 2; y = (h - sigH) / 2; }
        page.drawImage(sigImg, { x: x, y: y, width: sigW, height: sigH });
        var bytes = await ctx.savePdf(out);
        ctx.done({
          bytes: bytes,
          filename: ctx.cleanName(file.name, 'signed'),
          note: 'Your signature is on page ' + (current + 1) + '. It is saved on this device for next time.',
          before: file.size,
          after: bytes.length
        });
      }
    }
  });
})();
