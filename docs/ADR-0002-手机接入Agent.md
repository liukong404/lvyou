# ADR-0002 手机 App 接入 Agent（在线能力）

- 状态：**已采纳**（2026-12-30）｜ 实施阶段由 ADR-0004 调整为 **M3（最后实施）**
- 作用：**修订 ADR-0001 中"手机只做离线阅读 / AI 不进入运行时"的表述**
- 相关：`docs/功能需求文档.md` v1.1（现行）、`AGENTS.md` v1.1

## 1. 背景

项目负责人澄清：**手机 App 可以接入 Agent**（在 App 内直接发小红书链接/截图/对话给 Agent），PC 端 AI 整理只是路径之一，不是唯一路径；"不在手机端写爬虫"≠"手机只能离线阅读"。ADR-0001 初版把这两件事混为一谈，现纠正。

同时，工作区中的 **TripStar 源码**验证了成熟形态：Vue 前端 + **FastAPI 后端** + Agent（LLM/工具）+ 异步任务（`POST /api/trip/plan` 返回 `task_id`，前端轮询或 WebSocket 订阅进度）。App 端不需要自己抓取或持有模型密钥。（TripStar 为 GPL-2.0，**只参考架构，不引入代码**。）

## 2. 决策

1. **App 支持可配置地接入在线 Agent**，与本地离线浏览**双通道并存**：
   - 路径 A（本地优先）：PC 端整理 / 导入 Trip Pack → 无网可读；
   - 路径 B（在线增强）：App 内 Agent 会话 → 生成/修改行程 → 预览确认 → 写入本地。
2. **架构**：`App ↔ Agent Gateway ↔ LLM + 工具 + 校验器`。App **不直连模型厂商、不内置 API Key**；Gateway 地址、开关、鉴权 token 在设置页可配置。
3. **统一契约**：Agent 与 PC 整理输出都必须是 **Trip Pack v1**；修改类请求返回「提案 + 变更集」，**用户确认后才写入**（`revision+1`），不自动覆盖本地数据。
4. **Gateway 选型**：自研薄服务（FastAPI / Node，REST + SSE 或轮询进度）**或**私有部署现成开源 Agent 平台（如 **Dify 164k★ Apache-2.0**，可配 LLM 与工具）——按"少造轮子"原则，优先用现成平台承载会话/LLM/RAG，自研只做 Trip Pack 校验与 App 适配层。
5. **不自研爬虫**：App 与 Gateway 不实现抓取流水线；Agent 服务端是否读取小红书链接，取决于所选平台的浏览器/工具能力，受限时用户退化为发送截图（合规边界同 PRD §6）。
6. **离线是保障能力**：本地数据、图片、示意图、记录不依赖网络；Agent 未配置或不可用时基础功能不受影响（NFR-07）。

## 3. 架构

```
手机 App（uni-app / 小米 15）
├── 本地模块：Trip Pack 导入/导出、四页渲染、SQLite、离线示意图、现场记录
└── Agent 模块（可选）
        │ HTTPS  REST / SSE（或 task_id + 轮询）
        ▼
Agent Gateway（FastAPI / Node 薄服务，或 Dify 等私有部署）
├── LLM 调用（OpenAI-compatible）
├── 工具：链接/图片解析（能力视平台）、地点查证
├── 输出校验：Trip Pack v1（JSON Schema）
└── 鉴权 / 限流 / 密钥托管 / 脱敏日志
```

## 4. 影响

- **PRD**：FR-06 改为"App 接入 Agent"；新增 FR-13 Agent Gateway；FR-07/NFR-01 表述改为"离线可读（保障能力）"；新增 NFR-06 安全、NFR-07 降级；M2 加入 Agent；风险登记新增 Agent 相关项。
- **AGENTS.md**：新增 agent-dev 角色与 T14/T15/T16；`compiler` 仍负责 PC 整理；`xhs-agent` 不设（T10 仍后置）。
- **代价**：多一套可选的在线服务（部署、鉴权、成本、超时重试）；需在 M1 预留接口 stub，**M3 落地（ADR-0004）**。
- **收益**：手机端可直接消费小红书链接/截图并对话改行程，贴近圆周旅迹的"攻略解析 + AI 行程规划"体验；同时保留本地离线兜底，弱网可用。
- **复核**：**M3 启动前**评估 Agent 平台选型（自研 Gateway vs Dify）与成本（实施阶段见 ADR-0004）。
