/* ZioPDF v1.0 — Convert tools (group: Change Into).
 *
 * Plain-label dictionary:
 *   text-to-pdf  — Type Words Into a PDF: type or paste words and get a
 *                  real multi-page A4 PDF. No file needed.
 *
 * Builds the PDF with pdf-lib (Helvetica, real text — the words stay
 * selectable). Everything runs locally. No network calls. No account.
 * Files never leave this device. */
(function () {
  'use strict';

  var A4_W = 595.28;
  var A4_H = 841.89;
  var MARGIN = 56;

  /* Break text into lines that fit inside maxWidth, keeping whole words
   * together. A single very long word is broken across lines. Blank
   * lines in the original text become blank lines in the PDF. */
  function wrapLines(font, text, size, maxWidth) {
    var lines = [];
    var paras = String(text).split(/\r\n|\r|\n/);
    paras.forEach(function (para) {
      if (para.trim() === '') { lines.push(''); return; }
      var words = para.split(/\s+/);
      var line = '';
      words.forEach(function (word) {
        var test = line ? line + ' ' + word : word;
        if (font.widthOfTextAtSize(test, size) <= maxWidth) {
          line = test;
        } else {
          if (line) lines.push(line);
          while (font.widthOfTextAtSize(word, size) > maxWidth) {
            var cut = 1;
            while (cut < word.length && font.widthOfTextAtSize(word.slice(0, cut + 1), size) <= maxWidth) cut++;
            lines.push(word.slice(0, cut));
            word = word.slice(cut);
          }
          line = word;
        }
      });
      if (line) lines.push(line);
    });
    return lines;
  }

  function fileNameFromTitle(title) {
    var base = String(title || '').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return base ? base + '.pdf' : 'my-words.pdf';
  }

  PTK.registerTool({
    id: 'text-to-pdf',
    group: 'convert',
    title: 'Type Words Into a PDF',
    icon: '✎',
    noFile: true,
    keywords: 'type text words write into pdf',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Type or paste your words and get a proper PDF you can share or print. Long text flows onto extra pages by itself.'));

      var titleField = ctx.el('div', 'ptk-field');
      titleField.appendChild(ctx.el('label', null, 'Title (optional — also becomes the file name)'));
      var titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.placeholder = 'For example: My shopping list';
      titleField.appendChild(titleInput);
      el.appendChild(titleField);

      var textField = ctx.el('div', 'ptk-field');
      textField.appendChild(ctx.el('label', null, 'Type or paste your words here'));
      var textInput = document.createElement('textarea');
      textInput.rows = 12;
      textInput.placeholder = 'Type or paste your words here…';
      textField.appendChild(textInput);
      el.appendChild(textField);

      var sizeField = ctx.el('div', 'ptk-field');
      sizeField.appendChild(ctx.el('label', null, 'Word size'));
      var sizeSel = document.createElement('select');
      [['12', 'Normal'], ['16', 'Big']].forEach(function (o) {
        var op = document.createElement('option');
        op.value = o[0]; op.textContent = o[1];
        sizeSel.appendChild(op);
      });
      sizeSel.value = '12';
      sizeField.appendChild(sizeSel);
      el.appendChild(sizeField);

      var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Make My PDF');
      btn.type = 'button';
      el.appendChild(btn);

      btn.addEventListener('click', function () {
        var text = textInput.value.trim();
        if (!text) { ctx.error('Type or paste some words first.'); return; }
        btn.disabled = true;
        run().catch(function (err) {
          btn.disabled = false;
          ctx.error('Sorry, the PDF could not be made. ' + (err && err.message ? err.message : ''));
        });
      });

      async function run() {
        ctx.progress('Making your PDF…', 20);
        var size = Number(sizeSel.value) || 12;
        var title = titleInput.value.trim();
        var doc = await PDFLib.PDFDocument.create();
        var bodyFont = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
        var titleFont = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
        var maxWidth = A4_W - MARGIN * 2;
        var lineHeight = size * 1.5;

        var page = doc.addPage([A4_W, A4_H]);
        var y = A4_H - MARGIN;
        if (title) {
          var titleLines = wrapLines(titleFont, title, 20, maxWidth);
          titleLines.forEach(function (line) {
            page.drawText(line, { x: MARGIN, y: y - 20, size: 20, font: titleFont, color: PDFLib.rgb(0.12, 0.16, 0.23) });
            y -= 28;
          });
          y -= 12; // gap between title and words
        }

        var lines = wrapLines(bodyFont, textInput.value, size, maxWidth);
        var total = lines.length;
        for (var i = 0; i < total; i++) {
          if (y - lineHeight < MARGIN) {
            page = doc.addPage([A4_W, A4_H]);
            y = A4_H - MARGIN;
          }
          if (lines[i]) {
            page.drawText(lines[i], { x: MARGIN, y: y - size, size: size, font: bodyFont, color: PDFLib.rgb(0.12, 0.16, 0.23) });
          }
          y -= lineHeight;
          if (i % 40 === 0) ctx.progress('Making your PDF…', 20 + Math.round((i / total) * 60));
        }

        var bytes = await ctx.savePdf(doc);
        var pages = doc.getPageCount();
        ctx.done({
          bytes: bytes,
          filename: fileNameFromTitle(title),
          note: 'Your words are now a PDF — ' + pages + (pages === 1 ? ' page.' : ' pages.') + ' The words stay selectable.',
          after: bytes.length
        });
      }
    }
  });
})();
