# AGENTS.md — 任务与 Agent 协作文档（文档驱动开发）

> 项目：lvyou（城市攻略 / 旅行记录手机 App）｜ 载体：**Android App（目标机小米 15）** ｜ 版本：**v1.4（2026-12-31：小红书登录与“做攻略”链路 ADR-0008，新增 T27/T28，做攻略升为 P0）**
> 本文件是**任务与协作的唯一事实源**；必读顺序：`本文件 → docs/功能需求文档.md（v1.3）→ docs/ADR-0001…0007 → docs/设计规范.md（v1.3）→ docs/架构设计.md（v1.3）→ docs/路书整理Agent规范.md（v1.2）→ docs/调研报告-手机载体路线.md`

---

## 0. 文档驱动开发约定（必读）

1. **先文档，后代码**：任何功能开工前先在 PRD 补/确认 FR 条目、在本文件 §3 更新任务状态；完成后把结论**回写**到对应文档。
2. **文档即归档**：新会话/新 Agent 进场按 §0 的顺序读文档即可恢复全部上下文，不再重新调研已定结论。
3. **状态机**：`⬜ 未开始 → 🔄 进行中 → ✅ 完成 → 归档（移入 §5）`；阻塞时写明阻塞原因。
4. **决策记录**：重要取舍写成 `docs/ADR-*.md`，并在 §4 记一行；**修订旧决策写新 ADR 或明确标注，不静默覆盖**。
5. **事实优先**：工具不可用（如 `web_search` 402）时用替代通道（`web_fetch` + cn.bing / shields.io），并在文档标注限制。
6. **完成定义（DoD）——成熟产品标准，不是 demo**：任务标 ✅ 前必须全部满足：
   - 对应 FR 验收标准满足；正常/加载/空/错误/离线降级状态齐全（适用时）；
   - **UI 无 emoji**；图标全部走 `AppIcon`（Lucide）；颜色/间距/字号/圆角/动效全部用 design tokens；
   - 通过设计走查（`docs/设计规范.md` §9 检查清单）；
   - 核心逻辑有单元测试；关键流程有 E2E 或小米 15 真机走查；性能在预算内；
   - 无占位文案/TODO/死代码；错误信息可读、数据可恢复；异常有日志；
   - 文档回写（PRD / ADR / CHANGELOG / 本文件状态）。
7. **前端红线**：**禁止 emoji**（UI 文案、按钮、空态、Tab、地图 marker、Toast 一律不用）；只用专业图标库 Lucide（ISC），统一 `AppIcon` 组件；不做"像 demo 的"临时样式。
8. **数据红线**：本地数据是事实源；所有写入走事务；导入先校验后落盘；schema/DB 变更必须写迁移并测试；Agent（M3）不得直接改写本地数据。

## 1. 项目一句话

**一个会用很多年的旅行记录 App**：每次旅行 = 一条 Trip（城市 + 日期 + 四页路书）；**旅行完成即点亮该城市**，长期积累成中国足迹地图。内容入口：PC 端 AI 整理 Trip Pack 导入（M0/M1）；**App 内接入在线 Agent 放到最后（M3）**。先本地核心成熟可用。

## 2. Agent 角色分工

| Agent | 职责 | 工具 | 产出 → 回写位置 |
|---|---|---|---|
| **lead**（根会话） | 需求裁决、任务分派、验收、文档归档 | 本文件状态机 | 任务状态、决策日志、ADR |
| **researcher** | 仅核实事实（仓库 star/协议/竞品/地图合规资料），不重复已定调研 | `web_fetch`（cn.bing / shields.io / GitHub 页面） | 调研报告新章节 |
| **architect** | 数据契约、DB schema、模块划分、迁移与安全设计 | 文档 | PRD §4/§5、`docs/架构设计.md` |
| **designer** | 设计 tokens、图标映射、页面与状态规范、设计走查 | `docs/设计规范.md` | 设计规范更新、走查记录 |
| **compiler**（PC 端整理助手） | 输入截图/文本/链接 → 按规范产出 Trip Pack；维护整理提示词与样例 | 多模态 LLM、校验脚本 | `pack/`、`docs/路书整理Agent规范.md` |
| **app-dev** | uni-app 页面/组件/数据层/导入导出/点亮逻辑/卡片流/转盘 | uni-app CLI、Vitest | 代码、测试、FR 状态 |
| **qa** | 小米 15 真机验收（离线、性能、兼容、设计走查、异常路径） | 真机 / Maestro | 验收记录回写 PRD/本文件 |
| **agent-dev**（**M3 才启用**） | Agent Gateway、会话/异步任务、LLM/工具、校验、鉴权/限流/密钥托管 | FastAPI/Node、Dify、OpenAI-compatible | `server/`、FR-14/FR-15 状态 |

> 当前不设 xhs-agent（不自研爬虫）；M3 前不启用 agent-dev。
> 会话容量允许时用 `subagent` 并行派发；单人推进按 §3 顺序执行。

## 3. 任务清单

| # | 阶段 | 任务 | 对应 FR | Agent | 状态 |
|---|---|---|---|---|---|
| T03 | M0 | 重庆样板 Trip Pack：4 张攻略图 → `pack.json` + `images/`（含 trip/city/坐标/交通/来源） | FR-08 | compiler | ✅ 完成（2026-12-31，归档 §5）：用户授权查看小红书网页版后，产出元旦 3 天 2 夜重庆示例 |
| T05 | M1 | 城市字典：中国内地地级及以上城市（adminCode/名称/省份/中心坐标），来源与校验脚本 | FR-02 | architect | ✅ 完成（2026-12-31，归档 §5）：337 个行政区，CLI 已注入 `cityExists` |
| T06 | M1 | 设计系统：tokens（含地图语义 token）、`AppIcon`（Lucide）、基础组件、`StateView`（加载/空/错误/离线）、地图 marker/Sheet 视觉规范 | NFR-08 | designer + app-dev | 🔄 进行中：tokens、AppIcon、AppBar、AppTabBar、StateView、Sheet、Spot/Food 卡片已完成；设计走查与真机适配待做 |
| T07 | M1 | uni-app 工程骨架：Vue3+TS+Pinia、pnpm workspace、5 Tab、ESLint/vue-tsc/Vitest/CI | NFR-09 | app-dev | 🔄 进行中：`apps/mobile` H5 dev/build、vue-tsc 通过；ESLint/CI 尚未补齐 |
| T08 | M1 | 数据层：SQLite schema + migrations + repositories（cities/trips/checkins/notes/settings/wheel_options）+ 文件存储 | FR-02/03/10 | app-dev | 🔄 进行中：H5 本地持久层（trips/checkins/notes/guideChecks/images）已可用；SQLite、迁移与 plus.io 文件存储未做 |
| T09 | M1 | 城市足迹首页：**离线中国矢量地图（全国/省两级下钻、已点亮/计划中/未点亮 marker、省级聚合计数、城市 Sheet 直达景点/美食）** + 统计 + 城市列表/搜索 + 空/错/离线降级；依赖 T05/T06/T25 | FR-01 | app-dev + designer | 🔄 进行中：H5 全国/省下钻、返回全国、省视图城市 Sheet、完成重庆行程后的点亮与省级计数徽章均已实测；剩余：150% 字号/48dp/真机/Android 集成与设计走查 |
| T10 | M1 | 城市详情 + 行程管理：新建/编辑/开始/完成/删除；点亮规则与重算；历年行程 | FR-02/03 | app-dev | 🔄 进行中：城市详情、新建/编辑/开始/完成/恢复/删除、点亮重算已实现；待真机与设计走查 |
| T11 | M1 | 行程地图页：离线示意图（投影/筛选/缩放拖动/marker 详情/外部导航） | FR-04 | app-dev | 🔄 进行中：SVG 离线路网示意、筛选、marker Sheet、外部导航已实现；缩放拖动/真机待做 |
| T12 | M1 | 按天行程页：Day 时间轴、拖拽重排持久化、打卡状态 | FR-05 | app-dev | 🔄 进行中：Day 时间轴、打卡、上/下移重排与持久化已实现；拖拽交互与真机待做 |
| T13 | M1 | 美食页 + 指南/备忘页 + 现场记录（备忘/临时笔记/打卡持久化） | FR-06/07/10 | app-dev | 🔄 进行中：美食卡片、Accordion、清单勾选、备忘本地持久化已实现；真机待做 |
| T14 | M1 | Trip Pack 导入/导出：校验、预览摘要、覆盖/新建、原子性、zip 安全 | FR-09 | app-dev | 🔄 进行中：H5 导入 .lvpack/.zip/JSON、覆盖/另存、导出 .lvpack 已实现；Android 文件选择、事务落盘与真机待做 |
| T15 | M1 | 小米 15 真机验收：离线/性能/兼容/设计走查/异常路径；**地图专项**（飞行模式、两级返回、48dp 命中、审图号常显、无网络请求）；M1 出口评审 | NFR-01~10 | qa | ⬜ |
| T22 | M1 | 城市景点/美食卡片流：跨行程聚合去重、双列瀑布流、筛选/搜索、卡片详情、封面占位 | FR-17 | app-dev + designer | 🔄 进行中：城市详情景点/美食双列卡片、跨行程去重、来源与次数、详情 Sheet 已实现；设计走查与真机待做 |
| T25 | M1 | **中国足迹地图数据与渲染基线**：合规底图来源/许可/审图号/CRS 核验；省级矢量 + `map-manifest` + 构建脚本；小米 15 上 ECharts renderjs spike（首帧/帧率/48dp/内存/暗色/字体缩放/包体硬门槛；不达标切 MapLibre GL JS，数据不可用退回官方栅格）；回写 ADR-0007 结论 | FR-01 | architect + app-dev | 🔄 进行中：已接入**天地图行政区划可视化**官方数据（34 省级区域 + 8 组境界线，审图号 `GS（2024）0650号`，CGCS2000，数据更新 2026-10）；`map-manifest` 已校验；H5 ECharts 已实测省下钻/返回/城市 Sheet/点亮计数；Android renderjs、48dp、150% 字号、性能/包体硬门槛与最终 go/no-go 未完成；ADR-0007 §8 已记录阶段结论 |
| T27 | M1.5（P0 提前） | **小红书攻略核心**：Node 个人网关 + 签名客户端（用户授权复用 TripStar 的签名 JS）+ 链接免登录解析 / 关键词搜索（综合·最新·最多点赞）+ 笔记详情/图片下载 + Trip Pack 草稿生成/校验 + CLI/MCP/HTTP | FR-19 | app-dev | ⬜ 方案已定（ADR-0008）；上下文耗尽，下一会话首先开工 |
| T28 | M1.5（P0 提前） | **App 小红书登录与“做攻略”**：Android App 内 WebView 登录 + 原生 Cookie 提取/本地保存/退出登录；H5 网关 Cookie 粘贴；攻略工作台（链接/关键词 → 笔记卡片 → 生成 Trip Pack 草稿 → 预览确认）+ Agent 对话（提案 + diff） | FR-19/FR-20 | app-dev + designer | ⬜ 方案已定（ADR-0008）；依赖 T27 |
| T16 | M2 | 全量备份与恢复（`.lvbackup`、版本迁移、损坏保护） | FR-11 | app-dev | ⬜ |
| T17 | M2 | 长图分享（4 页专业排版，无 emoji） | FR-12 | app-dev | ⬜ |
| T18 | M2 | 统计与回顾（足迹/年度/城市统计） | FR-13 | app-dev | ⬜ |
| T23 | M2 | 趣味转盘：吃什么/去哪两模式、候选来自城市景点/美食、选项可编辑并持久化、结果/重转、减弱动效 | FR-18 | app-dev + designer | ⬜ |
| T19 | M3（最后） | Agent Gateway：会话/异步任务+进度、LLM、工具、校验、鉴权/限流/密钥托管；优先评估 Dify 私有部署 | FR-15 | agent-dev | ⬜ |
| T20 | M3（最后） | App Agent 接入页：设置（endpoint/token/开关）、会话、发文本/图片/链接、提案 diff 预览与确认写入 | FR-14 | app-dev | ⬜ |
| T21 | M3（最后） | Agent 降级与错误处理：超时/未配置/离线禁用入口，本地功能不受影响 | NFR-07 | app-dev + qa | ⬜ |

**执行顺序**：M0 T04 ✅、T03 ✅（2026-12-31，重庆元旦 3 天 2 夜示例）→ M1 T05 ✅ → T06/T07/T25 并行（🔄）→ T08/T09/T10/T11/T12/T13/T14/T22（H5 本地闭环已先行，逐步补齐 SQLite/合规地图/真机）→ T15（M1 出口）→ **T27/T28（做攻略：小红书登录 + 网关/CLI/MCP + App 工作台，P0 提前）** → M2 T16/T17/T18/T23（转盘）→ M3 T19/T20/T21。

## 4. 决策日志

| 日期 | 决策 | 理由 |
|---|---|---|
| 2026-12-30 | 载体 = **Android App**（小米 15），不做小程序优先 | 旅途离线+地图+定位是硬需求；APK 自用直装 |
| 2026-12-30 | 不 fork TREK(AGPL)/TripStar(GPL)，只借鉴架构 | 协议不允许闭源分发；TripStar 结构：Vue + FastAPI + Agent + 异步任务 |
| 2026-12-30 | 技术栈 uni-app(Vue3+TS) + Pinia + SQLite + Lucide 图标 | 一套代码留后路；类型安全；本地数据；专业图标（禁 emoji） |
| 2026-12-30 | 不自研爬虫；MediaCrawler(72k★)/xhs(2.3k★) 仅后置参考 | 小红书风控（实测）；低频场景收益低；license 风险 |
| 2026-12-30 | `web_search` 不可用时用 `web_fetch`+bing+shields | API 余额 402 |
| 2026-12-30 | 内容入口 = PC 端 AI 整理 + App 内接入在线 Agent（ADR-0002）；Agent 经 Gateway 接入，不直连模型、不内置 Key；离线可读是保障能力 | 用户明确 App 可接入 Agent（链接/截图/对话）；PC 整理是路径之一 |
| 2026-12-30 | Agent Gateway 选型：自研薄服务（FastAPI/Node）或 Dify（164k★, Apache-2.0）私有部署；LLM OpenAI-compatible | 少造轮子；密钥/限流/部署在服务端 |
| 2026-12-30 | 数据契约 = **Trip Pack v1**（zip：pack.json + images；schemaVersion/revision/来源溯源） | PC 与手机解耦；Agent 修改走「提案 + diff + 确认写入」 |
| 2026-12-30 | PC→手机传输复用成熟工具（微信文件传输 / LocalSend 107k★ Apache-2.0 / 数据线）；二维码可选 | 不造同步服务 |
| 2026-12-30 | 行程地图 v1 用内置离线示意图；外部导航深链；高德 SDK 可选后期 | 100% 离线、贴合原参考手绘示意、省 key/签名 |
| 2026-12-30 | **多城市与「点亮城市」升为 P0 核心**：City/Trip/Trip Pack 三级模型；点亮 = 存在 completed 行程；足迹页做首页（ADR-0003） | 用户每次旅行都会用、每个城市都会记录；长期足迹是产品核心价值 |
| 2026-12-30 | **Agent 接入延后到 M3（最后实施）**：先把本地核心（多城市/点亮/四页/导入/记录）做到成熟可用（ADR-0004） | 用户要求先主要功能、Agent 最后；Agent 不阻塞核心闭环 |
| 2026-12-30 | **成熟化基线**：前端禁 emoji、Lucide 专业图标、design tokens、状态齐全、TS 严格、分层架构、测试/CI、DoD（ADR-0004、设计规范、架构设计） | 这是成熟产品，不是 demo |
| 2026-12-30 | **城市景点/美食卡片流（P0，M1）+ 可编辑趣味转盘（P1，M2）**（ADR-0005）：卡片参考小红书图文节奏但自有设计、只用真实数据；转盘吃什么/去哪选项本地可编辑 | 用户要求城市内容以卡片呈现并可决定吃啥去哪；不造假点赞/作者，不像 demo |
| 2026-12-30 | **T04 契约定稿**（ADR-0006）：Trip Pack v1 严格字段；POI 5 类（spot/food/transit/stay/other）；指南块仅 text/list；来源 4 类（screenshot/text/link/note）；trip.id 为 ULID（可 `trip-` 前缀）或 UUID；坐标限中国范围（GCJ-02）；图片仅 `images/` 根级、ASCII 小写扩展名；领域校验在 core、文件/zip 安全在 CLI；错误分 error/warning | 多端（PC 整理、App 导入、M3 Agent、单测）共用一份可执行契约；尽早暴露拼写/引用/越界问题，避免脏数据入库 |
| 2026-12-30 | 工程约定：pnpm `nodeLinker: hoisted`（Windows junction 兼容）、Vitest `pool: threads`；校验器 zip 用 yauzl `strictFileNames`、不落盘、全条目 CRC 校验 | 本机实测 Node/Vitest 无法 realpath pnpm junction、默认 forks 池在受限环境 spawn EPERM；安全校验必须 fail-closed |
| 2026-12-30 | **参考攻略图只作内容来源，不复刻视觉**（同步设计规范 §1.4） | 用户反馈参考图不好看；视觉按设计规范/ADR-0004 自有设计执行，避免"像 demo / 仿小红书" |
| 2026-12-30 | **中国足迹地图 = 离线矢量底图（合规省级边界 + 城市点位）+ 全国→省→市两级下钻**（ADR-0007）：全国仅显示已点亮 + 计划中城市与省级聚合计数；省视图显示全部地级及以上城市（已点亮/计划中/未点亮）；点省下钻，点城市弹 Sheet 直达「景点 / 美食 / 城市主页」；不做区县、全国 POI、街道底图、导航/轨迹；M1 用 ECharts 6 geo 经 renderjs 渲染，不接在线瓦片/不要 key，高德仅外部导航与未来可选在线层；合规数据（审图号/许可/CRS）为 T25 go/no-go 门槛，备选 MapLibre GL JS / 官方栅格 | 首页必须离线可用且由我们掌控设计与数据；在线 SDK 让核心体验绑定 key/网络/费用（高德离线仅 3D 且 11.0+ 需商务）；省/市两级足以承担"找城市→进内容"的索引职责，单个 POI 留在行程地图；数据合规是最大风险，先立 T25 再动工 |
| 2026-12-31 | **“做攻略”升为 P0（ADR-0008，修订旧“不自研爬虫/不引入 TripStar 代码”决策）**：Node 个人网关统一承担小红书登录态、签名、抓取（最新/最多点赞）、图片、Trip Pack 草稿与校验，并暴露 HTTP/CLI/MCP；Android 在 App 内 WebView 登录小红书网页版、原生读取 Cookie，H5 走网关 Cookie；链接免登录解析作兜底；跳转小红书 App 登录不能取回登录态，只做分享链接流入 | 用户明确产品主目的是“从小红书找最新/最热路线与美食做成攻略”，并支持对话/CLI/MCP，授权复用作者此前 TripStar 项目的小红书能力；实测签名 JS 只能在 Node 类环境运行、浏览器直连被 CORS 拦，故签名放网关、App 保持轻量 |

## 5. 归档区（完成的任务移入此处）

- T01 调研归档 ✅（2026-12-30）：`docs/调研报告-手机载体路线.md`、`docs/功能需求文档.md`、本文件。
- T02 小红书对策调研 ✅（2026-12-30）：MediaCrawler 72k★ / ReaJason-xhs 2.3k★(MIT) / Evil0ctal 22k★；作为后置参考（PRD §6）。
- **T03 重庆样板 Trip Pack ✅（2026-12-31）**：用户授权后通过已登录的小红书网页版收集真实笔记（四天三晚路线、轻松版四天、美食分区清单），重组为 **2027-01-01 至 2027-01-03、3 天 2 夜**；`pack/chongqing-2027-01-01/pack.json` 与 `.lvpack` 含 23 个 POI、3 天行程、7 条美食、8 节指南、5 个来源、4 张来源图片；校验 0 error / 0 warning。坐标是明确标注的离线示意近似坐标，不作为导航事实；AI 汇总的价格等标注“未独立核实”；参考图只作来源留档，视觉按设计规范。归档到 `docs/CHANGELOG.md`。
- **T05 城市字典 ✅（2026-12-31）**：`packages/core/src/city-data.ts` 收录 **337 个内地地级及以上行政区**（含 4 个直辖市，排除省直辖县级、港澳台与国外占位）；字段 `adminCode/name/fullName/province/center`，来源 AreaCity-JsSpider-StatsGov 2025.251231.260403（MIT，坐标 GCJ-02）；`tools/city-data/build-city-registry.mjs` 可重复生成；`city-registry` 提供代码查询/搜索/省级分组；`pack-validator` CLI 已注入 `cityExists`。核心测试 97 个 + 校验器测试 35 个通过。
- **T04 Trip Pack v1 契约与校验器 ✅（2026-12-30）**：
  - `packages/core`：`schema.ts`（zod 严格契约）、`validate.ts`（`validateTripPack`，可注入城市字典/图片清单）、`limits.ts`（`PACK_LIMITS`）、类型与导出；`test/` 48 个用例。
  - `tools/pack-validator`：`validate-pack <包目录|zip|pack.json> [--json]`，领域校验 + 目录/zip 安全（yauzl `strictFileNames`、拒绝符号链接/重名/越界路径、不落盘、CRC 校验、体积/文件数限制）；`test/` 35 个用例；退出码 0/1/2。
  - 文档：PRD v1.2 §4 字段口径与错误分层；架构设计 v1.2 §4/§6/§9；`docs/路书整理Agent规范.md` v1.2 §7/§8（字段口径、自动校验、错误码）；设计规范 v1.2 §1.4（参考图仅作内容来源）；新增 `docs/ADR-0006-TripPack-v1契约实现与校验分层.md`、`docs/CHANGELOG.md`。
  - 已知缺口：T05 城市字典未接入 → CLI 对每个包给出 `CITY_CHECK_SKIPPED` 警告并跳过城市代码存在性校验；T14 导入须复用 `PACK_LIMITS` 与同一套条目规则。
- **中国足迹地图方案归档 ✅（2026-12-30，未开工）**：ADR-0007（离线矢量底图、两级下钻、ECharts 6 + renderjs、备选 MapLibre/官方栅格、数据合规门槛）；PRD v1.3（FR-01/02、NFR-01/05、不做清单、风险）、设计规范 v1.3（§1.4/§3.6/§5.1/§5.10/§9）、架构设计 v1.3（§3/§4/§7.6/§9/§10）、项目总览 v1.3 同步；新增 T25（M1 数据与渲染基线）；T26（在线底图可选层）入 Backlog。
- 决策归档 ✅（2026-12-30）：ADR-0001（内容生产与地图）、ADR-0002（App 接入 Agent，M3 实施）、ADR-0003（多城市与点亮城市）、ADR-0004（成熟化基线与前端设计规范）、ADR-0005（城市卡片流与趣味转盘）、ADR-0006（Trip Pack v1 契约实现与校验分层）、ADR-0007（中国足迹地图离线矢量与两级下钻）。
- 规范归档 ✅（2026-12-30）：`docs/设计规范.md`（v1.3）、`docs/架构设计.md`（v1.3）、`docs/路书整理Agent规范.md`（v1.2）、`docs/项目总览.md`（v1.3）。

## 6. Backlog（后置，不进当前 Sprint）

- **T24 小红书自动搜索/抓取适配器**（浏览器登录态；MediaCrawler 72k★ license 未声明仅自用 / ReaJason/xhs 2.3k★ MIT）——触发条件：明确需要 App 内"关键词自动搜小红书"。
- **FR-16 AI 助手增强**（"附近吃什么"、行程重排、预算建议）——M3+。
- **高德 SDK 真地图 / 路线规划**——并入 T26（在线底图可选层，需新 ADR，默认关闭）。
- **境外城市足迹**——后续扩展。
- **PWA / 小程序 / iOS**——暂不做。
- **T26 在线底图 / 街景可选层**（高德或天地图；key、联网、默认关闭；用于未来的"真实街道地图 + 路线规划"或在线 POI 搜索）——触发条件：用户明确需要街道级导航/在线地点搜索；届时另写 ADR 评估合规、费用、隐私，**不阻塞 M1 本地地图**。
- **全国区县 / POI 图层**（中国地图上直接标具体景区/餐馆）——不列入 v1；若要做需重新评估数据量、性能、合规与信息层级，属于另一个产品范围。
