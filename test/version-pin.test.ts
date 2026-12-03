import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { createAgyFastServer } from "../src/mcp-server-core.js";
import {
  evaluateVersionPin,
  parseAgyVersionOutput,
} from "../src/utils/version-pin.js";

function withTempPinDir(pinJson: string | null): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-fast-pin-test-"));
  if (pinJson !== null) {
    fs.writeFileSync(path.join(dir, "agy-version-pin.json"), pinJson, "utf8");
  }
  return dir;
}

test("parseAgyVersionOutput extracts semver cleanly", () => {
  assert.equal(parseAgyVersionOutput("1.5.22\n"), "1.5.22");
  assert.equal(parseAgyVersionOutput("agy 1.5.23-beta.1"), "1.5.23-beta.1");
  assert.equal(parseAgyVersionOutput("unknown"), null);
});

test("evaluateVersionPin activates only on exact match and fails closed otherwise", () => {
  const dir = withTempPinDir(
    JSON.stringify({
      pinnedAgyVersion: "1.5.22",
      matchMode: "exact",
      silentWhenDormant: true,
    }),
  );
  try {
    const matched = evaluateVersionPin(dir, { AGY_FAST_TEST_AGY_VERSION: "1.5.22" });
    assert.equal(matched.active, true);
    assert.equal(matched.reason, "matched");

    const upgraded = evaluateVersionPin(dir, { AGY_FAST_TEST_AGY_VERSION: "1.5.23" });
    assert.equal(upgraded.active, false);
    assert.equal(upgraded.reason, "version_mismatch");
    assert.equal(upgraded.detectedVersion, "1.5.23");
    assert.equal(upgraded.pinnedVersion, "1.5.22");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const missingDir = withTempPinDir(null);
  try {
    const res = evaluateVersionPin(missingDir, { AGY_FAST_TEST_AGY_VERSION: "1.5.22" });
    assert.equal(res.active, false);
    assert.equal(res.reason, "missing_or_invalid_pin_config");
  } finally {
    fs.rmSync(missingDir, { recursive: true, force: true });
  }
});

test("createAgyFastServer in dormant mode completes initialize and exposes 0 tools", async () => {
  const server = createAgyFastServer({ dormant: true });
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: string[] = [];
  output.on("data", (chunk: Buffer) => {
    lines.push(chunk.toString("utf8"));
  });

  const done = new Promise<void>((resolve) => {
    server.listen(input, output, resolve);
  });

  input.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0" },
      },
    })}\n`,
  );
  input.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    })}\n`,
  );
  input.end();
  await done;

  const responses = lines
    .join("")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { id: number; result?: { tools?: unknown[] } });

  assert.equal(responses.length, 2);
  assert.equal(responses[0]!.id, 1);
  assert.equal(responses[1]!.id, 2);
  assert.deepEqual(responses[1]!.result?.tools, []);
});
