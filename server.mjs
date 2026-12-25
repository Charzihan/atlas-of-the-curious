/* Minimal zero-dependency static file server for local development.
   Run: pnpm start  (or: node server.mjs [port] [mount])
   The optional mount serves the site below a path, as GitHub Pages serves a
   project site: node server.mjs 8000 /atlas-of-the-curious/ answers only at
   http://127.0.0.1:8000/atlas-of-the-curious/ and 404s everywhere else.
   Use any real static host (nginx, GitHub Pages, Netlify, …) for production. */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.argv[2] || process.env.PORT || 8000);
const host = process.env.HOST || "127.0.0.1";
// "/" or "/<project>/": always with a leading and a trailing slash.
const mount = ("/" + (process.argv[3] || "") + "/").replace(/\/+/g, "/");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".geojson": "application/geo+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};

// A missing path gets the site's own 404.html, as on GitHub Pages. That page
// resolves its links from the public project path (site.json), so it only
// looks right when the server is mounted there.
async function notFound(res) {
  const body = await readFile(resolve(root, "404.html")).catch(() => "Not found");
  res.writeHead(404, { "Content-Type": typeof body === "string" ? MIME[".txt"] : MIME[".html"], "Cache-Control": "no-cache" });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    let pathname = decodeURIComponent(url.pathname);
    if (!pathname.startsWith(mount)) return notFound(res);
    pathname = "/" + pathname.slice(mount.length);
    if (pathname.endsWith("/")) pathname += "index.html";
    const filePath = resolve(root, normalize("." + pathname));
    if (!filePath.startsWith(root)) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    let st = await stat(filePath).catch(() => null);
    if (st && st.isDirectory()) {
      // A directory asked for without its slash: redirect, as GitHub Pages does.
      res.writeHead(301, { Location: url.pathname + "/" + url.search });
      return res.end();
    }
    if (!st) return notFound(res);
    const body = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[extname(filePath).toLowerCase()] || "application/octet-stream",
      "Content-Length": body.length,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  } catch (err) {
    res.writeHead(500);
    res.end("Internal server error");
  }
});

server.listen(port, host, () => {
  console.log(`Atlas of the Curious → http://${host === "0.0.0.0" ? "localhost" : host}:${port}${mount}`);
  console.log("Press Ctrl+C to stop. (Development server only.)");
});
