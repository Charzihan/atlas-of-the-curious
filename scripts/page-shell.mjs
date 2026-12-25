/* Atlas of the Curious — what every generated static page shares
   The public URL (site.json, the one committed source of it), the Content
   Security Policy, HTML escaping, and the <head> of a page. Used by
   scripts/build-place-pages.mjs; nothing here runs in the browser. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const site = JSON.parse(readFileSync(new URL("../site.json", import.meta.url), "utf8"));

// The absolute public URL of a path below the site root ("" is the home page).
export const abs = (path = "") => new URL(path, site.url).href;

// No frame-ancestors here: browsers ignore that directive in a policy
// delivered by a meta element (and log an error for it). Restricting who may
// frame the site takes a response header, which GitHub Pages cannot send.
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; " +
  "form-action 'self'";

export function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// "places/petra/" is two directories below the root: "../../".
export const up = (path) => "../".repeat(path.split("/").length - 1);

// The social preview every page shares: one image, its size and its alt text.
const COVER = { path: "img/og-cover.png", width: 1200, height: 630, alt: `${site.name} — a text-rendered world map with 40 marked wonders` };

/* The <head> of a generated page. `path` is the page's directory below the
   site root, with its trailing slash; `type` the Open Graph type; `script` an
   optional same-origin script below the root; `data` optional structured data
   (schema.org, see jsonLd). Share cards and the canonical
   link carry absolute URLs built from site.json.

   `anywhere` is for the 404 page, which the host serves at whatever address
   was asked for: it gets a <base> at the site's own path (allowed by
   base-uri 'self') ahead of every URL so its relative links resolve from the
   root at any depth, no canonical link or share card, and a noindex. */
export function head({ title, description, path = "", type = "website", script = "", anywhere = false, data = null }) {
  const home = up(path), url = abs(path);
  const identity = anywhere
    ? `<base href="${esc(new URL(site.url).pathname)}">
  <meta name="robots" content="noindex">`
    : `<link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="${esc(type)}">
  <meta property="og:site_name" content="${esc(site.name)}">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="${esc(abs(COVER.path))}">
  <meta property="og:image:width" content="${COVER.width}">
  <meta property="og:image:height" content="${COVER.height}">
  <meta property="og:image:alt" content="${esc(COVER.alt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${esc(abs(COVER.path))}">
  <meta name="twitter:image:alt" content="${esc(COVER.alt)}">`;
  return `<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#0b1020">
  <meta http-equiv="Content-Security-Policy" content="${CSP}">
  ${identity}
  <link rel="manifest" href="${home}manifest.webmanifest">
  <link rel="icon" href="${home}img/favicon-32.png" sizes="32x32" type="image/png">
  <link rel="icon" href="${home}img/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="${home}img/apple-touch-icon.png">
  <link rel="stylesheet" href="${home}css/place.css">${script ? `\n  <script src="${home}${script}" defer></script>` : ""}${data ? `\n  ${jsonLd(data)}` : ""}
</head>`;
}

// The opening line of every generated page: the way back, as its banner.
export function back(path) {
  return `<header>
      <a class="back" href="${up(path)}">&#8592; Back to the atlas</a>
    </header>`;
}

// A JSON-LD data block. A script element of a non-script type is inert data:
// the CSP's script-src does not apply to it and nothing executes. Every "<"
// is written as its JSON escape, so no value can close the element.
export function jsonLd(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

// The closing lines of every generated page, as its contentinfo; `path` as
// for head(). The credits page does not link to itself.
export function foot(path = "") {
  const credits = path === "credits/" ? "" : ` <a href="${up(path)}credits/">Credits and licences</a>.`;
  return `<footer class="foot">
      <p><span class="brand" aria-hidden="true">&#10022;</span> ${esc(site.name)} &mdash; a static, dependency-free site. No cookies, no trackers, no external requests.</p>
      <p class="note">Coordinates approximate. Pack water, sunscreen, and humility.${credits}</p>
    </footer>`;
}
