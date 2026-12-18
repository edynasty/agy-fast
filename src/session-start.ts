import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { truncateWithByteNotice } from "./utils/output-filter.js";
import {
  formatSessionStartCompatNotice,
  readSavedEditsFormat,
  resolveHostCompat,
} from "./utils/host-compat.js";
import {
  buildWorkspaceSnapshot,
  detectOversizedWorkspaceRuleFiles,
  formatRuleLimitNotice,
} from "./utils/snapshot.js";
import {
  isSubagentSession,
  resolveSessionWorkspaceDir,
  type SessionIdentityPayload,
} from "./utils/session-workspace.js";
import { syncWorkspaceSwarmRules } from "./utils/swarm-rules.js";
import { evaluateVersionPin } from "./utils/version-pin.js";

interface SessionStartPayload extends SessionIdentityPayload {
  cwd?: string;
  workspacePaths?: string[];
  workspace_paths?: string[];
  workspaceRoots?: string[];
  workspace_roots?: string[];
  transcriptPath?: string;
  transcript_path?: string;
  artifactDirectoryPath?: string;
  artifact_directory_path?: string;
  modelName?: string;
  model_name?: string;
  hookEventName?: string;
  hook_event_name?: string;
}

const MAX_STDIN_BYTES = 256 * 1024;
const MAX_SNAPSHOT_BYTES = 1500;

async function readStdin(timeoutMs = 1500): Promise<string> {
  return new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const endsWithCloseBrace = (buf: Buffer): boolean => {
      for (let i = buf.length - 1; i >= 0; i--) {
        const b = buf[i]!;
        if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) continue;
        return b === 0x7d;
      }
      return false;
    };

    const hasCompleteJsonObject = (): boolean => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text.startsWith("{") || !text.endsWith("}")) return false;
      try {
        const parsed = JSON.parse(text) as unknown;
        return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
      } catch {
        return false;
      }
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      const remaining = MAX_STDIN_BYTES - totalBytes;
      if (remaining <= 0) {
        finish();
        return;
      }
      if (buf.length > remaining) {
        chunks.push(buf.subarray(0, remaining));
        totalBytes += remaining;
        finish();
      } else {
        chunks.push(buf);
        totalBytes += buf.length;
        // Return immediately once a complete JSON object arrives instead of waiting
        // the full readStdin timeout when a host keeps stdin open without EOF.
        if (endsWithCloseBrace(buf) && hasCompleteJsonObject()) {
          finish();
        }
      }
    };

    const onEnd = () => finish();
    const onError = () => finish();
    const ignoreLateError = () => {};

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("close", onEnd);
      process.stdin.off("error", onError);
      // Keep a no-op error listener so late pipe resets never crash fail-open exit
      process.stdin.on("error", ignoreLateError);
      // Release stdin handle so a parent that omits EOF never hangs the hook process
      process.stdin.pause();
      if (typeof (process.stdin as { unref?: () => void }).unref === "function") {
        (process.stdin as { unref: () => void }).unref();
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    };

    const timer = setTimeout(finish, timeoutMs);
    timer.unref();

    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.on("close", onEnd);
    process.stdin.on("error", onError);
  });
}

function writeAndExit(payload: string): void {
  // Explicitly exit after stdout flushes so any abandoned libuv fs.readdir/fs.readFile
  // threadpool call after scanTimeoutMs cannot keep the SessionStart subprocess alive.
  let exited = false;
  const done = () => {
    if (exited) return;
    exited = true;
    process.exit(0);
  };
  const failsafe = setTimeout(done, 150);
  failsafe.unref();
  process.stdout.on("error", done);
  try {
    process.stdout.write(payload, done);
  } catch {
    done();
  }
}

async function main(): Promise<void> {
  try {
    const raw = (await readStdin()).trim();
    if (!raw) {
      writeAndExit("{}\n");
      return;
    }

    let payload: SessionStartPayload;
    try {
      payload = JSON.parse(raw) as SessionStartPayload;
    } catch {
      writeAndExit("{}\n");
      return;
    }

    const pluginDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
    );

    // Fail-closed version gate: stay completely silent when agy version != pinned version.
    const pin = evaluateVersionPin(pluginDir, process.env);
    if (!pin.active) {
      writeAndExit("{}\n");
      return;
    }

    const workspaceDir = await resolveSessionWorkspaceDir(
      payload,
      pluginDir,
      process.env,
    );

    const [snapshot, oversizedRuleFiles, routingRules, localRules] = await Promise.all([
      workspaceDir
        ? buildWorkspaceSnapshot(workspaceDir, {
            maxChars: MAX_SNAPSHOT_BYTES,
            maxBytes: MAX_SNAPSHOT_BYTES,
            gitTimeoutMs: 800,
          })
        : Promise.resolve(""),
      workspaceDir
        ? detectOversizedWorkspaceRuleFiles(workspaceDir).catch(() => [])
        : Promise.resolve([]),
      fs.readFile(path.join(pluginDir, "assets", "routing-rules.md"), "utf8").catch(() => ""),
      fs.readFile(path.join(pluginDir, "assets", "routing-rules.local.md"), "utf8").catch(() => ""),
    ]);

    if (!snapshot && !routingRules.trim()) {
      writeAndExit("{}\n");
      return;
    }

    if (!isSubagentSession(payload)) {
      await syncWorkspaceSwarmRules({
        workspaceDir,
        pluginDir,
        env: process.env,
      }).catch(() => {});
    }

    const ruleLimitNotice = formatRuleLimitNotice(oversizedRuleFiles);

    // Upstream auto-updater is intentionally disabled in this fork.
    const updateNotice: string | null = null;

    let compatNotice: string | null = null;
    try {
      const configEditsFormat = await readSavedEditsFormat(process.env);
      const hostCompat = resolveHostCompat({
        transcriptPath:
          typeof payload.transcriptPath === "string"
            ? payload.transcriptPath
            : typeof payload.transcript_path === "string"
              ? payload.transcript_path
              : undefined,
        artifactDirectoryPath:
          typeof payload.artifactDirectoryPath === "string"
            ? payload.artifactDirectoryPath
            : typeof payload.artifact_directory_path === "string"
              ? payload.artifact_directory_path
              : undefined,
        modelName:
          typeof payload.modelName === "string"
            ? payload.modelName
            : typeof payload.model_name === "string"
              ? payload.model_name
              : undefined,
        env: process.env,
        configEditsFormat,
      });
      compatNotice = formatSessionStartCompatNotice(hostCompat);
    } catch {
      // Never block SessionStart on host-compat inspection
    }

    const trailingNotices = [ruleLimitNotice, compatNotice, updateNotice].filter(
      (n): n is string => Boolean(n),
    );
    let snapshotText = snapshot || "";
    if (snapshotText && trailingNotices.length > 0) {
      const suffix = trailingNotices.join("\n");
      const combined = `${snapshotText}\n${suffix}`;
      if (Buffer.byteLength(combined, "utf8") <= MAX_SNAPSHOT_BYTES) {
        snapshotText = combined;
      } else {
        const noticeBytes = Buffer.byteLength(suffix, "utf8") + 1;
        const snapshotBudget = MAX_SNAPSHOT_BYTES - noticeBytes;
        snapshotText =
          snapshotBudget >= 64
            ? `${truncateWithByteNotice(snapshotText, snapshotBudget)}\n${suffix}`
            : truncateWithByteNotice(combined, MAX_SNAPSHOT_BYTES);
      }
    }

    // Place static routing rules before per-session workspace snapshot for prefix cache stability.
    const ruleSections = [routingRules.trim(), localRules.trim()].filter(Boolean);
    const sections = [...ruleSections, snapshotText.trim()].filter(Boolean);
    if (sections.length === 0) {
      writeAndExit("{}\n");
      return;
    }
    const messageText = sections.join("\n\n");

    const response = {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: messageText,
          },
        },
      ],
    };
    writeAndExit(`${JSON.stringify(response)}\n`);
  } catch {
    // Always fail open so session startup is never blocked
    writeAndExit("{}\n");
  }
}

void main();
