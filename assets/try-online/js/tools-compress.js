/* ZioPDF v1.0 — Compress tool ("Make Smaller" group).
 *
 *  compress — Make File Smaller: Light / Balanced / Strong.
 *
 * How it works: every page is drawn as a picture at a lower size and
 * quality, then those pictures are put into a fresh PDF. That is why
 * it works fully offline with no server — and why text on the pages
 * becomes part of the picture, so it can no longer be copied or
 * searched. The tool always shows the real before and after sizes,
 * and if the smaller version comes out bigger than the original, you
 * get your original file back instead. No network calls. No account.
 * Files never leave this device.
 */
(function () {
  'use strict';

  function plainError(err) {
    var m = (err && err.message) || '';
    if (/password/i.test(m)) return 'This file is locked with a password, so it cannot be opened here.';
    if (/invalid|parse|malform|not a pdf/i.test(m)) return 'This file does not look like a normal PDF.';
    return m || 'Something went wrong.';
  }

  var LEVELS = [
    { label: 'Light', desc: 'Keeps pictures sharp. A little smaller.', scale: 150 / 72, quality: 0.85 },
    { label: 'Balanced', desc: 'A good middle — smaller file, pictures still look fine.', scale: 110 / 72, quality: 0.70 },
    { label: 'Strong', desc: 'Smallest file. Pictures come out softer.', scale: 72 / 72, quality: 0.50 }
  ];

  /* Turns a canvas into JPEG bytes at the given quality (0–1). */
  function canvasToJpeg(canvas, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error('Could not make a picture of a page.')); return; }
        blob.arrayBuffer().then(function (buf) {
          resolve(new Uint8Array(buf));
        }, reject);
      }, 'image/jpeg', quality);
    });
  }

  PTK.registerTool({
    id: 'compress',
    group: 'compress',
    title: 'Make File Smaller',
    icon: '▼',
    accept: '.pdf',
    keywords: 'compress smaller shrink',
    basic: true,
    render: function (box, ctx) {
      var file = ctx.files[0];
      box.appendChild(ctx.el('p', 'ptk-note',
        'This turns each page into a picture, so afterwards you will not be able to copy text from it. Your original file is never changed. Pick how small you want it:'));

      LEVELS.forEach(function (level) {
        var btn = ctx.el('button', 'ptk-btn ptk-btn-primary', level.label + ' — ' + level.desc);
        btn.addEventListener('click', function () {
          run(level).catch(function (err) {
            ctx.hideProgress();
            ctx.error('Could not make this file smaller. ' + plainError(err));
          });
        });
        box.appendChild(btn);
      });

      async function run(level) {
        var before = file.bytes.length;
        var pdfDoc = await ctx.loadPdfjsDoc(file.bytes);
        var total = pdfDoc.numPages;
        var out = await PDFLib.PDFDocument.create();
        for (var i = 0; i < total; i++) {
          ctx.progress('Making page ' + (i + 1) + ' of ' + total + ' smaller…', Math.round(((i + 1) / total) * 90));
          var page = await pdfDoc.getPage(i + 1);
          /* Lower the picture size for very large pages so the browser stays fast. */
          var scale = level.scale;
          var viewport = page.getViewport({ scale: scale });
          while (viewport.width * viewport.height > 16000000 && scale > 0.5) {
            scale *= 0.8;
            viewport = page.getViewport({ scale: scale });
          }
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
          var jpeg = await canvasToJpeg(canvas, level.quality);
          var img = await out.embedJpg(jpeg);
          /* Keep the exact page size and portrait/landscape of the original. */
          var size = page.getViewport({ scale: 1 });
          var newPage = out.addPage([size.width, size.height]);
          newPage.drawImage(img, { x: 0, y: 0, width: size.width, height: size.height });
        }
        var bytes = await ctx.savePdf(out);
        var after = bytes.length;

        if (after >= before) {
          /* The picture version did not help. Try a plain re-save first — */
          /* that alone can drop unused bits — and if that fails too, hand */
          /* back the original file and say so plainly. */
          var resaved = null;
          try {
            var srcDoc = await ctx.loadPdf(file.bytes);
            resaved = await ctx.savePdf(srcDoc);
          } catch (e) { resaved = null; }
          if (resaved && resaved.length < before) {
            ctx.done({
              bytes: resaved,
              filename: ctx.cleanName(file.name, 'smaller'),
              before: before,
              after: resaved.length,
              note: 'The picture version came out bigger, so this is your file saved again as it was — a little smaller, and nothing on the pages changed.'
            });
          } else {
            ctx.done({
              bytes: file.bytes,
              filename: file.name,
              before: before,
              after: before,
              note: 'The smaller version came out bigger than your file (' + ctx.fmtSize(after) + '), so here is your original file back, unchanged. Files that are mostly text often do not shrink.'
            });
          }
          return;
        }

        var savedPct = Math.round(((before - after) / before) * 100);
        var note = savedPct < 10
          ? 'It only got a little smaller — this file is mostly text, so there was not much picture data to shrink. Each page is now a picture, so text cannot be copied from it.'
          : 'Saved about ' + savedPct + '% of the file size. Each page is now a picture, so text cannot be copied from it.';
        ctx.done({
          bytes: bytes,
          filename: ctx.cleanName(file.name, 'smaller'),
          before: before,
          after: after,
          note: note
        });
      }
    }
  });
})();
