# Antigravity (`agy 1.5.22`) 运行问题全量诊断、根因分析与处理记录（脱敏版）

> **文档用途**：系统归档 2026-12-03 对本机 `agy` CLI（`1.5.22`）、Desktop App（`2.37.0`）、Paseo（`0.18.2`）及本地代理链路的日志排查证据、根因归类、已执行处理、验证状态、回滚方式与后续复测基线，便于下一周期 Before/After 对比分析与版本升级后的回归评估。
>
> **数据脱敏说明**：本仓库（`edynasty/agy-fast`）为公开仓库，本文档使用通用 `~/` 或 `<PLACEHOLDER>` 表示本机路径，移除个人系统用户名、私有域名、内部仓库名、私有代理节点名、账号/会话 UUID 与凭据；公开 GitHub 链接和历史聚合统计保留用于追溯，统计疑点见 0.3 节。
>
> **署名**：neon
>
> **审核**：gpt-6.2-sol
>
> **审核日期**：2026-12-03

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
| 代理实时运行态 | Mihomo Unix Socket (`/var/run/clash-verge-service/users/<UID>/verge-mihomo.sock`) 与配置文件 | 验证分流命中链、KeepAlive 与 TUN 协议栈 |

> **采样边界说明**：原排查记录称，当前 profile 的私有 `antigravity-cli/log/` 目录受运行时安全边界保护，未直接读取；其 `transcript.jsonl` 则通过 `~/.gemini/antigravity-cli/brain/` 软链纳入统计。本次审核不越过该边界，也不把历史统计视为已独立重算。

### 0.3 审核结论、证据分级与未闭环统计

**审核结论：不能认定原稿全部正确。** 本轮核对本文内部算术、仓库现有版本锁与 MCP 配置/实现、公开问题描述及命令语义；修正可确认错误。原始日志、逐事件统计明细和原排查时运行态未随报告入库，相关历史数值和“已执行/已验证”状态均为原排查记录，不代表本轮逐项复验。Issue/补评属于报告来源，不等于官方确认根因；索引中的状态为历史快照。

| 待闭环项 | 本文可复算结果 | 审核处理 |
| :--- | :--- | :--- |
| 缓存分类次数 | `40 + 65 + 40 + 22 + 11 = 178`，与总述 `177` 不一致 | 保留原始记录并标注；缺逐事件 ID，不能假定去重或类别互斥 |
| 缓存分类重算量 | `2,016 + 1,874 + 884 + 470 + 328 = 5,572 万`，比总述 `5,525 万` 多 `47 万`；原占比合计 `100.8%` | 不据此确定各类占比或“70.4% 主因”；需统一统计窗口、分类与去重口径 |
| 工具失败分项 | `43 + 19 + 13 + 11 + 7 + 2 = 95`，比总述 `96` 少 1 次 | 标注 1 次未归类，不补造原因 |
| 未用 Provider 报错分项 | `300 + 50 + 47 = 397`，比总述 `400` 少 3 次 | 标注 3 次未归类 |
| Schema 体积口径 | 表内合计 `3,205 B`，历史运行态另记 `3,230 B`，相差 `25 B` | 分开记录，不混算；需同一工具命名与序列化口径才能比较 |

- **安全审查**：`0/471` 仅说明记录中没有 L3 `triggered=true`，没有人工真值标注，不能推出“100% 误报”；`8,300s ≈ 2.31h` 为各调用耗时之和，不是去重后的墙钟阻塞，也不能全部称为无效开销。
- **因果边界**：固定本地代理选择链只限制观测时刻的本地自动选路解释，不能证明历史所有请求出口 IP 相同，更不能直接证明 Google 内部副本路由。Retro-hit、多因素同时调优与单次重启验收均不能替代请求级取证或单变量对照。
- **适用边界**：`20,000 tokens` 与 schema 字节数不是同一单位；`1,121 B` 保留、`1,135 B` 丢弃只是该历史会话的边界观测，不存在已证明的通用 `1,128 B` 阈值。版本休眠在新进程初始化时判定，不会自动卸载已经运行的 MCP。
- **验收边界**：下文“目标运行态已验证”仅指原排查当时的短期冒烟；`EOF`、缓存命中率、首响延迟与错误率改善仍需按相同采样口径复测。不能将禁用可观测性工具、缩短探测周期或关闭 runtime 回收称为“零风险”。

---

## 1. 核心结论与因果总览

本机记录了三类体感问题（**工具调用卡顿**、**频繁掉缓存**、**工具报错与流中断**）。下文按 **A（AGY 客户端）/ B（上游服务）/ C（Paseo 宿主及插件）/ D（本机配置与代理链路）** 组织证据与候选解释；分类和图中连线不代表所有因果关系都已证实，证据强度以各节及 0.3 节为准。

```mermaid
flowchart TD
    S1["症状 1: Tool 调用卡顿 / 假卡死"]
    S2["症状 2: Prompt Cache 频繁掉缓存"]
    S3["症状 3: Tool 调用报错 / 对话断流"]

    A1["A1: Sonar L2/L3 串行审查 · 51.3% 走 L2, 471 次 L3 均未触发风险, 耗时合计约 2.3h"]
    A2["A2: 上游报告传输配置与 EOF 相关 · 本机断链位置未逐条证实"]
    A3["A3: 新轮边界与掉缓存相关 · 工具区块归因待请求级验证"]
    A4["A4: 多工具 Stream-Hold 屏障 · 291 批次假卡 2~5 分钟"]
    A5["A5: ACP MCP 并发 .json.tmp 竞态 · rename 失败回退 eager 加载"]
    A7["A7: Desktop 2.37 反向索引 CLI 刷屏 · 92.9% 日志为 not found"]

    B1["B1: 上游缓存路由差异假说 · 109 次闪断 + 21 次 Retro-hit，内部副本机制未证实"]
    B2["B2: 压缩与长空闲相关缓存损失 · 分类合计与总述不一致，比例待复核"]

    C1["C1: Paseo 频繁回收空闲 runtime (104次) · 触发 session/load 与重载"]
    C2["C2: usage 探针重复初始化 · 原测约 6.48s，周期取决于调用路径与 TTL"]

    D1["D1: github MCP 写 '!gh auth token' · 字面量传参致 11/11 全部 401"]
    D2["D2: Hook 锁与预算叠加、旧 Node 路径 · 首响 p90 非 Hook 专属耗时"]
    D3["D3: 双跳代理、KeepAlive 与 TUN 参数 · 断流影响待单变量复测"]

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
| Sonar L3 (`severe_internal_risks_agy`) 次数与耗时 | 471 次（L2 的 **13.7%**），p50 `6.42s` / p90 `8.55s` / max `10.01s`，累计 **3,126s**；`triggered=true` 为 **0/471**，非真阳率或误报率 | **A1** |
| 多工具 Stream-Hold 假卡顿批次（≥15s） | 270–291 批次，最长 **240s–290s**（实际执行 `<1s`–10s） | **A4** |
| `USER_INPUT → PLANNER_RESPONSE` 首响延迟 | 188 次，p50 `3.0s` / p90 `8.0s` / max `21.0s`，≥5s 占 **37.8%**，2 次 `SIGKILL` | **D2** |
| Prompt Cache 总体命中率 / 显著掉缓存重算量 | 原记录：4,927 次续调总体 **94.78%**；**177 次 / 5,525 万 tokens**，与分类合计 **178 次 / 5,572 万** 不一致，待原始明细复核 | **分类比例待复核** |
| 相同间隔（15–120s）同轮 vs 新轮掉缓存率 | `SAME_LOOP`: **0.0%–3.3%** vs `NEW_INVOC`: **18.9%–30.4%**（`USER_INPUT` 总体 **38.0%**） | **A3 + C1 + D2** |
| 缓存闪断与精确 Retro-hit | 原记录：**109 次** `99%→0%→99%` 闪断 + **21 次**回退到历史前缀（“94% 次轮恢复”的分母未注明） | **B1（机制假说）** |
| 网络/代理错误与会话硬中断 | `: EOF` **2,335 次**、`TLS timeout` 243 次、`connection refused` 78 次；**16/16** `ERROR_MESSAGE` 全为断流 | **A2 + D3** |
| 工具显式失败率 | 总述 96 / 10,152（**0.95%**），已列分项合计 **95 次**，另 **1 次待归类**；`github` MCP **11/11（100%）401** | **D1 + 调用错误；口径待闭环** |
| 后台静默噪音规模 | Desktop `language_server.log` **92.9%** 报错（15,193/16,351）；`dbx` `ListTools` 退出码 1 **2,692 次**；`unsandboxed` 告警 **2,558 次**；Paseo `ws_slow_request` **1,963 次** | **A5 + A7 + A8 + C2 + D4** |

---

## 2. 原始实测证据库

### 2.1 Tool 调用卡顿证据（4 层根因量化）

#### 证据 1：三段 Sonar 安全审查链串行执行（样本调用耗时合计约 2.3 小时）

`agy 1.5.22` 对每次工具调用按序执行 `agy_tool_safety`（本地规则）→ `sir_flash_lite`（云端 `MODEL_TIER_FLASH_LITE`）→ `severe_internal_risks_agy`（云端 `gemini-4-hydrogen-sonar`）：

- **总调用链统计（近 5–7 天 `acp-server-*.log`）**：
  - 本地检查 `agy_tool_safety`：**6,692 次**
  - 升级至云端 L2 (`sir_flash_lite`)：**3,433 次（51.3%）**，耗时 **p50 = 1.49s / p90 = 1.92s / max = 6.68s**，累计阻塞 **5,174 秒（1.44 小时）**
  - 二次升级至云端 L3 (`severe_internal_risks_agy`)：**471 次（占 L2 的 13.7%）**，每次打包 **20 万–30 万字符**整段会话轨迹，耗时 **p50 = 6.42s / p90 = 8.55s / max = 10.01s**，累计阻塞 **3,126 秒（52 分钟）**
  - **风险触发记录**：`triggered=true` 为 **0/471**。这不等于“100% 误报”或真阳率为零：尚无人工风险真值标注；上述时长为各次耗时合计，不能直接当作所有会话额外墙钟阻塞。
- **L2 高频触发原因分布**：

| 触发原因 (`agy_tool_safety`) | 触发次数 | 性质分析 |
| :--- | ---: | :--- |
| `unquoted_shell_operators` | **1,531** | 命令含 `\|`、`&&`、`>`、`;` 等常规 shell 管道/连接符 |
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

- **用户提问首响间隔**：188 次 `USER_INPUT → PLANNER_RESPONSE` 原记录 **p50 = 3.0s / p90 = 8.0s / max = 21.0s**，其中 **71 次（37.8%）≥5s**。该间隔包含宿主调度、Hook、模型请求等阶段，不能全量归因于 `PreInvocation`。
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
  - 同时记录了 3 处待验证配置因素：① Mihomo `keep-alive-idle: 0`、`keep-alive-interval: 0`；**不能仅凭 0 值断言禁用了 TCP KeepAlive**，需结合内核版本、`disable-keep-alive` 和实际 socket 选项；② TUN 为 `gvisor` 且系统代理 `7897` 同时开启，这本身不证明重复接管或故障；③ OpenViking 域名使用 `interval: 60s` 的 `Fallback` 组，缩短周期会增加探测流量。`#1255` 中的客户端传输问题与本机参数只是候选关联，不能据此确定所有 `EOF` 的断链位置。

---

### 2.2 Prompt Cache 掉缓存证据（5 类拆解与控制变量证明）

#### 总体基线（近 7 天 4,927 次续调）

- 总体缓存命中率：**94.78%**（缓存读取 **12.47 亿 tokens**，未命中 **6,873 万 tokens**）。
- 按模型档位拆分：`gemini-4-neon-xhigh` **95.23%** / `hydrogen-xhigh` **92.90%** / `carbon-high` **91.62%** / `opus-5-5-high` **49.67%**。
- 原总述记录 **177 次显著掉缓存事件 / 5,525 万 re-prefill tokens**；下表各项合计却为 **178 次 / 5,572 万**，口径未闭环。分类原值保留便于追溯，比例不应作为已经复核的归因结论：

| 掉缓存类别 | 原记录次数 / 样本 | 原记录掉缓存率 | 原记录重算 Token |
| :--- | ---: | ---: | ---: |
| 1. 上下文 512k 自动压缩 (`CHECKPOINT`) | 40 / 41 | **97.56%** | **2,016 万** |
| 2. 长空闲（≥3 分钟；≥30 分钟子组另记 81.4%） | 65 / 159 | 整组 **40.9%**；子组原记 23%–81%，分母未列 | **1,874 万** |
| 3. 新轮边界（`<3min` `NEW_INVOC`：用户消息 / 后台唤醒） | 40 / 237 | 整组 **16.9%**；原子组 USER 38.0% / BG 10.6% | **884 万** |
| 4. 同轮 `<3min` 未解释的缓存损失（候选上游因素） | 22 / 4,250 | **0.52%** | **470 万** |
| 5. 会话中途切模型 (`MODEL_SWITCH`) | 11 / 11 | **100.0%** | **328 万** |

#### 关键证据 A：样本不支持统一“5 分钟硬 TTL”，新轮边界与掉缓存相关

按两次请求间隔分桶，对比「同轮工具循环 (`SAME_LOOP`)」与「新轮边界 (`NEW_INVOC`)」。这是观察性分层比较，不是只改变轮次边界的随机/单变量实验；提示词、会话长度、Hook 与宿主重载仍可能混杂：

| 两次请求间隔 | 同轮循环 (`SAME_LOOP`) 掉率 | 新轮边界 (`NEW_INVOC`) 掉率 | 倍数差异 |
| :--- | ---: | ---: | ---: |
| `15–30s` | **0.8%** | **18.9%** | **~24×** |
| `30–60s` | **0.0%** (`0 / 192`) | **19.6%** | — |
| `60–120s` | **3.3%** | **30.4%** | **~9×** |

补充强证据：
- `USER_INPUT` 发生缓存 MISS 与 HIT 的中位请求间隔几乎完全一致（**76s vs 81s**），而 `5–30 分钟` 空闲仍保持 **68%–70%** 命中（实测隔 30 分钟连中 3 次、隔 36 分钟仍命中）。
- 与 `NEW_INVOC` 掉缓存相关的 4 类观察因素（机制证据强度不同）：
  1. **系统提示词重扫变更**：编辑/增删 `<skills>` 或 `AGENTS.md` 后，同轮仍命中，进入下一新轮重扫即立即 `cr=0`（编辑过元文件后新轮掉率 **36.0%** vs 常规 16.9%）。
  2. **多 `acp-server` 并发写盘竞态**：原日志记有 **9–10 次** `Failed to write server states, eagerly loading all tools`，并记录相隔 **39 微秒**的 worker 对同一 `resolve-library-id.json.tmp` 操作后出现 `ENOENT`。这支持共享临时文件竞态及 eager 回退；回退是否实际改变某次模型请求前缀，仍需请求级对照。首轮 MCP 尚未就绪、后续补齐 `<mcp_servers>` 也可能改变前缀。
  3. **Paseo 回收与重载**：3 份 `daemon.log` 原记 **104 次** `Collected idle agent runtime`；`<3min` 内的 3 次 `session/load` 样本均掉缓存。样本仅 3 次，不能外推必然掉缓存；`session/cancel` 与后续掉缓存同样仅是观察关联。
  4. **瞬态消息关联**：OpenViking 注入组原记掉率 **44.4%**（无注入组 16.8%），但未列样本量和混杂控制；`Reminder: work efficiently` 组为 **4/7（57.1%）**。不足以单独证明 Hook 或提示消息是根因。

#### 关键证据 B：缓存闪断与精确 Retro-hit（支持路由差异假说，非内部副本证明）

原排查时 Clash 的**本地代理选择链固定**，47 个会话仍记录 **109 次 `99%→0%→99%` 闪断**与 **21 次部分 Retro-hit**；“94% 次轮恢复”未提供分母。该现象与后端缓存可用性/路由差异相容，但固定选择链不等于历史出口 IP 逐请求不变，也不能排除前缀变化、模型路由或统计口径问题。没有服务端路由 ID 与请求前缀哈希，不能称“数学级实证”。

- **13 秒骤降 178,786 tokens 后 12 秒立刻恢复**：命中率 `98.1% → 55.5% → 99.3%`。
- **精确命中 10 分钟前旧前缀（误差 1 token）**：某会话 `step 41` 总量为 `96,648`，10 分钟后 `step 84` 缓存读从 `163,274` 精确回退到 **`96,649`**，紧接着下一轮立刻恢复 `179,334`。
- **近似命中历史长度**：原记录 `step 1252` 从约 446k 回落至 **283,650**（与 18 分钟前 `step 1094` 总量 283,652 差 2 tokens）；`step 885` 回落至 2 小时前 `step 796` 的 **233,811**。这是计数相近，不是证明读到了某个旧副本。
- **固定未命中输入量**：原记录每轮有约 **2,000–3,000 tokens** 未命中（相关 `#2155` / `#2052`）。仅靠 token 计数不能将差额全部定位为工具区块，也不能保证压缩工具 schema 将等量减少该差额。

---

### 2.3 Tool 调用错误与后台损耗证据

#### 2.3.1 前台工具显式错误（总述 96/10,152；已列分项 95 次）

| 工具 | 失败次数 | 失败明细与根因 |
| :--- | ---: | :--- |
| `read_file` | 43 | 39 次文件不存在、3 次触发保护目录边界、1 次 `StartLine > EndLine` |
| `edit_file` | 19 | 16 次 `target content not found`、3 次批量编辑区域重叠 |
| `manage_task` | 13 | 12 次对刚结束任务调用 `kill` (`status: DONE` 竞态)、1 次跨会话 task ID |
| `github` MCP | **11** | **11/11（100%）返回 `401 Bad credentials`**；查运行中 `github-mcp-server` 进程环境，`GITHUB_PERSONAL_ACCESS_TOKEN` 为字面量 `"!gh auth token"`（`agy` 不支持 `!cmd` 展开） |
| `mcp_paseo_*` | 7 | 4 次 `paseo_progress` 子命令误用、2 次调用已禁用的 `codex`、1 次 `sinceHours=744` 超上限 `720` |
| `dbx` MCP | 2 | 常规 SQL 字段缺失 / 漏传 `connection_id` |
| 总述与分项差额（未归类） | 1 | 仅为 `96 - 95` 的算术差额，真实事件及归属待原日志确认 |
| *另：`run_command`* | *(275 非零码)* | 多为正常单测/检索非零退出码；2 次超时被杀；**459 次**超 `WaitMsBeforeAsync` 转后台（叠加 `BG_WAKE` 10.6% 掉缓存风险） |

#### 2.3.2 后台高频错误与资源空转

| 后台异常 | 实测频次 / 规模 | 根因定位 |
| :--- | ---: | :--- |
| Desktop `language_server.log` 缺失 trajectory 刷屏 | **15,193 / 16,351 行（92.9%，431 个 CLI UUID）** | `Antigravity.app 2.37.0` 每 1–2 秒扫描 `conversation_summaries.db` 中 `CORTEX_TRAJECTORY_SOURCE_CLI`（449 条），但只查桌面存储目录，导致无限刷 `extract_searchable_content.go:54` |
| Auth 前重复跳过 plugin MCP 加载 | **3,569 次** | `agy acp` 启动阶段先加载 plugin MCP 再读取登录态，触发 `Not reloading plugin MCP servers` |
| `dbx` MCP `ListTools` 退出码 1 | **2,692 次 / 5 天**（含 `antigravity-accounts` 探针直接贡献 499+ 次） | 短命探测进程在 `initialize` 完成前关闭 stdin，`dbx-mcp` 报 `ConnectionClosed("initialize request")` 退出码 1（独立验证 `dbx-mcp` 正常握手可返回 20 个工具） |
| 废弃权限规则启动告警 | **2,558 次** | `~/.gemini/antigravity-cli/settings.json` 残留已废弃的 `"unsandboxed(*)"` |
| Paseo `daemon.log` 慢请求 & RPC 超时 | **1,963 次 `ws_slow_request`** + 3 次插件 RPC 超时 | `plugin.rpc.invoke` 510×（最高 204s）、`usage.list_reports` 317×（最高 20.8s）、`provider_subagents.list` 140×（最高 254s）、`fetch_agent_timeline` 84×（最高 254s）；`antigravity-accounts` 每 **60s** 拉起 `agy -p /usage`（实测哪怕 `agy usage --json` 单次也耗时 **6.48s** 且启动全部 MCP） |
| Paseo 后台轮询未启用 Provider 报错 | 总述 **400 次**；已列 `pi` 300、`claude` 50、`muse` 47，合计 **397**，余 **3 次待归类** | 原记录将其关联到 Provider 未显式置 `enabled: false`；是否因此停止报错需同口径复测 |
| 未登录/过渡态账号重复配额探测 | **800 次** | `rpcs_plugin_auth.go:110` 报错，并与活跃 worker 争抢 `.json.tmp` |
| 项目 `AGENTS.md` 硬截断 | **52 次** | 某项目 `AGENTS.md` 达 `39,961 B`，超出 `agy` `24,000 B` 上限，每次新轮截丢末尾 **15,973 B（40%）** |
| macOS Keychain 并发写入失败 | **16 次** | 多进程并发刷新 token 报 `exit status 45` 后才回退文件存储 |
| 本地会话存储膨胀 & 禁用插件残留 schema | **1.44 GiB**（494 DB / 495 brain dirs，296 个 >60 天） | `agy-fast doctor` 检出 Desktop 侧 24 个 MCP server 缓存（872.6 KiB），含 4 个已禁用插件残留 schema |

---

## 3. 责任归属四分法与根因分析（A / B / C / D）

### 3.1 A 类：AGY 客户端问题及相关上游报告（Issue 非官方定论）

| 编号 | 问题描述 | 已有官方 Open Issue | 本次新增提单 / 补评 | 合规边界 |
| :--- | :--- | :--- | :--- | :--- |
| **A1** | Sonar L2/L3 频繁送审；样本 471 次 L3 均未记录 `triggered=true`，不可据此计算误报率 | [#1823](https://github.com/google-antigravity/antigravity-cli/issues/1823), [#2104](https://github.com/google-antigravity/antigravity-cli/issues/2104), [#1892](https://github.com/google-antigravity/antigravity-cli/issues/1892), [#2133](https://github.com/google-antigravity/antigravity-cli/issues/2133), [#1999](https://github.com/google-antigravity/antigravity-cli/issues/1999), [#1886](https://github.com/google-antigravity/antigravity-cli/issues/1886), [#2131](https://github.com/google-antigravity/antigravity-cli/issues/2131) | 补评 [#2133](https://github.com/google-antigravity/antigravity-cli/issues/2133#issuecomment-7366148741) | 不绕过安全审查；仅在语义和权限不变时合并调用 |
| **A2** | `#1255` 报告客户端传输配置与 60–70s EOF 相关；本机 EOF 未逐条定位断链原因 | [#1255](https://github.com/google-antigravity/antigravity-cli/issues/1255), [#1882](https://github.com/google-antigravity/antigravity-cli/issues/1882), [#1563](https://github.com/google-antigravity/antigravity-cli/issues/1563) | 补评 [#1255](https://github.com/google-antigravity/antigravity-cli/issues/1255#issuecomment-7366149909) | 外层 TCP KeepAlive 只作用于对应 TCP 段，不等于修复 H2、HTTP 池化或上游应用层超时 |
| **A3** | `NEW_INVOC`/后台唤醒/瞬态提示掉缓存、空 `sessionId`、~2k tools 落出缓存、ACP 忽略压缩覆盖及 `session/load` 丢模型档位 | [#1665](https://github.com/google-antigravity/antigravity-cli/issues/1665), [#1800](https://github.com/google-antigravity/antigravity-cli/issues/1800), [#1752](https://github.com/google-antigravity/antigravity-cli/issues/1752), [#1664](https://github.com/google-antigravity/antigravity-cli/issues/1664), [#2155](https://github.com/google-antigravity/antigravity-cli/issues/2155), [#2052](https://github.com/google-antigravity/antigravity-cli/issues/2052), [#1812](https://github.com/google-antigravity/antigravity-cli/issues/1812), [#1555](https://github.com/google-antigravity/antigravity-cli/issues/1555), [#1460](https://github.com/google-antigravity/antigravity-cli/issues/1460) | 补评 [#1800](https://github.com/google-antigravity/antigravity-cli/issues/1800#issuecomment-7366149364) | 依赖官方修复；本机通过减少碎步提问、避免中途切模型与控制上下文长度缓解 |
| **A4** | 多工具批次流式期提前打 `Created At` 但阻塞执行至 SSE 结束（2–5 分钟假卡顿） | 原无对应单 | **新提 [#2166](https://github.com/google-antigravity/antigravity-cli/issues/2166)** | 规则约束不把 `update_steps` 与大段 `write_file` 塞在同一轮 |
| **A5** | 并发 `agy acp` 抢写 `<tool>.json.tmp` rename 竞态回退 eager；首轮缺 lazy MCP；auth 前加载 plugin MCP；ACP 共享 20k Eager 预算按体积静默截断大工具 | [#1874](https://github.com/google-antigravity/antigravity-cli/issues/1874), [#1733](https://github.com/google-antigravity/antigravity-cli/issues/1733), [#1530](https://github.com/google-antigravity/antigravity-cli/issues/1530), [#2055](https://github.com/google-antigravity/antigravity-cli/issues/2055)（竞态原无单） | **新提 [#2164](https://github.com/google-antigravity/antigravity-cli/issues/2164)** + **新提 FR [#2169](https://github.com/google-antigravity/antigravity-cli/issues/2169)** | 降频后台 `agy usage` 探针 + 错开冷启动 + 压缩 `agy-fast` Eager Schema ≤903 B 避开 20k 截断悬崖 |
| **A6** | macOS 多进程并发刷新 Keychain 报 `exit status 45` | [#1959](https://github.com/google-antigravity/antigravity-cli/issues/1959), [#1610](https://github.com/google-antigravity/antigravity-cli/issues/1610) | 已有主单 | Paseo 多账号 profile 已启用 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` |
| **A7** | Desktop `2.37.0` 持续索引 CLI 会话失败刷屏（92.9% 日志） | 原无对应单（仅反向 [#1672](https://github.com/google-antigravity/antigravity-cli/issues/1672)） | **新提 [#2165](https://github.com/google-antigravity/antigravity-cli/issues/2165)** | 主用 CLI/Paseo 时退出常驻的 `Antigravity.app` |
| **A8** | `AGENTS.md` `24,000 B` 硬截断、废弃 `"unsandboxed(*)"` 告警、及 `PreToolUse` 空 stdout 风险 | [#1863](https://github.com/google-antigravity/antigravity-cli/issues/1863), [#1035](https://github.com/google-antigravity/antigravity-cli/issues/1035), [#1247](https://github.com/google-antigravity/antigravity-cli/issues/1247), [#2136](https://github.com/google-antigravity/antigravity-cli/issues/2136) | 已有主单 | 清理配置 + 控制规则文件 ≤ 24 KB |

### 3.2 B 类：候选上游服务因素（内部缓存机制未证实）

| 编号 | 问题描述 | 已有官方 Open Issue | 本次补评 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| **B1** | 缓存闪断与 Retro-hit；多副本/路由差异是候选解释，不是已证实内部机制 | [#1720](https://github.com/google-antigravity/antigravity-cli/issues/1720), [#1533](https://github.com/google-antigravity/antigravity-cli/issues/1533) | 补评 [#1720](https://github.com/google-antigravity/antigravity-cli/issues/1720#issuecomment-7366453450) | 本地固定选择链不能排除全部网络、前缀与模型路由因素 |
| **B2** | 压缩与长空闲子组掉率升高；长流有 `unexpected EOF` / `502` / `10m idle timeout`，不能都归为缓存或服务端故障 | [#1882](https://github.com/google-antigravity/antigravity-cli/issues/1882), [#1563](https://github.com/google-antigravity/antigravity-cli/issues/1563) | 补评 [#1882](https://github.com/google-antigravity/antigravity-cli/issues/1882#issuecomment-7366454228) | 压缩/新会话会改变前缀并可能触发重算；不要将 150k–250k 主动压缩当作已经证明的缓存优化阈值 |
| **B3** | `429 RESOURCE_EXHAUSTED`、`fetchConfig` 超时、`play.googleapis.com` 503 | 上游容量/服务端瞬态 | — | 避免高思考档位大并发与会话中途切账号 |

### 3.3 C 类：Paseo 宿主及其插件问题

| 编号 | 问题描述 | 对应上游 Issue | 根因与归属 |
| :--- | :--- | :--- | :--- |
| **C1** | 空闲 `antigravity` runtime 回收重启（104 次）+ 慢请求（1,963 次）+ Relay 断连 | [getpaseo/paseo#10415](https://github.com/getpaseo/paseo/issues/10415), [#11190](https://github.com/getpaseo/paseo/issues/11190), [#10665](https://github.com/getpaseo/paseo/issues/10665)（以及 Antigravity ACP 系列 `#10527`/`#10528`/`#11125`/`#11580`/`#11828`） | Paseo `0.18.2` runtime 生命周期管理与大历史会话拉取开销；待 `v0.19.0` 正式版升级 |
| **C2** | `antigravity-accounts` 旧 TTL/调用路径允许较频繁的 usage 探测；单次原测约 6.5s，不能把每个定时器都称为“每 60s” | 补评 [Kel077/paseo-antigravity-console#23](https://github.com/Kel077/paseo-antigravity-console/issues/23#issuecomment-7366688272) + 新提 [antigravity-cli#2169](https://github.com/google-antigravity/antigravity-cli/issues/2169) | 探针关闭 stdin 与部分 MCP 退出相关；对整体超时、竞态影响仍需量化 |
| **C3** | 未用 Provider 报错；总述 400 次，分项仅能闭环 397 次 | 本机配置项 | 禁用未用 Provider 可停止相应新请求，不保证消除所有 Provider 报错 |
| **C4** | 后台 `git fetch` 失败（17 次）与 `gh api graphql` 刷新失败（8 次） | 低优先级噪音 | 归档会影响 workspace 可见性与后台行为，且不保证停止其他调度源；需单独核对 |

### 3.4 D 类：本机配置、外部插件与代理链路问题

| 编号 | 问题描述 | 根因 |
| :--- | :--- | :--- |
| **D1** | `github` MCP 100% 鉴权失败（401） | `~/.gemini/config/mcp_config.json` 写了 `"!gh auth token"`，AGY 不做 `!cmd` 展开（已禁用的 `ones` 同理） |
| **D2** | `openviking-memory` `PreInvocation` 阻塞 3–8s / `SIGKILL` + 裸 `node` 路径失效 | 锁等待（5s）+ 请求预算（6s）> 10s 超时且缺硬截止；裸 `node` 命中 `/usr/local/bin/node` `v16.13.2` 或 PATH 缺失 |
| **D3** | 代理 KeepAlive 参数、`gvisor` TUN 与 `Fallback` 60s 周期 | 待验证配置因素，不能断言未启用 KeepAlive，也不能据此确定双跳静音拆链为全部 EOF 根因 |
| **D4** | 废弃 `"unsandboxed(*)"`、超 24KB `AGENTS.md`、残留 `orca-status` hook、后台常驻 `Antigravity.app` | 配置历史遗留与双端并存 |

### 3.5 尚未定性项与实时会话根因追查记录（严格区分推测与实证）

1. **`dbx-mcp` 启动早期退出码 1 的完整归属（未定性）**：已实证 `antigravity-accounts` 探针强退直接制造 499+ 次，且独立测试 `dbx-mcp` 正常握手可稳定返回 20 个工具，仅在 `initialize` 完成前关闭 stdin 时退出码 1；但 `agy` 正常冷启动早期探测为何关闭 stdin 尚未拿到二进制级证据，故**暂未单开猜测性 Issue**。
   - **候选机制（未独立重放）**：原排查将静默丢工具关联到 Paseo 的 `ForceAllToolsEager` 与 AGY 共享 **20,000-token** 定制预算，并记录候选 Paseo **77 工具 / 47,497 B** 及按 schema 体积选择的现象。本文未附对应 AGY 源码、调用栈或全部请求体，硬编码位置、与 skills 的共享方式及 `truncateItemsToFit` 算法仍需上游确认。
   - **该历史会话的 14 字节保留/丢弃间隙**（候选 82 工具共 `52,723 B`，保留 72 工具 `35,271 B`、丢弃 10 工具 `17,452 B`；这是字节观察值，不是 token 预算换算）：
   - **实锤根因**：`agy acp` 对宿主通过 `session/new` 传入的 `paseo` MCP 服务器硬编码 `ForceAllToolsEager = true`，将 Paseo 全部 **77 个工具（47,497 B）** 强行塞进全局共享的 **20,000-token Eager 定制预算**（与 `<skills>` 等共享）。超出后 `truncateItemsToFit` 按单个工具 schema 字节数从小到大装入，超过截断线的大工具直接静默丢弃且不降级为 Lazy。
   - **精确 14 字节截断悬崖实测**（全会话 82 个 Eager 候选工具共 `52,723 B`，最终保留 72 个 `35,271 B`、丢弃 10 个 `17,452 B`）：
     - **全部保留（≤ `1,121 B`）**：`paseo` 69 个 + `agy-fast` 3 个（`quick_outline` `587 B`、`read_slices` `1,002 B`、`run_checks` **`1,121 B`**）。
   - **仓库已实施缓解（commit [`cb28f2e`](https://github.com/edynasty/agy-fast/commit/cb28f2e)）**：启用 `--schema-compat=minimal` 并精简工具描述，表内单工具最大值由 `1,264 B` 降至 **903 B**，总量由 **5,226 B** 降至 **3,205 B（-38.7%）**。该结果降低历史工具集合下的体积，不保证未来任意宿主工具集合都能全量装入。
     - **对照证实**：同会话 5 个 Lazy MCP（`github` 46 个、`openviking` 27 个、`chrome-devtools` 33 个、`dbx` 21 个、`context7` 2 个，共 129 个工具）**0 个被丢弃**。
   - **已执行修复（commit [`cb28f2e`](https://github.com/edynasty/agy-fast/commit/cb28f2e)）**：在 `edynasty/agy-fast` 开启 `--schema-compat=minimal` 并精简 5 个工具重复 `description`，将单工具最大值从 `1,264 B` 压至 **`903 B`**（低于截断悬崖 `>220 B`），总 schema 从 `5,226 B` 降至 **`3,205 B`（-38.7%）**。

---

## 4. 处理措施总账（改动、验证状态与回滚方式）

> **状态口径说明**：下表“已修改/已验证”转述原排查当时状态，不是本轮重新验收；短期冒烟不等于效果已量化。回滚应先比较当前文件，再使用确认过的逐文件备份，避免覆盖后续改动；会话清理没有已记录的恢复备份，不能承诺可逆。

### 4.1 全局处理矩阵

| 类别 | 处理项 | 改动位置 / Commit / 备份 | 当前状态 | 开关与回滚方式 |
| :--- | :--- | :--- | :--- | :--- |
| **A 类（上游）** | 提交 3 个新 Bug Issue + 1 个 FR + 3 条 Open Issue 补评 | `google-antigravity/antigravity-cli` `#2164`, `#2165`, `#2166`, `#2169`, `#2133`, `#1800`, `#1255` | **已提交并脱敏校验，上游待修复（全部 OPEN）** | 跟踪官方后续版本 Changelog |
| **A 类（临时缓解）** | 版本锁、动态规则、Node≥20 wrapper 与极简 schema | 本仓库 `c34c69c` / `cb28f2e`；插件软链 | 原记录新会话 5/5 工具；`3,230 B` 与表内 `3,205 B` 口径不同 | 优先停用插件；确认工作树与备份后在独立副本恢复目标版本并构建，不盲目反向提交或覆盖后续改动 |
| **B 类（上游）** | 补评 2 条服务端 Open Issue | `google-antigravity/antigravity-cli` `#1720`, `#1882` | **已提交并脱敏校验，上游待修复（全部 OPEN）** | 跟踪 Google 后端与 AGY 更新 |
| **B/D 类（网络）** | KeepAlive 参数设 `15s/15s`，TUN 改 `mixed`，Fallback 周期 `60s→15s` | Clash 配置及 `.bak_20261203_agy_net` | 原记录参数进入运行态；EOF 降幅未复测，不据旧 0 值断言原先禁用 KeepAlive | 比较当前配置后从逐文件备份还原并重载 |
| **C 类（上游）** | 补评 `antigravity-accounts` 配额轮询优化 | `Kel077/paseo-antigravity-console#23` | **已提交并脱敏校验，上游待修复（OPEN）** | 跟踪插件新版发布 |
| **C 类（本机配置）** | Paseo 配置 `agents.idleRuntimeCleanup: false`、关闭 `daemon.browserTools`（-12.6 KB / 23 工具）、禁用未用 Provider 与 2 个废弃 `devin-*` 插件、给 `antigravity` 屏蔽 11 个 `progress_*` 工具（-10.3 KB），并安全归档 18 个旧 Workspace（32 → 14） | `~/.paseo/config.json`（备份 `~/.paseo/config.json.bak_20261203_c_fix`） | **目标运行态已验证**（重启 Paseo + `paseo reload` 后 `status` 250ms 返回、0 ERROR、Paseo 43/43 核心工具含 `create_agent`/`create_workspace`/`send_agent_prompt` 全部救回，总 Eager `27,822 B` 0 丢弃） | 还原 `~/.paseo/config.json.bak_20261203_c_fix` 并执行 `paseo daemon restart` |
| **C 类（本机插件）** | active 刷新、并发 1、10m timer、300s TTL | accounts 配置备份及插件 3 个源码文件 | 原记录重启后短期 0 ERROR；长期探针/错误降幅未量化 | 源码缺少逐文件备份记录时，不直接 `git checkout --`；先保存当前差异，确认目标版本后仅恢复已知补丁 |
| **D1（本机）** | github MCP 动态 token wrapper | `~/.gemini/config/bin/github-mcp-wrapper.sh`（0700）与 MCP 配置 | 原记录联网 get_me 成功，非离线验证 | 恢复已知可用配置/备份；不要重新引入字面量 `!gh auth token`，避免删 wrapper 后留下无效命令 |
| **D2（本机）** | 固定 Node 24、12s 截止与 15s Hook timeout | OpenViking 插件 hooks / MCP 配置 / hook 脚本 | 原记录语法检查及短期调用通过；联网召回与长期 SIGKILL 未单独复验 | 先备份当前改动，再按已知版本恢复；重新安装可能覆盖其他本地补丁 |
| **D4（本机）** | 清理权限/Hook 配置、拆分超长规则与清理旧会话 | 对应配置备份、规则文件与历史存储 | 原记录释放 195.7 MB；其他项目规则语义未复核，受保护 profile 未改 | 配置和规则仅从已知备份恢复；旧会话未记录备份，不能将其清理称为可回滚 |

---

### 4.2 关键改造技术细节与复核结果

#### 1. `edynasty/agy-fast`（commits `c34c69c` + `cb28f2e`）Fail-Closed 版本锁定与 20k 预算极简 Schema 改造
- **改造动机**：AGY 升级可能改变兼容性；原会话曾丢弃 `batch_search`（`1,252 B`）和 `apply_edits`（`1,264 B`）。`ForceAllToolsEager` 与共享预算是原排查的机制解释，本文不将观察间隙中点 `1,128 B` 当作已证实阈值；相关上游 `#1530` / `#2055` 也不是本机机制的独立证明。
- **核心改动**：
  - `c34c69c`（14 文件，+674 / -376）：新增 `agy-version-pin.json`（锁定 `"1.5.22"`, `"exact"`, `"silentWhenDormant": true`）与 `src/utils/version-pin.ts`；将静态 `rules/AGENTS.md` 移至 `assets/routing-rules.md` 改由 `SessionStart` 仅激活态动态注入并关闭自动更新；休眠态 `SessionStart` 返回 `{}`、MCP `tools/list` 返回 `[]`、`--cli` 返回退出码 `2`；新增 `scripts/run-node20.sh` 自动跳过 `/usr/local/bin/node` (`v16.13.2`) 选用 `mise` Node 24；新增 `scripts/pin-agy.mjs` 与 `test/version-pin.test.ts`。
  - `cb28f2e`（4 文件，+70 / -13）：在 `mcp_config.json` 启用 `--schema-compat=minimal`（剥离 JSON Schema 范围关键字，运行时校验 100% 保留），精简 `src/mcp-server-core.ts` 中与 `SessionStart` 重复的 5 个工具 `description`，并在 `test/version-pin.test.ts` 新增单工具 `<= 950 B` 回归单测。
- **单工具 Schema 压缩前后实测对比（AGY 缓存格式 `{name, description, parameters}`）**：

| 工具 | 改造前 (`standard`) | 改造后 (`minimal` + 精简) | 降幅 | 比历史首个丢弃项 `1,135 B` 小（非通用裕度） |
| :--- | ---: | ---: | ---: | ---: |
| `apply_edits` | `1,264 B` | **903 B** | `-28.6%` | `232 B` |
| `batch_search` | `1,252 B` | **808 B** | `-35.5%` | `327 B` |
| `run_checks` | `1,121 B` | **619 B** | `-44.8%` | `516 B` |
| `read_slices` | `1,002 B` | **564 B** | `-43.7%` | `571 B` |
| `quick_outline` | `587 B` | **311 B** | `-47.0%` | `824 B` |
| **合计** | **5,226 B** | **3,205 B** | **-38.7%** | 不据此计算每轮缓存收益 |

- **实测结果**：
  - 原记录：极简 `PATH=/usr/bin:/bin` 下 Active 返回 5/5 工具（最大 `903 B`），`batch_search` 与 `apply_edits(dryRun: true)` 返回 `isError: false`，`SessionStart` 7,750 B / 153ms；模拟 `1.5.23` 时返回空工具列表与 JSON `{}`。**`{}` 不是 0 字节**；休眠仍有进程启动、版本探测和协议握手成本。
  - 原记录列有 `tsc --noEmit`、build、version-pin 4/4、MCP schema/minimal 断言、plugin validate 与 doctor 通过；同时承认 `updater` / `installer` / `bin-shim` 旧测试未通过或未适配。不能因此宣称全仓测试通过，“按预期不适用”也不等于测试通过。本次审核的实际检查以文末记录为准。

#### 2. `github` MCP 401 修复（不落盘明文 Token）
- 新建 `0700` 权限脚本 `~/.gemini/config/bin/github-mcp-wrapper.sh`，在启动时执行 `TOKEN="$(gh auth token)"` 导出 `GITHUB_PERSONAL_ACCESS_TOKEN` 后 `exec /opt/homebrew/bin/github-mcp-server "$@"`。
- `~/.gemini/config/mcp_config.json` 移除字面量 `"!gh auth token"` 并指向该 wrapper。
- **原实时验证记录**：极简 PATH 启动与真实会话 `github:get_me` 成功；这是访问 GitHub 的联网验证，不能称为离线测试。该次成功不代表所有 token 权限/后续刷新均已覆盖。
- **认证边界**：`gh auth token` 从当前用户环境获取凭据，不代表凭据不在 gh 既有存储中。极简 PATH 必须仍能解析到正确的 gh 可执行文件；本次未改动或重新验收该外部 wrapper。

#### 3. `openviking-memory` 超时兜底与运行时固定
- 将 `hooks.json` 与 `mcp_config.json` 中裸 `node` 全部固定为 `~/.local/share/mise/installs/node/24/bin/node`，`SessionStart` / `PreInvocation` 超时调为 `15s`。
- `scripts/agy-hook.mjs` 引入 `HOOK_START_MS`、`SYNC_HOOK_DEADLINE_MS = 12000`、`remainingWallBudget(...)` 与幂等 `emit(payload, { exit: true })`，统一扣减 `withAgentHookLock` 等待时间，避免连接保活或锁+请求叠加超 10s 被 `SIGKILL`。

#### 4. Clash Verge 3 处网络栈优化
- `profiles/Merge.yaml` 与 `config.yaml` 新增 `keep-alive-idle: 15`、`keep-alive-interval: 15`；
- `config.yaml` 将 `tun.stack` 由 `gvisor` 改为 `mixed`；
- 订阅合入配置 `profiles/<SUBSCRIPTION_MERGE>.yaml` 将自定义直连灾备 `Fallback` 组 `interval` 由 `60` 缩至 `15` 并新增 `timeout: 3000`。
- **实时验证**：经由 Mihomo Unix Socket 复查，`keep-alive-idle: 15`、`keep-alive-interval: 15`、`tun.stack: Mixed` 已全部进入实时运行态。

#### 5. Paseo (`0.18.2`) 与 `antigravity-accounts` (`v0.4.0`) C 类综合调优
- **不采用空 config 隔离探针的原因**：原排查记录空 `.gemini/config` 的 usage 耗时 **6.39s**，与原测 **6.48s** 接近。单次对照不能证明约 6s 全部来自云端初始化；但共享 `antigravity-cli` 数据且 config 中无插件清单时存在插件数据清理风险，因此不建议在真实 profile 上重复该实验。
- **已实施缓解与代价（效果待长期复测）**：
  - 原记录：`accounts.json` 的 `backgroundRefresh` 从 `all` 改为 `active`、`REFRESH_CONCURRENCY` 从 3 改为 1、`quotaTimer` 从 3m 改为 10m、usage TTL 从 60s 改为 300s。可减少或错开部分探针，但不能“彻底消灭”活跃会话与其他进程的竞态；**85%–90% 降幅未实测，不作为承诺**。代价包括配额显示更新较慢、全账号后台刷新减少。
  - 原记录：`agents.idleRuntimeCleanup: false`（并非 `daemon` 子项）；关闭浏览器工具与 2 个旧 devin 插件；屏蔽 11 个 `progress_*` 工具；归档 18 个旧 workspace（32→14）。注意：关闭回收增加常驻进程/内存，屏蔽工具减少相应能力和可观测性，归档改变列表与后台行为；不能保证消除历史 130+ 次安全审查。关于已按重启/重载验收的配置快照，仅保留为原记录，不据此宣称本轮再次验收。
  - **重启后 20k Eager 预算实时验收**：`agy-fast_fast` 5/5 工具全部 Eager 存活（`3,230 B`，最大 `903 B`）且 `batch_search`/`apply_edits`/`run_checks` 均实测调用通过；`paseo` 43/43 工具全部存活（`24,592 B`，`0` 个 `browser_*`、`0` 个 `progress_*`，原先被裁掉的 `create_agent`/`send_agent_prompt`/`create_workspace`/`update_workspace` 全部恢复），总 Eager 体积从 `52,723 B`（丢 10 个）降至 **`27,822 B`（0 丢弃）**；`paseo daemon status` 从 `1500ms` 超时恢复为 **`250ms`**，新 worker 0 ERROR / 0 插件 RPC 超时。

#### 6. 本机脏配置、超长规则与历史存储清理
- **全局 Hook 清理（原记录）**：将 `hooks.json` 置为 `{}` 会移除该文件里的全部 Hook，而非只删 `orca-status`。先确认没有其他所需 Hook；若仅需移除一个，应定向修改。`#2136` 中的空 stdout 风险与此操作的关系尚未独立核实。
- **超 24 KB 项目规则拆分（原记录）**：原文件 `39,961 B` / 231 行备份后，将专题规则移至 `docs/rules/*.md`，根 `AGENTS.md` 为 **17,587 B**（距 24,000 B 上限 **6,413 B**）。字节数下降不证明语义无损；专题文件是否在相关任务及时加载、摘要是否保留约束须另行确认。本次未访问该其他项目，不能复核“0 行丢失”。
- **历史会话清理**：执行 `agy conversations clean --older-than 60d --keep-recent 100 --yes`，清理 296 个 >60 天旧会话，释放 **`195.7 MB`**（保留最近 100 个会话不动）。

---

### 4.3 上游提单与补评索引（原排查记录；状态非实时承诺）

| 仓库 | 编号 | 类型 | 状态（2026-12-03） | 链接 | 核心主题 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| `google-antigravity/antigravity-cli` | `#2164` | 新建 Bug | `OPEN` | [Issue #2164](https://github.com/google-antigravity/antigravity-cli/issues/2164) | 并发 `agy acp` 写 `<tool>.json.tmp` 竞态 rename 失败回退 eager 加载 |
| `google-antigravity/antigravity-cli` | `#2165` | 新建 Bug | `OPEN` | [Issue #2165](https://github.com/google-antigravity/antigravity-cli/issues/2165) | Desktop `2.37.0` `language_server` 持续索引 CLI 会话失败（92.9% 日志） |
| `google-antigravity/antigravity-cli` | `#2166` | 新建 Bug | `OPEN` | [Issue #2166](https://github.com/google-antigravity/antigravity-cli/issues/2166) | 多工具轮次流式期打 `Created At` 但延迟至 SSE 结束才执行（2–5 分钟假卡顿） |
| `google-antigravity/antigravity-cli` | `#2169` | 新建 FR | `OPEN` | [Issue #2169](https://github.com/google-antigravity/antigravity-cli/issues/2169) | `agy usage` / `agy -p /usage` 等纯元数据命令跳过 MCP 与插件初始化 |
| `google-antigravity/antigravity-cli` | `#2133` | 补评数据 | `OPEN` | [Comment on #2133](https://github.com/google-antigravity/antigravity-cli/issues/2133#issuecomment-7366148741) | L2/L3 统计：471 次 L3 未记录 triggered=true，调用耗时合计约 2.3h，非误报率或墙钟耗时 |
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
| **P1** | 在受保护 profile 内人工核对 `/permissions` | 确认是否残留废弃权限规则 | 本轮不访问或改写受保护目录，先确认再定向删除旧规则 |
| **P2** | 稳定运行 3–7 天后按 5.3 节复测 Before vs After | 核验网络、审查、dbx 和宿主指标是否改善 | 下方脚本仅统计指定目录最近 24h 带时间戳匹配行，不能代替调用事件去重；须统一基线窗口和数据源 |
| **P2** | 评估是否进一步压缩 OpenViking `PreInvocation` `6000ms` 预算 | 若偶发慢召回仍影响首响体感，可下调至 `1500–2000ms` | 先观察 3–7 天体感再决定 |
| **P3** | 跟踪 A/B 类相关版本与 Paseo 发版 | 评估是否可以撤销本地缓解 | 不预设某个未来版本一定根治；修复与恢复工具能力均需逐项验证 |

### 5.2 `agy` 版本升级 SOP（当 `agy` 升至 `1.5.23+` 时）

1. **新进程的版本保护**：`agy-version-pin.json` 精确锁定 `1.5.22`；升级后新启动的 Hook/MCP 在初始化校验不匹配时进入休眠（`SessionStart` JSON `{}`、`tools/list` 空列表）。**已经运行的 MCP 不会被自动卸载**，须重启或重建相关会话。休眠不注入路由规则/工具，但不是零进程或零协议成本。
2. **核查新版官方修复清单**：先执行 `agy changelog` 并检查本报告 4.3 节各 Open Issue 状态：
   - 若 `#2133` / `#1823` 的相关安全审查开销已修复：重新评估批量工具的净收益，不能用“0 次风险触发”认定原审查全是误报。
   - 若 `#2166`（多工具 Stream-Hold）已修复：可从 `assets/routing-rules.md` 移除对应限制条款。
   - 若 `#2169`（`agy usage` 跳过 MCP）已修复：可恢复 `antigravity-accounts` 较短的配额探测周期。
   - 若 `#2164`（`.json.tmp` 竞态）与 `#1255`（KeepAlive）已修复：复测日志错误是否归零。
3. **先隔离验证，再正式解锁**：在独立测试副本中临时设定新版 pin，验证 5/5 工具及 Active/Dormant 行为；通过后才修改正式副本。不要为了验证直接放开生产版本锁。正式操作使用 Node≥20 wrapper，避免 npm 本身被旧 Node 启动：
   ```bash
   cd ~/IdeaProjects/me/agy-fast
   ./scripts/run-node20.sh ./scripts/pin-agy.mjs set current
   ./scripts/run-node20.sh ./scripts/pin-agy.mjs status
   ```
   然后重启或新建会话；工具是否重新挂载以真实新会话为准。

### 5.3 下一周期复测指标对比模板（Before vs After）

建议稳定运行 **3–7 天**后，按同一口径重跑统计并填入下表：
| 复测维度 | 优化前原记录 | 优化后实测（待填） | 验收口径 |
| :--- | :--- | :--- | :--- |
| `github` MCP 401 失败次数 | `11/11（100%）` | — | 对比认证成功率及失败次数；不是单次 get_me 即闭环 |
| 首响 / Hook 进程指标 | 首响 p90 `8.0s`、Hook `SIGKILL` 2 次 | — | 分别统计首响与 Hook 自身耗时；关注 SIGKILL 是否归零 |
| 网络错误日志 / 会话中断 | `: EOF` 2,335、reset 6；会话中断 16 次，源和窗口不同 | — | 同窗口比较频率与会话中断率，不承诺长流错误消除 |
| Sonar L2/L3 调用与耗时 | L2 3,433 / L3 471，调用耗时合计约 2.3h | — | 按工具调用量、模型与任务类型归一化；40%–60% 降幅尚未验证 |
| dbx MCP 退出日志 | 2,692 次 / 5 天 | — | 区分正常退出、初始化提前关闭及真正握手失败；70%–80% 降幅尚未验证 |
| Paseo 慢请求 / 未用 Provider 报错 | 1,963 / 总述 400（分项 397） | — | 同窗口复测，并先闭环 Provider 差额 |
| 工具暴露与驻留成本 | agy-fast 原记 5/5、Paseo 43/43 | — | 检查必需工具、屏蔽工具的能力代价，以及关闭回收后的进程/内存 |
| Desktop `language_server.log` `not found` 刷屏 | `15,193 行 (92.9%)` | — | **退出 `Antigravity.app` 后停止新增** |
| `settings.json` `Invalid "unsandboxed"` 告警 | `2,558 次` | — | **主/次 profile 归零** |
| Prompt Cache 总体命中率 / `NEW_INVOC` 掉率 | `94.78%` / `USER 38.0%` | — | **对比同间隔掉率与 `acp` 重载次数变化** |

#### 指定日志目录的只读快速复核（非完整 Before/After 统计）

```bash
# 1. 检查 agy-fast 版本锁状态与健康度
cd ~/IdeaProjects/me/agy-fast
./scripts/run-node20.sh ./scripts/pin-agy.mjs status
./scripts/run-node20.sh ./scripts/install.mjs doctor

# 2. 检查 agy 版本与已启用插件
agy --version
agy plugin list

# 3. 最近 24h 带时间戳日志的匹配行数；非去重调用数、退出码计数或全 profile 总量
python3 - <<'PY'
import glob, os, re, time
from collections import Counter
from datetime import datetime
now = time.time()
cutoff = now - 86400
# 仅访问显式选定的目录；多个目录以 os.pathsep 分隔，不扫描受保护 profile。
roots = os.environ.get("AGY_LOG_DIRS", "~/.gemini/antigravity-cli/log").split(os.pathsep)
pats = {
    "eof": re.compile(r": EOF|unexpected EOF"),
    "conn_reset": re.compile(r"connection reset by peer"),
    "sir_l2": re.compile(r"sir_flash_lite"),
    "sir_l3": re.compile(r"severe_internal_risks_agy"),
    "mcp_tmp_race": re.compile(r"Failed to write server states, eagerly loading all tools"),
    "dbx_close_error": re.compile(r"Failed to close MCP session for dbx"),
    "unsandboxed": re.compile(r'Invalid "unsandboxed"'),
    "ov_killed": re.compile(r"openviking-memory_PreInvocation.*(?:killed|SIGKILL)"),
}
iso = re.compile(r'^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)')
klog = re.compile(r'^[IWEF](\d{2})(\d{2})\s+(\d{2}:\d{2}:\d{2}(?:\.\d+)?)')
c = Counter({k: 0 for k in pats})
seen = set()
files = skipped = in_window = 0
for root in filter(None, roots):
    for p in glob.glob(os.path.join(os.path.expanduser(root), "acp-server-*.log")):
        real = os.path.realpath(p)
        if real in seen or os.path.getmtime(p) < cutoff:
            continue
        seen.add(real)
        files += 1
        with open(p, encoding="utf-8", errors="replace") as log:
            for line in log:
                stamp = None
                m = iso.match(line)
                k = klog.match(line)
                try:
                    if m:
                        stamp = datetime.fromisoformat(m[1].replace("Z", "+00:00")).timestamp()
                    elif k:
                        year = datetime.fromtimestamp(now).year
                        stamp = datetime.strptime(f"{year}{k[1]}{k[2]} {k[3]}", "%Y%m%d %H:%M:%S.%f" if "." in k[3] else "%Y%m%d %H:%M:%S").timestamp()
                        if stamp > now + 86400:
                            stamp = datetime.fromtimestamp(stamp).replace(year=year - 1).timestamp()
                except ValueError:
                    stamp = None
                if stamp is None:
                    skipped += 1
                    continue
                if not cutoff <= stamp <= now:
                    continue
                in_window += 1
                for key, pattern in pats.items():
                    c[key] += bool(pattern.search(line))
print(f"files={files} in_window_lines={in_window} skipped_unparsed_lines={skipped}")
for key in pats:
    print(f"{key:16s}: {c[key]}")
PY

```

> 该脚本按每行时间戳过滤，不再以“文件最近修改”冒充“整文件日志都属于 24h”；无时间戳/无法解析的行跳过并显式报告。Klog 无年份/时区，按本机年份与时区解释并处理跨年；跨主机或跨时区统计应使用统一带时区时间戳。`dbx_close_error` 仅是关闭报错匹配行，不等于退出码 1 事件数。缓存命中率、Sonar 唯一调用/耗时和会话中断率需单独重算。
>
> `npm run benchmark` 会执行性能工作负载，不属于只读日志复核；本轮审核不运行完整基准，也不将其结果当作 After 生产数据。

---

## 6. 本轮审核记录

- 署名：**neon**；审核：**gpt-6.2-sol**；日期：**2026-12-03**。
- 4.3 节的 4 个新 Issue 与 6 条补评已通过 GitHub API 读取；补评归属匹配，10 个父 Issue 在本次读取时均为 OPEN。该检查只核实链接、归属和当时状态，不替代机制与统计数据验证。
- 仓库版本锁与 MCP 配置/实现已对照；其他项目、受保护 profile、历史日志及运行中服务未在本轮修改或重新验收。
- 数字口径疑点集中列于 0.3 节；没有逐事件证据时，不将其修饰为已经证实的总数或根因。
- 验证范围为本文嵌入脚本的语法及临时日志夹具、Markdown 结构和版本锁定向测试；不运行生产调优、全量基准或全仓测试。
