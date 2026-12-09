# ZioPDF landing page

Static landing page for **ZioPDF**, the 27-tool offline PDF Chrome extension by ZS Tech.

Live domain: `ziopdf.zstech.space`

## What is here

```
index.html            Landing page
privacy-policy.html   Privacy policy
styles.css            All styles
script.js             Tools search / filter only
assets/               Real icon, 5 screenshots, 2 promo tiles
CNAME                 ziopdf.zstech.space
robots.txt            Allows search engines
README.md             This file
```

No framework, no backend, no database, no analytics, no cookies banner, no external fonts or CDNs.
The page works with Wi-Fi off.

## Local preview

Open `index.html` directly, or serve the folder:

```powershell
cd "C:\Users\Zeeshan\Desktop\ZS-Tech-ZioPDF-Landing"
python -m http.server 8080
```

Then open `http://localhost:8080`.

## Try online tab

`try-online.html` runs six tools entirely in the browser. It reuses the extension's own tool code
(`assets/try-online/js/`) and vendored libraries (`assets/vendor/`): pdf-lib, PDF.js + worker,
JSZip and docx. No server, no upload, no analytics.

Live on the web tab:

1. Join PDFs Together
2. Split a PDF
3. Make File Smaller
4. PDF Into a Word File (Basic)
5. PDF Into Pictures
6. Sign a PDF

Extension-only for now (21), listed on the page and marked "In the Chrome extension":

- Keep or Remove Pages
- Move Pages Around
- Copy Pages
- Look at a PDF
- Pictures Into a PDF
- PDF Into Plain Words
- PDF Into a Spreadsheet (Basic)
- PDF Into Slides (Basic)
- Word File Into a PDF (Basic)
- Read a Scanned Page (Basic)
- Type Words Into a PDF
- Add Words to a Page
- Highlight & Draw
- Add a Picture or Stamp
- Add Words Behind Pages
- Add Page Numbers, Header & Footer
- Cut the Edges Off Pages
- Fill In a Form
- Lock With a Password
- Open a Locked PDF (Basic)
- Hide Private Words (Basic)

Verified in Chrome: merge, split (range and one page each), compress, PDF to DOCX, PDF to PNG and
sign. A DevTools network capture showed only GET requests for local page assets and zero file
uploads.

## Deploy to GitHub Pages (ZS Tech account)

1. Create a new repository on GitHub under the ZS Tech account, for example `ziopdf`.
2. Copy these files to the repository root: `index.html`, `privacy-policy.html`, `styles.css`,
   `script.js`, `assets/`, `CNAME`, `README.md`.
3. Push the repo:

   ```powershell
   git init
   git add .
   git commit -m "ZioPDF landing page"
   git branch -M main
   git remote add origin git@github.com:<ZS-TECH-ACCOUNT>/ziopdf.git
   git push -u origin main
   ```

4. In the repo: **Settings → Pages → Build and deployment**
   - Source: **Deploy from a branch**
   - Branch: **main**, folder: **/ (root)**
   - Save.
5. Add the DNS record at the provider for `zstech.space`:

   | Type  | Name    | Value                   |
   |-------|---------|-------------------------|
   | CNAME | ziopdf  | `<ZS-TECH-ACCOUNT>.github.io` |

   Use the GitHub Pages host, not the repository URL.
6. Wait for DNS to resolve, then enable **Enforce HTTPS** in the Pages settings.
7. Check `https://ziopdf.zstech.space` and `https://ziopdf.zstech.space/privacy-policy.html`.

The `CNAME` file in this repo already contains `ziopdf.zstech.space`, so GitHub Pages keeps the
custom domain on every deploy.

## Chrome Web Store

The v1.0 listing is live:
<https://chromewebstore.google.com/detail/ziopdf/dmfddfhbaphlnbfffojpiflnldehfebl>

Every "Add to Chrome — Free" button links to it. Do not link the extension zip from the landing page.

## Content notes

- **27 tools** across 6 groups. "Add Page Numbers, Header & Footer" is one combined tool in v1.0.
- **Screenshots** in `assets/` are faithful mockups drawn from the real popup code, not live Chrome
  captures. Do not describe them as live captures.
- **Promo tiles**: `ziopdf-promo-tile-440x280.png` is the small tile;
  `ziopdf-marquee-tile-1400x560.png` is used as the Open Graph image.
- **Promo video**: the 60s MP4 is not embedded in this build. It can be added later as a
  `<video controls>` element, but it is 16.9 MB, so it was left out to keep the page fast.
- **No invented proof**: no ratings, reviews, user counts or testimonials anywhere on the page.
- **Competitor figures** in the comparison table come from a Chrome Web Store check on 6 December
  2026 (UK, GBP). Update them if they change.
