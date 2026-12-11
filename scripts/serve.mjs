import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(process.env.SERVE_DIST === "1" ? "../dist/" : "../", import.meta.url));
const types = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".json":"application/json; charset=utf-8", ".css":"text/css; charset=utf-8", ".png":"image/png", ".svg":"image/svg+xml", ".webp":"image/webp", ".flac":"audio/flac", ".woff":"font/woff", ".txt":"text/plain; charset=utf-8" };
const port = Number(process.env.PORT || 3000);
createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (path === "/api/config" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ environment: "development", onlineEnabled: false, configured: false,
        features: { battles: false, leaderboard: false, purchases: false }, ads: { mode: "OFF" } }));
    }
    const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
    const relative = file.slice(root.length);
    if (!["index.html", "404.html", "backup-tools.html", "privacy.html", "terms.html"].includes(relative) && !/^(assets|scr)\//.test(relative)) throw Error();
    if (!file.startsWith(resolve(root) + sep) || !(await stat(file)).isFile()) throw Error();
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control":"no-cache" });
    if (req.method === "HEAD") return res.end();
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }
}).listen(port, process.env.HOST || "127.0.0.1", () => console.log("Game listening on port", port));
