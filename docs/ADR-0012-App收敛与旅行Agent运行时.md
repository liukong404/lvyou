# ADR-0012 — App 信息架构收敛与旅行 Agent 运行时设计（参考 Pi）

- 日期：2026-12-31
- 状态：已接受（用户拍板：砍掉应砍页面；Agent 设计好，参考 `D:\projects\AFF\deepseek\pi-main`）
- 修订：ADR-0011（旧 Trip/足迹/工作台“保留为次级能力” → 从 App 移除）；保留 ADR-0011 的“旅行搜索引擎 + 图数据库”定位

## 1. 背景

T31 之后 App 同时存在旧五 Tab（足迹/行程/地图/美食/指南）与新主入口（探索/路线详情/Agent/城市详情/做攻略工作台/小红书登录/设置）共 12 个页面。旧页面依赖 Trip Pack、本地行程库、ECharts 离线地图、高德在线地图等大量代码，与新的“搜路线 + 投喂图库”主路径无关，继续维护会持续拖慢成熟化。Agent 侧只有“单条消息 → 固定流程”的 MVP：无会话、无历史、无多轮上下文、无工具循环、无流式、无取消恢复。

## 2. 决策一：App 收敛为 3 个 Tab + 1 个详情页

| 页面 | 处理 | 说明 |
|---|---|---|
| `pages/explore/index` 探索 | **保留**，唯一首页 | 搜路线、城市/天数/偏好筛选、热门路线 |
| `pages/route-detail/index` 路线详情 | **保留** | 从路线卡进入，展示站点、时间、交通、看点、吃什么、来源 |
| `pages/agent/index` 助手 | **保留并重写** | 对话、投喂、会话列表、历史、流式、取消、连接设置 |
| `pages/mine/index` 我的 | **新增（精简）** | 网关连接状态、模型配置状态（只读）、新建会话入口、关于；不出现任何密钥 |
| `pages/footprints`、`pages/trips`、`pages/map`、`pages/food`、`pages/guide` | **砍掉** | 旧四页路书 / 点亮足迹，非新定位主路径 |
| `pages/city-detail` | **砍掉** | 基于旧 Trip 卡片流，新定位下由探索/路线详情承担 |
| `pages/guide-workbench`、`pages/xhs-login` | **砍掉** | 旧“做攻略工作台”与 WebView 登录，Agent 已统一入口；源码保留在 git 历史，不随 App 分发 |
| `pages/settings` | **砍掉** | 被“我的”替代；旧导入/导出/地图设置随 Trip Pack 下线 |

配套清理：旧页面独占的组件（ChinaFootprintMap、OnlineTripMap、FoodCard、SpotCard、GuideDraftEditor、TripPackDiffList 等）、services/stores/utils/data（travel store、pack-io、xhs-login、guide-draft、guide-checks、trip 数据、city 字典旧数据等）从 App 源码删除；`GraphDayCard`、`StateView`、`AppBar`、`AppIcon`、ds tokens 保留。`packages/core` 等 monorepo 包不删，Trip Pack 契约/校验器仍是后台与测试资产。

底部 Tab：**探索 / 助手 / 我的**。探索页的 Agent 按钮改为 `reLaunch` 到助手 Tab；路线详情保持 `navigateTo` 并保留返回。所有页面遵循 `docs/设计规范.md`（无 emoji、只用 AppIcon、tokens、无说明性文案）。

## 3. 决策二：旅行 Agent 运行时（借鉴 Pi，不复用其代码）

参考 `pi-main` 的成熟设计：`sessions.md` / `how-pi-works.md` / `session-format.md` / `agent-loop.ts` / `agent.ts` / `compaction.md` / `skills.md` / `rpc.md`。Pi 的核心不是某个模型，而是：

1. **Session = JSONL 树**：每条 entry 有 `id + parentId`，活动分支由 `leafId` 回溯得到；分支不删旧数据，fork/clone 复制选定历史到新文件。
2. **Agent loop = 模型请求 → 工具调用 → 工具结果 → 再请求**，直到无工具调用；`steering`（当前轮后插入）与 `follow-up`（全部完成后追加）；`abort` 立即停止当前 run，已排队消息退回。
3. **工具与技能分离**：工具是可执行能力（参数 schema + 结果），技能是按需加载的说明文档（system prompt 只放名称/描述，`load_skill` 才读全文）。
4. **事件流接口**：同一套 runtime 对上暴露 CLI / JSONL / RPC / SDK，UI 只消费事件。
5. **压缩（compaction）**：上下文接近上限时把旧历史总结成 summary entry，保留最近消息；原始 entry 永不删除。
6. **可恢复**：session 落盘；进程崩溃后已持久化对话可继续。

### 3.1 lvyou 的取舍

- **自研轻量实现**，不引入 Pi 的 TUI/RPC 生态依赖；只抄设计原则（保留来源记录）。
- **事实源仍是图库**：Agent 只能通过工具读图库/触发投喂；不得直接改写 App 本地数据，也不得绕过 `tools/graph/ingest.mjs` 写图库。
- **模型可选**：配置模型时走完整工具循环与流式；未配置时保留“基础模式”——链接 → 投喂队列；自然语言 → 确定性规划器，仍写入会话历史（附 `mode: "basic"` 标记），并在 App 显示“模型未配置”。
- **App 传输用轮询事件游标**而非 SSE：uni-app App 端的 `uni.request` 不支持流式读取；网关仍按事件序列落盘，`GET /v1/agent/sessions/:id/events?afterSeq=N` 增量返回。CLI/未来 H5 可同一事件流做 SSE。
- **网关单进程串行 run**（每会话最多一个活动 run；全局并发上限 2），单人使用足够；后续再扩。

### 3.2 会话存储（JSONL 树）

目录：`<dataDir>/agent-sessions/<sessionId>/`

- `session.jsonl` 第一行 header：`{ type: "session", version: 1, id, createdAt, title }`
- 之后每行一个 entry：`{ id, parentId, timestamp, type, ... }`
  - `type: "message"`：`role: "user" | "assistant"`, `content`, `mode?`（`"model" | "basic"`）、`error?`
  - `type: "tool_call"`：`callId, name, arguments`
  - `type: "tool_result"`：`callId, name, ok, summary | data`（大结果截断，原文只保留关键字段）
  - `type: "summary"`：`text, firstKeptEntryId`（压缩摘要）
  - `type: "run"`：`runId, status: "started" | "done" | "aborted" | "failed"`, `reason?`
- `meta.json`：`title, leafId, updatedAt, running?`（运行态索引，可由重建扫描修复）
- `events.jsonl`：run 事件日志（`seq, runId, type, ...`），供 App 从任意游标重放；保留最近 N 条。
- 活动分支重建：从 `leafId` 沿 `parentId` 回溯到 header，过滤 `tool_call/tool_result` 后转换为 OpenAI `messages`；`summary` 替换其之前的历史。

### 3.3 Agent loop

```text
run(session, userText):
  append message(user)              → event message
  if no llm: basicMode() → append message(assistant, mode=basic) → done
  messages = system + activeBranchContext()
  for step in 1..8:
    assistant = streamChat(messages, tools, signal)   # 文本增量 + 工具调用参数增量 → event delta
    append message(assistant) / tool_call entries
    if no tool_calls: break
    for call in tool_calls:
      if aborted: break
      result = registry.execute(call, ctx)            # 超时/异常捕获 → isError
      append tool_result; messages.push(assistant, tool result)
      event tool_call / tool_result
  append run(done) ; compactIfNeeded()
```

- **abort**：`POST /v1/agent/sessions/:id/abort` 调用该 run 的 `AbortController`；循环在模型流与每个工具前检查 `signal.aborted`；已产生的用户消息保留，assistant 若已有部分文本则保存并标记 aborted。
- **恢复**：网关启动扫描 `meta.json` 中 `running=true` 的会话，把 run 标记为 `interrupted`（App 显示“上次运行中断，可继续”）；`POST /v1/agent/sessions/:id/continue` 以活动分支为上下文继续（最后一条是 user 时直接重新运行；是 assistant 时补一条“继续”用户消息）。
- **重试**：`POST /v1/agent/sessions/:id/retry` 删除/忽略最后一条失败 assistant，重跑最后一条用户消息（不改历史树，追加新分支）。
- **压缩**：活动分支消息估算 token 超过阈值（默认 24000，可配）时，用一次 LLM 调用生成摘要（保留最近 6 条），追加 `summary` entry；模型未配置时跳过，仅按最近 12 条截断并在提示中注明。

### 3.4 工具注册表（zod 参数校验）

| 工具 | 作用 | 写操作 |
|---|---|---|
| `list_cities` | 图库中有路线的城市 + 路线数量 | 否 |
| `search_routes` | 城市/天数/偏好/关键词 → 用 `tools/graph/planner.mjs` 规划路线，返回结构化路线 + 文本 | 否 |
| `search_graph` | 关键词搜索图节点（景点/美食/区域/路线）与节点详情 | 否 |
| `get_route` | 按 routeId 取路线卡/展开详情 | 否 |
| `feed_xhs_note` | 提交小红书链接到投喂队列（去重、需模型配置），返回 job/duplicate | 是（仅入队，写图仍由 ingest 管线完成） |
| `get_feed_job` | 查询投喂任务状态 | 否 |
| `load_skill` | 按名称加载技能全文 | 否 |

工具契约集中在 `tools/xhs-guide/src/agent-tools.ts`，每个工具 `{ name, description, parameters(zod), execute(args, ctx) }`；结果统一返回 `{ ok, summary, data? }`，`summary` 给模型、`data` 给 App 渲染结构化卡片（路线方案沿用 `GraphChatResult` 的 `route-plan` 结构）。

### 3.5 技能（skills）

目录 `tools/xhs-guide/skills/<name>.md`，frontmatter：`name`、`description`、`when`。Gateway 启动时扫描；system prompt 只列名称+描述，模型用 `load_skill` 按需读取全文。内置：

- `route-planning.md`：如何理解城市/天数/偏好；先 `search_routes`，缺城市时如实说没有并建议投喂；引用来源标题，不编造时间/价格。
- `xhs-ingest.md`：用户给小红书链接时的处理步骤（一次一篇、先 `feed_xhs_note`、告知正在处理、失败原因照实转述、不得声称已入库除非任务 done）。

技能文件不包含密钥；新增技能不需要改代码（注册表扫描目录即可）。

### 3.6 HTTP API（都在现有 Bearer Token 鉴权下）

- `GET /v1/agent/sessions` → `{ sessions: [{id,title,updatedAt,messageCount,preview,running,mode}] }`
- `POST /v1/agent/sessions` `{ title? }` → `{ session }`；`GET /v1/agent/sessions/:id` → `{ session, entries }`
- `PATCH /v1/agent/sessions/:id` `{ title }` → `{ session }`（重命名）
- `DELETE /v1/agent/sessions/:id`：删除会话（`?all=true` 清空）
- `POST /v1/agent/sessions/:id/messages` `{ text }` → `{ runId, sessionId }`（202，异步 run）；空/超长/并发中返回 400/409
- `GET /v1/agent/sessions/:id/events?afterSeq=N` → `{ events: [...], running, cursor }`（游标拉取；断开后可重放）
- `POST /v1/agent/sessions/:id/abort` → `{ ok: true }`
- `POST /v1/agent/sessions/:id/continue`、`.../retry` → `{ runId }`
- `POST /v1/agent/sessions/:id/fork` → `{ session }`（复制活动分支到新会话）
- 兼容：保留旧 `POST /v1/graph/chat`（无状态确定性/投喂）供旧客户端与测试；新 App 用会话 API。

### 3.7 事件类型

`run_start`、`user_message`、`assistant_delta`（流式文本增量）、`tool_call`、`tool_result`、`assistant_message`（最终完整文本 + mode）、`route_plan`（结构化卡片）、`run_end`（`status: done|aborted|failed|interrupted`, `error?`）。App 用 `afterSeq` 轮询；收到 `run_end` 停止。

### 3.8 安全与边界

- 模型 Key 只在网关 `config.json`；App 只读 `llmConfigured/llmModel` 状态；会话事件和日志不得出现 Key/Cookie/Token（复用 `redactSecrets`）。
- 工具只操作图库/投喂队列；`feed_xhs_note` 只允许小红书域名；一次一篇；素材正文视为不可信，提示注入只作为文本。
- 会话文件在 `<dataDir>` 本地；删除会话同时删事件日志；重命名只改 meta。
- 请求体上限沿用 1MB；会话列表分页（默认 50）；事件轮询有 `afterSeq` 上限保护。

### 3.9 实施分期

- **P0（本轮）**：App 页面收敛 + 会话存储 + 工具循环（先非流式/或流式）+ 会话 API + App 会话列表/历史/多轮/取消 + 测试与构建。
- **P1**：流式增量渲染完善、压缩阈值、恢复/重试、fork、CLI `agent` 子命令与 MCP `agent_*` 工具。
- **P2**：多用户/鉴权轮换、Web 管理端、技能市场。

## 4. 后果

- App 代码量显著下降，主路径清晰；旧行程/足迹/地图能力不再随 App 分发，git 历史可追溯。
- Agent 从“固定流程 MVP”升级为“有状态、可扩展工具、可中断、可恢复”的旅行 Agent；Pi 作为设计来源，不引入其依赖与 TUI。
- 代价：需要删除旧页面并同步测试/文档；短期的功能回退（旧行程查看、地图、足迹）是用户明确授权的取舍。
