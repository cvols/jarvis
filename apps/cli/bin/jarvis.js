#!/usr/bin/env node
/**
 * Bin shim: workspace packages export TypeScript sources, so we boot via tsx.
 * Built `dist/main.js` is also runnable the same way when present.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const distMain = join(here, "..", "dist", "main.js");
const srcMain = join(here, "..", "src", "main.ts");
const entry = existsSync(distMain) ? distMain : srcMain;

const require = createRequire(import.meta.url);
let tsxLoader;
try {
  tsxLoader = require.resolve("tsx/esm");
} catch {
  process.stderr.write(
    "error: tsx is required to run jarvis in this workspace\n",
  );
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ["--import", tsxLoader, entry, ...process.argv.slice(2)],
  { stdio: "inherit", env: process.env },
);

process.exit(result.status === null ? 1 : result.status);
