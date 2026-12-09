/* ZioPDF v1.0 — Lock It tools.
 * Three tools: 'protect', 'unlock' and 'redact' (group: protect).
 *
 * 'protect' locks a PDF with a password — real encryption, not a
 * rename: R4 AES-128 Standard Security Handler, implemented locally
 * in js/pdf-encrypt.js (MD5 + RC4 in plain JS, AES-128 through the
 * browser's own WebCrypto). The locked file opens in Chrome's
 * built-in viewer, Adobe Reader and PDF.js with the password, and
 * refuses a wrong password.
 *
 * 'unlock' opens a locked PDF you already know the password for, using
 * PDF.js, and rebuilds it without the lock. Pages become pictures.
 * 'redact' lets you draw black boxes over private words; the boxes are
 * burned into the page pictures, so the hidden words are truly gone.
 * No password is ever guessed or cracked. Everything runs locally. */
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
   * canvas) for pictures. Every other page is copied as-is, so its
   * size and portrait/landscape way round stay exactly the same. */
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

  /* ---------------- Lock With a Password ---------------- */
  PTK.registerTool({
    id: 'protect',
    group: 'protect',
    title: 'Lock With a Password',
    icon: '🔒',
    accept: '.pdf',
    keywords: 'protect lock password encrypt',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Locks your PDF with a password. Only someone who knows the password can open it — ' +
        'in Chrome, Adobe Reader, or any other PDF reader.'));
      el.appendChild(ctx.el('p', 'ptk-note',
        'If you forget the password, nobody can open the file — not even us. ' +
        'There is no way to get it back, so pick a password you will remember.'));

      var field1 = ctx.el('div', 'ptk-field');
      field1.appendChild(ctx.el('label', null, 'Choose a password'));
      var pw1 = document.createElement('input');
      pw1.type = 'password';
      pw1.placeholder = 'Type a password';
      pw1.autocomplete = 'off';
      field1.appendChild(pw1);
      el.appendChild(field1);

      var field2 = ctx.el('div', 'ptk-field');
      field2.appendChild(ctx.el('label', null, 'Type it again'));
      var pw2 = document.createElement('input');
      pw2.type = 'password';
      pw2.placeholder = 'Type the same password again';
      pw2.autocomplete = 'off';
      field2.appendChild(pw2);
      el.appendChild(field2);

      el.appendChild(ctx.el('p', 'ptk-note',
        'Your password never leaves this device. The file is locked here, in your browser.'));

      var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Lock My PDF');
      btn.type = 'button';
      el.appendChild(btn);

      btn.addEventListener('click', function () {
        var password = pw1.value;
        var again = pw2.value;
        if (!password) { ctx.error('Type a password first.'); return; }
        if (password.length < 4) { ctx.error('Make the password at least 4 characters long, so it actually protects the file.'); return; }
        if (password !== again) { ctx.error('The two passwords do not match. Type the same password in both boxes.'); return; }
        btn.disabled = true;
        var file = ctx.files[0];
        lockFile(file, password).catch(function (err) {
          btn.disabled = false;
          ctx.hideProgress();
          ctx.error('Sorry, the file could not be locked. ' + (err && err.message ? err.message : ''));
        });
      });

      async function lockFile(file, password) {
        if (ZioPDFEncrypt.isEncrypted(file.bytes)) {
          throw new Error('This file already has a lock. Open it with the "Open a Locked PDF" tool first, then lock it again.');
        }
        ctx.progress('Reading your file…', 10);
        var doc = await ctx.loadPdf(file.bytes);
        ctx.progress('Locking your file…', 50);
        /* Save with a plain cross-reference table (no object streams),
         * so the encryption step can walk every object. */
        var plain = await doc.save({ useObjectStreams: false });
        var locked = await ZioPDFEncrypt.encryptPdf(new Uint8Array(plain), password);
        ctx.done({
          bytes: locked,
          filename: ctx.cleanName(file.name, 'locked'),
          note: 'Locked with a password. Only someone who knows the password can open it. Keep the password safe — it cannot be recovered.',
          before: file.size,
          after: locked.length
        });
      }
    }
  });

  /* ---------------- Open a Locked PDF ---------------- */
  PTK.registerTool({
    id: 'unlock',
    group: 'protect',
    title: 'Open a Locked PDF (Basic)',
    icon: '🔓',
    basic: true,
    accept: '.pdf',
    keywords: 'unlock open locked password',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Basic — opens a locked PDF when you already know its password, and saves a copy without the lock. ' +
        'The unlocked file keeps your pages as pictures, so the words can\'t be selected afterwards.'));
      el.appendChild(ctx.el('p', 'ptk-note',
        'Your password never leaves this device. We never try to guess a password.'));

      var field = ctx.el('div', 'ptk-field');
      field.appendChild(ctx.el('label', null, 'Password for this file'));
      var input = document.createElement('input');
      input.type = 'password';
      input.placeholder = 'Type the password you know';
      input.autocomplete = 'off';
      field.appendChild(input);
      el.appendChild(field);

      var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Open this file');
      btn.type = 'button';
      el.appendChild(btn);

      btn.addEventListener('click', function () {
        var password = input.value;
        if (!password) { ctx.error('Type the password first.'); return; }
        btn.disabled = true;
        var file = ctx.files[0];
        ctx.loadPdfjsDoc(file.bytes, password).then(function (doc) {
          return unlockAll(doc, file);
        }).catch(function () {
          btn.disabled = false;
          ctx.error('That password did not open this file. Check it and try again.');
        });
      });

      async function unlockAll(doc, file) {
        var total = doc.numPages;
        var edited = new Map();
        for (var i = 1; i <= total; i++) {
          ctx.progress('Opening page ' + i + ' of ' + total + '…', Math.round(((i - 1) / total) * 100));
          edited.set(i - 1, await renderPage(doc, i, DPI));
        }
        ctx.progress('Saving your unlocked file…', 100);
        var bytes = await rebuildPdf(ctx, file.bytes, edited);
        ctx.done({
          bytes: bytes,
          filename: ctx.cleanName(file.name, 'unlocked'),
          note: 'The lock is off. The pages are pictures now, so the words can\'t be selected afterwards.',
          before: file.size,
          after: bytes.length
        });
      }
    }
  });

  /* ---------------- Hide Private Words ---------------- */
  PTK.registerTool({
    id: 'redact',
    group: 'protect',
    title: 'Hide Private Words (Basic)',
    icon: '■',
    basic: true,
    accept: '.pdf',
    keywords: 'hide private redact black out',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Basic — drag a black box over any private words. The boxes are burned into the page, ' +
        'so the hidden words are truly gone.'));
      el.appendChild(ctx.el('p', 'ptk-note',
        'Hidden words are gone for good, and the page becomes a picture — the words on it can\'t be selected afterwards.'));

      var file = ctx.files[0];
      var doc = null;
      var current = 0;               // 0-based page index
      var rects = {};                // page index -> [{x,y,w,h}] in canvas pixels
      var pageCanvas = null;         // rendered page picture
      var overlay = null;            // canvas the black boxes are drawn on
      var drawing = null;            // in-progress drag {x0,y0}

      var nav = ctx.el('div');
      var prevBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', '← Back a page');
      prevBtn.type = 'button';
      var pageLabel = ctx.el('span', 'ptk-note', 'Loading…');
      var nextBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Next page →');
      nextBtn.type = 'button';
      nav.appendChild(prevBtn);
      nav.appendChild(pageLabel);
      nav.appendChild(nextBtn);
      el.appendChild(nav);

      var wrap = ctx.el('div');
      wrap.style.position = 'relative';
      wrap.style.display = 'inline-block';
      wrap.style.maxWidth = '100%';
      el.appendChild(wrap);

      var clearBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Clear the boxes on this page');
      clearBtn.type = 'button';
      el.appendChild(clearBtn);

      var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My PDF');
      saveBtn.type = 'button';
      el.appendChild(saveBtn);

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        showPage(0);
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      function drawOverlay() {
        var c = overlay.getContext('2d');
        c.clearRect(0, 0, overlay.width, overlay.height);
        c.fillStyle = '#000';
        (rects[current] || []).forEach(function (r) { c.fillRect(r.x, r.y, r.w, r.h); });
        if (drawing) {
          c.fillStyle = 'rgba(0,0,0,0.55)';
          c.fillRect(
            Math.min(drawing.x0, drawing.x1), Math.min(drawing.y0, drawing.y1),
            Math.abs(drawing.x1 - drawing.x0), Math.abs(drawing.y1 - drawing.y0));
        }
      }

      function showPage(idx) {
        current = idx;
        pageLabel.textContent = 'Page ' + (idx + 1) + ' of ' + doc.numPages;
        prevBtn.disabled = idx === 0;
        nextBtn.disabled = idx === doc.numPages - 1;
        ctx.progress('Loading page ' + (idx + 1) + '…', 0);
        renderPage(doc, idx + 1, DPI).then(function (canvas) {
          pageCanvas = canvas;
          wrap.innerHTML = '';
          wrap.appendChild(pageCanvas);
          overlay = document.createElement('canvas');
          overlay.width = canvas.width;
          overlay.height = canvas.height;
          overlay.style.position = 'absolute';
          overlay.style.left = '0';
          overlay.style.top = '0';
          overlay.style.touchAction = 'none';
          overlay.style.cursor = 'crosshair';
          wrap.appendChild(overlay);
          wireOverlay();
          drawOverlay();
          ctx.hideProgress();
        }).catch(function (err) {
          ctx.hideProgress();
          ctx.error('That page could not be shown. ' + (err && err.message ? err.message : ''));
        });
      }

      function wireOverlay() {
        overlay.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          overlay.setPointerCapture(e.pointerId);
          var p = posOnCanvas(e, overlay);
          drawing = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        });
        overlay.addEventListener('pointermove', function (e) {
          if (!drawing) return;
          var p = posOnCanvas(e, overlay);
          drawing.x1 = p.x;
          drawing.y1 = p.y;
          drawOverlay();
        });
        overlay.addEventListener('pointerup', function () {
          if (!drawing) return;
          var x = Math.min(drawing.x0, drawing.x1);
          var y = Math.min(drawing.y0, drawing.y1);
          var w = Math.abs(drawing.x1 - drawing.x0);
          var h = Math.abs(drawing.y1 - drawing.y0);
          drawing = null;
          if (w > 6 && h > 6) {
            if (!rects[current]) rects[current] = [];
            rects[current].push({ x: x, y: y, w: w, h: h });
          }
          drawOverlay();
        });
      }

      prevBtn.addEventListener('click', function () { if (current > 0) showPage(current - 1); });
      nextBtn.addEventListener('click', function () { if (doc && current < doc.numPages - 1) showPage(current + 1); });

      clearBtn.addEventListener('click', function () {
        rects[current] = [];
        drawOverlay();
      });

      saveBtn.addEventListener('click', function () {
        var pages = Object.keys(rects).filter(function (k) { return rects[k].length; });
        if (!pages.length) { ctx.error('Draw a black box over some words first.'); return; }
        saveBtn.disabled = true;
        saveAll(pages).catch(function (err) {
          saveBtn.disabled = false;
          ctx.hideProgress();
          ctx.error('Sorry, the file could not be saved. ' + (err && err.message ? err.message : ''));
        });
      });

      async function saveAll(pages) {
        var edited = new Map();
        for (var n = 0; n < pages.length; n++) {
          var idx = Number(pages[n]);
          ctx.progress('Hiding words on page ' + (idx + 1) + '…', Math.round((n / pages.length) * 90));
          var canvas = await renderPage(doc, idx + 1, DPI);
          var c = canvas.getContext('2d');
          c.fillStyle = '#000';
          rects[idx].forEach(function (r) { c.fillRect(r.x, r.y, r.w, r.h); });
          edited.set(idx, canvas);
        }
        ctx.progress('Saving your file…', 100);
        var bytes = await rebuildPdf(ctx, file.bytes, edited);
        ctx.done({
          bytes: bytes,
          filename: ctx.cleanName(file.name, 'hidden'),
          note: 'The words under the black boxes are gone for good. Those pages are pictures now.',
          before: file.size,
          after: bytes.length
        });
      }
    }
  });
})();
