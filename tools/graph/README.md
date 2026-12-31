# tools/graph — 旅行图数据库

把可读 JSON 事实源构建为 SQLite 属性图，并提供查询、路线规划、MCP 与 App 快照导出。

## 数据源（本地，不入 Git）

```text
data/graph/
  registry.json          # 城市、区域、证据注册
  articles/*.json        # 每篇文章的实体 / 路线 / 说法
  plans/*.json           # 规划示例
  graph.db               # build.mjs 生成的 SQLite 属性图（本地）
```

`data/graph/`、App 侧 `apps/mobile/src/static/data/` 与 `apps/mobile/src/data/graph-snapshot.json` 已在 `.gitignore` 中排除，只随本地自用 APK 分发。

## 脚本

| 文件 | 用途 |
|---|---|
| `schema.sql` | SQLite 图结构（nodes / edges / claims / evidence） |
| `build.mjs` | 从 `data/graph` 事实源构建 `graph.db` |
| `ingest.mjs` | 小红书投喂草稿写入事实源并重建图库 |
| `lib.mjs` | 图数据库打开、查询与路线卡组装 |
| `query.mjs` | CLI 查询（stats / routes / around 等） |
| `planner.mjs` | 确定性路线规划与评估 |
| `harness.mjs` | 规划评估 + 迭代（LLM 可选） |
| `mcp-server.mjs` | stdio MCP 服务 |
| `export-app.mjs` | 导出 App 使用的 `graph-snapshot.json` |

## 常用命令

```bash
node tools/graph/build.mjs
node tools/graph/export-app.mjs
node tools/graph/harness.mjs --city 重庆 --prompt "3天，少走路，想吃火锅，住解放碑"
```

导出结果写入 `apps/mobile/src/data/graph-snapshot.json`；随后 `uni build -p app` 会把快照打进 App 的 JS bundle。
