# lvyou

一个会用很多年的手机旅行记录 App，也是手机上的 AI 做攻略入口：在 Android App 里说出目的地、日期和偏好，AI 自动检索、筛选、读取小红书笔记，生成可执行的路线/景点/美食/规划；用户参考、决定、补充、编辑并保存。每次旅行 = 一条 Trip（城市 + 日期 + 四页路书）；旅行完成即点亮该城市，长期积累成中国足迹地图。**Android App 是唯一主力产品**；PC 端整理、H5、CLI/MCP/HTTP 只是可选附属能力，不是主线。完整产品与设计约定见 `AGENTS.md` 与 `docs/`。

**当前状态（2026-12-31）**：T04（Trip Pack v1 契约 + 校验器 + 测试）、T03（重庆元旦 3 天 2 夜小红书来源示例）、T05（337 个城市字典）已完成；M1 的 H5 本地闭环已可运行：足迹首页/城市列表搜索/城市详情/按天行程/离线 POI 示意/美食卡片/指南备忘/导入导出/点亮重算。首页中国足迹地图已接入天地图官方省级数据（审图号 GS（2024）0650号，34 省 + 8 组境界线），H5 全国/省下钻、返回、城市 Sheet、点亮计数已实测；SQLite/plus.io、Android 真机与 48dp/150% 字号、ESLint/CI、小米 15 验收仍待补齐。做攻略（T27/T28，P0 提前）：`tools/xhs-guide` 个人网关已实现 Node 签名 Worker、Cookie/会话、搜索/笔记详情/链接解析/图片下载、AI/素材 Trip Pack 草稿、自动检索规划、AI 修改提案、本地素材库读取/手动收藏/下架、HTTP 含 `/v1/agent/plan`、`/v1/agent/revise`、`/v1/library*`、CLI/MCP；T28 手机工作台已实现草稿编辑、AI 提案/diff、覆盖前差异确认与本地素材库卡片（勾选/手动收藏/下架），Android 内登录与读取 Cookie、真实 Cookie/模型链路和真机验收仍待验证。M3 通用 Agent 最后实施，与个人攻略网关分开。

## 文档入口

| 文档 | 内容 |
|---|---|
| `AGENTS.md` | 任务与协作的唯一事实源：任务状态、角色、DoD、决策日志、归档 |
| `docs/功能需求文档.md` | PRD v1.4：FR-01~20（含做攻略 FR-19/FR-20 与验收标准）、NFR-01~10、Trip Pack v1 字段口径（§4）、离线中国地图两级下钻（FR-01） |
| `docs/路书整理Agent规范.md` | PC 端整理规范 v1.2：字段细则、自动校验、错误码、提示词模板 |
| `docs/架构设计.md` | 分层架构、DB schema、导入安全、校验分层、测试与 CI |
| `docs/设计规范.md` | design tokens、Lucide 图标、页面与状态规范、设计走查清单 |
| `docs/小红书攻略素材采集规范.md` | 本地素材库（`research/xhs-notes/`）采集规范：只采集真实笔记，用户另开会话执行 |
| `docs/ADR-0001…0009` | 关键决策（多城市与点亮、成熟化基线、卡片流/转盘、Contract 校验、离线中国足迹地图、小红书做攻略、移动优先与 AI 自动做攻略等） |
| `docs/CHANGELOG.md` | 实现与文档变更记录 |
| `docs/项目总览.md` | 一页读懂产品、当前状态与下一步 |

## 工程结构

```
apps/mobile/              uni-app Vue3 应用（Android 为唯一主力；H5 仅开发走查/备用）
  src/{pages,components,stores,data,design,services,utils}
packages/core/            @lvyou/core —— Trip Pack v1、城市字典、地图索引/坐标/投影、容量常量（纯 TS）
  src/{schema,validate,limits,types,index,city-*,map-*,geo,projection}.ts
  test/                   97 个单测用例（含 T05 城市字典与投影）
tools/pack-validator/     校验器 CLI（validate-pack <目录|zip|pack.json> [--json]）
  src/{cli,run-cli,validate-pack,load-directory,load-zip,report,types,index}.ts
  test/                   35 个集成测试用例
tools/city-data/          城市字典生成脚本（AreaCity 2025.251231.260403 版 → city-data.ts）
tools/xhs-guide/          个人攻略网关（Node 签名 Worker、Cookie/会话、搜索/详情/图片、AI Trip Pack 草稿、HTTP/CLI/MCP）
research/xhs-notes/       小红书攻略素材库（正式 manifest + 原始抓取池 + 手动收藏/下架视图；App 工作台读取）
pack/chongqing-2027-01-01/ 重庆元旦 3 天 2 夜示例（pack.json + 4 张来源图 + .lvpack）
```

`packages/map-data` 已包含官方省级 GeoJSON、境界线、清单与构建脚本；`TREK-main/` 仅作参考；`TripStar-main/` 作为参考源码，其小红书签名 JS 经项目负责人授权复用到 `tools/xhs-guide/vendor/`，来源见 `tools/xhs-guide/vendor/NOTICE.md`。GPL/AGPL/许可不明不构成自用阻碍（ADR-0009）。

## 快速开始

要求：Node >= 22.12（已验证 24.22.3）、pnpm 11。

```bash
nvm install 24.22.3 && nvm use 24.22.3   # 与 .nvmrc 一致
pnpm install
pnpm dev           # H5 开发预览：http://127.0.0.1:5173/
pnpm build         # core/CLI 构建 + mobile H5 发行构建
pnpm typecheck     # 源码 + 测试的类型检查
pnpm test          # 全部 Vitest 用例
```

## 做攻略（手机端主路径）

主入口是手机 Android App 的“做攻略”工作台：用户只下发自然语言指令（目的地/日期/偏好），AI 自动检索、筛选、读取小红书笔记并生成路线/景点/美食/规划草稿，手机端参考、决定、补充、编辑并保存。PC 端整理、CLI/MCP/HTTP 都是可选附属能力，不是独立工作台。

个人攻略网关是后台服务（承担签名、Cookie/会话、模型密钥与 Trip Pack 校验），跑在手机可达的电脑/NAS/云上，不需要打开 PC 客户端：

```powershell
# 先构建一次
pnpm build
# 启动个人攻略网关（Windows PowerShell）
pnpm.cmd --filter xhs-guide start
```

配置（只写变量名，值放本机环境，不入仓库）：

- `XHS_COOKIE`：小红书登录态；也可通过 App 会话或网关的 `session set` 命令写入网关。
- `XHS_LLM_BASE_URL`、`XHS_LLM_API_KEY`、`XHS_LLM_MODEL`：OpenAI 兼容模型；未配置时只能生成素材草稿，自动做攻略不可用。
- `XHS_GUIDE_HOST`、`XHS_GUIDE_PORT`（默认 `38765`）、`XHS_GUIDE_TOKEN`：网关监听地址、端口与访问 Token；启动终端会打印地址与 Token。
- `XHS_LIBRARY_DIR`：本地素材库根目录，默认仓库内 `research/xhs-notes`；网关读取批次正式素材与 `manual.json` 手动收藏，下架写入 `hidden.json`，不删除原始抓取、正式笔记或 manifest。

手机端地址与 Token：网关默认只监听本机。让手机访问时，把 `XHS_GUIDE_HOST` 改为手机可达的监听地址，在 App 内“做攻略”页面的网关设置中填写 `http://<电脑局域网 IP>:38765` 与启动时打印的 Token；跨公网使用请自行放在 HTTPS 反向代理之后。具体以 App 内“做攻略”页面与网关启动输出为准（移动端工作台正在接入）。

登录与兜底：Android 内登录与读取 Cookie 正在接入（真机待验证）；当前可先用 `XHS_COOKIE` 或网关的 `session set` 命令提供登录态。H5 只作开发走查/备用，可在网关侧配置 Cookie。手动粘贴笔记链接是补充入口，配合链接免登录解析可作兜底，但不是主路径前置条件。

本地素材库：用户另开会话按[小红书攻略素材采集规范](docs/小红书攻略素材采集规范.md)采集真实笔记到 `research/xhs-notes/`，采集由用户执行，不是开发任务。已有首批实采批次 [2026-12-31-chongqing-01](research/xhs-notes/2026-12-31-chongqing-01/README.md)：正式素材 34 篇，原始抓取池 66 篇完整保留，逐篇筛选 include 34 / candidate 8 / exclude 24；原始数据不进入正式 manifest，但一篇未删。已接入做攻略工作台：网关读取批次正式素材与手动收藏，手机端“本地素材库”卡片可勾选参与生成、粘贴分享链接收藏、下架不需要的素材（只隐藏，保留 raw/正式笔记/manifest）；离线检索与语义筛选尚未实现/验证。

## 校验 Trip Pack

```bash
# 先构建一次
pnpm build

# 目录 / zip / pack.json（等价于校验其所在目录）
pnpm --filter pack-validator validate pack/chongqing-2027-01-01
pnpm --filter pack-validator validate pack/chongqing-2027-01-01.lvpack
pnpm --filter pack-validator validate pack/chongqing-2027-01-01/pack.json --json

# 或直接调用构建产物
node tools/pack-validator/dist/cli.js <目标路径> [--json]
```

退出码：`0` 通过（可能有警告）、`1` 存在 error、`2` 用法或内部错误。

校验范围：目录/zip 结构 → `pack.json` JSON 解析 → zod 字段校验 → `schemaVersion` → 引用完整性 → 图片存在性 → 日期/天序号/业务告警；zip 只读、不落盘，拒绝路径穿越、绝对路径、反斜杠、符号链接、重名条目，并执行 50MB / 300 文件 / 单图 10MB / pack.json 5MB 限制。完整错误码见 `docs/路书整理Agent规范.md` §8。

> 城市字典已接入校验器；不存在的 `adminCode` 会被报错。

## 工程约定（本机实测）

- `pnpm-workspace.yaml` 设 `nodeLinker: hoisted`：本机 Windows 上 pnpm 默认 junction 无法被 Node/Vitest 正确 realpath，导致依赖解析失败，故采用扁平 `node_modules`。
- Vitest 使用 `pool: 'threads'`：默认 forks 池在受限环境里 `spawn` 返回 EPERM；线程池不影响测试语义。
- 测试通过 `packages/core` 的 TS 源码（validator 侧 via alias）运行；构建后的 CLI 使用 `@lvyou/core` 的 `dist`。
- 若在受限环境里 `pnpm build/test` 因 pnpm 子进程 spawn 报 EPERM，可直接调用二进制做等价验证：

  ```bash
  node node_modules/typescript/bin/tsc -p packages/core/tsconfig.json
  node node_modules/typescript/bin/tsc -p tools/pack-validator/tsconfig.json
  node node_modules/vitest/vitest.mjs run --root packages/core
  node node_modules/vitest/vitest.mjs run --root tools/pack-validator
  ```
