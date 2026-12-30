# CHANGELOG — lvyou

> 记录实现里程碑与文档变更；日期为 2026-12-30（Asia/Shanghai）。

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
