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

test("minimal schema compat keeps all 5 eager tools <= 950B for ACP 20k-token budget headroom", async () => {
  const mcpCfg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "mcp_config.json"), "utf8"),
  ) as { mcpServers: { fast: { args: string[] } } };
  assert.ok(
    mcpCfg.mcpServers.fast.args.includes("--schema-compat=minimal"),
    "mcp_config.json must pass --schema-compat=minimal",
  );

  const server = createAgyFastServer({ schemaCompat: "minimal" });
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on("data", (chunk: Buffer) => chunks.push(chunk.toString("utf8")));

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
        clientInfo: { name: "antigravity-cli", version: "1.5.22" },
      },
    })}\n`,
  );
  input.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`,
  );
  input.end();
  await done;

  const responses = chunks
    .join("")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { id: number; result?: { tools?: Array<{ name: string; description: string; inputSchema: unknown }> } });
  const tools = responses.find((r) => r.id === 2)?.result?.tools ?? [];
  assert.equal(tools.length, 5);
  for (const t of tools) {
    const cachedShape = { name: t.name, description: t.description, parameters: t.inputSchema };
    const bytes = Buffer.byteLength(JSON.stringify(cachedShape), "utf8");
    assert.ok(
      bytes <= 950,
      `tool ${t.name} minimal cached schema is ${bytes}B, exceeding 950B safety cap`,
    );
  }
});

test("evaluateVersionPin in unpinned (matchMode: none) activates without spawning agy", () => {
  const dir = withTempPinDir(
    JSON.stringify({
      pinnedAgyVersion: "*",
      matchMode: "none",
      silentWhenDormant: true,
    }),
  );
  try {
    const res = evaluateVersionPin(dir, {
      PATH: "",
      AGY_FAST_AGY_BIN: "/nonexistent/agy",
    });
    assert.equal(res.active, true);
    assert.equal(res.reason, "unpinned");
    assert.equal(res.pinnedVersion, "*");
    assert.equal(res.detectedVersion, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluateVersionPin fails closed on unknown matchMode", () => {
  const dir = withTempPinDir(
    JSON.stringify({
      pinnedAgyVersion: "1.5.30",
      matchMode: "prefix",
      silentWhenDormant: true,
    }),
  );
  try {
    const res = evaluateVersionPin(dir, { AGY_FAST_TEST_AGY_VERSION: "1.5.30" });
    assert.equal(res.active, false);
    assert.equal(res.reason, "missing_or_invalid_pin_config");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluateVersionPin keeps repo unpinned config active regardless of agy version", () => {
  const res = evaluateVersionPin(process.cwd(), { AGY_FAST_TEST_AGY_VERSION: "9.9.9" });
  assert.equal(res.active, true);
  assert.equal(res.reason, "unpinned");
});

test("read-only tools advertise MCP readOnlyHint/destructiveHint annotations within schema byte caps", async () => {
  const queryTools = async (
    schemaCompat: "standard" | "minimal",
    clientName: string,
  ) => {
    const server = createAgyFastServer({ schemaCompat });
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (chunk: Buffer) => chunks.push(chunk.toString("utf8")));
    const done = new Promise<void>((resolve) => {
      server.listen(input, output, resolve);
    });
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: clientName, version: "1.6.0" },
        },
      })}\n`,
    );
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`,
    );
    input.end();
    await done;
    const responses = chunks
      .join("")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(
        (l) =>
          JSON.parse(l) as {
            id: number;
            result?: {
              tools?: Array<{
                name: string;
                description: string;
                inputSchema: unknown;
                annotations?: {
                  readOnlyHint?: boolean;
                  destructiveHint?: boolean;
                };
              }>;
            };
          },
      );
    return responses.find((r) => r.id === 2)?.result?.tools ?? [];
  };

  const readOnlyTools = new Set(["batch_search", "quick_outline", "read_slices"]);
  const mutatingTools = new Set(["apply_edits", "run_checks"]);

  for (const [mode, clientName, maxBytes] of [
    ["standard", "claude-code", 1280],
    ["minimal", "antigravity-cli", 950],
  ] as const) {
    const tools = await queryTools(mode, clientName);
    assert.equal(tools.length, 5);
    for (const tool of tools) {
      if (readOnlyTools.has(tool.name)) {
        assert.deepEqual(
          tool.annotations,
          { readOnlyHint: true, destructiveHint: false },
          `${tool.name} (${mode}) must advertise readOnlyHint=true and destructiveHint=false`,
        );
      } else {
        assert.ok(mutatingTools.has(tool.name));
        assert.notEqual(
          tool.annotations?.readOnlyHint,
          true,
          `${tool.name} (${mode}) must NOT advertise readOnlyHint=true`,
        );
      }
      const bytes = Buffer.byteLength(JSON.stringify(tool), "utf8");
      assert.ok(
        bytes <= maxBytes,
        `${tool.name} (${mode}/${clientName}) serialized tools/list entry is ${bytes}B, exceeding ${maxBytes}B cap`,
      );
    }
  }
});

test("assets/routing-rules.md stays compact while preserving core guardrails", () => {
  const rulesPath = path.resolve(process.cwd(), "assets", "routing-rules.md");
  const content = fs.readFileSync(rulesPath, "utf8");
  const bytes = Buffer.byteLength(content, "utf8");
  assert.ok(
    bytes <= 3500,
    `assets/routing-rules.md is ${bytes}B, exceeding 3500B compact budget`,
  );
  assert.match(content, /agy-fast:rules-profile=compact/);
  assert.match(content, /edit_file\(Edits\)/);
  assert.doesNotMatch(content, /`read_slices`/);
  assert.match(content, /write_file/);
  assert.match(content, /run-node20\.sh/);
  assert.match(content, /assets\/routing-rules\.local\.md/);
});

test("mcp_config.json soft-prunes read_slices while keeping 4 core eager tools under schema budget", async () => {
  const cfgPath = path.resolve(process.cwd(), "mcp_config.json");
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
    mcpServers: {
      fast: {
        args: string[];
        tools: Record<string, { eager?: boolean }>;
      };
    };
  };
  const fast = cfg.mcpServers.fast;
  const expectedTools = ["batch_search", "apply_edits", "quick_outline", "run_checks"];
  assert.ok(
    fast.args.includes(`--tools=${expectedTools.join(",")}`),
    `Expected --tools=${expectedTools.join(",")} in mcp_config.json args`,
  );
  assert.deepEqual(Object.keys(fast.tools).sort(), [...expectedTools].sort());
  assert.equal(fast.tools.read_slices, undefined);

  const server = createAgyFastServer({
    schemaCompat: "minimal",
    tools: expectedTools as Array<"batch_search" | "apply_edits" | "quick_outline" | "run_checks">,
  });
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on("data", (chunk: Buffer) => chunks.push(chunk.toString("utf8")));
  const done = new Promise<void>((resolve) => {
    server.listen(input, output, resolve);
  });
  input.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "antigravity-cli", version: "1.6.3" },
      },
    })}\n`,
  );
  input.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`,
  );
  input.end();
  await done;
  const responses = chunks
    .join("")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { id: number; result?: { tools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }> } });
  const tools = responses.find((r) => r.id === 2)?.result?.tools ?? [];
  assert.deepEqual(tools.map((t) => t.name), expectedTools);
  const totalBytes = Buffer.byteLength(JSON.stringify(tools), "utf8");
  assert.ok(totalBytes <= 4500, `4-tool minimal schema is ${totalBytes}B, exceeding 4500B budget`);
  for (const name of ["batch_search", "quick_outline"]) {
    assert.deepEqual(
      tools.find((t) => t.name === name)?.annotations,
      { readOnlyHint: true, destructiveHint: false },
    );
  }
});
