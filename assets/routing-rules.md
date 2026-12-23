# agy-fast Compact Rules
<!-- agy-fast:rules-profile=compact -->

Every extra round-trip replays context and adds cloud review latency on MCP/edit/shell calls (`read_file` is local, ~7ms, 46 KB/800 lines, up to 16 parallel calls/turn, line-number-free by default; read-only MCP tools set `readOnlyHint: true`). Minimize turns, batch work, keep outputs tight.

## 1. Parallelism & Hygiene
- **Parallelize & reuse snapshot**: Batch independent reads/searches/checks in one turn. Reuse `[agy-fast startup snapshot]` instead of `ls`/`git status`. Avoid raw shell pipelines (`|`, `&&`, `;`, `>`) when a structured tool fits.
- **Avoid spills, empty turns & stream stalls**: Print counts/failure summaries (`git status --short && git diff --stat`). Read `Full output saved:` spill paths via ranged `read_file`/`batch_search`. Piggyback `update_steps` on real tool calls (never solo turns), **never pair `update_steps` with large `write_file` (`>150` lines)** in one turn (use `apply_edits` or chunked `edit_file`), avoid mid-session model/effort/Plan-Mode toggling, and suggest `/compact` past ~150k–250k tokens.

## 2. `agy-fast` Routing (8800B cap)
Call `mcp_agy-fast_fast_*` directly with brief `toolSummary` when eager (or `call_mcp_tool` with `ServerName: "agy-fast_fast"` when lazy; never read `mcp/agy-fast_fast/*.json`). Pass abs `cwd`; avoid 2 parallel calls to the same tool:
- **`batch_search`**: Pack `>=2` `text`/`regex`/`symbol`/`related`/`glob`/`fuzzy`/read-only `git` queries (gives exact line numbers for ranged `read_file`). Use `files_with_matches`/`count` for broad scans, `type: "symbol"` (`enclosing: true` for defs), `type: "related"` for importers/tests.
- **`quick_outline` + `read_file`**: Known-small `<=800`-line files (`<=3`, no `glob` fan-out) -> parallel whole `read_file`. Unknown/`>800`-line/`>=3` files or exact line numbers needed -> `quick_outline(mode: "skeleton")` or `batch_search` first, then parallel ranged `read_file` (`<=200` pinpoint, `400–800` contiguous; no re-reads).
- **`apply_edits`**: Pack `>=2` files or edit + `<=45s` `verify`. Single-file edits (incl. multi-hunk) w/o `verify` -> `edit_file(Edits)`. **Omit `startLine`/`endLine` on unique targets** (bounds only for duplicates). `bestEffort: true` for `>=3` files; skip in Plan Mode. On nested corruption (`boolean`/`null`/empty `edits`), **do NOT retry**—fall back to `edit_file`/`write_file`.
- **`run_checks`**: Pack `>=2` independent non-interactive checks (`compact`, `CI=1`, `<=45s`). Single cmds / stdout probes -> `run_command` (`WaitMsBeforeAsync` 5000–10000 for `<=10s` cmds).

## 3. Images & Subagents
- **`>150k` / bulk images**: Delegate image/OCR audits to a subagent returning text-only findings (avoids 3–7x TTFT cliff).
- **Subagents / Swarm (no MCP/rules/`SessionStart`)**: Brief with `mcp_agy-fast_fast_*` when mounted, else `<plugin>/scripts/run-node20.sh <plugin>/dist/mcp-server.mjs --cli <search|outline|slice|edit|check>` (`outline --skeleton`/`search` first).

> Personal overrides: `assets/routing-rules.local.md` (loaded automatically by `SessionStart` when active).
