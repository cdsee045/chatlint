#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PLUGIN_ROOT } from "../src/paths.mjs";

const uiSrcDir = path.join(PLUGIN_ROOT, "ui", "src");
const uiDistDir = path.join(PLUGIN_ROOT, "ui", "dist");
const entryJs = path.join(uiSrcDir, "app.js");
const templateHtml = path.join(uiSrcDir, "template.html");
const stylesCss = path.join(uiSrcDir, "styles.css");
const outJs = path.join(uiDistDir, "app.bundle.js");
const outHtml = path.join(uiDistDir, "branch-chat.html");

fs.mkdirSync(uiDistDir, { recursive: true });

// Bundle @modelcontextprotocol/ext-apps + UI client into a single zero-external-dep JS payload
const bunBin = process.platform === "win32" ? "bun.exe" : "bun";
const bunRes = spawnSync(
  bunBin,
  ["build", "ui/src/app.js", "--target=browser", "--minify", "--outfile=ui/dist/app.bundle.js"],
  { cwd: PLUGIN_ROOT, encoding: "utf8", windowsHide: true }
);

if (bunRes.status !== 0) {
  console.error("Failed to bundle UI with bun:", bunRes.stderr || bunRes.stdout);
  process.exit(1);
}

const cssText = fs.readFileSync(stylesCss, "utf8");
const jsText = fs.readFileSync(outJs, "utf8").replace(/<\/script>/gi, "<\\/script>");
const html = fs
  .readFileSync(templateHtml, "utf8")
  .replace("/*__INLINE_CSS__*/", () => cssText)
  .replace("/*__INLINE_JS__*/", () => jsText);

fs.writeFileSync(outHtml, html, "utf8");
fs.rmSync(outJs, { force: true });

const sizeKb = (Buffer.byteLength(html, "utf8") / 1024).toFixed(1);
console.log(`Built self-contained MCP App HTML: ${outHtml} (${sizeKb} KiB)`);
