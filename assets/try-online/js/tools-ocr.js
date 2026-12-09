/* ZioPDF v1.0 — Read a Scanned Page (Basic).
 * One tool: 'ocr' (group: convert).
 * Renders each PDF page to a picture with PDF.js at 300 DPI, reads the
 * words with Tesseract.js (fully local, English only), and gives the
 * words back as a .txt file you can copy or download.
 * No words are sent anywhere. Basic: handwriting and fancy layouts may
 * come out wrong, and it is slow on long files. */
(function () {
  'use strict';

  PTK.registerTool({
    id: 'ocr',
    group: 'convert',
    title: 'Read a Scanned Page (Basic)',
    icon: '◉',
    basic: true,
    accept: '.pdf',
    keywords: 'ocr scan read text scanned',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Basic — reads the words off a scanned page and gives them back as text. ' +
        'It works on printed words in English. Handwriting and fancy layouts may come out wrong.'));
      var info = ctx.el('p', 'ptk-note', 'Reading your file…');
      el.appendChild(info);

      var startBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Read the words');
      startBtn.type = 'button';
      startBtn.disabled = true;
      el.appendChild(startBtn);

      var cancelBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Stop');
      cancelBtn.type = 'button';
      cancelBtn.style.display = 'none';
      el.appendChild(cancelBtn);

      var file = ctx.files[0];
      var doc = null;
      var cancelled = false;

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        info.textContent = 'This file has ' + d.numPages + (d.numPages === 1 ? ' page.' : ' pages.');
        if (d.numPages > 10) {
          el.insertBefore(ctx.el('p', 'ptk-note',
            'This file has more than 10 pages, so reading it will take a while. You can stop any time.'), startBtn);
        }
        startBtn.disabled = false;
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      cancelBtn.addEventListener('click', function () {
        cancelled = true;
        cancelBtn.disabled = true;
        cancelBtn.textContent = 'Stopping…';
      });

      startBtn.addEventListener('click', function () {
        if (!doc) return;
        cancelled = false;
        startBtn.disabled = true;
        cancelBtn.style.display = '';
        cancelBtn.disabled = false;
        cancelBtn.textContent = 'Stop';
        runOcr().catch(function (err) {
          ctx.hideProgress();
          ctx.error('Sorry, the words could not be read from this file. ' + (err && err.message ? err.message : ''));
          startBtn.disabled = false;
          cancelBtn.style.display = 'none';
        });
      });

      async function runOcr() {
        var worker = null;
        var parts = [];
        try {
          worker = await Tesseract.createWorker('eng', 1, {
            workerPath: chrome.runtime.getURL('lib/tesseract/worker.min.js'),
            corePath: chrome.runtime.getURL('lib/tesseract/tesseract-core.wasm.js'),
            langPath: chrome.runtime.getURL('lib/tesseract/')
          });
          var total = doc.numPages;
          for (var i = 1; i <= total; i++) {
            if (cancelled) break;
            ctx.progress('Reading page ' + i + ' of ' + total + '…', Math.round(((i - 1) / total) * 100));
            var page = await doc.getPage(i);
            var viewport = page.getViewport({ scale: 300 / 72 });
            var canvas = document.createElement('canvas');
            canvas.width = Math.floor(viewport.width);
            canvas.height = Math.floor(viewport.height);
            await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
            var result = await worker.recognize(canvas);
            var text = (result && result.data && result.data.text ? result.data.text : '').trim();
            parts.push('--- Page ' + i + ' ---\n' + (text || '(no words found on this page)'));
          }
        } catch (err) {
          ctx.hideProgress();
          ctx.error('Sorry, the words could not be read from this file. Try a clearer scan, or a file with fewer pages.');
          startBtn.disabled = false;
          cancelBtn.style.display = 'none';
          return;
        } finally {
          if (worker) { try { await worker.terminate(); } catch (e) { /* already stopped */ } }
        }
        ctx.hideProgress();
        showResult(parts.join('\n\n'));
      }

      function showResult(text) {
        ctx.setStep(3);
        var box = ctx.el('div');
        box.appendChild(ctx.el('h2', null, cancelled ? 'Stopped early' : 'Here are the words'));
        if (cancelled) box.appendChild(ctx.el('p', 'ptk-note', 'These are the pages read so far.'));
        if (!text.trim()) {
          box.appendChild(ctx.el('p', 'ptk-note',
            'No words were found. The pages may be blank, handwritten, or too faint to read.'));
        }
        var area = document.createElement('textarea');
        area.value = text;
        area.rows = 14;
        area.style.width = '100%';
        area.readOnly = true;
        box.appendChild(area);

        var copyBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Copy the words');
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', function () {
          function doneCopy() {
            copyBtn.textContent = 'Copied!';
            setTimeout(function () { copyBtn.textContent = 'Copy the words'; }, 2000);
          }
          function fallbackCopy() {
            area.select();
            try { document.execCommand('copy'); doneCopy(); }
            catch (e) { ctx.error('Copy did not work. Select the words and copy them by hand.'); }
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(doneCopy, fallbackCopy);
          } else { fallbackCopy(); }
        });
        box.appendChild(copyBtn);

        var dlBtn = ctx.el('button', 'ptk-btn ptk-btn-primary', 'Download as a text file');
        dlBtn.type = 'button';
        dlBtn.addEventListener('click', function () {
          var name = file.name.replace(/\.pdf$/i, '') + '-text.txt';
          ctx.download(new TextEncoder().encode(text), name, 'text/plain');
        });
        box.appendChild(dlBtn);

        var again = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Read another file');
        again.type = 'button';
        again.addEventListener('click', function () { PTK.openTool('ocr'); });
        box.appendChild(again);

        el.innerHTML = '';
        el.appendChild(box);
      }
    }
  });
})();
