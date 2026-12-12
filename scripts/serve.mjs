import { createReadStream } from "node:fs";
import { stat, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_BUILD, API_VERSION, RULESET_VERSION, MANIFEST_URL } from "../assets/content-loader/trust.js";
import { CONTENT_VERSION } from "../server/contentVersion.generated.js";
import { renderGamePage, serveStartupMetadata } from "../server/festivalPage.js";

const root = fileURLToPath(new URL(process.env.SERVE_DIST === "1" ? "../dist/" : "../", import.meta.url));
const types = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".json":"application/json; charset=utf-8", ".css":"text/css; charset=utf-8", ".ico":"image/x-icon", ".webmanifest":"application/manifest+json", ".png":"image/png", ".jpg":"image/jpeg", ".svg":"image/svg+xml", ".webp":"image/webp", ".flac":"audio/flac", ".woff":"font/woff", ".txt":"text/plain; charset=utf-8" };
const port = Number(process.env.PORT || 3000);
createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (path === "/startup.json") {
      const result = serveStartupMetadata(new Request(new URL(req.url, "http://localhost"), { method: req.method, headers: req.headers }));
      res.writeHead(result.status, Object.fromEntries(result.headers));
      return res.end(req.method === "HEAD" ? undefined : await result.text());
    }
    if (path === "/api/config" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ environment: "development", onlineEnabled: false, configured: false,
        features: { battles: false, leaderboard: false, purchases: false }, ads: { mode: "OFF" } }));
    }
    if (path === "/api/status" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ ok: true, environment: "development", onlineEnabled: false, configured: false,
        maintenance: false, apiVersion: API_VERSION, appMinVersion: APP_BUILD, rulesetVersion: RULESET_VERSION,
        contentVersion: CONTENT_VERSION, contentManifestUrl: MANIFEST_URL, endpoints: { state: false, commands: false, battles: false, leaderboard: false } }));
    }
    const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
    const relative = file.slice(root.length);
    if (!["index.html", "404.html", "about.html", "privacy.html", "terms.html", "sw.js", "favicon.ico", "content/manifest.json"].includes(relative) && !/^(assets|scr)\//.test(relative)) throw Error();
    if (!file.startsWith(resolve(root) + sep)) throw Error();
    const info = await stat(file);
    if (!info.isFile()) throw Error();
    // Local gameplay fixtures deliberately opt into the local adapter. This
    // marker is never written to index.html or the published build output.
    // The published shell must stay eligible for the service worker's offline cache.
    if (relative === "index.html") {
      let html = renderGamePage(await readFile(file, "utf8"), new URL(req.url, "http://localhost"));
      const dev = process.env.ZVT_LOCAL_DEVELOPMENT === "1" && req.headers["x-zvt-published-assets"] !== "1";
      if (dev) html = html.replace(/<html\b/, '<html data-zvt-development="true"');
      res.writeHead(200, { "Content-Type": types[".html"], "Cache-Control": dev ? "no-store" : "no-cache", "Content-Length": Buffer.byteLength(html) });
      return res.end(req.method === "HEAD" ? undefined : html);
    }
    const headers = { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache",
      "Content-Length": info.size, "Accept-Ranges": "bytes", ETag: `"${info.size}-${Math.floor(info.mtimeMs)}"` };
    let start = 0, end = info.size - 1, status = 200;
    if (req.headers.range && (!req.headers["if-range"] || req.headers["if-range"] === headers.ETag)) {
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if (!range || Number(range[1]) >= info.size || (range[2] && Number(range[2]) < Number(range[1]))) {
        res.writeHead(416, { "Content-Range": `bytes */${info.size}` }); return res.end();
      }
      start = Number(range[1]); end = range[2] ? Math.min(Number(range[2]), end) : end; status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`; headers["Content-Length"] = end - start + 1;
    }
    res.writeHead(status, headers);
    if (req.method === "HEAD") return res.end();
    createReadStream(file, info.size ? { start, end } : {}).on("error", () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }
}).listen(port, process.env.HOST || "127.0.0.1", () => console.log("Game listening on port", port));
