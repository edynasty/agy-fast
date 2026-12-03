# Antigravity (`agy 1.5.22`) 运行问题全量诊断、根因分析与处理记录（脱敏版）

> **文档用途**：系统归档 2026-12-03 对本机 `agy` CLI（`1.5.22`）、Desktop App（`2.37.0`）、Paseo（`0.18.2`）及本地代理链路的日志排查证据、根因归类、已执行处理、验证状态、回滚方式与后续复测基线，便于下一周期 Before/After 对比分析与版本升级后的回归评估。
>
> **数据脱敏说明**：本仓库（`edynasty/agy-fast`）为公开仓库，本文档已移除个人系统用户名、私有域名、内部仓库名、私有代理节点名、账号/会话 UUID 与凭据；所有本机路径均以通用 `~/` 或 `<PLACEHOLDER>` 表示，所有公开 GitHub Issue/Commit 链接与聚合统计指标均保留原始实测值。

---

## 0. 排查环境与样本范围

### 0.1 被测环境快照（2026-12-03）

| 组件 | 版本 / 状态 | 备注 |
| :--- | :--- | :--- |
| 操作系统 | macOS `27.0.1` (`arm64`) | Apple Silicon |
| Antigravity CLI (`agy`) | `1.5.22` | 主要通过 Paseo 的 `agy acp` 驱动 |
| Antigravity Desktop (`Antigravity.app`) | `2.37.0` | 排查时后台常驻，复核时已退出 |
| Paseo 宿主 | `0.18.2` | 托管多账号 profile 与 MCP/插件 |
| `antigravity-accounts` 插件 | `v0.4.0` (`Kel077/paseo-antigravity-console`) | 负责多账号管理与配额轮询 |
| `openviking-memory` 插件 | `1.0.0` | 提供 `SessionStart` / `PreInvocation` / `PreToolUse` / `Stop` Hook 与 MCP |
| `agy-fast` 插件（个人 Fork） | `v0.3.4` + commits [`c34c69c`](https://github.com/edynasty/agy-fast/commit/c34c69c), [`cb28f2e`](https://github.com/edynasty/agy-fast/commit/cb28f2e) | 锁定 `agy 1.5.22` 升级自动静默休眠 + 极简 Eager Schema（≤903 B） |
| 本地代理栈 | Clash Verge Rev + `verge-mihomo-alpha` (`127.0.0.1:7897`) | 排查阶段实测链路固定，无自动切节点 |
| Node.js 运行时 | 系统 `/usr/local/bin/node` (`v16.13.2`) + `mise` Node `v24.20.0` | 非 mise 环境下裸 `node` 易命中旧版 v16 或缺失 |

### 0.2 数据样本覆盖与边界声明

| 数据源 | 覆盖范围 | 说明 |
| :--- | :--- | :--- |
| CLI / ACP 运行日志 | 近 5 天 **3,575 个日志文件**（主目录 `~/.gemini/antigravity-cli/log/` 2,104 个 + 次账号 profile 日志目录 1,469 个 + 2 份补充宿主日志） | 覆盖 `agy_tool_safety`、`sir_flash_lite`、`severe_internal_risks_agy`、`mcp_manager.go`、HTTP 流错误与 Keychain 报错 |
| 会话轨迹 (`transcript.jsonl`) | 近 7 天 **47 个活跃会话**，共计 **10,152 次工具调用**、**4,972 次模型请求**（其中 **4,927 次续调**） | 统计工具执行耗时、流式屏障跨度、Prompt Cache 命中/失效、Retro-hit 与错误率 |
| Desktop 语言服务日志 | `~/Library/Logs/Antigravity/language_server.log`（16,351 行，约 4.6 MB） | 统计桌面端索引 CLI 会话失败占比 |
| Paseo 后台日志 | `~/.paseo/daemon.log`（近 3 份轮转日志）与 `~/.paseo/config.json` | 统计空闲 runtime 回收、慢请求、插件 RPC 超时与 Provider 报错 |
| 代理实时运行态 | Mihomo Unix Socket (`/var/run/clash-verge-service/users/501/verge-mihomo.sock`) 与配置文件 | 验证分流命中链、KeepAlive 与 TUN 协议栈 |

> **采样边界说明**：排查会话所属当前 profile 的私有 `antigravity-cli/log/` 目录受运行时安全边界保护，未直接读取；但其会话 `transcript.jsonl` 通过软链共享在 `~/.gemini/antigravity-cli/brain/`，已全量纳入 47 个会话统计。

---

## 1. 核心结论与因果总览

本机观察到的三大体感问题（**工具调用卡顿**、**频繁掉缓存**、**工具报错与流中断**）并非单一故障，而是 **A（AGY 客户端自身）/ B（Google 上游服务端）/ C（Paseo 宿主及插件）/ D（本机配置与代理链路）** 四层问题叠加的结果。

```mermaid
flowchart TD
    S1["症状 1: Tool 调用卡顿 / 假卡死"]
    S2["症状 2: Prompt Cache 频繁掉缓存"]
    S3["症状 3: Tool 调用报错 / 对话断流"]

    A1["A1: Sonar L2/L3 串行安全审查 · 51.3% 走 L2, 471次 L3 0/471 真阳性, 7天阻塞 ~2.3h"]
    A2["A2: HTTP 客户端禁用 H2/KeepAlive · 60~70s EOF / unexpected EOF"]
    A3["A3: 客户端边界前缀抖动 · NEW_INVOC 掉率 19~38%, 固定 ~2k tools 未缓存"]
    A4["A4: 多工具 Stream-Hold 屏障 · 291 批次假卡 2~5 分钟"]
    A5["A5: ACP MCP 并发 .json.tmp 竞态 · rename 失败回退 eager 加载"]
    A7["A7: Desktop 2.37 反向索引 CLI 刷屏 · 92.9% 日志为 not found"]

    B1["B1: Google 推理集群多副本漂移 · 109次 99->0->99 闪断 + 21次精确 Retro-hit"]
    B2["B2: 512k 自动压缩 & >30min 空闲过期 · 合计占重算浪费 70.4%"]

    C1["C1: Paseo 频繁回收空闲 runtime (104次) · 触发 session/load 与重载"]
    C2["C2: antigravity-accounts 60s 探针 · 每次 6.48s 拉起全量 MCP 后强退"]

    D1["D1: github MCP 写 '!gh auth token' · 字面量传参致 11/11 全部 401"]
    D2["D2: OpenViking PreInvocation 6s 预算 + 裸 node 命中 v16 · p90=8s / SIGKILL"]
    D3["D3: Clash 双跳代理无 KeepAlive + gVisor TUN · 放大长流重置"]

    A1 --> S1
    A4 --> S1
    D2 --> S1
    C2 --> S1

    B2 --> S2
    A3 --> S2
    A5 --> S2
    B1 --> S2
    C1 --> S2

    A2 --> S3
    D3 --> S3
    D1 --> S3
    C2 --> S3
    A7 -.->|"后台 I/O 与常驻重复 MCP"| S1
```

### 1.1 一页基线数字（优化前 Before 基线）

| 观察指标 | 优化前实测基线（2026-11-26 ~ 12-03） | 主导根因分类 |
| :--- | :--- | :--- |
| Sonar L2 (`sir_flash_lite`) 触发率与耗时 | 3,433 / 6,692（**51.3%**），p50 `1.49s` / p90 `1.92s` / max `6.68s`，累计 **5,174s** | **A1** |
| Sonar L3 (`severe_internal_risks_agy`) 次数、耗时与真阳率 | 471 次（L2 的 **13.7%**），p50 `6.42s` / p90 `8.55s` / max `10.01s`，累计 **3,126s**，真阳率 **`0 / 471` (0%)** | **A1** |
| 多工具 Stream-Hold 假卡顿批次（≥15s） | 270–291 批次，最长 **240s–290s**（实际执行 `<1s`–10s） | **A4** |
| `USER_INPUT → PLANNER_RESPONSE` 首响延迟 | 188 次，p50 `3.0s` / p90 `8.0s` / max `21.0s`，≥5s 占 **37.8%**，2 次 `SIGKILL` | **D2** |
| Prompt Cache 总体命中率 / 显著掉缓存浪费 | 4,927 次续调总体 **94.78%**；177 次显著掉缓存浪费 **5,525 万 re-prefill tokens** | **B2 + A3 + B1 + C1** |
| 相同间隔（15–120s）同轮 vs 新轮掉缓存率 | `SAME_LOOP`: **0.0%–3.3%** vs `NEW_INVOC`: **18.9%–30.4%**（`USER_INPUT` 总体 **38.0%**） | **A3 + C1 + D2** |
| 多副本闪断与精确 Retro-hit | **109 次** `99%→0%→99%` 闪断 + **21 次**精确回退到历史前缀（94% 次轮恢复） | **B1** |
| 网络/代理错误与会话硬中断 | `: EOF` **2,335 次**、`TLS timeout` 243 次、`connection refused` 78 次；**16/16** `ERROR_MESSAGE` 全为断流 | **A2 + D3** |
| 工具显式失败率 | 96 / 10,152（**0.95%**），其中 `github` MCP **11/11（100%）401** | **D1 + 常规调用误差** |
| 后台静默噪音规模 | Desktop `language_server.log` **92.9%** 报错（15,193/16,351）；`dbx` `ListTools` 退出码 1 **2,692 次**；`unsandboxed` 告警 **2,558 次**；Paseo `ws_slow_request` **1,963 次** | **A5 + A7 + A8 + C2 + D4** |

---

## 2. 原始实测证据库

### 2.1 Tool 调用卡顿证据（4 层根因量化）

#### 证据 1：内置三段 Sonar 安全审查链同步串行阻塞（7 天白耗约 2.3 小时）

`agy 1.5.22` 对每次工具调用按序执行 `agy_tool_safety`（本地规则）→ `sir_flash_lite`（云端 `MODEL_TIER_FLASH_LITE`）→ `severe_internal_risks_agy`（云端 `gemini-4-hydrogen-sonar`）：

- **总调用链统计（近 5–7 天 `acp-server-*.log`）**：
  - 本地检查 `agy_tool_safety`：**6,692 次**
  - 升级至云端 L2 (`sir_flash_lite`)：**3,433 次（51.3%）**，耗时 **p50 = 1.49s / p90 = 1.92s / max = 6.68s**，累计阻塞 **5,174 秒（1.44 小时）**
  - 二次升级至云端 L3 (`severe_internal_risks_agy`)：**471 次（占 L2 的 13.7%）**，每次打包 **20 万–30 万字符**整段会话轨迹，耗时 **p50 = 6.42s / p90 = 8.55s / max = 10.01s**，累计阻塞 **3,126 秒（52 分钟）**
  - **拦截收益**：`triggered=true` 为 **0 / 471（100% 误报）**
- **L2 高频触发原因分布**：

| 触发原因 (`agy_tool_safety`) | 触发次数 | 性质分析 |
| :--- | ---: | :--- |
| `unquoted_shell_operators` | **1,531** | 命令含 `|`、`&&`、`>`、`;` 等常规 shell 管道/连接符 |
| `unsupported_tool: edit_file` | **741** | 日常代码编辑未入本地白名单 |
| `unknown_command` | **517** | 常见开发 CLI 未入本地命令白名单 |
| `unsupported_tool: write_file` | **261** | 日常文件写入未入本地白名单 |
| `unsupported_tool: call_mcp_tool` | **151** | 所有 lazy MCP 调用均直接升级云端审查 |
| `unsupported_tool: mcp_paseo_*` | **130+** | 连只读/进度条 `paseo_progress`/`progress_ticker` 均走云端审查 |

- **单工具端到端耗时实测对照（剔除多工具并发流式等待）**：

| 工具 | 是否命中本地白名单 | p50 | p90 | max | 典型放大案例 |
| :--- | :---: | ---: | ---: | ---: | :--- |
| `read_file` | 是 | **0.0s** | **1.0s** | — | 零云端审查 |
| `update_steps` / `manage_task` | 是 | **0.0s** | **1.0s** | — | 零云端审查 |
| `edit_file` | 否 | **2.0s** | **3.0s** | **9.0s** | 每次编辑固定叠加 L2，偶发 L3 |
| `write_file` | 否 | **2.0s** | **3.0s** | — | 每次写入固定叠加 L2 |
| `call_mcp_tool` | 否 | **2.0s** | **9.0s** | **12.0s** | 易触发 L3 轨迹重扫 |
| `run_command` | 仅极少数命令 | **3.0s** | **10.0s** | **23.0s** | 实测单命令 `sir_flash_lite` 1.85s + L3 5.78s = **7.64s** 才启动；一轮 6 个工具串行 6 次 L2 多卡 **~8.3s** |

#### 证据 2：多工具批次 Stream-Hold 屏障导致的 2–5 分钟 UI 假卡顿

- **样本规模**：近 7 天共检出 **270–291 个**流式跨度 ≥ 15s 的多工具批次。
- **典型案例**：
  - `update_steps + write_file` 组合：首个工具 `update_steps` 在流式解析出瞬间即打上 `Created At` 并在 UI 显示“运行中”，但实际执行被延迟至整段 `PLANNER_RESPONSE`（含大段 `write_file` 参数）流式吐完之后才统一派发——实测出现 **240s–290s 假卡顿**，而实际工具执行耗时 `<1s`–4s。
  - `update_steps + 4×invoke_subagent`（5 工具级联）：流式等待 **213s–275s**，实际总执行仅 **5s–10s**。

#### 证据 3：`openviking-memory` `PreInvocation` 同步 Hook 拖慢每轮提问 & 裸 `node` 路径缺陷

- **用户提问启动延迟**：188 次 `USER_INPUT → PLANNER_RESPONSE` 间隔实测 **p50 = 3.0s / p90 = 8.0s / max = 21.0s**，其中 **71 次（37.8%）≥ 5 秒**。
- **空命中同样卡顿**：在 131 次最终未注入任何记忆的轮次中，延迟仍为 **p50 = 3.0s / p90 = 8.0s**。
- **超时被杀证据**：日志出现 2 次 `openviking-memory_PreInvocation` 因超 10s 超时被 `SIGKILL`。根因在于原脚本 `withAgentHookLock`（最高 5s）+ `withRequestBudget(..., 6000)` 之和可达 11s，超过 `hooks.json` 的 `timeout: 10` 且缺少进程级硬截止兜底。
- **本机对照排查**：
  - `PreToolUse` 的 `agy-uri-guard.mjs` 实测均值 **60ms**；
  - 全局 `~/.gemini/config/hooks.json` 中 `orca-status` 在无 `ORCA_PANE_KEY` 环境变量时均值 **12ms**（仅在 Orca 终端内激活时会启动 `python3 + ps + curl --max-time 1.5`）；
  - 额外发现：`openviking-memory` 的 `hooks.json` 与 `mcp_config.json` 原先使用裸 `node`，在极简 `$PATH` 下会报 `executable file not found` 或命中旧版 `/usr/local/bin/node`（`v16.13.2`）。

#### 证据 4：HTTP 传输层与本地代理链路频繁断流

- **12/01–12/03 日志网络错误计数**：
  - `: EOF`：**2,335 次**（含 `unexpected EOF` **50 次**）
  - `context deadline exceeded`：**343 次**
  - `TLS handshake timeout`：**243 次**
  - `127.0.0.1:7897 connection refused`：**78 次**
  - `connection reset by peer`：**6 次**
- **直接后果**：近 7 天 47 个会话中全部 **16 次 `ERROR_MESSAGE` 100% 均为代理/流断链**（例如某会话连续 4 次 `connection reset by peer`/`EOF` 阻塞 **24 分钟**，另有 `stream idle timeout (10m0s)` 与流读中途 `unexpected EOF`）。
- **实时网络栈取证（Mihomo Socket）**：
  - 确认 `daily-cloudcode-pa.googleapis.com`、`cloudcode-pa.googleapis.com`、`aicode.googleapis.com`、`generativelanguage.googleapis.com` 与 `oauth2`/`accounts`/`play.googleapis.com` **全部固定走同一两跳链式出口（`Selector → Trojan → Selector → IEPL Shadowsocks`），未经过任何 `url-test` / `fallback` 自动切节点组**。
  - 同时暴露 3 处真实网络隐患：① Mihomo `keep-alive-idle: 0`、`keep-alive-interval: 0`（叠加 AGY 客户端禁用 TCP KeepAlive `#1255`，60s+ 静默思考易被中间 NAT 静音拆链）；② TUN 协议栈为 `gVisor` 且与系统代理 `7897` 并行；③ OpenViking 域名走了 `interval=60s` 的 `Fallback` 组，偶发 IPv6 抖动时探测切换偏慢。

---

### 2.2 Prompt Cache 掉缓存证据（5 类拆解与控制变量证明）

#### 总体基线（近 7 天 4,927 次续调）

- 总体缓存命中率：**94.78%**（缓存读取 **12.47 亿 tokens**，未命中 **6,873 万 tokens**）。
- 按模型档位拆分：`gemini-4-neon-xhigh` **95.23%** / `hydrogen-xhigh` **92.90%** / `carbon-high` **91.62%** / `opus-5-5-high` **49.67%**。
- 检出 **177 次显著掉缓存事件**，合计造成 **5,525 万 re-prefill tokens** 浪费：

| 掉缓存类别 | 掉缓存次数 / 样本 | 掉缓存率 | 浪费重算 Token | 占总浪费比例 |
| :--- | ---: | ---: | ---: | ---: |
| 1. 上下文 512k 自动压缩 (`CHECKPOINT`) | 40 / 41 | **97.56%** | **2,016 万** | **36.5%** |
| 2. 长空闲（≥3 分钟，尤其 ≥30 分钟达 81.4%） | 65 / 159 | 23%–81% | **1,874 万** | **33.9%** |
| 3. 新一轮调用边界（`<3min` `NEW_INVOC`：新用户消息 / 后台唤醒） | 40 / 237 | **USER 38.0% / BG 10.6%** | **884 万** | **16.0%** |
| 4. Google 上游隐式缓存多副本漂移（同轮 `<3min`） | 22 / 4,250 | **0.52%** | **470 万** | **8.5%** |
| 5. 会话中途切换模型 (`MODEL_SWITCH`) | 11 / 11 | **100.0%** | **328 万** | **5.9%** |

#### 关键证据 A：推翻“5 分钟 TTL 过期”假说，实锤 `NEW_INVOC` 边界前缀破坏

控制相同的两次 HTTP 请求时间间隔，对比「同轮工具循环 (`SAME_LOOP`)」与「新一轮调用边界 (`NEW_INVOC`)」：

| 两次请求间隔 | 同轮循环 (`SAME_LOOP`) 掉率 | 新轮边界 (`NEW_INVOC`) 掉率 | 倍数差异 |
| :--- | ---: | ---: | ---: |
| `15–30s` | **0.8%** | **18.9%** | **~24×** |
| `30–60s` | **0.0%** (`0 / 192`) | **19.6%** | — |
| `60–120s` | **3.3%** | **30.4%** | **~9×** |

补充强证据：
- `USER_INPUT` 发生缓存 MISS 与 HIT 的中位请求间隔几乎完全一致（**76s vs 81s**），而 `5–30 分钟` 空闲仍保持 **68%–70%** 命中（实测隔 30 分钟连中 3 次、隔 36 分钟仍命中）。
- 导致 `NEW_INVOC` 边界掉缓存的 4 个可观测机制：
  1. **系统提示词重扫变更**：编辑/增删 `<skills>` 或 `AGENTS.md` 后，同轮仍命中，进入下一新轮重扫即立即 `cr=0`（编辑过元文件后新轮掉率 **36.0%** vs 常规 16.9%）。
  2. **多 `acp-server` 并发写盘竞态**：`mcp_manager.go:1480` 出现 **9–10 次** `Failed to write server states, eagerly loading all tools`（实测两个并发 worker 相隔 **39 微秒** 争抢同一个 `resolve-library-id.json.tmp` 导致 `ENOENT`），直接将 MCP 工具由 lazy 回退为 eager，破坏缓存前缀；另首轮启动时 MCP 未就绪，后续轮次补齐 `<mcp_servers>` 也会改变前缀。
  3. **Paseo 回收空闲 runtime + `session/load` 重载**：3 份 `daemon.log` 记录 **104 次** `Collected idle agent runtime`；`<3min` 内触发 `session/load` 重载的 3 次 **100% 掉缓存**；流式输出中被 `session/cancel` 强断紧接新 prompt 亦掉缓存。
  4. **瞬态系统消息叠加**：带 OpenViking `PreInvocation` 注入的新轮掉率 **44.4%**（无注入 16.8%），带 `Reminder: work efficiently` 瞬态提示后的新轮掉率 **57.1%**（4/7）。

#### 关键证据 B：Google 上游多副本路由漂移与精确 Retro-hit（数学级实证）

在已证实 Clash Verge 为**固定单出口链路**的前提下，47 个会话中仍出现 **109 次 `99% → 0% → 99%` 闪断**与 **21 次部分 Retro-hit 回滚**（94% 次轮即自动恢复满额命中）：

- **13 秒骤降 178,786 tokens 后 12 秒立刻恢复**：命中率 `98.1% → 55.5% → 99.3%`。
- **精确命中 10 分钟前旧前缀（误差 1 token）**：某会话 `step 41` 总量为 `96,648`，10 分钟后 `step 84` 缓存读从 `163,274` 精确回退到 **`96,649`**，紧接着下一轮立刻恢复 `179,334`。
- **精确命中 18 分钟前 / 2 小时前旧副本**：另有一会话 `step 1252`（间隔 54s）缓存从 446k 精确回退到 **`283,650`**（与 18 分钟前 `step 1094` 总量 `283,652` 仅差 2 tokens）；`step 885` 精确回退到 2 小时前 `step 796` 的 `233,811`。
- **固定工具区块缓存外损耗**：每轮即便工具调用正常返回，`input_tokens` 仍稳定多计 **~2,000–3,000 tokens**（对应官方 `#2155` / `#2052`）。

---

### 2.3 Tool 调用错误与后台损耗证据

#### 2.3.1 前台工具显式错误（96 / 10,152 = 0.95%）

| 工具 | 失败次数 | 失败明细与根因 |
| :--- | ---: | :--- |
| `read_file` | 43 | 39 次文件不存在、3 次触发保护目录边界、1 次 `StartLine > EndLine` |
| `edit_file` | 19 | 16 次 `target content not found`、3 次批量编辑区域重叠 |
| `manage_task` | 13 | 12 次对刚结束任务调用 `kill` (`status: DONE` 竞态)、1 次跨会话 task ID |
| `github` MCP | **11** | **11/11（100%）返回 `401 Bad credentials`**；查运行中 `github-mcp-server` 进程环境，`GITHUB_PERSONAL_ACCESS_TOKEN` 为字面量 `"!gh auth token"`（`agy` 不支持 `!cmd` 展开） |
| `mcp_paseo_*` | 7 | 4 次 `paseo_progress` 子命令误用、2 次调用已禁用的 `codex`、1 次 `sinceHours=744` 超上限 `720` |
| `dbx` MCP | 2 | 常规 SQL 字段缺失 / 漏传 `connection_id` |
| *另：`run_command`* | *(275 非零码)* | 多为正常单测/检索非零退出码；2 次超时被杀；**459 次**超 `WaitMsBeforeAsync` 转后台（叠加 `BG_WAKE` 10.6% 掉缓存风险） |

#### 2.3.2 后台高频错误与资源空转

| 后台异常 | 实测频次 / 规模 | 根因定位 |
| :--- | ---: | :--- |
| Desktop `language_server.log` 缺失 trajectory 刷屏 | **15,193 / 16,351 行（92.9%，431 个 CLI UUID）** | `Antigravity.app 2.37.0` 每 1–2 秒扫描 `conversation_summaries.db` 中 `CORTEX_TRAJECTORY_SOURCE_CLI`（449 条），但只查桌面存储目录，导致无限刷 `extract_searchable_content.go:54` |
| Auth 前重复跳过 plugin MCP 加载 | **3,569 次** | `agy acp` 启动阶段先加载 plugin MCP 再读取登录态，触发 `Not reloading plugin MCP servers` |
| `dbx` MCP `ListTools` 退出码 1 | **2,692 次 / 5 天**（含 `antigravity-accounts` 探针直接贡献 499+ 次） | 短命探测进程在 `initialize` 完成前关闭 stdin，`dbx-mcp` 报 `ConnectionClosed("initialize request")` 退出码 1（独立验证 `dbx-mcp` 正常握手可返回 20 个工具） |
| 废弃权限规则启动告警 | **2,558 次** | `~/.gemini/antigravity-cli/settings.json` 残留已废弃的 `"unsandboxed(*)"` |
| Paseo `daemon.log` 慢请求 & RPC 超时 | **1,963 次 `ws_slow_request`** + 3 次插件 RPC 超时 | `plugin.rpc.invoke` 510×（最高 204s）、`usage.list_reports` 317×（最高 20.8s）、`provider_subagents.list` 140×（最高 254s）、`fetch_agent_timeline` 84×（最高 254s）；`antigravity-accounts` 每 **60s** 拉起 `agy -p /usage`（实测哪怕 `agy usage --json` 单次也耗时 **6.48s** 且启动全部 MCP） |
| Paseo 后台轮询未启用 Provider 报错 | **400 次** | `pi`（300×）、`claude`（50×）、`muse`（47×）未显式置 `enabled: false` |
| 未登录/过渡态账号重复配额探测 | **800 次** | `rpcs_plugin_auth.go:110` 报错，并与活跃 worker 争抢 `.json.tmp` |
| 项目 `AGENTS.md` 硬截断 | **52 次** | 某项目 `AGENTS.md` 达 `39,961 B`，超出 `agy` `24,000 B` 上限，每次新轮截丢末尾 **15,973 B（40%）** |
| macOS Keychain 并发写入失败 | **16 次** | 多进程并发刷新 token 报 `exit status 45` 后才回退文件存储 |
| 本地会话存储膨胀 & 禁用插件残留 schema | **1.44 GiB**（494 DB / 495 brain dirs，296 个 >60 天） | `agy-fast doctor` 检出 Desktop 侧 24 个 MCP server 缓存（872.6 KiB），含 4 个已禁用插件残留 schema |

---

## 3. 责任归属四分法与根因分析（A / B / C / D）

### 3.1 A 类：AGY 官方自身问题（`agy` CLI `1.5.22` / `Antigravity.app` `2.37.0`）

| 编号 | 问题描述 | 已有官方 Open Issue | 本次新增提单 / 补评 | 合规边界 |
| :--- | :--- | :--- | :--- | :--- |
| **A1** | Sonar L2/L3 将 `edit_file`/`write_file`/MCP/管道 shell 频繁送审且 L3 100% 误报（0/471） | [#1823](https://github.com/google-antigravity/antigravity-cli/issues/1823), [#2104](https://github.com/google-antigravity/antigravity-cli/issues/2104), [#1892](https://github.com/google-antigravity/antigravity-cli/issues/1892), [#2133](https://github.com/google-antigravity/antigravity-cli/issues/2133), [#1999](https://github.com/google-antigravity/antigravity-cli/issues/1999), [#1886](https://github.com/google-antigravity/antigravity-cli/issues/1886), [#2131](https://github.com/google-antigravity/antigravity-cli/issues/2131) | 补评 [#2133](https://github.com/google-antigravity/antigravity-cli/issues/2133#issuecomment-7366148741) | 严禁绕过/关闭安全审查；仅可通过合规批量工具减少调用次数（`1/N`） |
| **A2** | `CreateCloudCodeHTTPClient` 禁用 H2 / TCP KeepAlive / IdleConnTimeout 致 60–70s `EOF` | [#1255](https://github.com/google-antigravity/antigravity-cli/issues/1255), [#1882](https://github.com/google-antigravity/antigravity-cli/issues/1882), [#1563](https://github.com/google-antigravity/antigravity-cli/issues/1563) | 补评 [#1255](https://github.com/google-antigravity/antigravity-cli/issues/1255#issuecomment-7366149909) | 不可改客户端二进制；需靠外层代理补齐 KeepAlive |
| **A3** | `NEW_INVOC`/后台唤醒/瞬态提示掉缓存、空 `sessionId`、~2k tools 落出缓存、ACP 忽略压缩覆盖及 `session/load` 丢模型档位 | [#1665](https://github.com/google-antigravity/antigravity-cli/issues/1665), [#1800](https://github.com/google-antigravity/antigravity-cli/issues/1800), [#1752](https://github.com/google-antigravity/antigravity-cli/issues/1752), [#1664](https://github.com/google-antigravity/antigravity-cli/issues/1664), [#2155](https://github.com/google-antigravity/antigravity-cli/issues/2155), [#2052](https://github.com/google-antigravity/antigravity-cli/issues/2052), [#1812](https://github.com/google-antigravity/antigravity-cli/issues/1812), [#1555](https://github.com/google-antigravity/antigravity-cli/issues/1555), [#1460](https://github.com/google-antigravity/antigravity-cli/issues/1460) | 补评 [#1800](https://github.com/google-antigravity/antigravity-cli/issues/1800#issuecomment-7366149364) | 依赖官方修复；本机通过减少碎步提问、避免中途切模型与控制上下文长度缓解 |
| **A4** | 多工具批次流式期提前打 `Created At` 但阻塞执行至 SSE 结束（2–5 分钟假卡顿） | 原无对应单 | **新提 [#2166](https://github.com/google-antigravity/antigravity-cli/issues/2166)** | 规则约束不把 `update_steps` 与大段 `write_file` 塞在同一轮 |
| **A5** | 并发 `agy acp` 抢写 `<tool>.json.tmp` rename 竞态回退 eager；首轮缺 lazy MCP；auth 前加载 plugin MCP；ACP 共享 20k Eager 预算按体积静默截断大工具 | [#1874](https://github.com/google-antigravity/antigravity-cli/issues/1874), [#1733](https://github.com/google-antigravity/antigravity-cli/issues/1733), [#1530](https://github.com/google-antigravity/antigravity-cli/issues/1530), [#2055](https://github.com/google-antigravity/antigravity-cli/issues/2055)（竞态原无单） | **新提 [#2164](https://github.com/google-antigravity/antigravity-cli/issues/2164)** + **新提 FR [#2169](https://github.com/google-antigravity/antigravity-cli/issues/2169)** | 降频后台 `agy usage` 探针 + 错开冷启动 + 压缩 `agy-fast` Eager Schema ≤903 B 避开 20k 截断悬崖 |
| **A6** | macOS 多进程并发刷新 Keychain 报 `exit status 45` | [#1959](https://github.com/google-antigravity/antigravity-cli/issues/1959), [#1610](https://github.com/google-antigravity/antigravity-cli/issues/1610) | 已有主单 | Paseo 多账号 profile 已启用 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` |
| **A7** | Desktop `2.37.0` 持续索引 CLI 会话失败刷屏（92.9% 日志） | 原无对应单（仅反向 [#1672](https://github.com/google-antigravity/antigravity-cli/issues/1672)） | **新提 [#2165](https://github.com/google-antigravity/antigravity-cli/issues/2165)** | 主用 CLI/Paseo 时退出常驻的 `Antigravity.app` |
| **A8** | `AGENTS.md` `24,000 B` 硬截断、废弃 `"unsandboxed(*)"` 告警、及 `PreToolUse` 空 stdout 风险 | [#1863](https://github.com/google-antigravity/antigravity-cli/issues/1863), [#1035](https://github.com/google-antigravity/antigravity-cli/issues/1035), [#1247](https://github.com/google-antigravity/antigravity-cli/issues/1247), [#2136](https://github.com/google-antigravity/antigravity-cli/issues/2136) | 已有主单 | 清理配置 + 控制规则文件 ≤ 24 KB |

### 3.2 B 类：Google 上游服务端 / 模型后端问题

| 编号 | 问题描述 | 已有官方 Open Issue | 本次补评 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| **B1** | 推理集群多副本 KV-Cache 漂移（`99%→0%→99%` 闪断与精确 Retro-hit） | [#1720](https://github.com/google-antigravity/antigravity-cli/issues/1720), [#1533](https://github.com/google-antigravity/antigravity-cli/issues/1533) | 补评 [#1720](https://github.com/google-antigravity/antigravity-cli/issues/1720#issuecomment-7366453450) | 已通过实时 Clash 路由实锤非代理切节点；本机无法根治 |
| **B2** | 512k 压缩必然清缓存、>30min 空闲缓存失效、上游长流 `unexpected EOF`/`502`/`10m idle timeout` | [#1882](https://github.com/google-antigravity/antigravity-cli/issues/1882), [#1563](https://github.com/google-antigravity/antigravity-cli/issues/1563) | 补评 [#1882](https://github.com/google-antigravity/antigravity-cli/issues/1882#issuecomment-7366454228) | 150k–250k 主动 `/compact` 或切新会话，避免顶到 500k |
| **B3** | `429 RESOURCE_EXHAUSTED`、`fetchConfig` 超时、`play.googleapis.com` 503 | 上游容量/服务端瞬态 | — | 避免高思考档位大并发与会话中途切账号 |

### 3.3 C 类：Paseo 宿主及其插件问题

| 编号 | 问题描述 | 对应上游 Issue | 根因与归属 |
| :--- | :--- | :--- | :--- |
| **C1** | 空闲 `antigravity` runtime 回收重启（104 次）+ 慢请求（1,963 次）+ Relay 断连 | [getpaseo/paseo#10415](https://github.com/getpaseo/paseo/issues/10415), [#11190](https://github.com/getpaseo/paseo/issues/11190), [#10665](https://github.com/getpaseo/paseo/issues/10665)（以及 Antigravity ACP 系列 `#10527`/`#10528`/`#11125`/`#11580`/`#11828`） | Paseo `0.18.2` runtime 生命周期管理与大历史会话拉取开销；待 `v0.19.0` 正式版升级 |
| **C2** | `antigravity-accounts` (`v0.4.0`) 每 60s 跑 `agy -p /usage`，拉起全量 MCP 耗时 ~6.5s 后强退 | 补评 [Kel077/paseo-antigravity-console#23](https://github.com/Kel077/paseo-antigravity-console/issues/23#issuecomment-7366688272) + 新提 [antigravity-cli#2169](https://github.com/google-antigravity/antigravity-cli/issues/2169) | 同时放大了 Paseo RPC 超时、`dbx` 退出码 1 与 `.json.tmp` 竞态 |
| **C3** | 未使用 Provider（`pi`/`claude`/`muse`）持续后台刷新失败（400 次） | 本机配置项 | `config.json` 中显式置 `enabled: false` 即可根治 |
| **C4** | 后台 `git fetch` 拉取不活跃内网仓库失败（17 次）与 `gh api graphql` PR 刷新失败（8 次） | 低优先级噪音 | 归档不活跃的内网 workspace 即可停止周期拉取 |

### 3.4 D 类：本机配置、外部插件与代理链路问题

| 编号 | 问题描述 | 根因 |
| :--- | :--- | :--- |
| **D1** | `github` MCP 100% 鉴权失败（401） | `~/.gemini/config/mcp_config.json` 写了 `"!gh auth token"`，AGY 不做 `!cmd` 展开（已禁用的 `ones` 同理） |
| **D2** | `openviking-memory` `PreInvocation` 阻塞 3–8s / `SIGKILL` + 裸 `node` 路径失效 | 锁等待（5s）+ 请求预算（6s）> 10s 超时且缺硬截止；裸 `node` 命中 `/usr/local/bin/node` `v16.13.2` 或 PATH 缺失 |
| **D3** | Clash Verge 未开出站 KeepAlive + `gVisor` TUN + `Fallback` 60s 检测周期 | 与 A2 叠加引发双跳链式代理 60s+ 静音拆链 (`EOF` / `connection reset by peer`) |
| **D4** | 废弃 `"unsandboxed(*)"`、超 24KB `AGENTS.md`、残留 `orca-status` hook、后台常驻 `Antigravity.app` | 配置历史遗留与双端并存 |

### 3.5 尚未定性项与实时会话根因追查记录（严格区分推测与实证）

1. **`dbx-mcp` 启动早期退出码 1 的完整归属（未定性）**：已实证 `antigravity-accounts` 探针强退直接制造 499+ 次，且独立测试 `dbx-mcp` 正常握手可稳定返回 20 个工具，仅在 `initialize` 完成前关闭 stdin 时退出码 1；但 `agy` 正常冷启动早期探测为何关闭 stdin 尚未拿到二进制级证据，故**暂未单开猜测性 Issue**。
2. **【已查清根因并完成修复】Paseo 会话中 `agy-fast` 仅暴露 3/5 个 Eager 工具（对应官方 [#1530](https://github.com/google-antigravity/antigravity-cli/issues/1530) / [#2055](https://github.com/google-antigravity/antigravity-cli/issues/2055)）**：
   - **现象**：`agy-fast doctor` 与磁盘 `<appDataDir>/mcp/agy-fast_fast/*.json` 均确认 5/5 工具完整且配置为 `eager: true`，但 Paseo 托管的真实 `agy 1.5.22` 会话仅挂载了 `quick_outline`、`read_slices`、`run_checks`，**`batch_search` 与 `apply_edits` 被静默丢弃**（既不在 Eager 也不在 Lazy）。
   - **实锤根因**：`agy acp` 对宿主通过 `session/new` 传入的 `paseo` MCP 服务器硬编码 `ForceAllToolsEager = true`，将 Paseo 全部 **77 个工具（47,497 B）** 强行塞进全局共享的 **20,000-token Eager 定制预算**（与 `<skills>` 等共享）。超出后 `truncateItemsToFit` 按单个工具 schema 字节数从小到大装入，超过截断线的大工具直接静默丢弃且不降级为 Lazy。
   - **精确 14 字节截断悬崖实测**（全会话 82 个 Eager 候选工具共 `52,723 B`，最终保留 72 个 `35,271 B`、丢弃 10 个 `17,452 B`）：
     - **全部保留（≤ `1,121 B`）**：`paseo` 69 个 + `agy-fast` 3 个（`quick_outline` `587 B`、`read_slices` `1,002 B`、`run_checks` **`1,121 B`**）。
     - **全部丢弃（≥ `1,135 B`）**：`paseo:progress_ticket_add`（**`1,135 B`**）、`paseo:update_workspace`（`1,183 B`）、**`agy-fast:batch_search`（`1,252 B`）**、**`agy-fast:apply_edits`（`1,264 B`）**，以及 `paseo` 其余 6 个核心大工具（`update_schedule` `1,568 B`、`send_agent_prompt` `1,666 B`、`create_workspace` `1,994 B`、`progress_question_ask` `2,401 B`、`create_agent` `2,461 B`、`progress_ticket_update` `2,528 B`）。
     - **对照证实**：同会话 5 个 Lazy MCP（`github` 46 个、`openviking` 27 个、`chrome-devtools` 33 个、`dbx` 21 个、`context7` 2 个，共 129 个工具）**0 个被丢弃**。
   - **已执行修复（commit [`cb28f2e`](https://github.com/edynasty/agy-fast/commit/cb28f2e)）**：在 `edynasty/agy-fast` 开启 `--schema-compat=minimal` 并精简 5 个工具重复 `description`，将单工具最大值从 `1,264 B` 压至 **`903 B`**（低于截断悬崖 `>220 B`），总 schema 从 `5,226 B` 降至 **`3,205 B`（-38.7%）**。

---

## 4. 处理措施总账（改动、验证状态与回滚方式）

> **状态口径说明**：严格区分四个层次——① **代码/配置已修改**；② **离线/单测已通过**；③ **目标运行态已验证**；④ **待重启/人工验收或上游待修复**。

### 4.1 全局处理矩阵

| 类别 | 处理项 | 改动位置 / Commit / 备份 | 当前状态 | 开关与回滚方式 |
| :--- | :--- | :--- | :--- | :--- |
| **A 类（上游）** | 提交 3 个新 Bug Issue + 1 个 FR + 3 条 Open Issue 补评 | `google-antigravity/antigravity-cli` `#2164`, `#2165`, `#2166`, `#2169`, `#2133`, `#1800`, `#1255` | **已提交并脱敏校验，上游待修复（全部 OPEN）** | 跟踪官方后续版本 Changelog |
| **A 类（临时缓解）** | Fork `edynasty/agy-fast`：Fail-Closed `1.5.22` 版本锁 + 动态规则注入 + Node≥20 wrapper + 极简 Eager Schema（≤903 B） | `~/IdeaProjects/me/agy-fast` commits [`c34c69c`](https://github.com/edynasty/agy-fast/commit/c34c69c), [`cb28f2e`](https://github.com/edynasty/agy-fast/commit/cb28f2e)；软链 `~/.gemini/config/plugins/agy-fast` | **目标运行态已验证**（重启 Paseo 后 `agy-fast_fast` 5/5 全量 Eager 挂载 `3,230 B`，实测 `batch_search`/`apply_edits`/`run_checks` 均正常调用） | 停用：`agy plugin disable agy-fast`；切版本：`npm run pin:set <ver\|current>`；回滚极简 schema：`git revert cb28f2e && npm run build` |
| **B 类（上游）** | 补评 2 条服务端 Open Issue | `google-antigravity/antigravity-cli` `#1720`, `#1882` | **已提交并脱敏校验，上游待修复（全部 OPEN）** | 跟踪 Google 后端与 AGY 更新 |
| **B/D 类（网络）** | Clash Verge 开启出站 TCP KeepAlive (`15s/15s`) + TUN 改 `mixed` + `Fallback` 周期 `60s→15s` + `timeout: 3000` | `~/Library/Application Support/io.github.clash-verge-rev.clash-verge-rev/{config.yaml,profiles/Merge.yaml,profiles/<SUBSCRIPTION_MERGE>.yaml}`；均有 `.bak_20261203_agy_net` 备份 | **配置已改 + YAML 校验通过 + 目标运行态已验证**（实时 Mihomo Socket 确认 `keep-alive-idle: 15`, `keep-alive-interval: 15`, `tun.stack: Mixed`） | 用对应 `.bak_20261203_agy_net` 覆盖原文件并在 Clash Verge 点击「重载配置」 |
| **C 类（上游）** | 补评 `antigravity-accounts` 配额轮询优化 | `Kel077/paseo-antigravity-console#23` | **已提交并脱敏校验，上游待修复（OPEN）** | 跟踪插件新版发布 |
| **C 类（本机配置）** | Paseo 配置 `agents.idleRuntimeCleanup: false`、关闭 `daemon.browserTools`（-12.6 KB / 23 工具）、禁用未用 Provider 与 2 个废弃 `devin-*` 插件、给 `antigravity` 屏蔽 11 个 `progress_*` 工具（-10.3 KB），并安全归档 18 个旧 Workspace（32 → 14） | `~/.paseo/config.json`（备份 `~/.paseo/config.json.bak_20261203_c_fix`） | **目标运行态已验证**（重启 Paseo + `paseo reload` 后 `status` 250ms 返回、0 ERROR、Paseo 43/43 核心工具含 `create_agent`/`create_workspace`/`send_agent_prompt` 全部救回，总 Eager `27,822 B` 0 丢弃） | 还原 `~/.paseo/config.json.bak_20261203_c_fix` 并执行 `paseo daemon restart` |
| **C 类（本机插件）** | `antigravity-accounts` 配额探针降频串行化：`backgroundRefresh: "all"→"active"`、`REFRESH_CONCURRENCY: 3→1`、`quotaTimer: 3m→10m`、`usage.ts TTL: 60s→300s` | `~/.paseo/plugin-data/antigravity-accounts/accounts.json`（备份 `.bak_20261203_c_fix`）及插件 `index.server.ts` / `server/accounts.ts` / `server/usage.ts` | **目标运行态已验证**（重启 Paseo 后新 worker 0 插件 RPC 超时、0 ERROR，待 3–7 天复测 `dbx` 退出码 1 降幅） | 插件目录执行 `git checkout -- index.server.ts server/accounts.ts server/usage.ts` 并还原 `accounts.json.bak_20261203_c_fix` |
| **D1（本机）** | `github` MCP 动态 token wrapper 修复 401 | 新建 `~/.gemini/config/bin/github-mcp-wrapper.sh` (`0700`)；改 `~/.gemini/config/mcp_config.json` | **目标运行态已验证**（极简 PATH 实测通过 + 当前真实 `agy 1.5.22` 会话调用 `github:get_me` 成功返回用户，0 次 401） | 恢复 `mcp_config.json` 中 `github.command` 为 `/opt/homebrew/bin/github-mcp-server` 并删 wrapper 脚本 |
| **D2（本机）** | `openviking-memory` 固定 Node 24 绝对路径 + 12s 硬截止预算保护 + `timeout: 15` | `~/.gemini/config/plugins/openviking-memory/{hooks.json,mcp_config.json,scripts/agy-hook.mjs}` | **离线实测已通过**（`node --check` 通过，极简 PATH 下 `pre-invocation` `1.39s` `rc=0`、`stop` `rc=0`、`mcp-proxy` 握手成功；待持续观察 7 天 `SIGKILL` 归零） | 在插件目录恢复原文件或重新安装官方插件 |
| **D4（本机）** | 清理 `settings.json` `"unsandboxed(*)"`、清空 `hooks.json` `orca-status`、无损拆分超 24KB 项目 `AGENTS.md`（39,961 B → 17,587 B）、清理 >60 天旧会话（296 个，释放 195.7 MB） | `~/.gemini/antigravity-cli/settings.json`、`~/.gemini/config/hooks.json`（备份 `.bak_20261203`）、`<LARGE_PROJECT>/{AGENTS.md,docs/rules/*.md}`（备份 `archives/AGENTS.md.bak_20261203`） | **目标运行态已验证**（`hooks.json={}` 校验通过；`AGENTS.md` 0 行丢失且低于 24 KB 上限 6,413 B；`agy conversations clean` 已回收 195.7 MB；仅受保护 profile 的 `/permissions` 需人工核对） | 分别用对应 `.bak_20261203` 备份文件覆盖还原 |

---

### 4.2 关键改造技术细节与复核结果

#### 1. `edynasty/agy-fast`（commits `c34c69c` + `cb28f2e`）Fail-Closed 版本锁定与 20k 预算极简 Schema 改造
- **改造动机**：① 上游 `INK-Q/agy-fast` 历史 Issues（`#115`、`#25`、`#110`、`#53`）反复出现 AGY 升级导致静态规则与工具行为失配、反向降效的问题；② Paseo ACP `ForceAllToolsEager` 触发 AGY `#1530`/`#2055` 共享 20k 预算在 `1,128 B` 处静默截断 `batch_search`（`1,252 B`）与 `apply_edits`（`1,264 B`）。
- **核心改动**：
  - `c34c69c`（14 文件，+674 / -376）：新增 `agy-version-pin.json`（锁定 `"1.5.22"`, `"exact"`, `"silentWhenDormant": true`）与 `src/utils/version-pin.ts`；将静态 `rules/AGENTS.md` 移至 `assets/routing-rules.md` 改由 `SessionStart` 仅激活态动态注入并关闭自动更新；休眠态 `SessionStart` 返回 `{}`、MCP `tools/list` 返回 `[]`、`--cli` 返回退出码 `2`；新增 `scripts/run-node20.sh` 自动跳过 `/usr/local/bin/node` (`v16.13.2`) 选用 `mise` Node 24；新增 `scripts/pin-agy.mjs` 与 `test/version-pin.test.ts`。
  - `cb28f2e`（4 文件，+70 / -13）：在 `mcp_config.json` 启用 `--schema-compat=minimal`（剥离 JSON Schema 范围关键字，运行时校验 100% 保留），精简 `src/mcp-server-core.ts` 中与 `SessionStart` 重复的 5 个工具 `description`，并在 `test/version-pin.test.ts` 新增单工具 `<= 950 B` 回归单测。
- **单工具 Schema 压缩前后实测对比（AGY 缓存格式 `{name, description, parameters}`）**：

| 工具 | 改造前 (`standard`) | 改造后 (`minimal` + 精简) | 降幅 | 与 `1,128 B` 截断线裕度 |
| :--- | ---: | ---: | ---: | ---: |
| `apply_edits` | `1,264 B` ❌ | **`903 B`** ✅ | `-28.6%` | `-225 B` |
| `batch_search` | `1,252 B` ❌ | **`808 B`** ✅ | `-35.5%` | `-320 B` |
| `run_checks` | `1,121 B` ✅ | **`619 B`** ✅ | `-44.8%` | `-509 B` |
| `read_slices` | `1,002 B` ✅ | **`564 B`** ✅ | `-43.7%` | `-564 B` |
| `quick_outline` | `587 B` ✅ | **`311 B`** ✅ | `-47.0%` | `-817 B` |
| **合计（5/5 工具）** | **`5,226 B`** | **`3,205 B`** | **`-38.7%`** | 同时降低 `#2155` 每轮未缓存工具税 |

- **实测结果**：
  - 极简 `PATH=/usr/bin:/bin` 下，Active（本机 `1.5.22` + `--schema-compat=minimal`）返回 5/5 工具（最大 `903 B`）、`batch_search` 与 `apply_edits(dryRun: true)` 均返回 `isError: false`、`SessionStart` 7,750 B（153ms）、`stderr` 为空；Dormant（模拟 `1.5.23`）返回 `tools: []`、`SessionStart: {}`（0 B）。
  - `tsc --noEmit`、`npm run build`、`test/version-pin.test.ts`（4/4）、`test/mcp-protocol.test.ts` 全部 schema/minimal-compat 断言、`agy plugin validate --strict`、`agy-fast doctor` 全部通过（注：上游依赖静态 `rules/AGENTS.md` 的 `updater`/`installer`/`bin-shim` 旧测试因本 Fork 主动移除静态规则目录而按预期不适用）。

#### 2. `github` MCP 401 修复（不落盘明文 Token）
- 新建 `0700` 权限脚本 `~/.gemini/config/bin/github-mcp-wrapper.sh`，在启动时执行 `TOKEN="$(gh auth token)"` 导出 `GITHUB_PERSONAL_ACCESS_TOKEN` 后 `exec /opt/homebrew/bin/github-mcp-server "$@"`。
- `~/.gemini/config/mcp_config.json` 移除字面量 `"!gh auth token"` 并指向该 wrapper。
- **实时验证**：在极简 `PATH=/usr/bin:/bin` 离线测试与当前真实 `agy 1.5.22` 会话中调用 `github:get_me` 均成功返回认证账户信息。

#### 3. `openviking-memory` 超时兜底与运行时固定
- 将 `hooks.json` 与 `mcp_config.json` 中裸 `node` 全部固定为 `~/.local/share/mise/installs/node/24/bin/node`，`SessionStart` / `PreInvocation` 超时调为 `15s`。
- `scripts/agy-hook.mjs` 引入 `HOOK_START_MS`、`SYNC_HOOK_DEADLINE_MS = 12000`、`remainingWallBudget(...)` 与幂等 `emit(payload, { exit: true })`，统一扣减 `withAgentHookLock` 等待时间，避免连接保活或锁+请求叠加超 10s 被 `SIGKILL`。

#### 4. Clash Verge 3 处网络栈优化
- `profiles/Merge.yaml` 与 `config.yaml` 新增 `keep-alive-idle: 15`、`keep-alive-interval: 15`；
- `config.yaml` 将 `tun.stack` 由 `gvisor` 改为 `mixed`；
- 订阅合入配置 `profiles/<SUBSCRIPTION_MERGE>.yaml` 将自定义直连灾备 `Fallback` 组 `interval` 由 `60` 缩至 `15` 并新增 `timeout: 3000`。
- **实时验证**：经由 Mihomo Unix Socket 复查，`keep-alive-idle: 15`、`keep-alive-interval: 15`、`tun.stack: Mixed` 已全部进入实时运行态。

#### 5. Paseo (`0.18.2`) 与 `antigravity-accounts` (`v0.4.0`) C 类综合调优
- **为什么放弃「空 `.gemini/config` 隔离探针」方案（实测否决，避免踩坑）**：在真实 profile 上实测用空 `.gemini/config` 跑 `agy -p /usage --output-format json` 仍耗时 **`6.39s`**（证明 ~6s 主因在 AGY 自身云端初始化而非 MCP 启动），且共享 `antigravity-cli` 时会触发 `plugin_data.go:53` 自动删除“未安装插件”的数据目录，存在破坏插件数据风险，故果断放弃。
- **落地的零风险根因调优**：
  - `antigravity-accounts` 4 处降频与串行化：`accounts.json` 将 `"backgroundRefresh"` 由 `"all"` 改为官方内置值 `"active"`（停掉每 15 分钟全账号 `sweepTimer` 扫描，与当前 `fallback.enabled: false` 匹配）；`server/accounts.ts` 将 `REFRESH_CONCURRENCY` 由 `3` 改为 `1`（彻底消灭多账号同毫秒并发探针撞 `.json.tmp`）；`index.server.ts` 将 `quotaTimer` 由 `3m` 调为 `10m`；`server/usage.ts` 将 `quotaFor` TTL 由 `60s` 调为 `300s`。预计减少后台 `agy -p /usage` 探针约 **85%–90%**。
  - `~/.paseo/config.json` 瘦身与防回收：**`agents.idleRuntimeCleanup: false`**（注意：Paseo `0.18.2` 严格 Schema `paseo.config.v1.json` 规定 `idleRuntimeCleanup` 位于 `agents` 下而非 `daemon` 下；初版曾误置于 `daemon` 导致重启校验报错 `Unrecognized key`，已修正至 `agents` 并经重启与 `paseo reload` 验证生效）；`daemon.browserTools.enabled: false`（释放 23 个 `browser_*` 工具 `12,584 B`）；关闭 2 个已停用 `devin` 的残留插件（`devin-usage-source`、`devin-provider`）；在 `agents.providers.antigravity.paseoTools.disabledTools` 屏蔽 11 个 `progress_*` 工具（释放 `10,321 B` 并消除 130+ 次 Sonar L2 审查，同时保留 `progress` 插件给其他 provider）；另安全归档 18 个已结束的非运行旧 Workspace（32 → 14，不触碰运行中 Agent 或本地代码目录）。
  - **重启后 20k Eager 预算实时验收**：`agy-fast_fast` 5/5 工具全部 Eager 存活（`3,230 B`，最大 `903 B`）且 `batch_search`/`apply_edits`/`run_checks` 均实测调用通过；`paseo` 43/43 工具全部存活（`24,592 B`，`0` 个 `browser_*`、`0` 个 `progress_*`，原先被裁掉的 `create_agent`/`send_agent_prompt`/`create_workspace`/`update_workspace` 全部恢复），总 Eager 体积从 `52,723 B`（丢 10 个）降至 **`27,822 B`（0 丢弃）**；`paseo daemon status` 从 `1500ms` 超时恢复为 **`250ms`**，新 worker 0 ERROR / 0 插件 RPC 超时。

#### 6. 本机脏配置、超长规则与历史存储清理
- **`~/.gemini/config/hooks.json`**：备份至 `hooks.json.bak_20261203`，置空为 `{}` 移除 `orca-status`，消除每次工具前后 `/bin/sh` fork 并规避 `#2136` 空 stdout 风险。
- **超 24 KB 项目 `AGENTS.md` 无损拆分**：备份原文件（`39,961 B` / 231 行）至 `archives/AGENTS.md.bak_20261203`，将三大长篇专题政策原样搬迁至 `docs/rules/{benchmark-policy.md,review-and-subagent-policy.md,release-and-backlog-policy.md}`，根 `AGENTS.md` 保留全部通用规范与三大专题硬红线摘要及必读路径，体积降至 **`17,587 B`**（低于 24 KB 上限 `6,413 B`），逐行校验 **0 行丢失**。
- **历史会话清理**：执行 `agy conversations clean --older-than 60d --keep-recent 100 --yes`，清理 296 个 >60 天旧会话，释放 **`195.7 MB`**（保留最近 100 个会话不动）。

---

### 4.3 上游 GitHub 提单与补评完整索引（全部已实测校验有效）

| 仓库 | 编号 | 类型 | 状态（2026-12-03） | 链接 | 核心主题 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| `google-antigravity/antigravity-cli` | `#2164` | 新建 Bug | `OPEN` | [Issue #2164](https://github.com/google-antigravity/antigravity-cli/issues/2164) | 并发 `agy acp` 写 `<tool>.json.tmp` 竞态 rename 失败回退 eager 加载 |
| `google-antigravity/antigravity-cli` | `#2165` | 新建 Bug | `OPEN` | [Issue #2165](https://github.com/google-antigravity/antigravity-cli/issues/2165) | Desktop `2.37.0` `language_server` 持续索引 CLI 会话失败（92.9% 日志） |
| `google-antigravity/antigravity-cli` | `#2166` | 新建 Bug | `OPEN` | [Issue #2166](https://github.com/google-antigravity/antigravity-cli/issues/2166) | 多工具轮次流式期打 `Created At` 但延迟至 SSE 结束才执行（2–5 分钟假卡顿） |
| `google-antigravity/antigravity-cli` | `#2169` | 新建 FR | `OPEN` | [Issue #2169](https://github.com/google-antigravity/antigravity-cli/issues/2169) | `agy usage` / `agy -p /usage` 等纯元数据命令跳过 MCP 与插件初始化 |
| `google-antigravity/antigravity-cli` | `#2133` | 补评数据 | `OPEN` | [Comment on #2133](https://github.com/google-antigravity/antigravity-cli/issues/2133#issuecomment-7366148741) | 补充 `1.5.22` macOS ARM64 L2/L3 审查统计（471 次 L3，0 次真阳性，2.3h 阻塞） |
| `google-antigravity/antigravity-cli` | `#1800` | 补评数据 | `OPEN` | [Comment on #1800](https://github.com/google-antigravity/antigravity-cli/issues/1800#issuecomment-7366149364) | 补充 4,927 次续调同间隔对照（`SAME_LOOP` vs `NEW_INVOC` 掉缓存率与 55.25M 浪费） |
| `google-antigravity/antigravity-cli` | `#1255` | 补评数据 | `OPEN` | [Comment on #1255](https://github.com/google-antigravity/antigravity-cli/issues/1255#issuecomment-7366149909) | 确认 `1.5.22` macOS ARM64 仍复现 `streamGenerateContent` `EOF` 重试 |
| `google-antigravity/antigravity-cli` | `#1720` | 补评数据 | `OPEN` | [Comment on #1720](https://github.com/google-antigravity/antigravity-cli/issues/1720#issuecomment-7366453450) | 补充单出口 IP 下 109 次 `99→0→99` 闪断与 21 次精确 Retro-hit 证据 |
| `google-antigravity/antigravity-cli` | `#1882` | 补评数据 | `OPEN` | [Comment on #1882](https://github.com/google-antigravity/antigravity-cli/issues/1882#issuecomment-7366454228) | 补充 `1.5.22` 长流 `unexpected EOF` 与 `stream idle timeout (10m0s)` 日志 |
| `Kel077/paseo-antigravity-console` | `#23` | 补评数据 | `OPEN` | [Comment on #23](https://github.com/Kel077/paseo-antigravity-console/issues/23#issuecomment-7366688272) | 补充 `Paseo 0.18.2 + v0.4.0 + agy 1.5.22` 60s 探针连环影响，建议开放 TTL 配置 |

---

## 5. 后续待办、升级 SOP 与复测分析方案

### 5.1 剩余人工核对与长期跟踪清单

| 优先级 | 待办项 | 预期收益 | 执行说明 |
| :---: | :--- | :--- | :--- |
| **P1** | 在当前受保护 profile 会话中执行 `/permissions` 核对 | 清除该 profile 可能残留的 `"unsandboxed(*)"` 告警 | 受安全边界限制未自动改写该目录，人工删一条即可 |
| **P2** | 稳定运行 3–7 天后按 5.3 节复测 Before vs After | 量化核验 `EOF`、Sonar L2/L3、`dbx` 退出码 1 与 Paseo 慢请求降幅 | 运行下方只读复核脚本对比优化前基线 |
| **P2** | 评估是否进一步压缩 OpenViking `PreInvocation` `6000ms` 预算 | 若偶发慢召回仍影响首响体感，可下调至 `1500–2000ms` | 先观察 3–7 天体感再决定 |
| **P3** | 跟踪上游修复发版与 Paseo `v0.19.0` 正式版 | 彻底根治 A/B 类底层问题与 Paseo ACP 慢请求 | 跟踪 4.3 节 10 项 Open Issues 与 `getpaseo/paseo` 发版；可按需禁用不常用插件（如 `gdocs`/`gdrive`/`gsheets`/`gslides`） |

### 5.2 `agy` 版本升级 SOP（当 `agy` 升至 `1.5.23+` 时）

1. **升级瞬间自动保护**：因 `agy-version-pin.json` 锁定 `"1.5.22"`，升级后 `agy-fast` 会自动进入完全静默休眠（`SessionStart` 返回 `{}`、MCP `tools/list` 返回 `[]`，零报错、零 token 开销）。
2. **核查新版官方修复清单**：先执行 `agy changelog` 并检查本报告 4.3 节各 Open Issue 状态：
   - 若 `#2133` / `#1823`（Sonar 白名单与 L3 误报）已修复：重新评估是否还需要 `agy-fast` 的批量编辑/搜索规则。
   - 若 `#2166`（多工具 Stream-Hold）已修复：可从 `assets/routing-rules.md` 移除对应限制条款。
   - 若 `#2169`（`agy usage` 跳过 MCP）已修复：可恢复 `antigravity-accounts` 较短的配额探测周期。
   - 若 `#2164`（`.json.tmp` 竞态）与 `#1255`（KeepAlive）已修复：复测日志错误是否归零。
3. **验证后解锁**：确认新版下 `agy-fast` 仍带来净收益且 `5/5` 工具行为正常后，执行：
   ```bash
   cd ~/IdeaProjects/me/agy-fast
   npm run pin:set current
   npm run pin:status
   ```
   重启或新建会话即重新激活。

### 5.3 下一周期复测指标对比模板（Before vs After）

建议稳定运行 **3–7 天**后，按同一口径重跑统计并填入下表：

| 复测维度 | 优化前基线（2026-12-03） | 优化后实测（待填） | 预期改善目标 |
| :--- | :--- | :--- | :--- |
| `github` MCP 401 失败次数 | `11 / 11 (100%)` | — | **归零（0 次）** |
| `PreInvocation` `SIGKILL` 次数 / p90 延迟 | `2 次` / `p90 = 8.0s` | — | **0 次 `SIGKILL`** |
| `acp-server` `: EOF` / `connection reset by peer` 次数 | `2,335 次` / `6 次`（16 次会话中断） | — | **大幅下降（长流静音断链消除）** |
| Sonar L2/L3 触发总次数与累计阻塞时间 | `L2 3,433 / L3 471`（~2.3h / 7 天） | — | **新会话 5/5 挂载生效后预计显著下降（目标 -40%~60%）** |
| `dbx` `mcp_manager.go:1461` 退出码 1 次数 | `2,692 次 / 5 天` | — | **重载 Paseo 插件后显著下降（目标 -70%~80%）** |
| Paseo `ws_slow_request` / 未使用 Provider 报错 | `1,963 次` / `400 次` | — | **未用 Provider 报错归零；RPC 慢请求大幅下降** |
| Desktop `language_server.log` `not found` 刷屏 | `15,193 行 (92.9%)` | — | **退出 `Antigravity.app` 后停止新增** |
| `settings.json` `Invalid "unsandboxed"` 告警 | `2,558 次` | — | **主/次 profile 归零** |
| Prompt Cache 总体命中率 / `NEW_INVOC` 掉率 | `94.78%` / `USER 38.0%` | — | **对比同间隔掉率与 `acp` 重载次数变化** |

#### 常用只读复核命令速查

```bash
# 1. 检查 agy-fast 版本锁状态与健康度
cd ~/IdeaProjects/me/agy-fast
npm run pin:status
./scripts/run-node20.sh ./scripts/install.mjs doctor

# 2. 检查 agy 版本与已启用插件
agy --version
agy plugin list

# 3. 检查最近 24h 主日志中的关键错误计数
python3 - <<'PY'
import glob, os, re, time
from collections import Counter
cutoff = time.time() - 86400
pats = {
    "eof": re.compile(r": EOF|unexpected EOF"),
    "conn_reset": re.compile(r"connection reset by peer"),
    "sir_l2": re.compile(r"sir_flash_lite"),
    "sir_l3": re.compile(r"severe_internal_risks_agy"),
    "mcp_tmp_race": re.compile(r"Failed to write server states, eagerly loading all tools"),
    "dbx_exit1": re.compile(r"Failed to close MCP session for dbx"),
    "unsandboxed": re.compile(r'Invalid "unsandboxed"'),
    "ov_killed": re.compile(r"openviking-memory_PreInvocation.*killed"),
}
c = Counter()
for p in glob.glob(os.path.expanduser("~/.gemini/antigravity-cli/log/acp-server-*.log")):
    if os.path.getmtime(p) < cutoff:
        continue
    text = open(p, errors="ignore").read()
    for k, r in pats.items():
        c[k] += len(r.findall(text))
for k, v in c.items():
    print(f"{k:16s}: {v}")
PY

# 4. 检查本仓库自研性能基准对比（agy-fast 内置）
cd ~/IdeaProjects/me/agy-fast
npm run benchmark
```
