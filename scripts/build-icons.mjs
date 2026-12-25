/* Atlas of the Curious — raster icons
   Renders img/icon.svg, the one master drawing (a ring, a shaded half and the
   four-pointed star of the header, all paths: no font is involved), into the
   PNG files that browsers and operating systems ask for where they will not
   take an SVG:

     img/favicon-32.png          the tab icon
     img/icon-192.png, -512.png  the installed app (manifest, purpose "any")
     img/icon-maskable-512.png   the same on a full-bleed square, drawn inside
                                 the central 80% so any launcher mask keeps
                                 the whole ring (manifest, purpose "maskable")
     img/apple-touch-icon.png    180 px, opaque, for iOS home screens

   The results are committed. Run it again only after editing img/icon.svg:
     node scripts/build-icons.mjs   (needs the Playwright Chromium) */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const img = (name) => fileURLToPath(new URL(`../img/${name}`, import.meta.url));
const master = readFileSync(img("icon.svg"), "utf8");
const drawing = master.replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
// The drawing at `scale` around the centre of an opaque square in the page colour.
const onSquare = (scale) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#0b1020"/>
  <g transform="translate(${50 - 50 * scale} ${50 - 50 * scale}) scale(${scale})">${drawing}</g>
</svg>`;

const ICONS = [
  ["favicon-32.png", 32, master],
  ["icon-192.png", 192, master],
  ["icon-512.png", 512, master],
  ["icon-maskable-512.png", 512, onSquare(0.8)],
  ["apple-touch-icon.png", 180, onSquare(0.88)],
];

const browser = await chromium.launch();
try {
  for (const [name, size, svg] of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.goto(`data:image/svg+xml;base64,${Buffer.from(svg.replace("<svg ", `<svg width="${size}" height="${size}" `)).toString("base64")}`);
    writeFileSync(img(name), await page.screenshot({ omitBackground: true }));
    await page.close();
    console.log(`wrote img/${name} (${size}x${size})`);
  }
} finally {
  await browser.close();
}
