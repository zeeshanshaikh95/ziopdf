/* ZioPDF v1.0 — Convert tools (group: Change Into).
 * Local-only, no network. Vanilla JS + vendored libs (PDFLib, PDF.js,
 * JSZip, docx, XLSX, PptxGenJS, mammoth — all loaded by workspace.html).
 *
 * Tools in this file:
 *   images-to-pdf  Pictures Into a PDF
 *   pdf-to-images  PDF Into Pictures
 *   pdf-to-text    PDF Into Plain Words
 *   pdf-to-word    PDF Into a Word File (Basic)
 *   pdf-to-excel   PDF Into a Spreadsheet (Basic)
 *   pdf-to-slides  PDF Into Slides (Basic)
 *   word-to-pdf    Word File Into a PDF (Basic)
 * OCR is NOT here — it lives in js/tools-ocr.js.
 */
(function () {
  'use strict';

  /* ---------- small shared helpers ---------- */

  function baseName(name) {
    var base = String(name || 'file').replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return base || 'file';
  }

  function field(labelText, control) {
    var wrap = document.createElement('div');
    wrap.className = 'ptk-field';
    var label = document.createElement('label');
    label.textContent = labelText;
    wrap.appendChild(label);
    wrap.appendChild(control);
    return wrap;
  }

  function selectField(ctx, labelText, options) {
    var sel = document.createElement('select');
    options.forEach(function (o) {
      var opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      sel.appendChild(opt);
    });
    return { wrap: field(labelText, sel), select: sel };
  }

  function note(ctx, text) {
    return ctx.el('p', 'ptk-note', text);
  }

  function runButton(ctx, label, onClick) {
    var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', label);
    btn.type = 'button';
    btn.addEventListener('click', function () {
      try {
        var r = onClick();
        if (r && typeof r.catch === 'function') {
          r.catch(function (err) { ctx.hideProgress(); ctx.error(err.message || String(err)); });
        }
      } catch (err) {
        ctx.hideProgress();
        ctx.error(err.message || String(err));
      }
    });
    return btn;
  }

  /* Extract the words on one PDF.js page, in reading order.
   * Returns [{ text, size }] — one entry per line, top to bottom. */
  async function pageLines(page) {
    var tc = await page.getTextContent();
    var items = tc.items.filter(function (it) { return it.str && it.str.trim(); });
    if (!items.length) return [];
    // Group items into lines by their vertical position (PDF y grows upward).
    var lines = [];
    items.forEach(function (it) {
      var y = it.transform[5];
      var size = Math.hypot(it.transform[0], it.transform[1]) || Math.abs(it.transform[3]) || 11;
      var line = null;
      for (var i = 0; i < lines.length; i++) {
        if (Math.abs(lines[i].y - y) <= 3) { line = lines[i]; break; }
      }
      if (!line) { line = { y: y, items: [] }; lines.push(line); }
      line.items.push({ x: it.transform[4], str: it.str, size: size });
    });
    lines.sort(function (a, b) { return b.y - a.y; }); // top of page first
    return lines.map(function (line) {
      line.items.sort(function (a, b) { return a.x - b.x; });
      var text = line.items.map(function (it) { return it.str; }).join('').replace(/\s+/g, ' ').trim();
      var size = line.items.map(function (it) { return it.size; }).sort(function (a, b) { return a - b; });
      return { text: text, size: size[Math.floor(size.length / 2)] || 11, y: line.y };
    }).filter(function (l) { return l.text; });
  }

  /* Render one PDF.js page to a canvas at the given DPI. */
  async function renderPage(pdfDoc, pageNum, dpi) {
    var page = await pdfDoc.getPage(pageNum);
    var viewport = page.getViewport({ scale: dpi / 72 });
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    var g = canvas.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: g, viewport: viewport }).promise;
    page.cleanup();
    return canvas;
  }

  function canvasBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) {
        if (b) resolve(b); else reject(new Error('Could not make the picture.'));
      }, mime, quality);
    });
  }

  /* Decode an image file (jpg/png/webp/…) to a JPEG blob on a white
   * background, so every picture type works the same in a PDF. */
  function imageToJpeg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(new Blob([file.bytes], { type: file.type || 'image/png' }));
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var maxSide = 3000;
        var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        var g = canvas.getContext('2d');
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(function (b) {
          if (b) resolve({ blob: b, width: canvas.width, height: canvas.height });
          else reject(new Error('Could not read ' + file.name + '.'));
        }, 'image/jpeg', 0.92);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Could not read ' + file.name + '. Try a JPG or PNG.'));
      };
      img.src = url;
    });
  }

  /* ================= 1. Pictures Into a PDF ================= */
  PTK.registerTool({
    id: 'images-to-pdf',
    group: 'convert',
    title: 'Pictures Into a PDF',
    icon: '🖼',
    keywords: 'image picture photo jpg png to pdf',
    accept: 'image/*,.jpg,.jpeg,.png,.webp',
    multi: true,
    render: function (el, ctx) {
      var files = ctx.files.slice(); // user can re-order below
      el.appendChild(note(ctx, 'One picture per page. Your pictures stay in the order shown — use the Up and Down buttons to move them.'));
      var list = ctx.el('div', 'ptk-filelist');
      el.appendChild(list);

      function drawList() {
        list.innerHTML = '';
        files.forEach(function (f, i) {
          var row = ctx.el('div', 'ptk-fileitem', (i + 1) + '. ' + f.name + ' — ' + ctx.fmtSize(f.size));
          var up = ctx.el('button', 'ptk-btn ptk-btn-ghost', '↑ Up');
          up.type = 'button';
          up.disabled = i === 0;
          up.addEventListener('click', function () {
            if (i > 0) { var t = files[i - 1]; files[i - 1] = files[i]; files[i] = t; drawList(); }
          });
          var down = ctx.el('button', 'ptk-btn ptk-btn-ghost', '↓ Down');
          down.type = 'button';
          down.disabled = i === files.length - 1;
          down.addEventListener('click', function () {
            if (i < files.length - 1) { var t = files[i + 1]; files[i + 1] = files[i]; files[i] = t; drawList(); }
          });
          var remove = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Remove');
          remove.type = 'button';
          remove.addEventListener('click', function () { files.splice(i, 1); drawList(); });
          row.appendChild(document.createTextNode(' '));
          row.appendChild(up);
          row.appendChild(document.createTextNode(' '));
          row.appendChild(down);
          row.appendChild(document.createTextNode(' '));
          row.appendChild(remove);
          list.appendChild(row);
        });
        if (!files.length) list.appendChild(ctx.el('p', 'ptk-note', 'No pictures left. Pick some pictures above to start again.'));
      }
      drawList();

      var size = selectField(ctx, 'Page size', [
        { value: 'a4', label: 'A4' },
        { value: 'letter', label: 'Letter' },
        { value: 'same', label: 'Same as picture' }
      ]);
      var margin = selectField(ctx, 'Space around the picture', [
        { value: 'small', label: 'Small' },
        { value: 'none', label: 'None' }
      ]);
      var two = ctx.el('div', 'ptk-two-col');
      two.appendChild(size.wrap);
      two.appendChild(margin.wrap);
      el.appendChild(two);

      el.appendChild(runButton(ctx, 'Make My PDF', async function () {
        if (!files.length) { ctx.error('Pick at least one picture first.'); return; }
        ctx.setStep(2);
        var doc = await PDFLib.PDFDocument.create();
        var total = files.reduce(function (s, f) { return s + f.size; }, 0);
        for (var i = 0; i < files.length; i++) {
          ctx.progress('Adding picture ' + (i + 1) + ' of ' + files.length + '…', Math.round(i / files.length * 100));
          var pic = await imageToJpeg(files[i]);
          var bytes = new Uint8Array(await pic.blob.arrayBuffer());
          var img = await doc.embedJpg(bytes);
          var pageW, pageH;
          if (size.select.value === 'a4') { pageW = 595.28; pageH = 841.89; }
          else if (size.select.value === 'letter') { pageW = 612; pageH = 792; }
          else {
            pageW = Math.min(pic.width, 1440);
            pageH = Math.min(pic.height, 1440);
            if (pic.width > 1440 || pic.height > 1440) {
              var s = Math.min(pageW / pic.width, pageH / pic.height);
              pageW = pic.width * s; pageH = pic.height * s;
            }
          }
          var m = margin.select.value === 'none' ? 0 : 36;
          var availW = Math.max(10, pageW - m * 2);
          var availH = Math.max(10, pageH - m * 2);
          var scale = Math.min(availW / pic.width, availH / pic.height);
          var w = pic.width * scale, h = pic.height * scale;
          var page = doc.addPage([pageW, pageH]);
          page.drawImage(img, { x: (pageW - w) / 2, y: (pageH - h) / 2, width: w, height: h });
        }
        var out = await ctx.savePdf(doc);
        ctx.done({
          bytes: out,
          filename: baseName(files[0].name) + '-pictures.pdf',
          mime: 'application/pdf',
          note: files.length + (files.length === 1 ? ' picture' : ' pictures') + ' in one PDF.',
          before: total, after: out.length
        });
      }));
    }
  });

  /* ================= 2. PDF Into Pictures ================= */
  PTK.registerTool({
    id: 'pdf-to-images',
    group: 'convert',
    title: 'PDF Into Pictures',
    icon: '▧',
    keywords: 'pdf to jpg png image picture',
    accept: '.pdf',
    render: function (el, ctx) {
      el.appendChild(note(ctx, 'Every page becomes one picture. Higher DPI means a sharper picture and a bigger file.'));
      var format = selectField(ctx, 'Picture type', [
        { value: 'png', label: 'PNG (best for text)' },
        { value: 'jpg', label: 'JPG (best for photos)' }
      ]);
      var dpi = selectField(ctx, 'Sharpness (DPI)', [
        { value: '150', label: '150 DPI — good' },
        { value: '200', label: '200 DPI — sharper' },
        { value: '300', label: '300 DPI — sharpest' }
      ]);
      var two = ctx.el('div', 'ptk-two-col');
      two.appendChild(format.wrap);
      two.appendChild(dpi.wrap);
      el.appendChild(two);

      el.appendChild(runButton(ctx, 'Make My Pictures', async function () {
        var file = ctx.files[0];
        ctx.setStep(2);
        ctx.progress('Opening your PDF…', 5);
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var pages = pdfDoc.numPages;
        var ext = format.select.value;
        var mime = ext === 'png' ? 'image/png' : 'image/jpeg';
        var dpiNum = parseInt(dpi.select.value, 10);
        var base = baseName(file.name);
        if (pages === 1) {
          ctx.progress('Making the picture…', 50);
          var canvas = await renderPage(pdfDoc, 1, dpiNum);
          var blob = await canvasBlob(canvas, mime, 0.92);
          var bytes = new Uint8Array(await blob.arrayBuffer());
          ctx.done({
            bytes: bytes,
            filename: base + '-page-1.' + ext,
            mime: mime,
            note: 'One page, one picture.'
          });
          return;
        }
        var zip = new JSZip();
        for (var p = 1; p <= pages; p++) {
          ctx.progress('Making picture ' + p + ' of ' + pages + '…', Math.round(p / pages * 90));
          var c = await renderPage(pdfDoc, p, dpiNum);
          var b = await canvasBlob(c, mime, 0.92);
          zip.file(base + '-page-' + p + '.' + ext, b);
        }
        ctx.progress('Packing the pictures into one file…', 95);
        var zipBytes = await zip.generateAsync({ type: 'uint8array' });
        ctx.done({
          bytes: zipBytes,
          filename: base + '-pictures.zip',
          mime: 'application/zip',
          note: pages + ' pictures in one ZIP file. Open it to see them all.'
        });
      }));
    }
  });

  /* ================= 3. PDF Into Plain Words ================= */
  PTK.registerTool({
    id: 'pdf-to-text',
    group: 'convert',
    title: 'PDF Into Plain Words',
    icon: '≡',
    keywords: 'pdf to text words copy',
    accept: '.pdf',
    render: function (el, ctx) {
      el.appendChild(note(ctx, 'Copies the words out of your PDF into a plain text file. Only works on PDFs that already have selectable words — a scanned photo of pages has none to copy.'));
      el.appendChild(runButton(ctx, 'Get the Words', async function () {
        var file = ctx.files[0];
        ctx.setStep(2);
        ctx.progress('Reading your PDF…', 5);
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var pages = pdfDoc.numPages;
        var out = [];
        for (var p = 1; p <= pages; p++) {
          ctx.progress('Reading page ' + p + ' of ' + pages + '…', Math.round(p / pages * 90));
          var page = await pdfDoc.getPage(p);
          var lines = await pageLines(page);
          page.cleanup();
          out.push(lines.map(function (l) { return l.text; }).join('\n'));
        }
        var text = out.join('\n\n');
        if (!text.trim()) {
          ctx.hideProgress();
          ctx.error('This PDF has no words I can copy — it may be a photo of pages. Try the OCR tool, which reads words from pictures.');
          return;
        }
        ctx.hideProgress();
        ctx.setStep(3);
        var box = ctx.el('div', 'ptk-tool-work');
        box.appendChild(ctx.el('h3', null, 'Your words — ' + pages + (pages === 1 ? ' page' : ' pages')));
        var area = document.createElement('textarea');
        area.readOnly = true;
        area.rows = 12;
        area.style.width = '100%';
        area.value = text;
        box.appendChild(field('Preview', area));
        var copyBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Copy the words');
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', function () {
          function doneCopy() { copyBtn.textContent = 'Copied!'; setTimeout(function () { copyBtn.textContent = 'Copy the words'; }, 2000); }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(doneCopy, function () { area.select(); document.execCommand('copy'); doneCopy(); });
          } else {
            area.select();
            document.execCommand('copy');
            doneCopy();
          }
        });
        box.appendChild(copyBtn);
        box.appendChild(document.createTextNode(' '));
        var dlBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Download the text file');
        dlBtn.type = 'button';
        dlBtn.addEventListener('click', function () {
          var bytes = new TextEncoder().encode(text);
          ctx.done({
            bytes: bytes,
            filename: baseName(file.name) + '-words.txt',
            mime: 'text/plain',
            note: pages + (pages === 1 ? ' page' : ' pages') + ' of words.'
          });
        });
        box.appendChild(dlBtn);
        el.innerHTML = '';
        el.appendChild(box);
      }));
    }
  });

  /* ================= 4. PDF Into a Word File (Basic) ================= */
  PTK.registerTool({
    id: 'pdf-to-word',
    group: 'convert',
    title: 'PDF Into a Word File (Basic)',
    icon: 'W',
    basic: true,
    keywords: 'pdf to word docx',
    accept: '.pdf',
    render: function (el, ctx) {
      el.appendChild(note(ctx, 'Word file (Basic) — text you can edit, simple layout. Big headings stay headings, the rest becomes plain paragraphs. Complex tables and exact layout are simplified.'));
      el.appendChild(runButton(ctx, 'Make My Word File', async function () {
        var file = ctx.files[0];
        ctx.setStep(2);
        ctx.progress('Reading your PDF…', 5);
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var pages = pdfDoc.numPages;
        var children = [];
        var anyText = false;
        for (var p = 1; p <= pages; p++) {
          ctx.progress('Reading page ' + p + ' of ' + pages + '…', Math.round(p / pages * 80));
          var page = await pdfDoc.getPage(p);
          var lines = await pageLines(page);
          page.cleanup();
          if (lines.length) anyText = true;
          if (p > 1) children.push(new docx.Paragraph({ children: [new docx.PageBreak()] }));
          var sizes = lines.map(function (l) { return l.size; }).sort(function (a, b) { return a - b; });
          var median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 11;
          var prevY = null;
          lines.forEach(function (line) {
            if (prevY !== null && (prevY - line.y) > median * 2.2) {
              children.push(new docx.Paragraph({ text: '' }));
            }
            prevY = line.y;
            if (line.size > median * 1.6 && line.text.length <= 90) {
              children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_1, children: [new docx.TextRun(line.text)] }));
            } else if (line.size > median * 1.25 && line.text.length <= 90) {
              children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_2, children: [new docx.TextRun(line.text)] }));
            } else {
              children.push(new docx.Paragraph({ text: line.text }));
            }
          });
        }
        if (!anyText) {
          ctx.hideProgress();
          ctx.error('This PDF has no words I can copy — it may be a photo of pages. Try the OCR tool, which reads words from pictures.');
          return;
        }
        ctx.progress('Building your Word file…', 90);
        var doc = new docx.Document({ sections: [{ children: children }] });
        var blob = await docx.Packer.toBlob(doc);
        var bytes = new Uint8Array(await blob.arrayBuffer());
        ctx.done({
          bytes: bytes,
          filename: baseName(file.name) + '.docx',
          mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          note: 'Basic Word file — text you can edit, simple layout. Complex tables and exact layout were simplified.'
        });
      }));
    }
  });

  /* ================= 5. PDF Into a Spreadsheet (Basic) ================= */
  PTK.registerTool({
    id: 'pdf-to-excel',
    group: 'convert',
    title: 'PDF Into a Spreadsheet (Basic)',
    icon: '#',
    basic: true,
    keywords: 'pdf to excel spreadsheet xlsx csv',
    accept: '.pdf',
    render: function (el, ctx) {
      el.appendChild(note(ctx, 'Spreadsheet (Basic) — one sheet, one line per row. Neat columns are kept when the PDF has them; complex tables are simplified.'));
      el.appendChild(runButton(ctx, 'Make My Spreadsheet', async function () {
        var file = ctx.files[0];
        ctx.setStep(2);
        ctx.progress('Reading your PDF…', 5);
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var pages = pdfDoc.numPages;
        var rows = [['Page', 'Text']];
        var anyText = false;
        for (var p = 1; p <= pages; p++) {
          ctx.progress('Reading page ' + p + ' of ' + pages + '…', Math.round(p / pages * 80));
          var page = await pdfDoc.getPage(p);
          var lines = await pageLines(page);
          page.cleanup();
          if (lines.length) anyText = true;
          // Simple table check: most lines split into the same number of
          // columns when split on wide gaps. Keep those columns if so.
          var split = lines.map(function (l) { return l.text.split(/\s{2,}|\t/).map(function (c) { return c.trim(); }).filter(Boolean); });
          var counts = {};
          split.forEach(function (cells) { if (cells.length >= 2) counts[cells.length] = (counts[cells.length] || 0) + 1; });
          var bestCount = 0, bestN = 0;
          Object.keys(counts).forEach(function (k) { if (counts[k] > bestN) { bestN = counts[k]; bestCount = parseInt(k, 10); } });
          var isTable = bestCount >= 2 && bestN >= 3 && bestN / Math.max(1, lines.length) >= 0.6;
          lines.forEach(function (line, i) {
            if (isTable && split[i].length === bestCount) rows.push([p].concat(split[i]));
            else rows.push([p, line.text]);
          });
        }
        if (!anyText) {
          ctx.hideProgress();
          ctx.error('This PDF has no words I can copy — it may be a photo of pages. Try the OCR tool, which reads words from pictures.');
          return;
        }
        ctx.progress('Building your spreadsheet…', 90);
        var ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [{ wch: 6 }, { wch: 80 }];
        var wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'PDF text');
        var bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
        ctx.done({
          bytes: bytes,
          filename: baseName(file.name) + '.xlsx',
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          note: 'Basic spreadsheet — one sheet, one line per row. Complex tables were simplified.'
        });
      }));
    }
  });

  /* ================= 6. PDF Into Slides (Basic) ================= */
  PTK.registerTool({
    id: 'pdf-to-slides',
    group: 'convert',
    title: 'PDF Into Slides (Basic)',
    icon: '▤',
    basic: true,
    keywords: 'pdf to slides pptx presentation',
    accept: '.pdf',
    render: function (el, ctx) {
      el.appendChild(note(ctx, 'Slides (Basic) — each PDF page becomes one full-page picture on a slide. The slides look right, but the text on them is not separately editable.'));
      el.appendChild(runButton(ctx, 'Make My Slides', async function () {
        var file = ctx.files[0];
        ctx.setStep(2);
        ctx.progress('Opening your PDF…', 5);
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var pages = pdfDoc.numPages;
        // Slide size follows the first page, so portrait PDFs stay portrait.
        var first = await pdfDoc.getPage(1);
        var vp = first.getViewport({ scale: 1 });
        first.cleanup();
        var portrait = vp.height > vp.width;
        var slideW = portrait ? 7.5 : 13.33;
        var slideH = slideW * vp.height / vp.width;
        var pptx = new PptxGenJS();
        pptx.defineLayout({ name: 'PDF_PAGE', width: slideW, height: slideH });
        pptx.layout = 'PDF_PAGE';
        for (var p = 1; p <= pages; p++) {
          ctx.progress('Making slide ' + p + ' of ' + pages + '…', Math.round(p / pages * 90));
          var canvas = await renderPage(pdfDoc, p, 150);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          var slide = pptx.addSlide();
          slide.addImage({ data: dataUrl, x: 0, y: 0, w: slideW, h: slideH });
        }
        ctx.progress('Building your slides…', 95);
        var blob = await pptx.write({ outputType: 'blob' });
        var bytes = new Uint8Array(await blob.arrayBuffer());
        ctx.done({
          bytes: bytes,
          filename: baseName(file.name) + '.pptx',
          mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          note: pages + (pages === 1 ? ' slide' : ' slides') + '. Each page is a full-page picture, so text is not separately editable.'
        });
      }));
    }
  });

  /* ================= 7. Word File Into a PDF (Basic) ================= */
  PTK.registerTool({
    id: 'word-to-pdf',
    group: 'convert',
    title: 'Word File Into a PDF (Basic)',
    icon: 'W',
    basic: true,
    keywords: 'word docx to pdf',
    accept: '.docx',
    render: function (el, ctx) {
      el.appendChild(note(ctx, 'Word file (Basic) — simple layout. Headings and paragraphs come across cleanly; fancy formatting, tables and pictures are simplified or left out.'));
      el.appendChild(runButton(ctx, 'Make My PDF', async function () {
        var file = ctx.files[0];
        ctx.setStep(2);
        ctx.progress('Reading your Word file…', 10);
        var result = await mammoth.convertToHtml({ arrayBuffer: file.bytes.buffer });
        var html = result.value || '';
        var parsed = new DOMParser().parseFromString(html, 'text/html');
        var blocks = [];
        parsed.body.querySelectorAll('h1, h2, h3, p, li').forEach(function (node) {
          var text = node.textContent.replace(/\s+/g, ' ').trim();
          if (!text) return;
          var level = node.tagName === 'H1' ? 1 : node.tagName === 'H2' ? 2 : node.tagName === 'H3' ? 3 : 0;
          blocks.push({ level: level, bullet: node.tagName === 'LI', text: text });
        });
        if (!blocks.length) {
          ctx.hideProgress();
          ctx.error('I could not find any words in this Word file. Try a different .docx file.');
          return;
        }
        ctx.progress('Building your PDF…', 60);
        var doc = await PDFLib.PDFDocument.create();
        var normal = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
        var bold = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
        var margin = 54;
        var pageW = 595.28, pageH = 841.89; // A4
        var maxW = pageW - margin * 2;
        var page = doc.addPage([pageW, pageH]);
        var y = pageH - margin;

        function wrap(text, font, size) {
          var words = text.split(' ');
          var lines = [];
          var line = '';
          words.forEach(function (word) {
            // Break a single word that is wider than the page on its own.
            while (font.widthOfTextAtSize(word, size) > maxW) {
              var cut = 1;
              while (cut < word.length && font.widthOfTextAtSize(word.slice(0, cut + 1), size) <= maxW) cut++;
              var piece = word.slice(0, cut);
              if (line) { lines.push(line); line = ''; }
              lines.push(piece);
              word = word.slice(cut);
            }
            var test = line ? line + ' ' + word : word;
            if (font.widthOfTextAtSize(test, size) <= maxW) line = test;
            else { lines.push(line); line = word; }
          });
          if (line) lines.push(line);
          return lines;
        }

        function ensureSpace(need) {
          if (y - need < margin) {
            page = doc.addPage([pageW, pageH]);
            y = pageH - margin;
          }
        }

        blocks.forEach(function (block) {
          var size = block.level === 1 ? 20 : block.level === 2 ? 16 : block.level === 3 ? 13 : 11;
          var font = block.level > 0 ? bold : normal;
          var lineHeight = size * 1.5;
          var text = block.bullet ? '•  ' + block.text : block.text;
          var lines = wrap(text, font, size);
          if (block.level > 0) y -= 8; // space before a heading
          lines.forEach(function (line) {
            ensureSpace(lineHeight);
            page.drawText(line, { x: margin, y: y - size, size: size, font: font, color: PDFLib.rgb(0.1, 0.1, 0.1) });
            y -= lineHeight;
          });
          if (block.level > 0) y -= 4;
        });
        var out = await ctx.savePdf(doc);
        ctx.done({
          bytes: out,
          filename: baseName(file.name) + '.pdf',
          mime: 'application/pdf',
          note: 'Simple layout PDF — headings and paragraphs kept, fancy formatting simplified.',
          before: file.size, after: out.length
        });
      }));
    }
  });

})();
