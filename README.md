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

## Chrome Web Store link (STORE_URL)

The Chrome Web Store listing is **in progress as of 8 December 2026** and is not published yet.
Every "Add to Chrome — Free" button currently points to `#install`, which shows the manual install
steps (`chrome://extensions` → Developer mode → Load unpacked).

When the listing is published, replace the `href="#install"` values in `index.html` with the real
Chrome Web Store URL. There is a `<!-- STORE_URL ... -->` comment next to the main CTA. Do not link
the extension zip from the landing page.

## Content notes

- **27 tools** across 6 groups. "Add Page Numbers, Header & Footer" is one combined tool in v1.0.
- **Screenshots** in `assets/` are faithful mockups drawn from the real popup code, not live Chrome
  captures. Do not describe them as live captures.
- **Promo tiles**: `ziopdf-promo-tile-440x280.png` is the small tile;
  `ziopdf-marquee-tile-1400x560.png` is used as the Open Graph image.
- **Promo video**: the 60s MP4 is not embedded in this build. It can be added later as a
  `<video controls>` element, but it is 16.9 MB, so it was left out to keep the page fast.
- **No invented proof**: the listing is not published, so there are no ratings, reviews, user counts
  or testimonials anywhere on the page.
- **Competitor figures** in the comparison table come from a Chrome Web Store check on 6 December
  2026 (UK, GBP). Update them if they change.
