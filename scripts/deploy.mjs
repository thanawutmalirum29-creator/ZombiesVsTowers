import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../wrangler.pages.jsonc", import.meta.url), "utf8"));
const project = config.name;
const configPath = fileURLToPath(new URL("../wrangler.pages.jsonc", import.meta.url));
const output = fileURLToPath(new URL("../dist/", import.meta.url));
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!account || !token) {
  throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Cloudflare Pages Edit) to publish.");
}
const endpoint = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account) + "/pages/projects";
const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
const check = () => fetch(endpoint + "/" + project, { headers });
const current = await check();
if (current.status === 404) {
  const create = await fetch(endpoint, {
    method: "POST", headers, body: JSON.stringify({ name: project, production_branch: "main" }),
  });
  if (!create.ok && !(await check()).ok) throw Error("Creating the Pages project failed (HTTP " + create.status + ")");
} else if (!current.ok) {
  throw Error("Reading the Pages project failed (HTTP " + current.status + ")");
}
// Pages maps the configured production branch to its stable pages.dev alias.
const info = current.ok ? await current.json() : await (await check()).json();
if (!info.success || info.result.production_branch !== "main") {
  throw Error("The target Pages project's production branch must be main.");
}
const wrangler = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
execFileSync(process.execPath, [wrangler, "pages", "deploy", output, "--config", configPath, "--project-name", project, "--branch", "main"], { stdio:"inherit" });
