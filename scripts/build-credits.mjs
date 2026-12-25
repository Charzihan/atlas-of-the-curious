/* Atlas of the Curious — the credits page
   credits/index.html: the attribution the map data asks for and the licence
   of the one vendored library, as a static page with no script.

   Nothing is retyped here. The "Required attribution" section is read from
   earthxt/data/README.md, where the data build documents it, and the licence
   from vendor/pretext/LICENSE, so the page cannot drift from either; the
   build fails if one of them loses the part this page needs.

   Written by scripts/build-place-pages.mjs (pnpm build) with the other
   generated pages. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { root, site, esc, head, foot } from "./page-shell.mjs";

// Inline Markdown as the README uses it: [text](url) links, nothing else.
function inline(text) {
  if (/[`*_<]|\]\(|\[/.test(text.replace(/\[[^\]]+\]\(https:\/\/[^)\s]+\)/g, ""))) {
    throw new Error(`build-credits: unsupported Markdown in the attribution: ${text}`);
  }
  return esc(text).replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

// The README's "Required attribution" section as HTML: paragraphs and one-level lists.
export function requiredAttribution(readme = readFileSync(path.join(root, "earthxt/data/README.md"), "utf8")) {
  const section = readme.match(/^### Required attribution\n([\s\S]*?)(?=^## )/m);
  if (!section) throw new Error("build-credits: earthxt/data/README.md has no 'Required attribution' section");
  const blocks = section[1].trim().split(/\n{2,}/);
  return blocks.map((block) => {
    const lines = block.split("\n");
    if (lines.every((line) => line.startsWith("- "))) {
      return `<ul>\n${lines.map((line) => `        <li>${inline(line.slice(2))}</li>`).join("\n")}\n      </ul>`;
    }
    return `<p>${inline(lines.join(" "))}</p>`;
  }).join("\n      ");
}

export function creditsPage() {
  const licence = readFileSync(path.join(root, "vendor/pretext/LICENSE"), "utf8").trim();
  if (!/^MIT License/.test(licence)) throw new Error("build-credits: vendor/pretext/LICENSE is not the MIT text this page describes");
  return `<!DOCTYPE html>
<html lang="en">
${head({ title: `Credits and licences — ${site.name}`, path: "credits/",
    description: `Where the geography of ${site.name} comes from, and the notices its sources ask for: Natural Earth, Terrain Tiles, the Copernicus DEM and the pretext library.` })}
<body>
  <div class="wrap">
    <a class="back" href="../">&#8592; Back to the atlas</a>
    <p class="kicker">Sources</p>
    <h1>Credits and licences</h1>
    <p class="tagline">Both maps are drawn from open geographic data, and every line of text is measured by one open-source library. These are their notices.</p>
    <section class="prose" aria-labelledby="credit-shapes">
      <h2 id="credit-shapes">Coastlines, borders and rivers</h2>
      <p>Made with <a href="https://www.naturalearthdata.com/">Natural Earth</a>: country shapes at 1:110m for the flat map and 1:50m for the globe, rivers and lake centerlines at 1:50m. Natural Earth data are in the <a href="https://www.naturalearthdata.com/about/terms-of-use/">public domain</a>. Borders reflect the source dataset.</p>
    </section>
    <section class="prose" aria-labelledby="credit-relief">
      <h2 id="credit-relief">Land heights and sea depths</h2>
      <p>The relief of both maps is sampled from <a href="https://registry.opendata.aws/terrain-tiles/">Terrain Tiles</a> on the AWS Open Data registry; the surface of the Greenland and Antarctic ice sheets comes from the <a href="https://registry.opendata.aws/copernicus-dem/">Copernicus GLO-90 DEM</a>.</p>
      ${requiredAttribution()}
    </section>
    <section class="prose" aria-labelledby="credit-text">
      <h2 id="credit-text">Text measurement</h2>
      <p>Text is measured and broken into lines by <a href="https://github.com/chenglou/pretext">@chenglou/pretext</a>, shipped unchanged with the site under this licence:</p>
      <pre class="licence">${esc(licence)}</pre>
    </section>
    <section class="prose" aria-labelledby="credit-site">
      <h2 id="credit-site">This site</h2>
      <p>${esc(site.name)} is a static site: plain HTML, CSS and JavaScript modules, with no framework, no trackers and no requests to anyone else. <a href="${esc(site.repository)}">Source on GitHub</a>.</p>
    </section>
    ${foot("credits/")}
  </div>
</body>
</html>
`;
}
