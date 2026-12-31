# ADR-0014 — 按用户小红书登录、Agent 搜索与投喂可恢复

- 日期：2026-12-31
- 状态：已接受，开发/自用走查通过；公开托管形态未完成
- 修订：ADR-0012 中“砍掉 `pages/xhs-login`”的条款（方案 A 需要 Android WebView 登录入口）；保留 ADR-0012 的三 Tab 收敛与 Agent 运行时

## 1. 背景

用户要求每个用户登录自己的小红书，而不是共用运营方 Cookie；普通用户不配置网关、令牌和模型 Key。应用需要在助手内搜索小红书、读取笔记、投喂链接，并把投喂进度在历史会话中可恢复地展示。

## 2. 决策

### 2.1 方案 A：用户自持登录态

- App 的“我的 → 小红书 → 登录”打开 `pages/xhs-login/index`，WebView 使用桌面 UA 访问小红书网页版登录页；Android 原生只通过 `android.webkit.CookieManager` 读取本 App WebView 的小红书 Cookie，不读取通讯录、相册、短信或其它应用数据。
- App 用安装级匿名 `X-Lvyou-User` 标识（`lvyou.user.id.v1`，不含硬件信息）随请求发送；Cookie 通过 HTTPS/本地走查 HTTP 上传到网关。当前只是基于共享 Bearer Token 的弱隔离，公开上线前必须替换为正式账号体系和每用户凭证。
- 网关 `UserSessionStore` 按用户存 `<dataDir>/user-sessions/<userId>.json`，Cookie 使用 AES-256-GCM 加密；密钥只在网关数据目录（0600），接口只返回 configured/hasA1/hasWebSession/source/updatedAt，不回显 Cookie。
- 登录页进入时忽略页面前就存在的旧 Cookie，只在用户完成网页登录、Cookie 变化后提交；`POST /v1/xhs/session` 支持 `verify:true`，网关先做一次最小搜索校验，校验通过才落盘。退出登录会清除服务端会话并清理本机 WebView Cookie。

### 2.2 Agent 小红书工具

- 新增 `search_xhs(keyword, sort, limit)` 与 `read_xhs_note(url|noteId, xsecToken?, xsecSource?)`；`feed_xhs_note` 也使用当前用户 Cookie。Cookie 只用于本次请求/任务的内存，不写入 Agent 会话或任务文件。
- 工具通过 `AgentToolContext.userId` 取当前用户 Cookie；未登录返回 `data.loginRequired=true`，App 显示“需要登录小红书才能搜索”入口。
- **上游搜索固定 page_size=20**：实测小红书搜索接口传 1/3/6/8/10 都会“成功但空列表”。`XhsApiClient` 始终向上游请求 20 条，按调用方 `page/pageSize` 切片并复用页缓存。`search_xhs` 的摘要必须带每条笔记的 `url`，模型才能真正调用 `read_xhs_note`；模型上下文只消费工具摘要，不直接看到结构化 `data`。

### 2.3 投喂、历史恢复与展示

- 抽取模型输出的可选字段常出现 `null`；图库草稿 schema 对可选文本/数组/证据字段接受 `null` 并归一化为缺省值。
- 图库校验或草稿结构首次失败时，自动带着错误信息让模型修正一轮（最多一次），仍失败才把任务标记为 `failed`。
- Agent 会话的 `tool_result` entry 持久化工具 `data`；App 重建历史时还原投喂任务卡与路线卡，活跃任务继续轮询。对未保存 `data` 的旧会话，App 从 `feed_xhs_note/get_feed_job` 的参数/摘要提取任务 ID 并查询最新状态，兼容已有对话。
- 助手消息显示“执行详情”折叠面板：默认收起，展开后逐条显示工具名、参数、执行状态与结果摘要。投喂任务继续显示“读取 / 抽取 / 写入并重建”进度，结束后显示“路线库已更新”或“处理失败”及原因。
- 助手回复使用安全的轻量 Markdown 渲染（段落、标题、列表、加粗、行内代码、链接/裸链接；不渲染模型 HTML），去除 emoji；会话列表摘要同步去除 Markdown 与 emoji。WebView 兼容性不使用 `\p{...}` 正则。

## 3. 后果与验证

- 2026-12-31 走查：模拟器扫码登录成功；`/v1/xhs/session/verify` 通过；真实搜索返回 10/6 篇结果；`search_xhs → read_xhs_note` 成功读到笔记正文；同一小红书链接投喂经自动修正后写入 2 条路线，图库快照路线从 14 增至 16。
- 网关 20 个测试文件 / 217 个测试通过；App typecheck、2 个测试文件 / 8 个测试、H5 与 App 构建通过。
- **仍未完成**：正式账号与每用户凭证、Agent 会话/投喂任务/图库按用户隔离、官方 HTTPS 后端部署、H5 原生 Cookie 降级说明、小米 15 真机验收；现有会话与用户标识仍是开发自用形态，不可当作公开产品安全边界。
