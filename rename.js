#!/usr/bin/env node
"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

// ============================================================================
// CONFIG — edit these values to customize behavior. No need to touch
// anything below this block for basic changes.
// ============================================================================
const CONFIG = {
  // Folder containing exported photos/videos to rename.
  sourceDir: path.join(require("os").homedir(), "Desktop", "fotos"),

  // Output filename format, using exiftool's strftime-style tokens.
  // %Y=year %m=month %d=day %H=hour(24h) %M=minute %S=second
  // Example: "%Y-%m-%d_%H-%M-%S" -> 2026-07-26_14-52-07
  dateFormat: "%Y-%m-%d (%H.%M.%S)",

  // If two files resolve to the same name, append this before the counter.
  // e.g. 2026-07-26_14-52-07_1.heic, 2026-07-26_14-52-07_2.heic
  collisionSeparator: "_",

  // Metadata tags to try, in priority order. First non-empty match wins.
  // DateTimeOriginal = photo EXIF capture time (most reliable for photos)
  // CreationDate     = video local capture time incl. timezone (most reliable for video)
  // CreateDate       = fallback; QuickTimeUTC api below converts it to local time
  // FileModifyDate   = last-resort filesystem timestamp (least reliable)
  dateTagPriority: ["DateTimeOriginal", "CreationDate", "CreateDate", "FileModifyDate"],

  // File extensions to process (lowercase, without the dot).
  extensions: ["heic", "jpg", "jpeg", "png", "tiff", "tif", "gif", "mov", "mp4", "m4v"],
};
// ============================================================================

function readMetadata(sourceDir, files) {
  if (files.length === 0) return [];
  const args = [
    "-j",
    "-d",
    CONFIG.dateFormat,
    "-api",
    "QuickTimeUTC=1", // converts UTC-only video dates to local system time as a fallback
    ...CONFIG.dateTagPriority.map((tag) => `-${tag}`),
    ...files,
  ];
  const output = execFileSync("exiftool", args, { cwd: sourceDir, maxBuffer: 1024 * 1024 * 64 });
  return JSON.parse(output.toString("utf8"));
}

function pickDate(entry) {
  for (const tag of CONFIG.dateTagPriority) {
    const value = entry[tag];
    if (value) return { value, tag };
  }
  return null;
}

function buildRenamePlan(entries) {
  const usedNames = new Map(); // baseName -> count
  const plan = [];

  for (const entry of entries) {
    const sourceFile = entry.SourceFile;
    const ext = path.extname(sourceFile);
    const picked = pickDate(entry);

    if (!picked) {
      plan.push({ sourceFile, newName: null, tag: null, warning: "No date metadata found" });
      continue;
    }

    let baseName = `${path.basename(sourceFile, ext)}__${picked.value}`;
    const count = usedNames.get(baseName) || 0;
    usedNames.set(baseName, count + 1);
    if (count > 0) baseName = `${baseName}${CONFIG.collisionSeparator}${count}`;

    const newName = `${baseName}${ext}`;
    const warning = picked.tag === "FileModifyDate" ? "Using filesystem date (least reliable)" : null;
    plan.push({ sourceFile, newName, tag: picked.tag, warning });
  }

  return plan;
}

function main() {
  const apply = process.argv.includes("--apply");
  const sourceDir = CONFIG.sourceDir;

  if (!fs.existsSync(sourceDir)) {
    console.error(`Source folder does not exist: ${sourceDir}`);
    process.exit(1);
  }

  const files = fs
    .readdirSync(sourceDir)
    .filter((f) => CONFIG.extensions.includes(path.extname(f).slice(1).toLowerCase()));

  if (files.length === 0) {
    console.log(`No matching files found in ${sourceDir}`);
    return;
  }

  const entries = readMetadata(sourceDir, files);
  const plan = buildRenamePlan(entries);

  console.log(`\n${apply ? "Applying" : "Dry run (pass --apply to actually rename)"}:\n`);

  const logEntries = [];
  for (const item of plan) {
    const oldName = path.basename(item.sourceFile);
    if (!item.newName) {
      console.log(`  SKIP  ${oldName}  (${item.warning})`);
      continue;
    }

    const flag = item.warning ? `  [${item.warning}]` : "";
    console.log(`  ${oldName}  ->  ${item.newName}  (via ${item.tag})${flag}`);

    if (apply && oldName !== item.newName) {
      const oldPath = path.join(sourceDir, oldName);
      const newPath = path.join(sourceDir, item.newName);
      fs.renameSync(oldPath, newPath);
      logEntries.push({ oldName, newName: item.newName, tag: item.tag, timestamp: new Date().toISOString() });
    }
  }

  if (apply && logEntries.length > 0) {
    const logPath = path.join(sourceDir, `.rename-log-${Date.now()}.json`);
    fs.writeFileSync(logPath, JSON.stringify(logEntries, null, 2));
    console.log(`\nRenamed ${logEntries.length} file(s). Undo log written to ${logPath}`);
  }
}

main();
