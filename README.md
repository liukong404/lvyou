# lvyou

一个会用很多年的旅行记录 App：每次旅行 = 一条 Trip（城市 + 日期 + 四页路书）；旅行完成即点亮该城市，长期积累成中国足迹地图。目标载体为 **Android App（小米 15）**，本地优先、离线可读。完整产品与设计约定见 `AGENTS.md` 与 `docs/`。

**当前状态（2026-12-31）**：T04（Trip Pack v1 契约 + 校验器 + 测试）、T03（重庆元旦 3 天 2 夜小红书来源示例）、T05（337 个城市字典）已完成；M1 的 H5 本地闭环已可运行：足迹首页/城市列表搜索/城市详情/按天行程/离线 POI 示意/美食卡片/指南备忘/导入导出/点亮重算。首页中国足迹地图已接入天地图官方省级数据（审图号 GS（2024）0650号，34 省 + 8 组境界线），H5 全国/省下钻、返回、城市 Sheet、点亮计数已实测；SQLite/plus.io、Android 真机与 48dp/150% 字号、ESLint/CI、小米 15 验收仍待补齐。M3 Agent 最后实施。

## 文档入口

| 文档 | 内容 |
|---|---|
| `AGENTS.md` | 任务与协作的唯一事实源：任务状态、角色、DoD、决策日志、归档 |
| `docs/功能需求文档.md` | PRD v1.3：FR-01~18、NFR-01~10、Trip Pack v1 字段口径（§4）、离线中国地图两级下钻（FR-01） |
| `docs/路书整理Agent规范.md` | PC 端整理规范 v1.2：字段细则、自动校验、错误码、提示词模板 |
| `docs/架构设计.md` | 分层架构、DB schema、导入安全、校验分层、测试与 CI |
| `docs/设计规范.md` | design tokens、Lucide 图标、页面与状态规范、设计走查清单 |
| `docs/ADR-0001…0007` | 关键决策（多城市与点亮、成熟化基线、卡片流/转盘、Contract 校验、离线中国足迹地图等） |
| `docs/CHANGELOG.md` | 实现与文档变更记录 |
| `docs/项目总览.md` | 一页读懂产品、当前状态与下一步 |

## 工程结构

```
apps/mobile/              uni-app Vue3 应用（H5 预览可运行；Android 打包留到最后）
  src/{pages,components,stores,data,design,services,utils}
packages/core/            @lvyou/core —— Trip Pack v1、城市字典、地图索引/坐标/投影、容量常量（纯 TS）
  src/{schema,validate,limits,types,index,city-*,map-*,geo,projection}.ts
  test/                   97 个单测用例（含 T05 城市字典与投影）
tools/pack-validator/     校验器 CLI（validate-pack <目录|zip|pack.json> [--json]）
  src/{cli,run-cli,validate-pack,load-directory,load-zip,report,types,index}.ts
  test/                   35 个集成测试用例
tools/city-data/          城市字典生成脚本（AreaCity 2025.251231.260403 版 → city-data.ts）
pack/chongqing-2027-01-01/ 重庆元旦 3 天 2 夜示例（pack.json + 4 张来源图 + .lvpack）
```

`packages/map-data` 已包含官方省级 GeoJSON、境界线、清单与构建脚本；`TREK-main/`、`TripStar-main/` 仅为参考源码（GPL/AGPL，不引入代码）。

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

## 校验 Trip Pack

```bash
# 先构建一次
pnpm build

# 目录 / zip / pack.json（等价于校验其所在目录）
pnpm --filter pack-validator validate pack/chongqing-2026-12-30
pnpm --filter pack-validator validate pack/chongqing-2026-12-30.lvpack
pnpm --filter pack-validator validate pack/chongqing-2026-12-30/pack.json --json

# 或直接调用构建产物
node tools/pack-validator/dist/cli.js <目标路径> [--json]
```

退出码：`0` 通过（可能有警告）、`1` 存在 error、`2` 用法或内部错误。

校验范围：目录/zip 结构 → `pack.json` JSON 解析 → zod 字段校验 → `schemaVersion` → 引用完整性 → 图片存在性 → 日期/天序号/业务告警；zip 只读、不落盘，拒绝路径穿越、绝对路径、反斜杠、符号链接、重名条目，并执行 50MB / 300 文件 / 单图 10MB / pack.json 5MB 限制。完整错误码见 `docs/路书整理Agent规范.md` §8。

> 当前 CLI 未接入城市字典（T05 未完成），每次校验会附带一条 `CITY_CHECK_SKIPPED` 警告；这是预期行为。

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
