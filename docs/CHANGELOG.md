# CHANGELOG — lvyou

> 记录实现里程碑与文档变更；日期为 Asia/Shanghai（2026-12-30 / 2026-12-31 / 2027-01-01）。

## 2027-01-01（续 6）— 0.3.6：探索页全部路线/美食改为分页懒加载

### Changed

- 用户要求查看全部路线/美食，同时明确要懒加载，避免数据多时一次渲染卡顿。
- 路线列表首屏渲染 6 条，美食列表首屏渲染 8 条；页面滚动到底部时通过 `onReachBottom`（`onReachBottomDistance: 120`）自动追加下一批，同时提供“加载更多路线 / 加载更多美食”按钮作为可点击入口，直至当前筛选下全部显示。
- 切换城市、切换路线/美食模式、切换“最新 / 热门 / 热度”排序、搜索或清空条件时重置可见数量；搜索路线结果仍按相关度直接展示。
- 路线保留“最新 / 热门”、美食保留“最新 / 热度”排序；移除一次性展开全部的“查看全部路线”入口，改为分页懒加载。

### Verified

- `vue-tsc --noEmit` 通过；App **14 个测试文件、76 个测试**通过。
- `build:app`、`build:h5` 通过；APK 0.3.6 / versionCode 18 / 109,825,011 B（2027-01-01 04:23，compiler 5.39）；产物中无 `.at(`，含“加载更多路线 / 加载更多美食”，旧“查看全部路线”已移除。

### Not verified / 已知缺口

- 真机滚动触底自动加载、按钮点击、排序/城市切换后的分页重置仍待用户验证；大数据量下的实际滚动性能未在小米 15 上测量。

## 2027-01-01（续 5）— 0.3.5：探索页路线/美食排序（最新入库倒序、热门/热度）

### Changed

- 用户反馈：路线区只有固定按共识排序的“热门路线”，新投喂的路线看不到；希望按时间倒序，美食也要有热度与时间选项。
- **路线排序**：探索页新增“最新 / 热门”切换，默认“最新”，按入库时间倒序；新投喂路线使用本地记录 `addedAt`，随包路线缺省回退 `graph-snapshot.generatedAt`。标题随排序显示“最新路线 / 热门路线”，仍最多展示 6 条。
- **美食排序**：新增“最新 / 热度”切换，默认“最新”。“热度”= 被多少条路线提到（同一路线去重）降序；“最新”= 来源路线中最新的入库时间倒序。聚合时记录 `latestAt`，遇到更新来源路线会同步更新来源标题、路线与推荐语。
- **数据层**：`GraphRoute` 增加 `addedAt`，`GraphCityFood` 增加 `latestAt`；新增 `sortRoutes`、`routesForListing`、`sortCityFoods`；`foodsForCity(city, keyword, sort)` 默认仍为 `priority`，其他调用方行为不变。

### Verified

- `vue-tsc --noEmit` 通过；App **14 个测试文件、76 个测试**通过（新增路线时间倒序、美食热度/最新排序与 `addedAt` 回归）。
- `build:app`、`build:h5` 通过；APK 内 `app-service.js` 无 `.at(`，含新排序界面；版本 `0.3.5`（versionCode 17），109,824,696 B（2027-01-01 04:10，compiler 5.39）。

### Not verified / 已知缺口

- 探索页排序切换的真实手机视觉与点击交互仍待用户验证；本次改动不涉及投喂/模型链路。

## 2027-01-01（续 4）— 0.3.4：修复旧 JSCore 不支持 Array.prototype.at 导致投喂写入图库失败

### Fixed

- 真机 0.3.3 投喂截图显示：短链解析、读笔记、多轮图片读取与纯文本模型抽取均已完成，失败发生在“写入图库”阶段：`n.map(...).sort(...).at is not a function`。根因是 `services/graph-local.ts` 重建本地图库快照时用 `Array.prototype.at(-1)` 取最新 `addedAt`，App 的 JSCore 运行时不支持该方法；改为 `localAddedAt[localAddedAt.length - 1]`，无本地文章时回退 `baseSnapshot.generatedAt`。
- 新增回归用例：临时删除 `Array.prototype.at` 后执行 `buildMergedSnapshot`，确认旧运行时也能成功重建快照。

### Verified

- `vue-tsc --noEmit` 通过；App **14 个测试文件、74 个测试**通过。
- `build:app`、`build:h5` 通过；新 APK 内 `app-service.js` 无 `.at(` 调用。
- 版本 `0.3.4`（versionCode 16）；APK 109,824,272 B（2027-01-01 03:59，compiler 5.39）；品牌基底重打包签名完成。

### Not verified / 已知缺口

- 0.3.4 真实手机端到端投喂仍待用户验证；本次只修复“写入图库”阶段的 `.at` 兼容问题，模型/网络阶段逻辑未改变。

## 2027-01-01（续 3）— 0.3.3：投喂改为多轮图片读取 + 纯文本图库抽取

### Added / Changed

- 真实手机反馈：`xhslink` 短链解析与 `read_xhs_note` 已成功，但 `feed_xhs_note` 携带多张图片的单次模型请求出现 `request:fail abort statusCode:-1 Software caused connection abort`，且旧代码把部分未知异常折叠成通用失败提示。
- **多轮投喂**：每次视觉请求最多 4 张图片（与聊天上限一致），一篇笔记最多 12 张；每轮只做“逐图文字/路线图读取”，最后把标题、正文与全部图片文字汇总，做一次纯文本图库抽取（不再把大图包塞进最终抽取请求）。
- **阶段化诊断**：投喂异常按解析短链/读取笔记/读取图片文字/构建提示词/模型抽取/写入图库标记阶段，未知异常带出真实错误信息（API Key 已脱敏），便于真机定位。
- 版本 `0.3.3`（versionCode 15）；APK 109,824,274 B（2027-01-01 03:50，compiler 5.39）；按用户要求不再安装 MuMu，直接交付手机测试。

### Verified

- `vue-tsc --noEmit` 通过；App **14 个测试文件、73 个测试**通过（新增多轮 6 图分 2 轮读取 + 最后纯文本抽取 1 例）。
- `build:app`、`build:h5` 通过；品牌基底重打包签名完成。
- 真机（用户手机 0.3.1/0.3.2）已验证：短链输入后 `read_xhs_note` 能读到正确笔记（标题/作者/正文/来源 token/app_share）；投喂失败发生在后续模型请求，本次改为多轮降低单次载荷。

### Not verified / 已知缺口

- 0.3.3 多轮投喂在真实手机/真实视觉模型上的端到端仍未验证；若模型仍拒绝图片输入或网络仍中断，详细失败阶段会直接显示在投喂结果中。
- 小红书图片 CDN 下载、视觉 OCR 质量、最终纯文本抽取质量、写入后强杀重开恢复仍待真机验证；人机校验页面的完整人工流程也待真机验证。
- API Key 仍为明文存储；data URL 会话/图片占用存储未做清理策略。

## 2027-01-01（续 2）— 0.3.1：xhslink 短链本地解析、人机校验人工验证入口、品牌图标恢复

### Added / Changed

- **短链本地解析**：新增 `local-agent/xhs/link.ts`。`xhslink.com` 短链由 Android 原生 `HttpURLConnection` 关闭自动重定向并读取 `Location`，解析出 noteId 与 `xsec_token/xsec_source`；支持分享文案、完整链接、登录页 redirectPath（多层编码）。`read_xhs_note` 和 `feed_xhs_note` 均可直接接收短链。
- **JSCore 无 URL 的兼容修复**：新增 `local-agent/url.ts` 手写 URL 解析，替换短链、图片地址、验证页和自定义模型地址中的 `new URL()`；这与项目此前网关地址修复的原因一致。
- **人机校验人工处理**：`RISK_CONTROL` 不再只是文本报错。工具返回 `riskControl + verificationUrl`，助手会弹出“需要人工验证”对话框，并在消息中保留“打开小红书验证”按钮；新增 `pages/xhs-verify` 受限 WebView 页面，只允许打开小红书域名，用户自行完成人机校验后返回重试。不自动绕过验证码。
- **品牌图标/名称恢复**：0.3.0 因从默认 HBuilder 基底重打包，桌面图标与名称变回 HBuilder；0.3.1 用 apktool 把旧品牌图标与 `app_name=lvyou` 迁移到当前 5.39 基底，生成 `tools/apk-debug/branded-base.apk` 并作为后续重打包基底（APK 不入 Git）。
- **提示词约束**：用户发来短链/笔记链接时必须直接调用 `feed_xhs_note`，不要先用标题搜索其他笔记（此前模型会搜到同标题的另一篇并触发风控）。
- 版本 `0.3.1`（versionCode 13）；APK 109,823,368 B（2027-01-01 03:31，compiler 5.39）。

### Verified

- `vue-tsc --noEmit` 通过；App **14 个测试文件、71 个测试**通过（新增短链解析/跳转限制/redirectPath 与风险提示 6 例，短链投喂 1 例）。
- `build:app`、`build:h5` 通过；MuMu 0.3.1 已安装，“我的”页版本 0.3.1、桌面图标与名称 lvyou 确认。
- 用用户提供的真实短链 `https://xhslink.com/o/4DbLposiHdZ` 在 MuMu 调试包内实测解析成功，得到 `noteId=6b33b5a000000000040195e5`、`xsec_source=app_share`、token；临时调试代码已删除。早期真机截图已确认图片上传可用。

### Not verified / 已知缺口

- 真实人机校验页面的完整流程（打开 WebView、人工完成验证、返回重试后接口是否恢复）尚未在真机实测；验证页面不是绕过风控的保证。
- 真实已登录小红书的短链投喂端到端（读正文/图片、视觉抽取、写入、重开恢复）仍待小米 15 实测；真实模型输出质量与风控频率仍需观察。
- 图片仍压缩为 data URL 存 `uni` 存储；API Key 仍为明文存储；品牌基底 `tools/apk-debug/branded-base.apk` 是本地未跟踪文件，克隆仓库后需按文档重新生成。

## 2027-01-01（续）— 0.3.0：本地投喂闭环、AppBar/版本/相机修复与 areaFoods 修复

### Added / Changed

- **App 本地投喂闭环**：新增 `feed_xhs_note` 工具；`LocalGraphFeedService` 读小红书正文与逐图（App 端下载 CDN 图片并压缩为 data URL）、调用视觉模型按图库契约抽取、带校验错误自动修复一轮、本地校验/按 noteId 去重、写入 `lvyou.graph.local-articles.v1` 并重建内存搜索快照；助手展示“路线库已更新”卡片，探索/助手/收藏立即使用新路线。
- **本地图库覆盖层**：`services/graph-local.ts` 移植 `tools/graph/ingest.mjs` 的领域校验和 `export-app.mjs` 的路线卡/美食/区域/共识合并逻辑；`tools/graph/export-app.mjs` 额外导出 `graph-index.json`（文章去重、实体、层级、claims），由 APK 打包、不入 Git。
- **XHS 图片读取**：`local-agent/xhs/feed-images.ts` 校验小红书图片域名、升级 https、限制 12 张；App 端下载/压缩，单张失败跳过并返回图片警告，全部失败时退化为仅正文抽取（提示里明确）。
- **基础图库修复**：`tools/graph/lib.mjs` 的 `areaFoods` 查询改为把直接位于区域内/子区域的 food 纳入；重导快照后区域站点的 foodsHere 有数据，探索页住宿区域 chips 出现（重庆：不限/解放碑/观音桥）。
- **AppBar 安全区**：`AppBar.vue` 改用 `max(env(safe-area-inset-top), var(--status-bar-height))`；MuMu 上路线详情收藏按钮/助手顶栏不再与系统状态栏重叠。
- **版本与相机**：我的页版本改为构建期从 `manifest.json` 读取（HBuilder 调试基座的 appVersion 返回基座版本 15.39，不能用）；助手图片入口 sourceType 扩展为相册+相机，设备上选择器已验证出现“拍摄/从相册选择/取消”。
- 版本 `0.3.0`（versionCode 12）；APK 105,696,117 B（2027-01-01 02:48，compiler 5.39）。

### Verified

- `vue-tsc --noEmit` 通过；App **13 个测试文件、64 个测试**通过（新增 `graph-local.test.ts` 5 例、`local-agent-feed.test.ts` 7 例）。
- `build:app`、`build:h5` 通过；MuMu 清数据安装 0.3.0 后“我的”页版本显示 0.3.0、模型未配置/小红书未登录；探索页住宿区域 chips 正常。
- 0.2.7 MuMu：探索/路线详情/助手顶栏不压状态栏；0.2.6/0.2.7 MuMu：路线/美食/收藏夹紧凑按钮，收藏强杀重开保留；0.2.9 MuMu：图片选择器含拍摄/相册。

### Not verified / 已知缺口

- **真实模型、真实已登录小红书的投喂闭环尚未在真机实测**：本次重点是代码与离线测试闭环；云端视觉模型抽取、小红书真实登录态搜索/读笔记/图片 CDN 下载、投喂后强杀重开恢复需用户小米 15 验证。
- 本地草稿/图片仍存 `uni` 存储（data URL 会增长）；API Key 仍是应用私有存储明文；小红书登录状态只检查 Cookie 存在性；不绕过风控、不保证每条笔记抽取都合格。
- 系统 `geo:` 地图选择器、H5 图片上传与视觉模型请求仍未在真机/真实服务验证；记事本/天气未加入（不是当前闭环必需项）。
- APK、`data/graph/`、快照与索引不入 Git；本轮改动随后提交并 push（以 Git 历史为准）。

## 2027-01-01 — T34 二期：图片上传、本地小红书登录/纯 JS 签名、美食热度、原文与收藏夹、系统导航、无模型直说与 0.2.6

### Added / Changed

- **修复 App 运行时缺 AbortController**：新增 `local-agent/abort.ts`，运行时/LLM/工具改用本地信号；`main.ts` 仅在缺失时补全局。MuMu 已实测。
- **修复 SDK 版本弹窗**：`@dcloudio/*` 编译器由 5.41 alpha 固定到 5.39 稳定版（`3.0.0-5030920261208003`），与 HBuilder base 5.39 对齐；构建输出 `编译器版本：5.39`。HBuilder 调试基座会缓存 `www`，`install -r` 不刷新，必须卸载或清应用数据（会清本机模型 Key、会话、小红书登录态）；正式发布需独立/正式打包。
- **无模型行为**：助手不再按问候/路线/小红书链接/图片做兜底，也不再自动规划；只回复“尚未配置模型，请先在模型设置中配置模型。”，不写工具结果、不画路线；我的页显示“模型未配置”。`planLocalRoutes` 仅用于探索页与有模型时的 `search_routes` 工具。
- **图片上传**：助手输入区支持相册选图、缩略图、移除/预览；App 端 `uni.compressImage` + `plus.io` 转 data URL，H5 canvas 重采样；最多 4 张、单张 data URL ≤ 3,000,000 字符；图片随会话保存，并在 OpenAI-compatible 请求中作为多模态 `content` 数组发送；`continue`/`retry` 重放带图。
- **本地小红书**：我的页恢复“小红书”卡片与本地登录/退出；登录页用本地搜索校验；Cookie 只留 App 的 WebView CookieManager，不上传网关。新增纯 JS 签名（vendored `xhshow-js` 1.0.0，MIT；`crypto-js` + `buffer` + `runtime-globals` 修补 App 不可用的 `crypto.getRandomValues`）、本地 `search_xhs` / `read_xhs_note` 工具（上游固定 `page_size=20`）、LOGIN_REQUIRED/RISK_CONTROL 错误映射。旧混淆签名包不再进入 App；见 `apps/mobile/src/local-agent/xhs/NOTICE.md`。
- **探索页美食**：新增“路线 / 美食”切换；`foodsForCity` 聚合去重图库美食（当前重庆 13 个），卡片展示菜名/分店、区域、推荐语、来源，点击进入来源路线详情；路线模式保持原行为。
- **美食热度**：卡片/路线详情/助手路线卡显示“热度 N”，= 该美食被多少条路线提到（同路线去重），不是小红书点赞数。当前重庆最高 6。
- **原文跳转**：`tools/graph/export-app.mjs` 新增导出 `articleUrl`（来自图库文章 `url`）；App 重新导出快照并同步 static 副本。路线卡、美食卡、收藏夹、路线详情与助手路线卡提供“原文”/可点击来源；`guide-a/b/c` 等截图来源无 URL 时自动隐藏。MuMu 已验证 Chrome 打开小红书原页。
- **路线收藏与收藏夹页**：`services/favorites.ts` 本地持久化路线 ID（`lvyou.favorites.routes.v1`，最多 200、去重）；探索页热门/日卡、路线详情 AppBar、助手路线卡可收藏/取消；新增 `pages/favorites/index.vue`，从我的页“收藏夹”进入，支持导航、原文、取消收藏。
- **通用导航**：`services/navigation.ts` 在 Android 用 `geo:0,0?q=地点+城市`，由系统让用户选择高德/百度/系统地图等已安装应用（不硬编码厂商）；H5 才用高德网页兜底。路线级导航已按用户反馈移除；路线卡只保留收藏/原文；导航只保留在美食卡和路线详情里的具体站点/美食。当前图库无 POI 坐标，所以打开的是地图地点搜索/确认页，不是带坐标的逐向导航。
- 版本 `0.2.6`（versionCode 8）。

### Verified

- `vue-tsc --noEmit` 通过；App 11 个测试文件 52 个测试通过（新增本地 XHS/签名、图片消息、运行时无模型提示、美食聚合/热度、收藏、原文链接与导航 URI 测试）。
- `build:app`、`build:h5` 通过；根目录 `lvyou-debug-signed-local.apk`（105,677,137 B，2027-01-01 02:16，compiler 5.39）。
- 0.2.6 将路线卡/美食卡/收藏夹/助手路线卡的操作按钮改为靠右的紧凑胶囊（36px 高，不再占满整行）。
- MuMu 实测：0.2.0 清数据后 SDK 弹窗消失、AbortController 修复、我的页小红书入口/登录页；0.2.1 无模型只提示配置模型且我的页显示“模型未配置”；0.2.4 探索页美食/热度、路线收藏与收藏夹页、原文打开 Chrome 小红书页，以及美食卡/路线详情导航；0.2.5 已验证路线卡仅收藏/原文（无路线级导航）。0.2.6 已构建，紧凑按钮尚未做设备走查。

### Not verified / 已知缺口

- 未做真实模型 Key 调用；未做真实视觉模型的图片请求与真机图片选择/压缩/预览/重开会话；图片 data URL 存会话会持续占本地存储，未做清理/独立文件方案。
- 未用真实已登录小红书账号实测 `search_xhs` / `read_xhs_note`；纯 JS 签名版本（4.2.6 / mns0301）能否被线上完全接受待验证；`getStatus` 只判断 Cookie 存在性，不校验服务端有效性；短链不支持。
- 小米 15 上 0.2.6 的视觉/功能验收未做；H5 构建通过但 XHS 不支持、图片上传未走查；用户手机装 0.2.6 前必须卸载/清数据以刷新 HBuilder `www` 缓存。
- 系统地图选择器未在真机验证（MuMu 无地图 App）；图库没有 POI 坐标，导航只能打开地点搜索/确认页；`guide-a/b/c` 截图来源没有原文 URL，按钮隐藏；收藏强杀重开持久化未做设备测试。
- API Key 仍为应用私有存储明文，需 Android Keystore/安全存储；最终正式打包需解决 HBuilder 调试基座缓存。
- 所有代码改动未提交、未推送；APK 未提交。下一步见 `docs/交接-2027-01-01-T34二期-图片上传与本地小红书登录.md`。

## 2026-12-31（续 11）— T34 一期：本地模型配置、本地 Agent 与 DeepSeek 手机端式对话

### Added

- **本地 Agent 核心** `apps/mobile/src/local-agent/`：供应商预设、`uni` 本地键值存储、本地模型配置、技能注册、会话树/事件存储、`uni.request` OpenAI-compatible 客户端、确定性路线规划、5 个本地图库工具、6 步运行时与单例 facade。
- **模型配置**：供应商/模型/Base URL/API Key/超时保存在设备本地（`lvyou.model-config.v1`），不写日志、不出现在返回值；`services/agent.ts` 改为本地 re-export，助手页不再调用 `/v1/agent/*`。
- **本地工具**：`list_cities`、`search_routes`、`search_graph`、`get_route`、`load_skill`；路线规划复用 `graph-search`，支持城市、天数、住宿片区和偏好解析。一期不暴露小红书工具。
- **会话与运行时**：meta/entries/events + 索引持久化，保留 id/parentId 会话树；停止/继续/重试/fork/重命名/删除；App 重启把未完成运行标记为 interrupted。事件每会话保留最近 500 条。
- **助手页改版（参考 DeepSeek 手机端）**：左侧会话抽屉（今天/昨天/7 天内/30 天内/更早）、无标题极简顶栏、品牌 Logo 空态问候、助手消息去气泡、底部大圆角输入框、模型设置底部 Sheet；模型设置入口不再依赖开发者模式。未加入一期不可用的图片/附件入口。
- **网关依赖清理**：助手页移除网关连接/令牌/健康检查/旧投喂轮询；探索页去掉网关快照同步；我的页改本地助手/本地模型状态并暂时隐藏小红书卡片。

### Verified

- `vue-tsc --noEmit` 通过；App 单测 7 文件 29 个通过（新增会话存储、模型配置、LLM 客户端、运行时、本地工具/规划 5 个文件）。
- `build:h5`、`build:app` 通过；重新打包并签名根目录 `lvyou-debug-signed-local.apk`（105,645,287 B）。新调试签名与旧包不同，安装前需卸载旧版。
- 本地无模型 fallback：路线请求运行确定性规划；小红书链接明确返回“本地版本还不能读取小红书链接”，不伪装成功。基础模式 `basic-*` 工具结果不进入模型 tool 上下文。

### Not verified / 已知缺口

- 未用真实 API Key 调用模型；未做小米 15 真机安装/视觉走查；API Key 仍为应用私有存储明文，尚未升级系统安全存储。
- 二期小红书本地登录/搜索/读笔记/投喂/图库重建未做；`pages/xhs-login` 与 `guide-gateway.ts` 保留但助手/我的页已无入口。
- 旧 T33 会话里的投喂任务卡仅静态显示；已移除网关轮询，二期需要本地队列重新接入。
- 代码全部未提交、未推送；APK 未提交。

## 2026-12-31（续 10）— T34 纯单机 App 决策与上下文交接

### Changed / Added

- 拉取远程分支 `wip/t33-app-agent-2026-12-31`（HEAD `a23285e`）；本机 `.git` 写入与 dist 构建需 `danger-full-access`，Git 访问需 `-c http.sslBackend=openssl`（hosts 将 GitHub 指到 127.0.0.1 的 ghx 代理）。
- 重新构建并本地启动 `tools/xhs-guide` 网关（`dist` 原缺分支新增文件）；数据目录 `.tmp/xhs-guide-local`，端口 38765。
- 从用户旧 APK `lvyou-debug-signed.apk.1` 恢复被 gitignore 的本地数据：`apps/mobile/src/data/graph-snapshot.json`、`apps/mobile/src/static/data/`、`data/graph/`（快照 2026-12-31T09:58:37Z，17 条路线）。
- 产出热点联调版 APK `lvyou-debug-signed-hotspot.apk`（根目录未跟踪；内置 `http://10.129.213.133:38765`，新调试签名与旧包不同，安装前需卸载旧版）；仅用于真机联调，**不是目标形态**。
- **用户拍板纯单机 App**：不依赖电脑/热点/隧道/服务器；把网关能力迁入 App，分两期（一期本地模型配置+Agent 运行时+图库工具/路线规划；二期小红书能力）。新增 `docs/ADR-0015-纯单机App与网关能力迁入.md` 与 `docs/交接-2026-12-31-T34-单机App迁移与上下文切回.md`；`AGENTS.md` v1.9、新增 T34、决策日志已记录。

### Not done

- 未修改任何功能代码；T34 一期尚未开工；未提交、未推送。Cloudflare Quick Tunnel 启动被用户拒绝，未使用；MuMu 未安装。

## 2026-12-31（续 9）— T33 App 内投喂/历史恢复闭环、品牌 Logo 与内置图库数据

### Added

- **品牌 Logo**：新增 `tools/brand/generate_logo.py`、`docs/brand/`（`logo-1024.png`、`logo-rounded-512.png`、`logo.svg`、`logo-wordmark.png`）与 App 静态资源 `apps/mobile/src/static/brand/`。设计为暖象牙底 + 松绿定位针 + 针内三节点路线折线 + 陶土红终点，对应“旅行搜索 + 攻略图数据库”。自用 APK 用 apktool 解码 HBuilderX 基底，替换 `res/drawable-*/icon.png` 与 `app_name=lvyou` 后重打包签名；模拟器桌面已确认新图标与名称。
- **App 自用包内置图库数据**：`apps/mobile/src/static/data/graph/` 打入 `graph.db`（307,200 B）、`registry.json`、7 篇文章 JSON、`plans/demo-chongqing.json` 与一份 `graph-snapshot.json`；首次启动解包后设备可访问。**数据库与快照只随 APK 分发、不入 Git**：`.gitignore` 排除 `data/graph/`、`apps/mobile/src/static/data/`、`apps/mobile/src/data/graph-snapshot.json`。
- **历史投喂任务卡恢复修复**：新增 `watchRestoredJobs()`；`openSession` 与 `openActiveSession` 均对 `messages.value` 响应式数组挂 job 轮询（修复对赋值前原始对象赋值不触发 Vue 更新的问题），`openActiveSession` 同时补齐旧会话任务恢复。

### Verified（2026-12-31）

- App 探索页：“热门路线”出现“下浩里—龙门浩老街”；关键词“红色”的路线方案包含“Day 2 红色景点路线”和“Day 3 下浩里—龙门浩老街”，来源均为刚投喂的《重庆旅游个人真实感受…》。
- App 新会话投喂新链接（note `69e731b8…`《重庆一日游（打卡版）》，公开页解析）：任务 `7d1fdd7a…` 约 45 秒由 reading→extracting→storing→done，`routeCount=1`；图库快照 16→17 条路线（7 篇文章、124 节点、304 关系、129 说法）。
- 强杀 App 重开并进入该历史会话：修复后任务卡显示“路线库已更新”；修复前会停在“读取正文与图片”。
- App 类型检查通过、2 文件 8 单测通过、`build:app`/`build:h5` 通过；最终自用 APK `apps/mobile/dist/android/lvyou-debug-signed.apk`（100,289,912 B，18:16）已安装模拟器；桌面图标与 `lvyou` 名称已截图确认；设备解包目录可见 `static/data/graph/graph.db` 与 `graph-snapshot.json`。
- 小红书已保存登录态复验返回 401（登录已过期）；新链接投喂走公开页兜底成功，真机使用搜索/助手前需要重新扫码登录。

### Not verified / 下一步

- 小米 15 真机安装与离线/性能/设计走查；正式账号、按用户会话/任务隔离、HTTPS 官方后端；取消/重试与更多真实链接质量；干净正式版（数据库不入库、数据包复现说明）。
- 代码与文档已提交到新的远程分支（WIP）；`data/graph` 等数据库文件保持本地、未推送。

## 2026-12-31（续 8）— 产品定位改为“旅行搜索引擎 + 图数据库核心”（ADR-0011）

### Added

- **定位归档**：新增 `docs/ADR-0011-旅行搜索引擎与图数据库核心.md`、`docs/交接-2026-12-31-旅行搜索引擎与图数据库.md`；更新 `AGENTS.md`（v1.6）、本文件、`docs/功能需求文档.md` 顶部定位说明。产品主入口从“AI 做攻略工作台”改为“搜索路线 / 路线卡”；图数据库成为核心资产，Trip Pack/足迹/旧工作台保留为次级能力。
- **图库引擎（`tools/graph/`，全部未提交）**：`schema.sql`、`build.mjs`、`lib.mjs`、`query.mjs`、`planner.mjs`、`harness.mjs`、`mcp-server.mjs`、`export-app.mjs`。SQLite 属性图（nodes/edges/claims/evidence），JSON 事实源（`data/graph/registry.json` + `data/graph/articles/*.json`）。
- **种子数据**：用户本轮发的 3 张攻略图（`guide-a/b/c`，用户截图来源，非小红书链接）抽取入库：3 篇文章、52 节点、139 关系、27 条说法；含 5 家点名门店与 4 样未标地点小吃；被遮挡站点未入库（记入 unresolvedStops）。
- **规划 harness**：确定性评估器（偏好 40 / 共识 20 / 美食 15 / 节奏 10 / 住宿 5 − 重复 8）+ 单日路线替换迭代；`--llm` 可选（GRAPH_LLM_* 或 XHS_LLM_*）。
- **MCP**：`tools/graph/mcp-server.mjs`（stdio）暴露 12 个图查询/规划工具；已冒烟 initialize / tools/list / tools/call（graph_stats、graph_area_foods、graph_plan）。
- **App 端（未接线）**：`apps/mobile/src/services/graph-search.ts`、`apps/mobile/src/data/graph-snapshot.json`（1 城市 / 9 路线）、`apps/mobile/src/pages/explore/index.vue`、`apps/mobile/src/pages/route-detail/index.vue`。探索页为搜索主入口候选，路线卡展示站点/时间/换乘/看点/吃什么。

### Verified（2026-12-31）

- `node tools/graph/build.mjs`：3 篇文章、52 节点、139 关系、27 说法。
- CLI 实测：`stats`、`area-foods 观音桥/解放碑/八一路好吃街`、`routes-of 三峡博物馆`、`around 解放碑`、`district-places 渝中区`、`route-foods route:guide-c:day3`。
- `node tools/graph/harness.mjs --city 重庆 --prompt "3天，少走路，想吃火锅，住解放碑"`：初始 52.11 → 70.19 → 71.92 → 72.5，第 4 轮无改进停止；输出含路线卡与两条待决问题（火锅只覆盖 2/3 天；Day3 推荐店不在当天片区）。
- `node tools/graph/export-app.mjs`：导出 App 快照成功（1 城市、9 路线、41,896 bytes）。

### Not verified / 下一步

- MCP 主路径已冒烟，错误分支与其余工具未逐一测；`--llm` 路径未配置模型未跑；CLI 的 `search/entity/routes/route` 子命令未逐一验证。
- App：explore/route-detail 尚未在 `pages.json` 注册、未加 AppTabBar/首页、未 typecheck/H5/App 构建/真机走查。
- 手机投喂链路（T31）未开始；当前“投喂攻略”按钮跳旧 guide-workbench。
- 未处理任何真实小红书链接；种子来自用户截图。未 git commit。
- 详见 `docs/交接-2026-12-31-旅行搜索引擎与图数据库.md`。

## 2026-12-31（续 7）— T28 本地素材库接入：勾选、手动收藏与下架

### Added

- **网关本地素材库（T27）**
  - 新增 `tools/xhs-guide/src/library.ts`：读取 `research/xhs-notes/<batch>/manifest.json` 的正式素材与 `notes/` 摘要，用 `candidates/raw/<noteId>.json` 中的原始 `XhsNote` 生成素材；过滤未入选候选与已下架条目。
  - 新增手动收藏与下架：手动收藏写入批次 `manual.json`（原始抓取不存在时写入 `candidates/raw/<noteId>.json`，已存在不覆盖），按 noteId 去重；下架写入 `hidden.json`，只隐藏列表与勾选，不删除 raw、正式 `notes/`、`manifest.json` 或筛选记录。
  - 新增 `XHS_LIBRARY_DIR`（默认仓库 `research/xhs-notes`）；HTTP 新增 `GET /v1/library`、`POST /v1/library/import`、`POST /v1/library/hide`；`/v1/packs/build` 与 `/v1/notes/detail` 的笔记引用支持 `{ noteId, library: true, batchId }`，直接读取本地素材，不访问小红书。
- **手机端本地素材库（T28）**
  - 做攻略工作台新增“本地素材库”卡片：读取批次正式/手动素材，按篇勾选参与本次生成、移除已选素材、按类别手动收藏新的分享链接、下架不需要的素材（确认提示保留原文）。
  - 生成请求合并搜索笔记、本地素材、已校验链接三类来源；本地素材仍须人工勾选，生成结果仍只是草稿，保存前继续经过 Trip Pack 校验与覆盖 diff 确认。

### Verified（2026-12-31）

- `xhs-guide`：12 个测试文件 **157** 例通过（新增素材库 9 例、配置 1 例）。
- `@lvyou/mobile`：6 例测试通过；`xhs-guide` 与 `@lvyou/mobile` typecheck 通过。
- 手机 H5 构建、网关构建、`uni build -p app` App 资源构建通过；真实批次读取验证：34 篇正式素材、分类 10/10/10/4、0 warning。
- 以上只验证离线逻辑、编译与素材库读取；真实链接抓取/模型生成未在本轮验证，不能写成端到端验收通过。

### Not yet / 下一步

- 离线检索/语义筛选、Android 真机登录与明文 HTTP、真实 Cookie 搜索、有模型生成/修改质量、自动检索取消/重试与完整多轮对话历史仍待补齐；APK 仍需本机安装 HBuilderX/Android 工具链后打包。
- T27/T28 保持“进行中”；素材库手动收藏标注为“手动收藏”，不冒充通过质量门槛的正式素材。

## 2026-12-31（续 6）— 重庆小红书素材批次归档（用户采集）

### Added

- `research/xhs-notes/2026-12-31-chongqing-01/` 首批实采素材批次归档：正式 34 篇（route 10 / spot 10 / food 10 / planning 4）写入 `notes/` 与 `manifest.json`；原始抓取池 66 篇完整保留在 `candidates/raw/`；`candidates/screening.json` / `screening.md` 记录 include 34 / candidate 8 / exclude 24 的逐篇结论与原因。`_work/` 工作副本仍被 `.gitignore` 忽略。
- 原始数据未删除任何一篇；未入选候选不进入正式 manifest。采集与质量门槛由用户另开会话完成，不属于 T27/T28 开发交付。

### Verified（2026-12-31）

- 运行 `node research/xhs-notes/_work/validate.mjs`：`ok: true`、`issues: []`；noteFiles 34、rawFiles 66、candidateArchiveFiles 66、screening include 34 / candidate 8 / exclude 24、quote refs 701、image URLs 421。
- 以上校验说明该批次的文件结构、去重、字段与原文一致性；价格、门票、开放时间等帖主说法未以官方公告核实，图片仅记录 URL、未下载。

### Not yet / 下一步

- 素材库尚未接入 App：不支持从 34 篇中勾选导入，也不支持素材库层面的下架/删除；手动粘贴链接与草稿内编辑仍走现有“做攻略”工作台。
- T27/T28 继续保持“进行中”。

## 2026-12-31（续 5）— T28 草稿编辑、AI 修改提案与覆盖前 diff

### Added

- **手机端攻略工作台（T28）**
  - 草稿编辑器：可改标题与日期、地点名称/分类/区域/开放时间/门票/简介/贴士；新增、移除地点；按天路线新增/移除/上移下移与时间修改；美食新增/编辑/移除。
  - AI 修改：草稿页可下发自然语言修改指令，网关 `/v1/agent/revise` 只返回提案；手机端展示逐项 diff，用户点击“应用到草稿”后才进入草稿，仍需再次确认保存。
  - 覆盖保存：本机已有同一行程时，先展示标题、日期、地点、路线、美食、指南、来源的逐项差异，再下载图片并写入；状态、打卡与备忘保留，`revision` 按本地规则加一。
- **网关 AI 修改提案（T27）**
  - 新增 `POST /v1/agent/revise`、`GuideService.revisePack` 与修改提示词；校验输入和模型输出，结构错误时修复一次，仍失败返回 `LLM_OUTPUT_INVALID`。
  - 强制保留 `trip.id`、`revision`、`trip.status`、城市、`meta` 和可用图片关联；不写入服务端草稿，不触碰本地数据。
- **核心差异工具**
  - `@lvyou/core` 新增 `diffTripPacks`：按用户内容生成新增/移除/修改/调整差异，忽略 `revision`、`status`、`meta` 等保存治理字段。

### Verified（2026-12-31）

- 手机 H5 与网关构建通过；`@lvyou/core`、`@lvyou/mobile`、`pack-validator`、`xhs-guide` 逐包 typecheck 通过。
- 离线测试通过：core 8 文件 103 例（新增 diff 6 例）、pack-validator 38 例、xhs-guide 147 例（新增修改提案 4 例）、mobile 6 例（草稿编辑工具），共 **294** 例。
- 本轮未进行真实 Cookie/模型链路、Android 真机或 H5 浏览器视觉走查；不能把构建/单测通过写成端到端验收通过。

### Not yet / 下一步

- 真实 Cookie 搜索、真实模型生成与修改质量、真实高德请求仍待配置后实测；Android 真机登录、局域网/HTTPS、WebView 与完整流程待验收。
- 自动检索的取消/重试、完整多轮对话历史、设计走查与真机兼容仍是 T28 未完成项；T27/T28 保持“进行中”。

## 2026-12-31（续 4）— T27 自动检索与高德地理编码离线测试补强

### Added

- **`tools/xhs-guide/test/auto-plan.test.ts`（13 例）**：覆盖自动检索的查询生成与最新/最热排序映射；跨查询去重并保留互动数更高的一份；路线/美食/规划/景点配额与最多 10 篇上限；城市相关性过滤及不足三篇时的回退；部分查询失败跳过并告警、全部失败抛出最后错误；遇到 `UNAUTHENTICATED`/`RISK_CONTROL` 立即中止；无候选返回 `NOT_FOUND`；未配置模型/未登录的前置拦截；选中笔记的 token 与来源传给详情读取。
- **`tools/xhs-guide/test/geocode.test.ts`（17 例）**：覆盖高德 Web 服务地理编码的 URL 参数、GET 方法、超时信号与 GCJ-02 返回值；坐标边界；状态失败、空结果、非法/越界坐标、网络异常、HTTP 错误与非法 JSON 均返回 `null`；并发查询串行执行并按最小间隔等待。

### Verified（2026-12-31）

- `xhs-guide`：11 个测试文件、**143** 例全部通过（原 113 例 + 自动检索 13 例 + 高德地理编码 17 例）；新增两文件定向运行 30 例通过。
- 全仓离线测试：core 7 文件 97 例、pack-validator 3 文件 38 例、xhs-guide 11 文件 143 例，共 **278** 例全部通过。
- `@lvyou/core`、`@lvyou/mobile`、`pack-validator`、`xhs-guide` 逐包 typecheck 通过。
- 本轮仅新增测试与文档，没有改变生产代码路径。

### Not yet / 下一步

- 自动检索与地理编码的离线测试不能证明真实站点的候选质量、耗时、失败分布，也不能证明高德线上地址库能准确识别笔记中的地点名；真实 Cookie 搜索、真实模型生成与真实高德请求仍需配置后实测。
- Android 真机验证、T28 草稿单点编辑与 Agent 提案 diff 等待办保持不变；T27/T28 继续保持“进行中”。

## 2026-12-31（续 3）— T27 小红书攻略网关落地；T28 手机工作台/登录页首版；移动优先与 AI 自动做攻略（ADR-0009）

### Added

- **`tools/xhs-guide/` 个人攻略网关（T27，🔄 进行中）**
  - Node 签名 Worker：按 ADR-0008 复用作者 TripStar 项目的 `xhs_xs_xsc_56` 与 xray 资产（`vendor/`，附 `NOTICE.md`），签名脚本只在 Worker 内运行，不进入 App/WebView。
  - Cookie 规范化与登录态会话存储（环境变量或本机私有 `session.json`）；网关 Token 自动生成本机私有文件；Cookie/Token 不写日志。
  - 小红书搜索（综合 / 最新 / 最多点赞）、笔记详情、公开链接免登录解析、图片下载（域名白名单、HTTPS、文件头与 10MB 限制、手工控制重定向）。
  - Trip Pack 草稿：OpenAI 兼容模型输出中间 `GuidePlan` 后统一组装、校验与保存；未配置模型时生成真实“素材草稿”而不伪造路线；可选高德地理编码（`XHS_AMAP_KEY`，未配置时不编造坐标）。
  - 自动做攻略主路径：`POST /v1/agent/plan`（及 CLI `auto`、MCP `lvyou_auto_plan`）根据城市/日期/自然语言指令生成有限检索词，组合最新/最热结果、按相关性与类型均衡选笔记（最多 10 篇），再规划与校验；不配置模型或未登录时明确报错。
  - HTTP API（本地鉴权、CORS、签名图片代理与草稿资源、仅本机默认监听）；CLI（`serve`、`session`、`search`、`note`、`images`、`build`、`auto`、`draft`、`mcp`）；MCP stdio 工具 `xhs_search`、`xhs_note`、`xhs_images`、`xhs_resolve_link`、`xhs_session_status`、`lvyou_build_pack`、`lvyou_auto_plan`。
- **移动端攻略工作台（T28，🔄 进行中）**
  - `apps/mobile/src/services/guide-gateway.ts`：攻略服务配置、超时/错误归一化、健康检查、会话、搜索、链接解析、自动规划、草稿生成、素材下载与 data URL 转换。
  - `apps/mobile/src/pages/guide-workbench/index.vue`：手机端“做攻略”主入口；顶部 AI 自然语言指令 → 自动检索/规划；同时保留手动关键词/排序/多选/链接补充；规划条件（城市字典选择、日期、标题、偏好）；草稿按天路线/美食/指南/来源/warnings 预览；来源图片下载成功后经本地校验 `applyImport` 保存，已有同一行程先确认覆盖，失败不落盘。
  - `apps/mobile/src/pages/xhs-login/index.vue` + `services/xhs-login.ts`：Android App 内打开小红书网页登录页；读取系统 `CookieManager` 的 `a1` + `web_session` 并提交给网关，不写本机存储（真机待验证）。H5 保留网关 Cookie 方式。
  - 首页 AppBar 与设置页增加“做攻略”入口；AppIcon 补充 `sparkles`、`wifi`、`server`、`log-out` 等 Lucide 图标。
- **文档与素材协作**
  - `docs/ADR-0009-移动优先与AI自动做攻略.md`：Android App 唯一主力、自然语言指令→AI 自动检索/规划→手机确认；PC 无独立工作台，CLI/MCP/HTTP 只是网关附属；本地素材库由用户采集；追加“手机始终有网，不把离线可用作为做攻略验收条件”。
  - `docs/功能需求文档.md` 升级 v1.4（新增 FR-19/FR-20 与 §2.3 验收标准）；`AGENTS.md` v1.5；README 增加手机端“做攻略”与网关启动说明。
  - `docs/小红书攻略素材采集规范.md` 与 `research/xhs-notes/_templates/`：给用户另开采集会话使用的真实笔记素材规范（路线/景点/美食/规划、JSON 模板与批次 manifest）。

### Verified（2026-12-31）

- `pnpm -r run typecheck` 通过（core、mobile、pack-validator、xhs-guide）。
- `pnpm -r run test` 通过：core 7 文件 97 用例、pack-validator 3 文件 38 用例、xhs-guide 9 文件 113 用例，共 **248** 个用例；含签名 Worker 冒烟、客户端缓存/错误映射、链接解析、图片校验、草稿/校验与 AI 修复路径。
- `pnpm --filter @lvyou/mobile build` 通过（H5 产物重新生成）。
- 真实免登录实测：公开笔记链接解析得到标题、作者、4612 赞/4553 收藏/76 评论、16 张图；真实下载 2 张 WebP 图片；用该笔记生成素材 `.lvpack` 经 `pack-validator` 校验通过（0 error）。
- HTTP 冒烟：`/health`、无 Token 401、带 Token `/v1/health`、链接解析、笔记详情、`/v1/packs/build`、签名图片代理（WebP 187032 bytes）均通过。

### Not yet / 下一步

- **真实 Cookie 链路未实测**：搜索（综合/最新/最多点赞）、登录态校验、图文详情 API、`/v1/agent/plan` 的真实检索/模型生成质量；本机没有可用的用户 Cookie 与模型 Key。
- **自动检索与高德地理编码无独立单测**；`/v1/agent/plan` 的选择质量、失败分类与耗时需实站验证。
- **Android 真机未验证**：`web-view` 登录页与 CookieManager 读取、网关明文 HTTP 访问（可能需要 HTTPS 或允许 cleartext）、局域网连接、renderjs 等；工作台 H5 只完成了构建，未做本轮浏览器走查。
- **T28 剩余**：草稿中对单个地点/美食的勾选、增删与排序编辑、Agent 对话与 diff、图片/分享面板入口；Android 原生文件选择等原有待办不变。
- 自动生成的地点坐标为“未配置高德时保持待补充”；不要把 `unknown` 坐标当地图真实位置；真实寻路仍需后续接入与核对。
- 已保存行程可离线查看的旧能力未改动；做攻略本身按用户最新要求作为在线能力，不追加离线缓存。

## 2026-12-31（续 2）— H5 地图返回栈/48dp/禁用态修复；小红书登录与“做攻略”方案定稿（ADR-0008）

### Added

- `docs/ADR-0008-小红书登录与做攻略链路.md`：记录“做攻略”成为 P0 目的后的方案——Node 个人网关/CLI/MCP 统一承载小红书登录态、签名、抓取（最新/最多点赞）、图片下载与 Trip Pack 草稿；Android 在 App 内 WebView 登录小红书网页版并由原生层读取 Cookie，H5 走网关 Cookie；跳转小红书 App 登录无法带回登录态，只做分享链接流入；链接免登录解析作兜底。
- `AGENTS.md` v1.4：新增 **T27**（小红书攻略核心：网关 + CLI/MCP/HTTP + 草稿校验）与 **T28**（App 小红书登录 + 攻略工作台 + Agent 对话），列入下一阶段 P0；决策日志记录修订旧“不自研爬虫/不引入 TripStar 代码”决策（用户作为作者授权参考/复用其 TripStar 项目的小红书能力）。

### Fixed / Changed

- `apps/mobile/src/pages/footprints/index.vue`：地图返回栈（H5 用 `history.pushState` + `popstate`，APP-PLUS 用 `onBackPress`）——系统返回先关闭 Sheet（保留省视图与选中城市），再返回回到全国；“返回全国”按钮同步清理本页历史项；从城市详情返回保留省视图与选中态；关闭 Sheet 不再清除选中；省视图点省份面空白处取消选中。
- 足迹首页“返回全国”“关于地图”按钮命中区由 44px 提升到 48px。
- 禁用态样式修正：uni-app H5/App 渲染为 `uni-button[disabled]`，原 `:disabled` 选择器不生效导致“看美食 0”仍是青绿色；补齐 `[disabled]` 选择器并降低 `base.css` 禁用覆盖权重，同步修正行程/地图/指南/设置页的禁用按钮样式。
- `ChinaFootprintMap.vue`：页面切换（reLaunch/navigateTo）期间容器脱离文档/尺寸归零时跳过 `setOption`/`resize`，并对 resize 异常保护，消除切换 Tab 时 ECharts geo 的未捕获异常。

### Verified（2026-12-31，headless Edge + CDP，430×932 移动视口，dev server）

- 省视图：点四川下钻显示“已点亮 0 / 共 21 城市”，点西藏显示“0 / 共 7 城市”；省视图城市 Sheet 打开、空态引导、禁用按钮“看景点 0 / 看美食 0”均为灰底灰字（48px 高）。
- 返回栈：省 → Sheet → 系统返回：Sheet 关闭、停留省视图、选中城市 marker 保持放大；再返回回到全国；点 `x` 关闭 Sheet 后选中态保留、下一次返回直接回全国；从城市详情返回后仍在全国/省视图且选中态保留。
- 命中区：返回全国、关于地图按钮实测 86×48 / 79×48；城市与省份 marker 透明命中区 48px（zrender 实测半径 24）。
- 代码质量：`pnpm --filter @lvyou/mobile typecheck` 通过；`pnpm -r run test` 通过（core 7 文件 97 用例 + pack-validator 3 文件 38 用例）。

### Research（小红书，2026-12-31 实测，用于 ADR-0008）

- TripStar 后端 `xhs_service.py`/`sign_util.py`：Python `requests` 直连 `edith.xiaohongshu.com`（`/api/sns/web/v1/search/notes` 支持最新/最多点赞、`/api/sns/web/v1/feed` 取详情），Cookie 提供登录态，PyExecJS 调 Node 执行 `xhs_xs_xsc_56.js` 生成签名；TripStar 设置页只支持粘贴 `XHS_COOKIE`，无 App 内登录。
- 签名 JS 在 Node 中加载成功并产出 x-s（380 字符）；放进 Chromium 页面报 `location.href` 无效，真实页面报 `global is not defined`，补 `global` 后报 Window 原型不可改 → 不可原样塞进 WebView。
- 页面源 fetch `edith.xiaohongshu.com` 失败（CORS）；桌面 UA 请求已有笔记链接（无登录）返回 200，HTML 含标题/正文/点赞·收藏·评论/首图及 `__INITIAL_STATE__`（`noteDetailMap`、`imageList`）；手机 UA 被跳转安全页。
- 本机 TripStar 目录无已配置的小红书 Cookie；本次未进行真实搜索/详情 API 调用（无 Cookie）。

### Not yet / 下一会话

- **T27 未开工**：`tools/xhs-guide`（Node 网关 + CLI/MCP + 链接解析 + 有 Cookie 时的搜索/详情/图片 + Trip Pack 草稿/校验）是下一步第一优先。
- **T28 未开工**：App 小红书登录（Android WebView + 原生 Cookie，真机才能验证）、攻略工作台、Agent 对话。
- 150% 字号、暗色完整走查、运行时无网络请求审计、Android renderjs/地图真机门槛、SQLite/plus.io、ESLint/CI 仍未完成；开发服务器已停止。

## 2026-12-31（续）— T25 官方地图底图接入，首页地图点亮

### Added

- `packages/map-data/`：从[国家地理信息公共服务平台（天地图）行政区划可视化](https://cloudcenter.tianditu.gov.cn/administrativeDivision)官方接口取得省级数据（数据更新 2026 年 10 月，页面显示审图号 **GS（2024）0650号**，页面注明“仅供地图可视化使用”）。拆分为 `china-provinces.geojson`（34 个省级区域，含台湾、香港、澳门、海南及南海诸岛）与 `china-boundary-lines.geojson`（8 组境界线），不简化、不裁剪、不改写坐标；`map-manifest.json` 通过 `validateMapManifest`；`scripts/build-map-data.mjs` 可重复下载/解码/生成；核心 CRS 为 CGCS2000（EPSG:4490，约等于 WGS84）。
- `apps/mobile/src/components/ChinaFootprintMap.vue`：ECharts geo + scatter + lines，按 ADR-0007 渲染全国/省两级；全国已点亮（青绿实心）与计划中（琥珀空心）城市、省级点亮计数、离线边界线；省份点击下钻、城市点击 Sheet（调用方处理）、边界/领域坐标分离（城市 GCJ-02 → WGS84 后绘制）；暗色主题 token 回退与 ResizeObserver。
- 首页地图从“地图底图待接入”禁用占位替换为真实中国地图；地图卡常显审图号与官方来源，新增“关于地图”Sheet、省视图返回条、加载/错误降级、城市 Sheet（看景点/看美食/城市主页/无内容引导）。
- `apps/mobile/src/manifest.json` 显式关闭 `uniStatistics`（uni-app 默认会开启公有统计并可能上报）；本地优先 App 不启用统计。
- `tools/pack-validator/test/map-data.test.ts` 校验清单、官方审图号、34 省 + 8 境界线、台港澳琼存在、sha256。

### Verified

- `vue-tsc --noEmit` 通过；`uni build -p h5` 通过。
- 校验器测试 3 文件 38 用例通过（含地图数据清单）。
- headless Edge 在 430px 宽、暗色主题实际截图：全国官方中国地图渲染、重庆“计划中”空心标记、来源/审图号常显；点击重庆标记弹出城市 Sheet（行程 1 / 景点 14 / 美食 7，看景点/看美食/城市主页按钮）。
- 430px 暗色下实测：点西藏下钻到“省视图 · 已点亮 0 / 共 7 城市”，点阿里打开城市 Sheet（0 行程/0 景点/0 美食，新建/导入引导）；点“返回全国”恢复全国视图；完成重庆行程后城市标记变为青绿实心、省级计数徽章“1”出现、城市列表同步“已点亮”。
- 430px 浅色主题实测：官方地图、已点亮/省级计数、审图号与图例渲染正常；页面加载网络审计 109 个请求均指向本地开发服务器，外部请求 0。
- 最后验证：`pnpm build`（core + validator + mobile H5）通过；`pnpm typecheck` 通过；core 97 + validator 38 测试全部通过。

### 尚未验证 / 下一步

- 150% 字号、48dp 命中的完整边界检查与真机走查仍需继续实测。
- ChinaFootprintMap 目前是 H5 ECharts 实现；Android app-vue 的 renderjs 集成、首帧/帧率/内存/包体门槛与 MapLibre 备选结论未完成（T25 不标完成）。
- SQLite/plus.io、Android 文件选择、ESLint/CI、小米 15 真机验收仍待做。

## 2026-12-31 — T03/T05 完成，M1 H5 本地闭环可运行

### Added

- **T03 重庆元旦 3 天 2 夜示例**：用已登录的小红书网页版收集公开笔记（四天三晚路线、轻松版四天、美食分区清单），按用户指定的 2027-01-01 至 2027-01-03 重组；`pack/chongqing-2027-01-01/pack.json` 与 `.lvpack`，23 个 POI、3 天、7 条美食、8 节指南、5 个来源、4 张来源图。价格等 AI 汇总字段标注“未独立核实”，坐标在指南中明确标注为离线示意近似值。校验 0 error / 0 warning。
- **T05 城市字典**：`packages/core/src/city-data.ts`、`city-types.ts`、`city-registry.ts`；收录 337 个内地地级及以上行政区（含四个直辖市，排除省直辖县级、港澳台与国外占位），坐标 GCJ-02；来源 AreaCity-JsSpider-StatsGov 2025.251231.260403（MIT）。`tools/city-data/build-city-registry.mjs` 负责生成，`city-registry` 提供 `hasCityAdminCode`、查询、搜索、省份分组。
- **M1 可运行 H5 工程**：`apps/mobile`（uni-app Vue3 + TS + Pinia）。页面：足迹、按天行程、行程地图、美食、指南、城市详情、设置；组件：AppIcon（Lucide）、AppBar、AppTabBar、AppSheet、StateView、SpotCard、FoodCard。设计 tokens 含地图语义 token 与深色模式。
- **本地数据与现场记录**：Pinia store 持久化 trips/checkins/guideChecks/notes/firstLitAt；完成/恢复/删除行程时重算点亮；支持打卡、上下移排序、指南勾选、备忘、新建/编辑/开始/完成/恢复/删除、城市搜索与城市详情景点/美食双列卡片。
- **行程地图**：GCJ-02 → 离线 SVG 示意图，按天配线、分类筛选、marker 48dp 级热区、地点 Sheet、外部高德导航深链；缺失坐标地点清单展示。
- **导入导出**：H5 支持 `.lvpack`/`.zip`/`pack.json` 导入，复用 `validateTripPack`、`PACK_LIMITS` 与图片路径规则；相同 trip.id 可选覆盖（保留本地状态、revision+1）或另存；当前行程可打包带回 4 类图片并下载 `.lvpack`。
- **核心领域**：`projection.ts`（Web 墨卡托、缺失坐标 unplaced）、`geo.ts`（GCJ-02→WGS84 迭代）、`map-index.ts`（省级聚合、点亮/计划）、`map-manifest.ts`（清单契约）；新增单测。

### Changed

- `pack-validator` CLI 默认注入 `hasCityAdminCode`，合法包不再出现 `CITY_CHECK_SKIPPED`，错误城市代码报 `CITY_UNKNOWN`。
- README、AGENTS 任务状态、项目总览与 PRD 里程碑进展；T03/T05 归档到 AGENTS §5。
- pnpm 11 的构建脚本批准改为 `pnpm-workspace.yaml` 的 `allowBuilds`（esbuild/core-js/vue-demi）；Node 开发环境统一到 24.22.3 + pnpm 11.7.0（本机 nvm 官方源安装，原 npmmirror 配置已恢复）。

### Verified

- 环境：Node v24.22.3、pnpm 11.7.0；`pnpm install`、`vue-tsc --noEmit`、uni-app H5 构建通过。
- 单测：core 7 文件 97 用例通过；pack-validator 2 文件 35 用例通过。
- 示例包：目录与 `.lvpack` 均通过，0 error / 0 warning。
- 浏览器走查：首页、行程完成→重庆点亮→统计更新→本地持久化；地图 SVG 投影、美食卡片、指南备忘、城市详情在 H5 实际渲染。

### Known limitations / 下一步

- 中国足迹地图本体未接入：T25 的合规底图/审图号/许可/CRS 尚未核验，首页保持“地图底图待接入”禁用态并降级到城市列表，不使用来源不明轮廓或假审图号。
- 当前数据层是 H5 本地存储，不是 SQLite/plus.io；迁移、事务和 Android 文件选择待 T08/T14。
- 行程重排目前是上/下移按钮，不是拖拽；行程地图尚未接缩放拖动；ESLint/CI、设计走查清单、Maestro/小米 15 真机验收待补。
- 示例坐标是用户授权整理内容的离线示意近似坐标；不用于导航。小红书来源图仅作个人留档，不参与公开分发。

## 2026-12-30 — ADR-0007：中国足迹地图方案（文档 v1.3；方案定稿，未开工）

### Added

- `docs/ADR-0007-中国足迹地图离线矢量与两级下钻.md`：产品定位、两级下钻、marker 语义、城市 Sheet、数据合规门槛、技术选型与备选、验收问题清单。
- 任务 **T25（M1）中国足迹地图数据与渲染基线**：合规底图来源/许可/审图号/CRS 核验 + 省级矢量/`map-manifest`/构建脚本 + 小米 15 上 ECharts renderjs spike（硬门槛，不达标切 MapLibre GL JS，数据不可用退回官方栅格）。
- Backlog **T26 在线底图/街景可选层**（高德/天地图，key、联网、默认关闭）；"全国区县 / POI 图层"明确不进 v1。

### Decided

- 首页中国地图 = **离线矢量底图（合规省级边界 + 城市点位）**，不接在线瓦片、不要 key、运行时零网络；定位是"城市内容的地理索引 + 足迹展示"，不是街道/导航地图。
- 层级：**全国 → 省 → 城市 → 城市内容**。全国视图显示已点亮/计划中城市 + 省级聚合计数；点省下钻；省视图显示该省全部地级及以上城市（已点亮/计划中/未点亮）；点城市弹 Sheet，主按钮「看景点 N」「看美食 M」进入城市详情对应 Tab，次按钮「城市主页」。
- 不做区县层、全国 POI 层、卫星/3D/旋转/路线规划/GPS 轨迹；单个 POI 只在行程地图（FR-04）展示。
- 渲染 M1 采用 **ECharts 6 geo + scatter（Apache-2.0，按需引入）经 uni-app renderjs 挂载**；备选 MapLibre GL JS（BSD-3-Clause）；若矢量数据不可用则退回官方标准地图栅格 + 标记覆盖。
- 数据只用已审核标准地图或经确认许可的合规来源；`packages/map-data/` 记录来源/版本/审图号/许可/CRS/sha256，界面常显审图号；不得用来源不明的 GeoJSON 改画国界；合规核验是 T25 的 go/no-go 门槛。
- 坐标：边界保持官方数据 CRS（通常 CGCS2000≈WGS84），城市中心在足迹地图渲染前由 GCJ-02 转 WGS84；行程地图继续全 GCJ-02。
- 底部 Tab 保持"足迹 · 行程 · 地图 · 美食 · 指南"：足迹 = 中国地图；地图 = 当前行程 POI 离线示意；不新增地图 Tab。

### Changed

- `docs/功能需求文档.md` → **v1.3**：FR-01 扩展为离线中国地图两级下钻与城市 Sheet 直达景点/美食；FR-02 增加从地图进入；NFR-01 离线范围加入中国足迹地图；NFR-05 明确数据来源/审图号/许可清单与边界完整性；§2.1 不做清单；§5 技术选型；M1 里程碑；风险登记（新增数据许可/审图号与渲染性能两项）；关联 ADR-0007。
- `docs/设计规范.md` → **v1.3**：§1.4 参考图规则保留；新增 §3.6 地图语义 token（别名）；重写 §5.1 首页地图卡；新增 **§5.10 中国足迹地图（全国/省两级）**：视图、marker 语义、城市 Sheet、状态、暗色、动效、可访问性、实现红线；§9 走查清单新增 4 条地图项；§2 图标映射补 `info`。
- `docs/架构设计.md` → **v1.3**：§3 技术栈（地图拆分为行程内 / 足迹首页）；§4 目录结构（`packages/map-data`、`map-index/geo`、`ChinaFootprintMap/CityMapSheet`）；新增 §7.6 中国足迹地图；§9 测试表与 §10 性能/包体预算补充。
- `docs/项目总览.md` → **v1.3**：功能清单、§7 地图分级回答、架构摘要、设计要点、里程碑、任务清单、当前状态、文档导览、下一步。
- `AGENTS.md` → **v1.3**：T09 范围扩大、新增 T25、T15 地图专项、执行顺序（T25 与 T05/T06/T07 并行，T09 依赖 T05/T06/T25）、决策日志、归档区、Backlog（T26 等）。
- `docs/ADR-0001-内容生产与地图方案.md`：标注地图部分由 ADR-0007 扩展（不废止原决策；高德 SDK 仍为后期可选）。

### Research / limitations

- `web_search` 仍返回 402；改用 `web_fetch` 读取官方/项目页面。
- 已核实：[uni-app map 组件](https://uniapp.dcloud.net.cn/component/map.html)（App 端服务商为高德/腾讯、审图号、marker/polygon/点聚合）与[高德 Android SDK 离线地图](https://lbs.amap.com/api/android-sdk/guide/create-map/offline-map)（离线仅 3D 地图 SDK；11.0+ 属高阶服务需商务咨询）；npm registry 显示 `echarts@6.1.0` Apache-2.0、`maplibre-gl@6.23.1` BSD-3-Clause、`d3-geo@3.1.2` ISC。
- **未核实**：自然资源部标准地图服务（bzdt.ch.mnr.gov.cn）与天地图官网均被 WAF 返回 418，标准地图许可、审图号、是否允许简化/矢量化**尚未确认**；ADR 不把这些当事实，列为 T25 强制核验门槛。

### Next

按 `AGENTS.md`：T03（待 4 张原始攻略图）→ M1 **T05 / T06 / T07 / T25 并行** → T08 → T09（依赖 T05/T06/T25）。中国地图在 T25 给出 go/no-go 前不进入 T09 视觉定稿。

## 2026-12-30 — T04：Trip Pack v1 契约与校验器（文档 v1.2）

### Added

- `packages/core`（`@lvyou/core`，纯 TypeScript，无平台 API）
  - `src/schema.ts`：Trip Pack v1 的 zod 严格契约与推导类型；字段/枚举/默认值/坐标/日期/时间/图片路径/ID 规则。
  - `src/validate.ts`：`validateTripPack(input, { cityExists?, imageExists? })`，结构校验 → 版本 → 日期区间 → 唯一性 → 引用完整性 → 图片/城市注入检查 → 业务告警；返回 `ok / issues / pack / summary`。
  - `src/limits.ts`：`PACK_LIMITS`（50MB 总量、300 文件、10MB 单图、5MB pack.json）。
  - `test/`：48 个用例（schema 23 + 校验 25），覆盖正常路径、默认值、未知字段、版本、ID/日期/枚举/坐标/图片路径、引用缺失、重复 id、警告与跳过检查。
- `tools/pack-validator`（CLI `validate-pack`）
  - `src/load-directory.ts`、`src/load-zip.ts`：目录与 zip 读取；yauzl `strictFileNames`、不落盘、全条目 CRC/大小校验、拒绝符号链接/重名/路径穿越、BOM 容忍、限制执行。
  - `src/validate-pack.ts`：串联文件层与领域层校验。
  - `src/report.ts`、`src/run-cli.ts`、`src/cli.ts`：文本/JSON 报告、`--help/--version/--json`、退出码 0/1/2。
  - `test/`：35 个用例（CLI 11 + 端到端 24），覆盖目录/zip 正常与异常路径、路径穿越/反斜杠、体积/数量上限、退出码与 JSON 输出。
- 根工程：pnpm workspace（`pnpm-workspace.yaml`）、共享 `tsconfig.base.json`、`.editorconfig`、`.gitignore`、根 `package.json` 脚本、`README.md`。
- 文档：`docs/ADR-0006-TripPack-v1契约实现与校验分层.md`、本 CHANGELOG。

### Changed

- `docs/路书整理Agent规范.md` → v1.2：字段口径与默认值（§7）、自动校验命令与完整错误码（§8）、质量清单、提示词模板；明确素材只提供内容、视觉按设计规范；示例 `trip.id` 修正为合法 ULID。
- `docs/功能需求文档.md` → v1.2：§4 字段口径定稿（严格字段、枚举、ID/日期/时间/坐标/图片规则、校验错误分层）；M0 进展；关联 ADR-0006/CHANGELOG。
- `docs/架构设计.md` → v1.2：目录结构更新到已实现模块；§6 记录校验分层、zip 安全实现与 `PACK_LIMITS` 复用；§9 记录契约测试。
- `docs/设计规范.md` → v1.2：§1.4 明确参考攻略图只作内容来源，不复刻视觉。
- `docs/项目总览.md` → v1.2：代码状态、数据契约摘要（修正来源类型/POI 分类/`geo`）、任务、状态、文档导览与下一步。
- `AGENTS.md` → v1.2：T04 完成并归档；T03 标明阻塞原因（缺 4 张原始攻略图，不编造）；执行顺序、决策日志、归档区更新。
- 工程约定：pnpm `nodeLinker: hoisted`、Vitest `pool: 'threads'`（本机 Windows junction / 受限环境 spawn 的实测规避）。

### Verified

- 直接调用 `tsc`：core 构建、core 测试类型检查、validator 构建、validator 测试类型检查均通过（exit 0）。
- Vitest：`packages/core` 2 个文件 48 个用例通过；`tools/pack-validator` 2 个文件 35 个用例通过；合计 83 个。
- 构建产物冒烟：`node tools/pack-validator/dist/cli.js <目录>` 与 `--json <zip>` 均可读报告；目录冒烟为 0 error、1 warning（`CITY_CHECK_SKIPPED`，符合 T05 前的预期）。
- 说明：受限环境下 `pnpm build/test` 的子进程 spawn 可能返回 EPERM，因此本次验证使用等价的直接二进制调用；脚本配置本身按正常 pnpm 用法编写。

### Known limitations / 待办

- **T03 重庆样板 pack 未产出**：工作区没有 4 张原始攻略图，不编造门票/时间/地点等事实；参考图仅作内容来源，视觉不复刻（设计规范 §1.4）。待用户提供素材后开工。
- **T05 城市字典未接入**：核心校验支持 `cityExists` 注入，但 CLI 当前不提供，所以城市代码存在性检查被跳过并告警 `CITY_CHECK_SKIPPED`；T05 完成后接入。
- **T14 导入**尚未实现；实现时必须复用 `PACK_LIMITS`、同一套条目/路径规则，以及本 ADR 的错误分层。

## 2026-12-30 — 调研与设计基线（文档 v1.1）

### Added

- 调研报告、PRD v1.1（FR-01~18 / NFR-01~10、Trip Pack v1 示例、城市点亮规则、里程碑）、设计规范 v1.1、架构设计 v1.1（分层、SQLite schema 含 `wheel_options`、导入安全、测试/CI、Agent 预留）、路书整理 Agent 规范 v1.1、项目总览 v1.1、AGENTS.md v1.1。
- ADR-0001（内容生产与地图）、ADR-0002（手机接入 Agent，M3 实施）、ADR-0003（多城市与点亮城市）、ADR-0004（成熟化基线与前端设计规范，Agent 后置）、ADR-0005（城市卡片流与趣味转盘）。
- 关键结论：Android App（小米 15）；uni-app + Vue3 + TS + Pinia + SQLite + Lucide（禁 emoji）；不做爬虫、不 fork GPL/AGPL 项目；Agent 放最后；M1 先做本地核心成熟可用。
