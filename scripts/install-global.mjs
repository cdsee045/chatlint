#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLUGIN_ROOT } from "../src/paths.mjs";

const TARGET_DIR = path.join(os.homedir(), ".gemini", "config", "plugins", "chatlint");

const COPY_ITEMS = [
  "plugin.json",
  "hooks.json",
  "mcp_config.json",
  "package.json",
  "README.md",
  "LICENSE",
  "rules",
  "skills",
  "config",
  "src",
  "scripts",
  "ui/dist",
];

function main() {
  const uninstall = process.argv.includes("--uninstall");

  if (uninstall) {
    if (fs.existsSync(TARGET_DIR)) {
      fs.rmSync(TARGET_DIR, { recursive: true, force: true });
      console.log(`Removed global plugin: ${TARGET_DIR}`);
    } else {
      console.log(`Global plugin not found at: ${TARGET_DIR}`);
    }
    return;
  }

  fs.mkdirSync(TARGET_DIR, { recursive: true });
  for (const item of COPY_ITEMS) {
    const src = path.join(PLUGIN_ROOT, item);
    const dst = path.join(TARGET_DIR, item);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.rmSync(dst, { recursive: true, force: true });
    fs.cpSync(src, dst, { recursive: true });
  }

  console.log(`Installed chatlint globally to: ${TARGET_DIR}`);
  console.log("It will be auto-discovered by Antigravity in all future conversations.");
}

main();
