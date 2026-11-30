#!/usr/bin/env node
import { startStdioMcpServer } from "../src/mcp-server.mjs";

function parseDataDir(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--data-dir=")) {
      return arg.slice("--data-dir=".length);
    }
    if (arg === "--data-dir" && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return process.env.PLUGIN_DATA || process.env.CHATLINT_DATA_DIR || undefined;
}

const dataDir = parseDataDir(process.argv.slice(2));
startStdioMcpServer({ dataDir });
