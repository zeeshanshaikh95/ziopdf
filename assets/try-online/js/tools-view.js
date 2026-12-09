/* ZioPDF v1.0 — Organise tools (group: Fix Pages).
 *
 * Plain-label dictionary:
 *   view-pdf  — Look at a PDF: flip through the pages, zoom in and out.
 *               For looking only — nothing is changed or downloaded.
 *
 * Renders pages with PDF.js into canvases. The file is only read, never
 * rebuilt, so nothing about it changes. Everything runs locally. No
 * network calls. No account. Files never leave this device. */
(function () {
  'use strict';

  var ZOOMS = [0.75, 1, 1.5, 2];
  var THUMB_WIDTH = 110;

  PTK.registerTool({
    id: 'view-pdf',
    group: 'organise',
    title: 'Look at a PDF',
    icon: '👁',
    accept: '.pdf',
    keywords: 'view look read pages zoom',
    render: function (el, ctx) {
      el.appendChild(ctx.el('p', 'ptk-note',
        'Flip through your pages and zoom in to read the small print. Nothing is changed — this is for looking only.'));

      var file = ctx.files[0];
      var doc = null;
      var current = 0;
      var zoomIdx = 1; // 1x
      var thumbBoxes = [];

      var countLabel = ctx.el('p', 'ptk-note', 'Opening your file…');
      el.appendChild(countLabel);

      var thumbStrip = ctx.el('div', 'ptk-thumb-grid');
      el.appendChild(thumbStrip);

      var navRow = ctx.el('div');
      var prevBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', '← Previous page');
      prevBtn.type = 'button';
      var nextBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Next page →');
      nextBtn.type = 'button';
      navRow.appendChild(prevBtn);
      navRow.appendChild(nextBtn);
      el.appendChild(navRow);

      var zoomRow = ctx.el('div');
      var zoomOutBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Zoom out −');
      zoomOutBtn.type = 'button';
      var zoomInBtn = ctx.el('button', 'ptk-btn ptk-btn-ghost', 'Zoom in +');
      zoomInBtn.type = 'button';
      var zoomLabel = ctx.el('span', 'ptk-note', 'Zoom: 1x');
      zoomRow.appendChild(zoomOutBtn);
      zoomRow.appendChild(zoomInBtn);
      zoomRow.appendChild(zoomLabel);
      el.appendChild(zoomRow);

      var pageWrap = ctx.el('div');
      pageWrap.style.textAlign = 'center';
      el.appendChild(pageWrap);

      ctx.loadPdfjsDoc(file.bytes).then(function (d) {
        doc = d;
        countLabel.textContent = 'Page 1 of ' + doc.numPages;
        buildThumbs().then(function () { showPage(0); });
      }).catch(function (err) {
        ctx.error('This file could not be opened. ' + (err && err.message ? err.message : ''));
      });

      async function buildThumbs() {
        thumbStrip.innerHTML = '';
        thumbBoxes = [];
        for (var i = 0; i < doc.numPages; i++) {
          (function (idx) {
            var box = ctx.el('button', 'ptk-thumb', 'Page ' + (idx + 1));
            box.type = 'button';
            box.addEventListener('click', function () { showPage(idx); });
            thumbStrip.appendChild(box);
            thumbBoxes.push(box);
          })(i);
          try {
            var page = await doc.getPage(i + 1);
            var v1 = page.getViewport({ scale: 1 });
            var scale = THUMB_WIDTH / v1.width;
            var viewport = page.getViewport({ scale: scale });
            var canvas = document.createElement('canvas');
            canvas.width = Math.floor(viewport.width);
            canvas.height = Math.floor(viewport.height);
            await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
            thumbBoxes[i].appendChild(canvas);
          } catch (err) { /* thumb skipped, the big page still works */ }
          if (i % 10 === 9) ctx.progress('Loading page pictures…', Math.round(((i + 1) / doc.numPages) * 80));
        }
        ctx.hideProgress();
      }

      function showPage(idx) {
        if (!doc) return;
        current = idx;
        thumbBoxes.forEach(function (b, n) { b.classList.toggle('selected', n === idx); });
        countLabel.textContent = 'Page ' + (idx + 1) + ' of ' + doc.numPages;
        prevBtn.disabled = idx === 0;
        nextBtn.disabled = idx === doc.numPages - 1;
        ctx.progress('Loading page ' + (idx + 1) + '…', 0);
        doc.getPage(idx + 1).then(function (page) {
          var viewport = page.getViewport({ scale: ZOOMS[zoomIdx] });
          var canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          return page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise
            .then(function () {
              pageWrap.innerHTML = '';
              pageWrap.appendChild(canvas);
              ctx.hideProgress();
            });
        }).catch(function (err) {
          ctx.hideProgress();
          ctx.error('That page could not be shown. ' + (err && err.message ? err.message : ''));
        });
      }

      function setZoom(idx) {
        zoomIdx = Math.max(0, Math.min(ZOOMS.length - 1, idx));
        zoomLabel.textContent = 'Zoom: ' + ZOOMS[zoomIdx] + 'x';
        zoomOutBtn.disabled = zoomIdx === 0;
        zoomInBtn.disabled = zoomIdx === ZOOMS.length - 1;
        showPage(current);
      }
      zoomOutBtn.disabled = false;
      zoomInBtn.disabled = false;
      zoomLabel.textContent = 'Zoom: 1x';

      prevBtn.addEventListener('click', function () { if (current > 0) showPage(current - 1); });
      nextBtn.addEventListener('click', function () { if (doc && current < doc.numPages - 1) showPage(current + 1); });
      zoomOutBtn.addEventListener('click', function () { setZoom(zoomIdx - 1); });
      zoomInBtn.addEventListener('click', function () { setZoom(zoomIdx + 1); });
    }
  });
})();
