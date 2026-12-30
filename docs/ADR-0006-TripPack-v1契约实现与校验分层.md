# ADR-0006：Trip Pack v1 契约实现与校验分层

- 状态：已采纳（2026-12-30）
- 角色：architect 设计，lead 验收；对应 T04
- 相关：`docs/功能需求文档.md` v1.2 §4、`docs/架构设计.md` v1.2 §6/§9、`docs/路书整理Agent规范.md` v1.2 §7/§8、ADR-0001、ADR-0003、ADR-0005

## 1. 背景

Trip Pack v1 的字段形态在 v1.1 文档里只有示例与原则，执行层仍有空白：可选字段缺失时怎么处理、拼写错误的字段是忽略还是拒绝、`cat`/`guide` 块/`sources.type` 的准确取值、`trip.id` 的具体格式、坐标越界怎么办、图片命名规则、错误码如何分层、校验器是否解压等。PC 整理助手、App 导入（T14）、M3 Agent 和测试都会消费这份契约，口径不一致会把脏数据带进本地 SQLite。

## 2. 决策

### 2.1 单一事实源

- 以 `packages/core/src/schema.ts` 的 zod schema 为唯一可执行事实源，TS 类型由 `z.infer` 推导（`types.ts` 仅是稳定出口）；文档（PRD §4、整理规范 §7/§8）与 schema 同步维护。
- 依赖固定为 zod 4、TypeScript 5.9、Vitest 4；Node >= 22.12（仓内实测 24.22）。

### 2.2 严格对象与默认值

- 顶层与所有嵌套对象都使用严格模式：**未定义字段直接报错**（`SCHEMA_INVALID`），不静默丢弃。理由：攻略整理是 LLM 产出，拼写错误或自造字段必须显式暴露，而不是悄悄丢内容。契约演进靠 `schemaVersion` + 新 schema，而不是在同一版本里容忍未知字段。
- 可选字段可省略，校验/导入时按默认值补齐（`null` / `[]`），让整理助手只写有内容的字段；必填字段保持必填（`trip`、`city`、`meta`、`sourceId`、`foods[].name` 等）。

### 2.3 字段口径

- `trip.id`：ULID（可带 `trip-` 前缀，共 26 位 Crockford Base32）或 UUID（RFC 4122 变体）。行程唯一标识由生成方负责；单个 pack 的校验不查本地库冲突（T14 负责"覆盖/新建"）。
- `pois[].cat`：`spot | food | transit | stay | other`（在 v1.1 的"景点/美食/交通"基础上补住宿与兜底类，避免把住宿硬塞进 other 之外导致语义丢失）。
- `guide[].blocks[]`：只允许 `text`（字符串）与 `list`（非空字符串数组）两种，取自实际素材形态；需要表格/图片等富内容时提升 schemaVersion。
- `sources[].type`：`screenshot | text | link | note`；总览旧稿的 `manual` 统一为 `note`（App 手动内容也记一条 `note` 来源，不伪造外部来源）。
- `meta.generatedBy`：`pc-ai | app | agent`。
- 坐标：`lng/lat` 为 GCJ-02，按中国范围（经度 73-136、纬度 3-54）在 schema 层拒绝越界。`geo` 缺省 `gcj02`（必须同时有坐标）；`geo:"unknown"` 时坐标必须为 `null`，防止"标了 unknown 却带着随手填的坐标"。
- 日期必须是真实日历日（拒绝 `2026-02-30`），`endDate >= startDate`；时间 `HH:mm`（24 小时制）；`revision` 为正整数。
- POI/来源 id 限定 `[A-Za-z0-9][A-Za-z0-9_-]*`，避免路径/URL/HTML 注入面，也让引用错误易定位。
- 图片：只允许 `images/` 根级（无子目录），文件名仅 ASCII `[A-Za-z0-9._-]`、点不能开头、不得含 `..`，扩展名必须为小写 `webp|png|jpg|jpeg`。ASCII 限制是因为 zip 条目不保证带 UTF-8 标记，中文文件名在不同工具/平台上会乱码。webp 优先是压缩约定，校验器不检查图片内容。
- 容量与安全上限集中为 `PACK_LIMITS`：总大小 50MB、文件数 300（`pack.json` + 图片）、单图 10MB、`pack.json` 5MB。T14 导入必须复用同一常量。

### 2.4 校验分层

- **领域层 `packages/core`**：`validateTripPack(input, options)` 纯函数，不读文件系统/网络。结构（zod）、版本、日期区间、id 唯一性、引用完整性、业务告警在这里；外部事实（城市代码是否存在、图片是否存在）通过 `options.cityExists` / `options.imageExists` 注入，使 CLI、App 和单测复用同一套规则。
- **文件/zip 层 `tools/pack-validator`**：`loadDirectory` / `loadZip` 只负责把输入变成 `{ packJson, imageFiles, issues }`，再调用领域层。CLI 输出人类可读文本或 `--json` 机器报告；退出码 0（通过，可有警告）/ 1（有 error）/ 2（用法或内部错误）。
- 错误分两级：`error` 阻止导入；`warning` 不阻止但需要确认/解释（同日重复 POI、同日时间倒退，以及 T05 前的 `CITY_CHECK_SKIPPED`）。`--json` 中每条问题含 `severity/code/path/message`。

### 2.5 zip 安全实现

- 使用 yauzl 的 `lazyEntries` + `strictFileNames: true`：绝对路径、盘符、反斜杠、`..`（yauzl 在 entry 事件前就拒绝）统一映射为 `ZIP_UNSAFE_ENTRY`；另外校验符号链接条目（Unix 创建者的 external attributes）与重名条目。
- **不落盘、不解压到目录**：只允许 `pack.json` 与 `images/*`，且所有允许的条目都会被流式完整读取，以触发 yauzl 的 CRC/声明大小校验；只有 `pack.json` 保留在内存。校验器不需要清理临时目录，也没有路径写出面。
- 目录模式执行同样规则：只允许根级 `pack.json` 与 `images/` 一级文件，拒绝符号链接、多余文件/目录，同样的体积/数量限制。`pack.json` 容忍 UTF-8 BOM。
- 文件数/总大小超限只报告一次，避免一个问题刷几百条错误；重名条目保留第一条并报错。

### 2.6 工程约定

- 根 workspace 使用 pnpm 11；`pnpm-workspace.yaml` 设 `nodeLinker: hoisted`。原因：本机 Windows 上 pnpm 默认 junction 无法被 Node/Vitest 正确 realpath，`@vitest/utils` 等同级依赖解析失败；hoisted 扁平布局规避该问题。
- Vitest 使用 `pool: 'threads'`：默认 forks 池在受限环境 `spawn` 返回 EPERM；线程池无该问题，测试语义不变。
- 单测直接跑 core 的 TS 源码（validator 的 vitest alias），构建后的 CLI 走 `@lvyou/core` 的 `dist`；CI 顺序为 install → build → typecheck → test。

## 3. 考虑过的替代方案

| 方案 | 结论 | 原因 |
|---|---|---|
| JSON Schema + Ajv 校验 | 放弃 | 类型与 schema 要维护两份；App 端已定 zod，共用 zod 最省心 |
| 宽松字段（忽略未知键） | 放弃 | LLM 拼写错误会静默丢内容；演进交给 schemaVersion |
| 校验器解压到临时目录再走 App 路径 | 放弃（CLI 阶段） | 多一次落盘与清理、扩大攻击面；App T14 导入仍按文档用临时目录 + 事务 |
| 只在 App 内校验 | 放弃 | PC 整理阶段就要尽早发现错误；领域层纯函数让两端复用 |
| POI 只保留 spot/food/transit | 放弃 | 住宿是刚需分类；other 兜底避免强迫分类 |
| 允许中文图片文件名 | 放弃 | zip 编码标记不可靠，跨工具乱码；ASCII 文件名最稳 |

## 4. 后果

- 正面：契约可执行、错误可定位（code + path）、警告与错误分明；CLI 对恶意 zip 采取 fail-closed 且不落盘；PC/App/Agent 共用规则；字段口径有单一事实源。
- 限制/代价：
  - 校验器目前未接入城市字典（T05 未做），合法包会带一条 `CITY_CHECK_SKIPPED` 警告；T05 完成后由 CLI 注入 `cityExists`，该警告消失。
  - 严格字段 + 只允许 text/list 块意味着素材有表格/图片块时需提升 schemaVersion，而不是塞进现有字段。
  - 图片文件名必须 ASCII 小写扩展名，整理时需重命名。
  - ASCII/体积等规则在整理端需要显式提示，提示词与规范已同步（整理规范 §10）。
- 待办/后续：T05 城市字典与 `cityExists` 注入；T14 导入复用 `PACK_LIMITS` 与条目规则并做事务/回滚；T03 重庆样板 pack（等用户提供 4 张原始攻略图；仅作内容来源，视觉按设计规范，不复刻参考图）。
