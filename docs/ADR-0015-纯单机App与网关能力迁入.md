# ADR-0015 纯单机 App：把网关能力迁入 App（修订 ADR-0013 / ADR-0014）

> 日期：2026-12-31｜状态：已由用户拍板，一期/二期代码与本地投喂闭环已落地（2027-01-01，0.3.6：短链解析/人工验证/品牌基底/多轮图片投喂/旧 JSCore 兼容修复/探索页排序与分页懒加载；待真实模型、已登录小红书与小米 15 真机验收）
> 关联：ADR-0011（旅行搜索引擎 + 图数据库）、ADR-0012（App 收敛与 Agent 运行时）、ADR-0013（模型供应商预设与 App 内模型配置）、ADR-0014（按用户小红书登录与 Agent 搜索）

## 1. 背景

- 用户明确：**日常使用时只有手机，而且手机使用移动数据，不依赖电脑、服务器、热点或隧道**。
- MuMu 模拟器此前能访问网关，是因为 `10.0.2.2` 在 Android 模拟器里映射到宿主电脑；网关当时与模拟器在同一台电脑上运行。旧 APK 的 `app-service.js` 内置的默认地址正是 `http://10.0.2.2:38765`，所以真机上连不上是预期行为，并非网关故障。
- 手机在运营商 NAT 后，无法自动“发现”一台位于热点/NAT 后的电脑。成熟做法（主流 App 内置固定公网 HTTPS 域名、Cloudflare Tunnel/Tailscale 等）都需要一个公网可达入口或常在线服务端。
- 用户已比较上述方案，明确选择：**把 `tools/xhs-guide` 网关能力搬进 App，做成真正零服务器、纯单机的 App**。

## 2. 决策

1. **App 独立运行核心能力**：不要求用户运行电脑控件、网关服务、热点或隧道；App 直接完成模型调用、Agent 对话、会话历史、图库检索与路线规划。
2. **模型 Key 改为保存在手机本地**：用户可在 App 内配置供应商、模型与 API Key，由 App 直接请求 OpenAI-compatible 接口。此项修订 ADR-0013“Key 只存网关”的约定；实现时需评估设备安全存储/加密，且不写入日志、不回显明文、不进入仓库。
3. **网关保留为可选/开发附属能力**：`tools/xhs-guide` 不删除，可作为调试、批处理或后续公网版后端；App 不再依赖它。
4. **分两期实施**：
   - **一期（先做）本地助手**：供应商预设与本地模型配置；本地 OpenAI-compatible 客户端（支持工具调用、reasoning_content 回放）；本地 Agent 运行时（JSON 会话存储、事件日志、最多 6 步工具循环、停止/继续/重试/fork/重命名/删除）；本地工具 `list_cities`、`search_routes`、`search_graph`、`get_route`、`load_skill`，数据来自内置 `graph-snapshot.json` 与随包技能；App 不再出现“旅行服务暂时不可用”。
   - **二期（后做）本地小红书能力**：把登录态（WebView CookieManager 读取）留在手机本地；移植/适配 XHS API 客户端与签名；本地笔记/素材库存储；投喂链路（抓取正文/图片 → 多模态模型抽取 → 本地图库更新与快照重建）。单机模式用本地存储替代网关的 Node `fs` / `node:sqlite` / `child_process`。
5. **`pi-main` 作为参考**：`packages/agent`（agent loop / tool calling / state）与 `packages/ai`（多供应商适配）可参考；`apps/roam` 是“本机起服务”的形态，不适合直接照搬到纯单机 App。未直接引入 Pi 依赖或复制代码；如后续直接复用需在本文件补充来源记录（MIT）。

## 3. 现状事实（2026-12-31 调研）

- App 侧 `apps/mobile/src/services/agent.ts` 目前全部走网关 HTTP `/v1/agent/*`；`graph-agent.ts` 走 `/v1/graph/*`；`pages/agent/index.vue` 依赖这些接口的事件/会话形状。
- App 已有本地图库查询能力：`apps/mobile/src/services/graph-search.ts` 基于 `apps/mobile/src/data/graph-snapshot.json` 实现城市/路线/偏好/美食评分与按天组合。
- 网关 Agent 工具：`list_cities`、`search_routes`、`search_graph`、`search_xhs`、`read_xhs_note`、`get_route`、`feed_xhs_note`、`get_feed_job`、`load_skill`。
- 网关的 Node 依赖是主要移植障碍：`node:fs`、`node:crypto`、`node:worker_threads`、`node:child_process`、`node:sqlite`（图库构建/查询）、`node:http`（server）。WebView 无这些模块。
- XHS 签名：`tools/xhs-guide/src/signature.ts` 用 `worker_threads` 运行 `vendor/xhs_xs_xsc_56.cjs`；vendor 依赖 `require("crypto-js")` / `require("crypto")` 并补全局浏览器环境，迁移前需单独评估 WebView 可行性与替代方案。

## 4. 后果与风险

- 模型 Key 落在设备上，安全模型弱于网关托管；需本地加密/保护及明确提示，公开分发前重新评估。
- App 包体与 WebView 兼容性要验证（尤其旧版 Android WebView 不支持 `\p{Extended_Pictographic}` 等特性，已有先例）。
- 小红书签名/风控与抓取在移动端直连的成功率不确定；二期需实测，失败时可保留“粘贴链接 → 本地免登录解析”兜底或再评估原生插件方案。
- 本地图库更新需要自建本地存储与快照重建逻辑，不能再依赖网关的 SQLite 与 build 脚本。

## 5. 下一步（交接）

- 先做一期：详见 `docs/交接-2026-12-31-T34-单机App迁移与上下文切回.md`。
- 每期完成后回写本 ADR、AGENTS.md 与 CHANGELOG。

## 6. 一期实现记录（2026-12-31）

- 新增 `apps/mobile/src/local-agent/`：`errors`、`providers`、`storage`、`model-config`、`skills`、`sessions`、`llm`、`planning`、`tools`、`runtime` 与服务入口 `index`。`services/agent.ts` 改为 re-export，助手页不再走 `/v1/agent/*`。
- 模型配置保存在 App 本地（`lvyou.model-config.v1`），API Key 不写日志、不出现在返回值；当前仍为应用私有存储中的明文配置，**不是系统级加密存储**，公开分发前必须升级。
- LLM 用 `uni.request` 直连 OpenAI-compatible `chat/completions`，非流式，支持 tools 与 `reasoning_content` 回放；一期不做 SSE 增量。
- 会话按 `meta` / `entries` / `events` + 索引存入 `uni` 本地存储，保留 `id/parentId` 会话树；运行时最多 6 步工具循环，支持停止/继续/重试/fork/重命名/删除，App 重启后把未完成运行标记为 interrupted。每会话仅保留最近 500 条事件。
- 本地工具：`list_cities`、`search_routes`、`search_graph`、`get_route`、`load_skill`；`search_routes` 复用 `graph-search` 的确定性规划/评分。`search_xhs`、`read_xhs_note`、`feed_xhs_note`、`get_feed_job` 一期不暴露。
- 无模型时保留本地基础模式：对路线请求运行确定性规划；小红书链接只返回“本地版本还不能读取”的明确说明，不伪装成功。基础模式的 `basic-*` 工具结果不进入模型 tool 上下文。
- 助手页改为参考 DeepSeek 手机端的对话体验：侧滑会话抽屉（按日期分组）、无标题极简顶栏、品牌 Logo 空态问候、底部大圆角输入框、模型设置底部 Sheet；模型设置入口不再藏到开发者模式。未加入暂时不可用的图片/附件入口。
- 探索页不再调用网关同步快照；我的页改为本地助手状态与本地模型信息。旧的 `pages/xhs-login` 与 `guide-gateway.ts` 仍在（二期使用），但从助手/我的页已无入口。
- 验收：`vue-tsc --noEmit` 通过；App 单测 7 文件 29 个通过；H5/App 构建通过；已重打包签名 `lvyou-debug-signed-local.apk`。真实模型调用、小米 15 安装/视觉走查与二期小红书能力尚未验收。

## 7. 二期实现记录与补充决策（2027-01-01，版本 0.2.6）

### 7.1 助手运行时与构建

- App 运行时的 JSCore 没有全局 `AbortController`：新增 `local-agent/abort.ts`，运行时/LLM 客户端/工具改用本地中止信号；`main.ts` 仅在宿主缺失时补全局，兼容旧 `guide-gateway`。MuMu 已实测修复。
- uni-app 编译器从 5.41 alpha 固定到稳定版 `3.0.0-5030920261208003`，与 HBuilder base 5.39 对齐；启动 SDK 版本弹窗在清数据后的 MuMu 上消失。HBuilder 调试基座会缓存 `www`，`adb install -r` 不刷新，必须卸载或清应用数据；这是调试打包限制，正式发布应做独立/正式打包。
- **助手无模型时不再规划路线**：`runBasic` 只回复“尚未配置模型，请先在模型设置中配置模型。”，不写工具结果、不画路线、不做问候/链接/图片分类 fallback。`planLocalRoutes` 仅用于探索页与有模型时的 `search_routes` 工具。我的页在无模型时显示“模型未配置”。这是对一期“无模型确定性规划 fallback”的明确修订。

### 7.2 图片上传

- 助手输入区新增图片按钮、相册选图、缩略图/移除/预览、发送；最多 4 张。
- 图片在 App 用 `uni.compressImage`（quality 72、宽 1400）后经 `plus.io` 读成 data URL；H5 用 canvas 重采样；单张 data URL 上限 3,000,000 字符。
- 图片 data URL 存在会话消息 `images` 字段；用户消息进入 LLM 时转换为 OpenAI-compatible 多模态 `content` 数组（text + image_url）；`continue`/`retry` 重放带图；纯图片会话标题“图片对话”。
- 前端按供应商预设 `vision` 标志阻止不支持图片的模型；自定义模型交给 API 判定。真实视觉模型调用与真机上传尚未验证；data URL 存会话会持续占用本地存储，后续应改为独立文件。

### 7.3 本地小红书

- “我的”页恢复小红书卡片与登录入口；登录页改为本地校验；Cookie 只从本 App 的 Android WebView `CookieManager` 读取，不上传网关、不复制到 uni 存储；退出清 WebView Cookie 与内存缓存。
- App 不再使用 `tools/xhs-guide/vendor` 的混淆签名包：该包依赖 Node Worker/全局补环境，在 App JSCore 中不可运行，在真实浏览器 iframe/WebView 中会因 `location = ...` 发生页面导航。改用 MIT 许可的 `xhshow-js` 1.0.0 算法 vendored 静态模块（`apps/mobile/src/local-agent/xhs/xhshow-js.ts`；32KB），加 `crypto-js`/`buffer` 和本地 `crypto-shim.ts`；`runtime-globals.ts` 在 crypto-js 导入前修复 App 中不可用的 `crypto.getRandomValues`（App 上以 `Math.random` 兜底）。vendored 文件与 NOTICE 见 `src/local-agent/xhs/`。
- 新增本地 `LocalXhsClient`/`LocalXhsService`：搜索/读笔记直连 `edith.xiaohongshu.com`，上游固定 `page_size=20`，本地切片；1.2s 串行限速、180s 缓存、Cookie 指纹缓存键；`LOGIN_REQUIRED`/`RISK_CONTROL`/`NETWORK`/`UPSTREAM` 错误映射；`xhslink` 短链暂不支持。
- 新增工具 `search_xhs`、`read_xhs_note`，未登录返回 `loginRequired`；system prompt 提示模型去“我的”登录，不能编造。
- 当前纯 JS 实现输出 x0 4.2.6、x3 `mns0301_`；是否与当前线上小红书完全兼容需用真实登录态验收。MuMu 未登录状态下，修复 crypto 后请求已到达小红书并返回业务权限/登录错误（而非本地签名生成失败），但这不证明搜索成功。`getStatus` 只判断 Cookie 存在性，不校验服务端有效性。

### 7.4 探索页美食

- `graph-search.ts` 新增 `foodsForCity(city, keyword)`，从图库快照按城市聚合去重美食，保留来源路线/文章；当前重庆 13 个去重美食（8 个带原推荐语、5 个带商圈）。
- 探索页新增“路线 / 美食”分段切换；美食模式展示菜名/分店、区域、推荐语、来源，点击进入来源路线详情；路线模式保持原行为。没有独立美食详情页与美食图片。

### 7.5 热度、原文、收藏与通用导航

- **热度**：`GraphCityFood.mentions` 是美食被多少条路线提到的次数（同一路线内去重），界面显示为“热度 N”；美食卡片、路线详情美食、助手 `GraphDayCard` 美食均显示。当前重庆最高热度 6。它不是小红书点赞/收藏。
- **原文链接**：`tools/graph/export-app.mjs` 额外导出 `route.articleUrl`（来自 `articles.url`），已同步重导出 App 快照与 static 副本；`services/source-links.ts` 校验小红书域名并在缺 URL 时用 noteId 回退。`guide-a/b/c` 等截图来源文章没有 URL，相关“原文”按钮隐藏。MuMu 已确认点击“原文”用 Chrome 打开小红书原页。
- **路线收藏**：`services/favorites.ts` 用 `uni` 存储（键 `lvyou.favorites.routes.v1`）保存路线 ID，最多 200，去重，暴露响应式 `favoriteRouteIds`。探索页热门/日卡、路线详情 AppBar、助手 `GraphDayCard` 支持收藏/取消；新增 `pages/favorites/index.vue`，由我的页“收藏夹”进入，支持导航、原文与取消收藏。路线已不在图库时该条目被过滤。
- **通用导航**：`services/navigation.ts` 在 App 用 Android 标准 `geo:0,0?q=<地点+城市>`，由系统解析到高德/百度/系统地图等已安装应用（用户有默认地图则用默认，否则系统弹出选择），不硬编码地图厂商；H5 才用高德网页搜索兜底。路线级导航已按用户反馈移除；路线卡只保留收藏/原文；导航只保留在美食卡和路线详情里的具体站点/美食。图库当前没有 POI 坐标，因此是地点搜索/确认页，不是带坐标的逐向导航；MuMu 未安装地图 App，系统选择器未验证。

### 7.6 验证与剩余

- `vue-tsc --noEmit` 通过；App 11 个测试文件 52 个测试通过；`build:app`、`build:h5` 通过；根目录 `lvyou-debug-signed-local.apk`（105,677,137 B，versionName 0.2.6 / versionCode 8 / compiler 5.39）。
- 0.2.6 将卡片操作按钮改为靠右的紧凑胶囊（36px 高，不再占满整行）。
- MuMu 已验证：0.2.0 清数据后 SDK 弹窗消失、AbortController 修复、我的页小红书入口/登录页；0.2.1 无模型提示与我的页“模型未配置”；0.2.4 探索页美食/热度、路线收藏、收藏夹页、原文打开 Chrome 小红书页，以及美食卡/路线详情导航；0.2.5 已验证路线卡仅收藏/原文（无路线级导航）。0.2.6 已构建，紧凑按钮尚未做设备视觉走查。
- 未验证：真实模型 Key 调用；千问/DeepSeek 等视觉模型图片请求；真机图片选择/压缩/预览与重开会话；已登录小红书真实 `search_xhs`/`read_xhs_note`；小米 15 上 0.2.6 视觉验收；系统 `geo:` 地图应用选择器（MuMu 无地图 App）；收藏强杀重开持久化；API Key 的 Android Keystore 安全存储。
- 详细交接与下一步见 `docs/交接-2027-01-01-T34二期-图片上传与本地小红书登录.md`。

## 8. 本地投喂闭环（2027-01-01，版本 0.3.0）

### 8.1 决策

- App 不再依赖网关文件系统、Node SQLite 或 `tools/graph/ingest.mjs`。本地投喂使用「文章草稿事实源 + 随包基础索引」在设备内重建搜索快照：`graph-local.ts` 负责领域校验、按 `noteId` 去重、文章草稿持久化与快照合并；`graph-search.ts` 在模块初始化时加载本地草稿，并把合并快照放入现有响应式状态。
- 本地草稿保存在 `uni` 存储键 `lvyou.graph.local-articles.v1`；基础索引 `graph-index.json` 与搜索快照 `graph-snapshot.json` 一样只随自用 APK 分发、不入 Git。索引由 `tools/graph/export-app.mjs` 一并导出，包含文章去重信息、实体、区域层级与 claims。
- 投喂流程：`feed_xhs_note` 工具 → `LocalXhsService.readNote` 读取正文 → App 端下载小红书 CDN 图片并压缩为 data URL → 视觉模型按契约输出 JSON → 失败时带校验错误自动修正一轮 → 本地校验/去重 → 写入本地草稿 → 合并重建内存快照 → 返回 `done` 任务卡（“路线库已更新”）。
- 图层合并保持就地重建：本地文章的路线卡、区域附近美食、路线推荐美食、共识与城市统计在 App 内计算；基础路线从随包快照克隆，不修改原始快照。没有本地文章时直接使用随包快照，避免无意义重算。
- 助手运行时系统提示词和工具注册加入 `feed_xhs_note`；只有工具结果成功才允许说已入库。旧的网关 `feed_xhs_note`/`get_feed_job` 历史卡仍可展示，但单机不再请求网关。
- 同时修复 `areaFoods` 聚合：区域站点能带出区域内/子区域美食，探索页住宿区域 chips 不再为空。发布前复验：探索页显示住宿区域（不限/解放碑/观音桥）。

### 8.2 验证与剩余

- `vue-tsc --noEmit` 通过；App 13 个测试文件 64 个测试通过（新增本地草稿校验/合并/持久化 5 例、投喂服务/提示词/去重/修复一轮 7 例）。
- `build:app`、`build:h5` 通过；0.3.0 APK `lvyou-debug-signed-local.apk`，versionName 0.3.0 / versionCode 12 / compiler 5.39，105,696,117 B。
- MuMu 清数据安装 0.3.0：版本号显示正确；AppBar 不再与状态栏重叠；相册/相机入口弹出；探索页住宿区域 chips 出现。
- **未验证（必须在手机真实账号下确认）**：真实模型的视觉抽取与本地图库写入；已登录小红书的真实搜索/读笔记/投喂；图片 CDN 下载与 App data URL 读取链路；本地草稿强杀重开后的恢复；小米 15 `geo:` 系统地图选择器。真实模型/小红书账号验证不替代离线单测，反之亦然。
- API Key 仍为应用私有存储明文；小红书登录状态仍只检查 Cookie 存在性；图片/文章草稿存 `uni` 存储会持续占用空间，后续需要清理/独立文件与安全存储。

### 8.3 0.3.1 短链、人工验证与品牌基底（2027-01-01）

- `local-agent/xhs/link.ts` 新增 App 本地短链解析：`xhslink.com` 由 Android 原生 `HttpURLConnection` 关闭重定向后读取 `Location`，逐跳只允许小红书域名，返回 noteId 与 `xsec_token/xsec_source`。`read_xhs_note` 与 `feed_xhs_note` 都支持完整链接、分享文案和短链。
- App JSCore 没有浏览器全局 `URL`（旧 `guide-gateway.ts` 已注明）；新增 `local-agent/url.ts` 手写解析，短链、图片地址与自定义模型地址均不再依赖 `new URL()`。
- 遇到 `RISK_CONTROL` 不做自动绕过：工具返回 `{ riskControl: true, verificationUrl }`，助手弹出“需要人工验证”对话框并提供“打开小红书验证”按钮，进入 `pages/xhs-verify` 的 `web-view` 由用户在页面上完成验证后返回重试。`pages/xhs-verify` 仅允许小红书域名。是否解除接口风控取决于小红书，不保证点一次即恢复。
- 0.3.0 使用默认 HBuilder 基底导致桌面图标/应用名丢失；0.3.1 用 apktool 把旧品牌包的 `drawable-*/icon.png` 与 `app_name=lvyou` 迁移到当前 5.39 基底，重建为本地 `tools/apk-debug/branded-base.apk`（APK 不入 Git），后续重打包使用该基底。
- 验证：`vue-tsc`、14 文件 71 测试、`build:app`/`build:h5` 通过；MuMu 0.3.1 版本/品牌图标确认；临时调试代码实测用户真实短链解析出 `noteId=6b33b5a000000000040195e5`、`xsec_source=app_share`（调试代码已删除）。真实人机校验页面与投喂端到端仍待手机验证。

### 8.4 0.3.3 多轮图片投喂（2027-01-01）

- 真机验证确认短链解析和 `read_xhs_note` 成功；`feed_xhs_note` 单次携带多张图片时模型请求出现 `request:fail abort`（连接被中止）。为降低单次请求体积并保留多图内容，改成两段式：
  1. 视觉 OCR 轮：每次最多 4 张图片，最多 12 张；只要求模型输出逐张可见文字/路线箭头/站点（不要求路线图数据库草稿）。
  2. 纯文本抽取轮：把正文和全部图片文字合并进现有图库抽取提示词，模型不再浏览图片，输出文章草稿 JSON；本地校验/去重/写入/快照重建逻辑不变。
- 未知异常封装为带阶段信息的 UPSTREAM 错误（解析短链/读取笔记/读取图片文字/构建提示词/模型抽取/写入图库），并脱敏模型 Key 后打印；工具结果保留该真实错误，避免只有“请稍后重试”。
- 版本 0.3.3（versionCode 15，109,824,274 B）；typecheck、14 文件 73 测试、build:app/h5 通过；按用户要求不再安装 MuMu。真实手机多轮视觉 OCR + 文本抽取端到端仍待验收。

### 8.5 0.3.4 修复旧 JSCore 的 Array.prototype.at 兼容（2027-01-01）

- 真机 0.3.3 投喂已完成模型抽取，但在“写入图库”阶段报 `n.map(...).sort(...).at is not a function`：App JSCore 不支持 `Array.prototype.at`。`buildMergedSnapshot` 改用下标取最新 `addedAt`，并新增在缺失 `Array.prototype.at` 环境下重建快照的回归测试。
- 版本 0.3.4（versionCode 16，109,824,272 B）；typecheck、14 文件 74 测试、build:app/h5 通过；真实手机端到端投喂仍待验证。

### 8.6 0.3.5 探索页路线/美食排序（2027-01-01）

- 路线区不再固定为“热门路线”：新增“最新 / 热门”切换，默认“最新”，按入库时间倒序（本地投喂用记录 `addedAt`，随包路线回退快照 `generatedAt`），保证新投喂路线可见。
- 美食新增“最新 / 热度”切换：热度按被路线提到的次数（同路线去重）降序，最新按来源路线最新入库时间倒序；`foodsForCity` 默认优先级排序保持不变，其他页面不受影响。
- 版本 0.3.5（versionCode 17，109,824,696 B）；typecheck、14 文件 76 测试、build:app/h5 通过；真实手机视觉/点击切换待验证。

### 8.7 0.3.6 探索页分页懒加载（2027-01-01）

- 路线每批 6 条、美食每批 8 条增量渲染；页面触底通过 `onReachBottom` 自动加载下一批，并提供“加载更多路线 / 加载更多美食”按钮，避免一次渲染全部节点造成卡顿。
- 切换城市、模式、排序、搜索或清空条件时重置分页；0.3.5 的“查看全部路线”一次性展开被增量加载替换。
- 版本 0.3.6（versionCode 18，109,825,011 B）；typecheck、14 文件 76 测试、build:app/h5 通过；真实手机滚动加载与性能待验证。
