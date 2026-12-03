#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pinPath = path.join(rootDir, "agy-version-pin.json");

function detectAgy() {
  for (const bin of [
    "agy",
    path.join(process.env.HOME || "", ".local", "bin", "agy"),
    "/opt/homebrew/bin/agy",
  ]) {
    try {
      const out = execFileSync(bin, ["--version"], {
        encoding: "utf8",
        timeout: 2000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const m = /\b(\d+\.\d+\.\d+(?:[-+][^\s]+)?)\b/.exec(out.trim());
      if (m) return m[1];
    } catch {}
  }
  return null;
}

const cmd = process.argv[2] || "status";
const arg = process.argv[3];

if (cmd === "status") {
  const cfg = JSON.parse(fs.readFileSync(pinPath, "utf8"));
  const detected = detectAgy();
  const active = Boolean(detected && detected === cfg.pinnedAgyVersion);
  console.log(
    JSON.stringify(
      {
        pinnedAgyVersion: cfg.pinnedAgyVersion,
        detectedAgyVersion: detected,
        status: active ? "ACTIVE" : "DORMANT",
      },
      null,
      2,
    ),
  );
} else if (cmd === "set" && arg) {
  const next = arg === "current" ? detectAgy() : arg.trim();
  if (!next || !/^\d+\.\d+\.\d+(?:[-+][^\s]+)?$/.test(next)) {
    console.error(`Invalid version: ${String(next)}`);
    process.exit(1);
  }
  const cfg = fs.existsSync(pinPath)
    ? JSON.parse(fs.readFileSync(pinPath, "utf8"))
    : { matchMode: "exact", silentWhenDormant: true };
  cfg.pinnedAgyVersion = next;
  fs.writeFileSync(pinPath, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
  console.log(`Updated agy-version-pin.json -> pinnedAgyVersion=${next}`);
} else {
  console.log("Usage:\n  node scripts/pin-agy.mjs status\n  node scripts/pin-agy.mjs set <version|current>");
  process.exit(1);
}
