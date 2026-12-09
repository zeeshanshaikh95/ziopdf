/* ZioPDF v1.0 — Organise tools ("Fix Pages" group).
 *
 *  merge     — Join PDFs Together: join 2 or more PDFs, in the order you pick.
 *  split     — Split a PDF: save just some pages, or every page on its own.
 *  pages     — Keep or Remove Pages: tap page pictures to pick them.
 *  reorder   — Move Pages Around: move pages up or down, turn them.
 *  duplicate — Copy Pages: repeat picked pages right after the original.
 *
 * Every tool here copies pages with pdf-lib. Pages are never drawn as
 * pictures, so page size, portrait/landscape and text stay exactly as
 * they were. No network calls. No account. Files never leave this device.
 */
(function () {
  'use strict';

  /* ---------- small shared helpers ---------- */

  function plainError(err) {
    var m = (err && err.message) || '';
    if (/password/i.test(m)) return 'This file is locked with a password, so it cannot be opened here.';
    if (/invalid|parse|malform|not a pdf/i.test(m)) return 'This file does not look like a normal PDF.';
    return m || 'Something went wrong.';
  }

  function fileBase(name) {
    return String(name || 'file').replace(/\.pdf$/i, '');
  }

  /* Copies the given pages (0-based) from one PDF into a fresh PDF. */
  async function copyPagesToNew(ctx, srcBytes, indices) {
    var src = await ctx.loadPdf(srcBytes);
    var out = await PDFLib.PDFDocument.create();
    var copied = await out.copyPages(src, indices);
    copied.forEach(function (p) { out.addPage(p); });
    return { doc: out, bytes: await ctx.savePdf(out) };
  }

  /* Draws one page as a small picture, for picking pages by sight. */
  async function renderThumb(pdfDoc, pageIndex, rotation) {
    var page = await pdfDoc.getPage(pageIndex + 1);
    var viewport = page.getViewport({ scale: 0.32, rotation: rotation || 0 });
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
    return canvas;
  }

  /* "1-3, 5" -> { pages: [0, 1, 2, 4] }. Bad input -> { error: '...' }. */
  function parseRanges(text, total) {
    var bad = 'That page list does not look right. Try something like 1-3, 5 — page numbers only, from 1 to ' + total + '.';
    var pages = [];
    var seen = {};
    var parts = String(text || '').split(',');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (!part) return { error: bad };
      var dash = part.indexOf('-');
      if (dash === -1) {
        if (!/^\d+$/.test(part)) return { error: bad };
        var n = parseInt(part, 10);
        if (n < 1 || n > total) return { error: 'Page ' + n + ' is not in this file. It has ' + total + ' pages.' };
        if (!seen[n]) { seen[n] = true; pages.push(n - 1); }
      } else {
        var a = part.slice(0, dash).trim();
        var b = part.slice(dash + 1).trim();
        if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return { error: bad };
        var from = parseInt(a, 10);
        var to = parseInt(b, 10);
        if (from < 1 || to > total || from > to) return { error: 'Page ' + from + ' to ' + to + ' is not in this file. It has ' + total + ' pages.' };
        for (var p = from; p <= to; p++) {
          if (!seen[p]) { seen[p] = true; pages.push(p - 1); }
        }
      }
    }
    if (!pages.length) return { error: bad };
    return { pages: pages };
  }

  /* ---------- 1. Join PDFs Together ---------- */

  PTK.registerTool({
    id: 'merge',
    group: 'organise',
    title: 'Join PDFs Together',
    icon: '＋',
    accept: '.pdf',
    multi: true,
    keywords: 'join merge combine',
    render: function (box, ctx) {
      var files = ctx.files.slice();
      if (files.length < 2) {
        ctx.error('Pick at least 2 PDFs to join together.', 'Tap the box above and pick 2 or more files at once.');
        return;
      }
      box.appendChild(ctx.el('p', 'ptk-note',
        'Your files will be joined in the order below. If the order is wrong, use the Up and Down buttons to fix it.'));
      var list = ctx.el('div', 'ptk-filelist');
      box.appendChild(list);

      function drawList() {
        list.innerHTML = '';
        files.forEach(function (f, i) {
          var row = ctx.el('div', 'ptk-fileitem', (i + 1) + '. ' + f.name + ' — ' + ctx.fmtSize(f.size));
          var up = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Up');
          up.disabled = (i === 0);
          up.addEventListener('click', function () {
            var t = files[i - 1]; files[i - 1] = files[i]; files[i] = t;
            drawList();
          });
          var down = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Down');
          down.disabled = (i === files.length - 1);
          down.addEventListener('click', function () {
            var t = files[i + 1]; files[i + 1] = files[i]; files[i] = t;
            drawList();
          });
          row.appendChild(up);
          row.appendChild(down);
          list.appendChild(row);
        });
      }
      drawList();

      var joinBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Join These PDFs');
      joinBtn.addEventListener('click', function () {
        run().catch(function (err) {
          ctx.hideProgress();
          ctx.error('Could not join those files. ' + plainError(err));
        });
      });
      box.appendChild(joinBtn);

      async function run() {
        var out = await PDFLib.PDFDocument.create();
        var totalPages = 0;
        for (var i = 0; i < files.length; i++) {
          ctx.progress('Joining ' + files[i].name + '…', Math.round(((i + 1) / files.length) * 90));
          var src = await ctx.loadPdf(files[i].bytes);
          var copied = await out.copyPages(src, src.getPageIndices());
          copied.forEach(function (p) { out.addPage(p); });
          totalPages += copied.length;
        }
        var bytes = await ctx.savePdf(out);
        ctx.done({
          bytes: bytes,
          filename: ctx.cleanName(files[0].name, 'merged'),
          note: files.length + ' files joined into one PDF with ' + totalPages + ' pages. Nothing on the pages changed.'
        });
      }
    }
  });

  /* ---------- 2. Split a PDF ---------- */

  PTK.registerTool({
    id: 'split',
    group: 'organise',
    title: 'Split a PDF',
    icon: '✂',
    accept: '.pdf',
    keywords: 'split cut separate',
    render: function (box, ctx) {
      var file = ctx.files[0];
      var info = ctx.el('p', null, 'Opening your file…');
      box.appendChild(info);

      run().catch(function (err) {
        ctx.hideProgress();
        ctx.error('Could not open this file. ' + plainError(err));
      });

      async function run() {
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var total = pdfDoc.numPages;
        info.textContent = 'This file has ' + total + (total === 1 ? ' page.' : ' pages.');

        var field = ctx.el('div', 'ptk-field');
        field.appendChild(ctx.el('label', null, 'Which pages do you want? Write page numbers like 1-3, 5'));
        var input = document.createElement('input');
        input.type = 'text';
        input.placeholder = '1-3, 5';
        field.appendChild(input);
        box.appendChild(field);

        var eachBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save Each Page on Its Own');
        eachBtn.addEventListener('click', function () {
          saveEach().catch(function (err) {
            ctx.hideProgress();
            ctx.error('Could not split this file. ' + plainError(err));
          });
        });
        box.appendChild(eachBtn);
        box.appendChild(ctx.el('p', 'ptk-note', '“Save Each Page on Its Own” downloads one ZIP file with a PDF for every page.'));

        var rangeBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save Just These Pages');
        rangeBtn.addEventListener('click', function () {
          saveRange().catch(function (err) {
            ctx.hideProgress();
            ctx.error('Could not save those pages. ' + plainError(err));
          });
        });
        box.appendChild(rangeBtn);

        async function saveEach() {
          var src = await ctx.loadPdf(file.bytes);
          var zip = new JSZip();
          for (var i = 0; i < total; i++) {
            ctx.progress('Saving page ' + (i + 1) + ' of ' + total + '…', Math.round(((i + 1) / total) * 90));
            var out = await PDFLib.PDFDocument.create();
            var copied = await out.copyPages(src, [i]);
            copied.forEach(function (p) { out.addPage(p); });
            zip.file(fileBase(file.name) + '-page-' + (i + 1) + '.pdf', await ctx.savePdf(out));
          }
          var zipBytes = await zip.generateAsync({ type: 'uint8array' });
          ctx.done({
            bytes: zipBytes,
            filename: fileBase(file.name) + '-one-page-each.zip',
            mime: 'application/zip',
            note: 'One ZIP file with ' + total + ' PDFs inside — one for each page.'
          });
        }

        async function saveRange() {
          var parsed = parseRanges(input.value, total);
          if (parsed.error) { ctx.error(parsed.error); return; }
          ctx.progress('Saving your pages…', 50);
          var result = await copyPagesToNew(ctx, file.bytes, parsed.pages);
          ctx.done({
            bytes: result.bytes,
            filename: ctx.cleanName(file.name, 'pages'),
            note: 'Saved ' + parsed.pages.length + (parsed.pages.length === 1 ? ' page' : ' pages') + ' from your file. Nothing on the pages changed.'
          });
        }
      }
    }
  });

  /* ---------- 3. Keep or Remove Pages ---------- */

  PTK.registerTool({
    id: 'pages',
    group: 'organise',
    title: 'Keep or Remove Pages',
    icon: '▦',
    accept: '.pdf',
    keywords: 'delete remove extract pages',
    render: function (box, ctx) {
      var file = ctx.files[0];
      var total = 0;
      var picked = {};
      var pickedCount = 0;

      run().catch(function (err) {
        ctx.hideProgress();
        ctx.error('Could not open this file. ' + plainError(err));
      });

      async function run() {
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        total = pdfDoc.numPages;
        box.appendChild(ctx.el('p', 'ptk-note', 'Tap a page to pick it. Picked pages get a blue border.'));
        var grid = ctx.el('div', 'ptk-thumb-grid');
        for (var i = 0; i < total; i++) {
          ctx.progress('Loading page ' + (i + 1) + ' of ' + total + '…', Math.round(((i + 1) / total) * 90));
          var canvas = await renderThumb(pdfDoc, i, 0);
          grid.appendChild(makeThumb(i, canvas));
        }
        ctx.hideProgress();
        box.appendChild(grid);

        var removeBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Remove the Pages I Picked');
        removeBtn.addEventListener('click', function () { finish(false); });
        box.appendChild(removeBtn);
        var keepBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Keep Only the Pages I Picked');
        keepBtn.addEventListener('click', function () { finish(true); });
        box.appendChild(keepBtn);
      }

      function makeThumb(i, canvas) {
        var thumb = ctx.el('div', 'ptk-thumb');
        thumb.appendChild(canvas);
        thumb.appendChild(ctx.el('div', null, 'Page ' + (i + 1)));
        thumb.addEventListener('click', function () {
          if (picked[i]) { delete picked[i]; pickedCount--; thumb.classList.remove('selected'); }
          else { picked[i] = true; pickedCount++; thumb.classList.add('selected'); }
        });
        return thumb;
      }

      function finish(keepOnly) {
        if (!pickedCount) { ctx.error('Tap one or more pages first, so there is something to pick.'); return; }
        var indices = [];
        for (var i = 0; i < total; i++) {
          if (keepOnly ? picked[i] : !picked[i]) indices.push(i);
        }
        if (!indices.length) {
          ctx.error('You picked every page, so nothing would be left. Leave at least one page unpicked.');
          return;
        }
        ctx.progress('Saving your pages…', 50);
        copyPagesToNew(ctx, file.bytes, indices).then(function (result) {
          ctx.done({
            bytes: result.bytes,
            filename: ctx.cleanName(file.name, keepOnly ? 'kept-pages' : 'pages-removed'),
            note: keepOnly
              ? 'Kept ' + indices.length + ' of ' + total + ' pages.'
              : 'Removed ' + pickedCount + ' of ' + total + ' pages.'
          });
        }).catch(function (err) {
          ctx.hideProgress();
          ctx.error('Could not save those pages. ' + plainError(err));
        });
      }
    }
  });

  /* ---------- 4. Move Pages Around ---------- */

  PTK.registerTool({
    id: 'reorder',
    group: 'organise',
    title: 'Move Pages Around',
    icon: '⇅',
    accept: '.pdf',
    keywords: 'reorder move rotate turn',
    render: function (box, ctx) {
      var file = ctx.files[0];
      var order = [];
      var turned = {};  /* page index -> extra turn in degrees */
      var holders = {}; /* page index -> { wrap, pic, up, down } */

      run().catch(function (err) {
        ctx.hideProgress();
        ctx.error('Could not open this file. ' + plainError(err));
      });

      async function run() {
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var total = pdfDoc.numPages;
        for (var i = 0; i < total; i++) order.push(i);
        box.appendChild(ctx.el('p', 'ptk-note', 'Use Up and Down to move a page. Turn spins a page a quarter-turn each time you tap it.'));
        var grid = ctx.el('div', 'ptk-thumb-grid');
        for (var i = 0; i < total; i++) {
          ctx.progress('Loading page ' + (i + 1) + ' of ' + total + '…', Math.round(((i + 1) / total) * 90));
          var canvas = await renderThumb(pdfDoc, i, 0);
          holders[i] = buildThumb(i, canvas, pdfDoc);
          grid.appendChild(holders[i].wrap);
        }
        ctx.hideProgress();
        box.appendChild(grid);
        refreshButtons();

        var saveBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Save My New Order');
        saveBtn.addEventListener('click', function () {
          save().catch(function (err) {
            ctx.hideProgress();
            ctx.error('Could not save your new order. ' + plainError(err));
          });
        });
        box.appendChild(saveBtn);

        function buildThumb(i, canvas, pdfDoc) {
          var wrap = ctx.el('div', 'ptk-thumb');
          var pic = ctx.el('div', null);
          pic.appendChild(canvas);
          wrap.appendChild(pic);
          wrap.appendChild(ctx.el('div', null, 'Page ' + (i + 1)));
          var up = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Up');
          up.addEventListener('click', function () { move(i, -1); });
          var down = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Down');
          down.addEventListener('click', function () { move(i, 1); });
          var turn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Turn');
          turn.addEventListener('click', function () {
            turned[i] = ((turned[i] || 0) + 90) % 360;
            renderThumb(pdfDoc, i, turned[i]).then(function (c) {
              pic.innerHTML = '';
              pic.appendChild(c);
            }).catch(function (err) {
              ctx.error('Could not turn that page. ' + plainError(err));
            });
          });
          wrap.appendChild(up);
          wrap.appendChild(down);
          wrap.appendChild(turn);
          return { wrap: wrap, pic: pic, up: up, down: down };
        }

        function refreshButtons() {
          order.forEach(function (idx, pos) {
            holders[idx].up.disabled = (pos === 0);
            holders[idx].down.disabled = (pos === order.length - 1);
          });
        }

        function move(i, dir) {
          var pos = order.indexOf(i);
          var swap = pos + dir;
          if (swap < 0 || swap >= order.length) return;
          var t = order[pos]; order[pos] = order[swap]; order[swap] = t;
          order.forEach(function (idx) { grid.appendChild(holders[idx].wrap); });
          refreshButtons();
        }

        async function save() {
          ctx.progress('Saving your new order…', 50);
          var src = await ctx.loadPdf(file.bytes);
          var out = await PDFLib.PDFDocument.create();
          var copied = await out.copyPages(src, order);
          var anyTurned = false;
          copied.forEach(function (p, k) {
            var extra = turned[order[k]] || 0;
            if (extra) {
              anyTurned = true;
              p.setRotation(PDFLib.degrees((p.getRotation().angle + extra) % 360));
            }
            out.addPage(p);
          });
          var bytes = await ctx.savePdf(out);
          ctx.done({
            bytes: bytes,
            filename: ctx.cleanName(file.name, 'reordered'),
            note: 'Saved your new page order' + (anyTurned ? ' and turned pages.' : '.') + ' Nothing else on the pages changed.'
          });
        }
      }
    }
  });

  /* ---------- 5. Copy Pages ---------- */

  PTK.registerTool({
    id: 'duplicate',
    group: 'organise',
    title: 'Copy Pages',
    icon: '⧉',
    accept: '.pdf',
    keywords: 'duplicate copy repeat',
    render: function (box, ctx) {
      var file = ctx.files[0];

      run().catch(function (err) {
        ctx.hideProgress();
        ctx.error('Could not open this file. ' + plainError(err));
      });

      async function run() {
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var total = pdfDoc.numPages;
        box.appendChild(ctx.el('p', 'ptk-note', 'Tick the pages you want to copy. Each copy goes right after its original page.'));
        var checks = [];
        for (var i = 0; i < total; i++) {
          var row = ctx.el('div', 'ptk-fileitem', 'Page ' + (i + 1));
          row.style.cursor = 'pointer';
          // const (not var): each row's click handler must close over ITS
          // OWN checkbox. With var, every handler toggled the last box.
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          row.appendChild(cb);
          row.addEventListener('click', function (e) {
            if (e.target !== cb) cb.checked = !cb.checked;
          });
          box.appendChild(row);
          checks.push(cb);
        }

        var field = ctx.el('div', 'ptk-field');
        field.appendChild(ctx.el('label', null, 'How many copies of each picked page?'));
        var count = document.createElement('select');
        for (var n = 1; n <= 5; n++) {
          var opt = document.createElement('option');
          opt.value = String(n);
          opt.textContent = String(n);
          count.appendChild(opt);
        }
        field.appendChild(count);
        box.appendChild(field);

        var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Make the Copies');
        btn.addEventListener('click', function () {
          make().catch(function (err) {
            ctx.hideProgress();
            ctx.error('Could not make the copies. ' + plainError(err));
          });
        });
        box.appendChild(btn);

        async function make() {
          var picked = [];
          checks.forEach(function (cb, i) { if (cb.checked) picked.push(i); });
          if (!picked.length) { ctx.error('Tick one or more pages first.'); return; }
          var copies = Math.max(1, Math.min(5, parseInt(count.value, 10) || 1));
          var seq = [];
          for (var i = 0; i < total; i++) {
            seq.push(i);
            if (picked.indexOf(i) !== -1) {
              for (var k = 0; k < copies; k++) seq.push(i);
            }
          }
          ctx.progress('Making your copies…', 50);
          var result = await copyPagesToNew(ctx, file.bytes, seq);
          ctx.done({
            bytes: result.bytes,
            filename: ctx.cleanName(file.name, 'copies'),
            note: 'Made ' + copies + (copies === 1 ? ' copy' : ' copies') + ' of ' + picked.length +
              (picked.length === 1 ? ' page' : ' pages') + ', right after the original' + (picked.length === 1 ? '.' : 's.')
          });
        }
      }
    }
  });
})();
