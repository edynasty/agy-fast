import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface VersionPinConfig {
  pinnedAgyVersion: string;
  matchMode: "exact" | "none";
  silentWhenDormant: boolean;
}

export interface VersionPinEvaluation {
  active: boolean;
  pinnedVersion: string | null;
  detectedVersion: string | null;
  silentWhenDormant: boolean;
  reason: string;
}

const SEMVER_RE = /\b(\d+\.\d+\.\d+(?:[-+][^\s]+)?)\b/;

export function parseAgyVersionOutput(raw: string): string | null {
  const match = SEMVER_RE.exec(String(raw || "").trim());
  return match ? match[1]! : null;
}

export function readVersionPinConfig(pluginRoot: string): VersionPinConfig | null {
  const pinPath = path.join(pluginRoot, "agy-version-pin.json");
  try {
    const raw = fs.readFileSync(pinPath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const rawMode = parsed.matchMode;
    const pinned =
      typeof parsed.pinnedAgyVersion === "string"
        ? parsed.pinnedAgyVersion.trim()
        : "";
    if (rawMode === "none") {
      return {
        pinnedAgyVersion: pinned || "*",
        matchMode: "none",
        silentWhenDormant: parsed.silentWhenDormant !== false,
      };
    }
    if (rawMode !== undefined && rawMode !== "exact") {
      return null;
    }
    if (!pinned) return null;
    return {
      pinnedAgyVersion: pinned,
      matchMode: "exact",
      silentWhenDormant: parsed.silentWhenDormant !== false,
    };
  } catch {
    return null;
  }
}

function candidateAgyBinaries(env: NodeJS.ProcessEnv): string[] {
  const list: string[] = [];
  if (typeof env.AGY_FAST_AGY_BIN === "string" && env.AGY_FAST_AGY_BIN.trim()) {
    list.push(env.AGY_FAST_AGY_BIN.trim());
  }
  list.push("agy");
  const home = env.HOME || os.homedir();
  if (home) {
    list.push(path.join(home, ".local", "bin", "agy"));
    list.push(path.join(home, ".gemini", "bin", "agy"));
  }
  list.push("/opt/homebrew/bin/agy", "/usr/local/bin/agy");
  return [...new Set(list)];
}

export function detectAgyVersionSync(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (
    typeof env.AGY_FAST_TEST_AGY_VERSION === "string" &&
    env.AGY_FAST_TEST_AGY_VERSION.trim()
  ) {
    return parseAgyVersionOutput(env.AGY_FAST_TEST_AGY_VERSION);
  }

  for (const bin of candidateAgyBinaries(env)) {
    try {
      const out = execFileSync(bin, ["--version"], {
        encoding: "utf8",
        timeout: 2000,
        env,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const parsed = parseAgyVersionOutput(out);
      if (parsed) return parsed;
    } catch {
      // Try next candidate path
    }
  }
  return null;
}

export function evaluateVersionPin(
  pluginRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): VersionPinEvaluation {
  const cfg = readVersionPinConfig(pluginRoot);
  if (!cfg) {
    return {
      active: false,
      pinnedVersion: null,
      detectedVersion: null,
      silentWhenDormant: true,
      reason: "missing_or_invalid_pin_config",
    };
  }

  if (cfg.matchMode === "none") {
    return {
      active: true,
      pinnedVersion: cfg.pinnedAgyVersion,
      detectedVersion: null,
      silentWhenDormant: cfg.silentWhenDormant,
      reason: "unpinned",
    };
  }

  const detected = detectAgyVersionSync(env);
  if (!detected) {
    return {
      active: false,
      pinnedVersion: cfg.pinnedAgyVersion,
      detectedVersion: null,
      silentWhenDormant: cfg.silentWhenDormant,
      reason: "agy_version_undetected",
    };
  }

  if (detected !== cfg.pinnedAgyVersion) {
    return {
      active: false,
      pinnedVersion: cfg.pinnedAgyVersion,
      detectedVersion: detected,
      silentWhenDormant: cfg.silentWhenDormant,
      reason: "version_mismatch",
    };
  }

  return {
    active: true,
    pinnedVersion: cfg.pinnedAgyVersion,
    detectedVersion: detected,
    silentWhenDormant: cfg.silentWhenDormant,
    reason: "matched",
  };
}
