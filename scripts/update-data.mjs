#!/usr/bin/env node
/*
 * Local/manual runner for the weekly open-data pipeline.
 *
 * This mirrors docs/workflows/data-update.yml step for step so the
 * update works even before the workflow files are moved into
 * .github/workflows/ (see README "Weekly automatic data updates").
 *
 * Usage:
 *   node scripts/update-data.mjs --dry-run       list steps, check
 *                                                tools/files, no writes
 *   node scripts/update-data.mjs --diff-summary  summarise data/ files
 *                                                and checksums only
 *   node scripts/update-data.mjs                 run the full pipeline
 *                                                (network-heavy; writes
 *                                                into data/ like CI does)
 *
 * The full run never commits, pushes or opens a PR: review the diff,
 * bump every ?v= cache version, then commit on a branch yourself.
 */

import { execFileSync, spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));

// Same order and copies as the workflow. Most producers write to an
// out/ directory outside the shipped site; copies land in data/
// immediately, before the next producer overwrites out/manifest.json.
export const PIPELINE = [
  { name: "1/8 transit (TD GTFS + MTR/Light Rail CSVs)",
    commands: [["node", ["scripts/build-transit.mjs", "--force"]]],
    copies: [["out/transit.json", "data/transit.json"],
             ["out/manifest.json", "data/transit-manifest.json"]] },
  { name: "2/8 places (Housing Authority, HKHS, OSM)",
    commands: [["python3", ["scripts/build-places.py", "--refresh"]]],
    copies: [["../out/places-residential.json", "data/places-residential.json"],
             ["../out/places-poi.json", "data/places-poi.json"],
             ["../out/places-buildings.json", "data/places-buildings.json"],
             ["../out/manifest.json", "data/places-manifest.json"]] },
  { name: "3/8 official registers (EDB schools, hospitals, LCSD)",
    commands: [["python3", ["scripts/build-official-places.py"]]],
    copies: [["../out/official-places.json", "data/official-places.json"],
             ["../out/manifest.json", "data/official-manifest.json"]] },
  { name: "4/8 road graph (OSM classification/access)",
    commands: [["python3", ["scripts/build-roads.py", "--out-dir", "../out"]]],
    copies: [["../out/hk-roads.json", "data/hk-roads.json"],
             ["../out/manifest.json", "data/roads-manifest.json"]] },
  { name: "5/8 rail geometry (OSM route relations)",
    commands: [["python3", ["scripts/build-rail-geometry.py"]]], copies: [] },
  { name: "6/8 merge open-data manifest",
    commands: [["node", ["scripts/build-open-data.mjs"]]], copies: [] },
  { name: "7/8 split large data files into shipped parts",
    commands: [["python3", ["scripts/split-data.py"]]], copies: [] },
  { name: "8/8 compact encoding (quantised integer deltas)",
    commands: [["python3", ["scripts/compact-data.py"]]], copies: [] },
];

function toolVersion(tool, versionArgs) {
  try {
    return execFileSync(tool, versionArgs, { encoding: "utf8" }).trim().split("\n")[0];
  } catch {
    return null;
  }
}

function dryRun() {
  console.log("Dry run: no writes, no network.\n");
  const node = toolVersion("node", ["--version"]);
  const python = toolVersion("python3", ["--version"]);
  console.log(`node:    ${node || "MISSING"}`);
  console.log(`python3: ${python || "MISSING"}`);
  let missing = 0;
  for (const step of PIPELINE) {
    console.log(`\nPipeline ${step.name}`);
    for (const [tool, argv] of step.commands) {
      const script = argv.find((a) => a.startsWith("scripts/"));
      const exists = script ? fs.existsSync(path.join(root, script)) : true;
      if (!exists) missing += 1;
      console.log(`  ${tool} ${argv.join(" ")}${exists ? "" : "  <-- MISSING SCRIPT"}`);
    }
    for (const [from, to] of step.copies) console.log(`  cp ${from} ${to}`);
  }
  console.log("\nThen: node tests/validate-geometry.mjs && node tests/validate-layout.mjs");
  console.log("Then: review git diff data/, bump every ?v=, commit on a branch.");
  if (!node || !python || missing) {
    console.log(`\nFAIL: ${missing} missing script(s)${!node || !python ? ", missing tool(s)" : ""}`);
    process.exit(1);
  }
  console.log("\nOK: all pipeline scripts present.");
}

export function dataChecksums(dataDir = path.join(root, "data")) {
  const entries = [];
  for (const name of fs.readdirSync(dataDir).sort()) {
    const file = path.join(dataDir, name);
    if (!fs.statSync(file).isFile()) continue;
    const bytes = fs.readFileSync(file);
    entries.push({
      file: `data/${name}`,
      bytes: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    });
  }
  return entries;
}

function diffSummary() {
  const entries = dataChecksums();
  let total = 0;
  for (const e of entries) {
    total += e.bytes;
    console.log(`${e.sha256.slice(0, 12)}  ${String(e.bytes).padStart(9)}  ${e.file}`);
  }
  console.log(`\n${entries.length} data files, ${(total / 1048576).toFixed(2)} MiB total.`);
  console.log("Compare with docs/data-checksums.json (scripts/data-checksums.mjs --verify).");
}

function runPipeline() {
  for (const step of PIPELINE) {
    console.log(`\n=== Pipeline ${step.name} ===`);
    for (const [tool, argv] of step.commands) {
      const result = spawnSync(tool, argv, { cwd: root, stdio: "inherit" });
      if (result.status !== 0) {
        console.error(`FAILED: ${tool} ${argv.join(" ")} (exit ${result.status})`);
        process.exit(result.status || 1);
      }
    }
    for (const [from, to] of step.copies) {
      fs.copyFileSync(path.resolve(root, from), path.resolve(root, to));
      console.log(`cp ${from} ${to}`);
    }
  }
  console.log("\nPipeline done. Validate, review the diff, bump ?v=, commit on a branch.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (args.has("--dry-run")) dryRun();
  else if (args.has("--diff-summary")) diffSummary();
  else if (args.has("--help") || args.has("-h")) {
    console.log("Usage: node scripts/update-data.mjs [--dry-run|--diff-summary]");
  } else runPipeline();
}
