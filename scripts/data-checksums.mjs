#!/usr/bin/env node
/*
 * Data snapshot manifest: SHA-256 checksums for every shipped file in
 * data/, recorded in docs/data-checksums.json.
 *
 *   node scripts/data-checksums.mjs           regenerate the manifest
 *   node scripts/data-checksums.mjs --verify  check data/ against it
 *
 * Regenerate after every data update (and before tagging a release)
 * so a restore can be verified byte for byte. See README
 * "Backup and restore".
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { dataChecksums } from "./update-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "docs", "data-checksums.json");

if (process.argv.includes("--verify")) {
  const recorded = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const current = dataChecksums();
  const byFile = new Map(current.map((e) => [e.file, e]));
  let failures = 0;
  for (const entry of recorded.files) {
    const now = byFile.get(entry.file);
    if (!now) { console.log(`MISSING ${entry.file}`); failures += 1; }
    else if (now.sha256 !== entry.sha256) { console.log(`CHANGED ${entry.file}`); failures += 1; }
    byFile.delete(entry.file);
  }
  for (const extra of byFile.keys()) { console.log(`UNRECORDED ${extra}`); failures += 1; }
  console.log(failures
    ? `\nFAIL: ${failures} difference(s) from docs/data-checksums.json`
    : `\nOK: ${recorded.files.length} data files match docs/data-checksums.json`);
  process.exit(failures ? 1 : 0);
} else {
  const manifest = {
    generated: new Date().toISOString().slice(0, 10),
    note: "SHA-256 of every shipped data/ file. Regenerate with scripts/data-checksums.mjs after data updates; verify with --verify.",
    files: dataChecksums(),
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote docs/data-checksums.json (${manifest.files.length} files)`);
}
