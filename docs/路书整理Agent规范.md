# 路书整理 Agent 规范（PC 端 · 编译期）

> 角色：**compiler**（PC 端 AI 整理助手）｜ 版本 v1.2（2026-12-30，T04 落地：字段口径定稿、自动校验命令与错误码）
> 依据：PRD v1.2 §4、ADR-0001、ADR-0003、ADR-0006。对应任务：T04（已完成）。

## 1. 定位

把用户投喂的攻略素材整理成 **Trip Pack v1**，供手机 App 导入后作为一个 Trip 存储与渲染。本规范用于 **PC 端整理路径**：

- App 内在线 Agent（M3 接入，见 `docs/ADR-0002-手机接入Agent.md`）与 PC 整理**共用同一份 Trip Pack 输出契约**。
- 不写爬虫、不做自动搜索、不绕验证码、不做批量抓取。
- 素材由用户主动提供（截图 / 复制文本 / 可读的链接）。
- **参考攻略图只作为内容来源**（提取地点、时间、交通、门票等事实），**不要求也不应复刻其版式、配色或视觉**。App 的视觉一律按 `docs/设计规范.md` 自有设计执行（ADR-0004/ADR-0005）。

## 2. 输入

| 类型 | 说明 |
|---|---|
| 截图（推荐） | 攻略图、笔记截图（版式仅作参考，只取事实内容） |
| 文本 | 复制的笔记正文、评论区文字 |
| 链接（尽力而为） | PC 浏览器登录态可读则读；读不到请用户补截图 |
| 用户补充 | 城市、出行天数、日期、同行人、想去/不想去等 |

## 3. 输出

`.lvpack`（zip）：

```
<city>-<startDate>.lvpack
├── pack.json
└── images/…
```

`pack.json` 见 §5 示例与 PRD §4。回复用户时附：抽取条目数、存疑项、缺失字段、来源清单、校验器结论。

## 4. 处理流程

1. 读取素材，识别：城市（名称/省份/行政区划代码/中心坐标）、区域、POI（景点/美食/交通/住宿）、每日行程、通行方式与耗时、美食、指南要点。
2. 逐条抽取；无把握的字段留 `null`，**不编造**；来源记入 `sources`，条目用 `sourceId` 关联。
3. 城市：确认 `adminCode`（中国内地地级及以上城市字典）；`center` 用城市中心经纬度（GCJ-02）。
4. POI 坐标：用地图工具查证后填 `lng/lat`（GCJ-02）；查不到的标 `"geo": "unknown"` 且 `lng/lat` 为 `null`，不硬填。
5. 生成 `trip`：`id` 用 ULID（可带 `trip-` 前缀）或 UUID（新行程）；`title`、`startDate`、`endDate`（用户未提供日期时按出行天数给占位并把日期列为待确认项）；`status` 默认 `planning`（最终状态由 App 管理）。
6. 图片：截图裁剪或原图压缩为 webp 存入 `images/`；文件名只用 ASCII 字母、数字、点、下划线、连字符，扩展名小写；`photo` 用相对路径 `images/…`。
7. 自检：先 `pnpm build` 构建一次，再运行校验器（§8）`pnpm --filter pack-validator validate <pack 目录|zip>`，并按 §9 清单核对。
8. 打包 zip 交付（或直接交付包目录，两者校验规则一致）。

## 5. pack.json 示例（Trip Pack v1）

```json
{
  "schemaVersion": 1,
  "revision": 1,
  "trip": {
    "id": "trip-01J9F2K3M4N5P6Q7R8S9T0ABCD",
    "title": "重庆4日游",
    "startDate": "2026-12-30",
    "endDate": "2027-01-02",
    "status": "planning"
  },
  "city": {
    "adminCode": "500000",
    "name": "重庆",
    "province": "重庆市",
    "center": [106.5516, 29.563]
  },
  "pois": [
    {
      "id": "p-hongyadong", "name": "洪崖洞", "cat": "spot",
      "district": "渝中区", "geo": "gcj02", "lng": 106.579, "lat": 29.563,
      "ticket": "免费", "hours": "全天", "intro": null, "tips": null,
      "photo": null, "tags": ["地标", "夜景"], "sourceId": "s1"
    }
  ],
  "days": [
    {
      "index": 1,
      "items": [
        {
          "poiId": "p-hongyadong", "time": "09:00",
          "transit": { "mode": "walk", "minutes": 20, "note": null, "sourceId": "s1" }
        }
      ]
    }
  ],
  "foods": [
    { "poiId": null, "name": "某火锅店", "dishes": ["毛肚"], "price": "¥80", "review": null, "photo": null, "sourceId": "s2" }
  ],
  "guide": [
    { "section": "出行准备", "blocks": [{ "type": "list", "content": ["身份证", "充电宝"] }] }
  ],
  "sources": [
    { "id": "s1", "type": "screenshot", "ref": "笔记《重庆4日游》", "author": null, "capturedAt": "2026-12-30", "files": [] },
    { "id": "s2", "type": "text", "ref": "用户补充的餐饮清单", "author": null, "capturedAt": "2026-12-30", "files": [] }
  ],
  "meta": { "generatedBy": "pc-ai", "generatedAt": "2026-12-30", "license": "self-use" }
}
```

> 示例中的店名等为占位；真实 pack 必须只写素材中确有的事实。

## 6. 抽取规则（硬约束）

- 只从素材抽取；不补全素材没有的事实。
- 数字（门票/时间/耗时/人均）必须与素材一致；模糊表达保留原意并标注"来源原文如此"。
- 通行方式只允许 `walk` / `taxi` / `metro`；"打车 19 分钟" → `mode: taxi, minutes: 19`。
- 同一 POI 合并去重；名称保留来源叫法；`pois[].id` 唯一。
- `foods[].name` 必填；推荐菜、人均、短评能抽则抽，否则 `null`。
- 指南按原素材分节（出行准备 / 抵达交通 / 住宿 / 地铁沿线 / 注意事项…）。
- JSON 输出必须可被校验器解析；不把 Markdown 说明混进 JSON。
- 无法确认的城市代码/坐标/日期，明确列为待确认项，不臆造。
- 可选字段：`pois[].tags`、`foods[].photo`、`sources[].author` 有则抽取，无则 `null`/空数组；**不得编造作者、点赞、评分**。
- **字段集合严格**：只允许 schema 中定义的字段，拼错的字段会被校验器拒绝，不会静默丢弃；未知值写 `null`，不要新增自造字段。
- 自动化/App 手动创建的内容必须补一条 `type: "note"` 的来源并在 `ref` 中写明（如"用户手动创建"），不得伪造作者或外部来源。

## 7. 字段口径与默认值（v1 定稿）

> 单一事实源是 `packages/core/src/schema.ts` 的 zod schema；本节是给整理助手看的摘要。

| 对象 | 字段与口径 |
|---|---|
| 顶层 | `schemaVersion`（当前只接受 `1`）、`revision`（正整数）、`trip`、`city`、`pois`、`days`、`foods`、`guide`、`sources`、`meta`，**不允许其它字段** |
| `trip` | `id`：ULID（可带 `trip-` 前缀，总长 26）或 UUID；`title` 1-80 字；`startDate`/`endDate`：真实存在的 `YYYY-MM-DD`，且 `endDate >= startDate`；`status`：`planning` / `ongoing` / `completed` |
| `city` | `adminCode`：6 位数字；`name`、`province` 必填；`center`：`[经度, 纬度]`，经度 73-136、纬度 3-54（GCJ-02） |
| `pois[]` | `id`：`[A-Za-z0-9][A-Za-z0-9_-]{0,63}` 且唯一；`name` 必填（≤80 字）；`cat`：`spot` 景点 / `food` 美食（供 `foods[].poiId` 指向）/ `transit` 交通 / `stay` 住宿 / `other` 其他；`district` 缺省 `null`；`geo` 缺省 `gcj02`（此时 `lng/lat` 必需）或 `unknown`（此时 `lng/lat` 必须为 `null`）；`ticket`、`hours`（各 ≤200 字）、`intro`、`tips`（各 ≤4000 字）、`photo` 缺省 `null`；`tags` 缺省 `[]`（≤12 个，每个 ≤24 字）；`sourceId` 必填且存在于 `sources` |
| `days[]` | `index` 从 1 开始连续递增（`days[i].index === i+1`）；`items` 缺省 `[]`（≤100 条） |
| `days[].items[]` | `poiId` 必填且存在于 `pois`；`time`：`HH:mm`（24 小时制）或 `null`（缺省 `null`）；`transit` 或 `null`（缺省 `null`） |
| `transit` | `mode`：`walk` / `taxi` / `metro`；`minutes`：0-1440 的整数；`note` 缺省 `null`（≤200 字）；`sourceId` 可空，非空时必须存在 |
| `foods[]` | `poiId`：`null` 或指向 `cat=food` 的 POI；`name` 必填（≤80 字）；`dishes` 缺省 `[]`（≤30 个，每个 ≤60 字）；`price`（≤40 字）、`review`（≤2000 字）、`photo` 缺省 `null`；`sourceId` 必填 |
| `guide[]` | `section` 必填（≤80 字）；`blocks` 至少 1 个（≤50 个）。块类型只有两种：`{ "type": "text", "content": "字符串" }`（≤5000 字）或 `{ "type": "list", "content": ["非空字符串", …] }`（1-100 项，每项 ≤500 字） |
| `sources[]` | `id`：`[A-Za-z0-9][A-Za-z0-9_-]{0,31}` 且唯一；`type`：`screenshot` / `text` / `link` / `note`；`ref` 必填（≤300 字）；`author` 缺省 `null`（≤80 字）；`capturedAt` 缺省 `null`（`YYYY-MM-DD`）；`files` 缺省 `[]`（≤50 个，必须是存在的图片相对路径） |
| `meta` | `generatedBy`：`pc-ai` / `app` / `agent`；`generatedAt`：真实日期；`license` 必填（≤40 字） |
| 图片 | 只允许 `images/<文件名>.webp|png|jpg|jpeg`：子目录不允许，文件名仅 ASCII 字母/数字/点/下划线/连字符（点不能开头、不能含 `..`），**扩展名小写**，路径 ≤128 字符；`pois[].photo`、`foods[].photo`、`sources[].files[]` 引用的文件必须真实存在于包内 `images/` |

**语义告警（不阻断，但需要整理者确认）**：同一天重复安排同一 POI（`DAY_POI_DUPLICATE`）；同一天条目时间相对上一条倒退（`DAY_TIME_OUT_OF_ORDER`，`null` 时间不参与排序）。

**容量与安全上限**：总大小 ≤ 50MB、文件数 ≤ 300（`pack.json` + 图片）、单张图片 ≤ 10MB、`pack.json` ≤ 5MB；zip 内不允许绝对路径、盘符、反斜杠、`..`、符号链接与重名条目。

## 8. 自动校验（T04 交付）

一次构建后即可离线校验：

```bash
pnpm install
pnpm build
pnpm --filter pack-validator validate pack/chongqing-2026-12-30        # 目录
pnpm --filter pack-validator validate pack/chongqing-2026-12-30.lvpack # zip
pnpm --filter pack-validator validate pack/chongqing-2026-12-30/pack.json # 等价于校验其所在目录
# 机器可读报告
pnpm --filter pack-validator validate pack/chongqing-2026-12-30 --json
```

根目录别名：`pnpm validate:pack -- <路径>`（等价）。

**退出码**：`0` 通过（可以有警告）；`1` 未通过（存在 error）；`2` 用法错误或校验器内部错误。

**执行的内容**（与架构设计 §6 顺序一致）：文件结构/zip 安全 → `pack.json` JSON 解析 → zod 结构校验 → `schemaVersion` → 日期区间 → id 唯一性 → 引用完整性 → 图片存在性 → 业务告警。zip 校验**不落盘、不解压到目录**，只把 `pack.json` 读入内存，其余条目流式读取以校验 CRC 与声明大小。

**错误码（领域层 `packages/core`）**

| 错误码 | 级别 | 含义 |
|---|---|---|
| `SCHEMA_INVALID` | error | JSON 结构/字段类型/枚举/格式/长度不合法（含未知字段） |
| `SCHEMA_VERSION_UNSUPPORTED` | error | `schemaVersion` 不是 1（高于 1 时提示升级 App/校验器） |
| `DATE_RANGE_INVALID` | error | `endDate` 早于 `startDate` |
| `POI_ID_DUPLICATE` / `SOURCE_ID_DUPLICATE` | error | POI / 来源 id 重复 |
| `POI_SOURCE_MISSING` / `TRANSIT_SOURCE_MISSING` / `FOOD_SOURCE_MISSING` | error | 引用的 `sourceId` 不存在 |
| `DAY_POI_MISSING` / `FOOD_POI_MISSING` | error | 行程条目 / 美食引用的 `poiId` 不存在 |
| `FOOD_POI_NOT_FOOD` | error | `foods[].poiId` 指向的 POI 不是 `cat=food` |
| `DAY_INDEX_NOT_CONSECUTIVE` | error | `days[].index` 不是从 1 连续递增 |
| `DAY_POI_DUPLICATE` | warning | 同一天重复安排同一 POI |
| `DAY_TIME_OUT_OF_ORDER` | warning | 同一天时间相对上一条倒退 |
| `IMAGE_MISSING` | error | 引用的图片不在包内 `images/` |
| `CITY_UNKNOWN` | error | `adminCode` 不在城市字典中（T05 接入后生效） |
| `CITY_CHECK_SKIPPED` | warning | 未提供城市字典，跳过城市代码存在性校验（T05 前会出现） |
| `IMAGE_CHECK_SKIPPED` | warning | 未提供图片清单，跳过图片存在性校验（App 内部调用且未注入时） |

**错误码（文件/zip 层 `pack-validator`）**

| 错误码 | 级别 | 含义 |
|---|---|---|
| `PATH_NOT_FOUND` | error | 目标路径不存在或不可访问 |
| `PACK_JSON_MISSING` | error | 目录/zip 根部没有 `pack.json` |
| `PACK_JSON_INVALID` | error | `pack.json` 不是合法 JSON |
| `PACK_FILE_UNEXPECTED` | error | 多余文件/目录、非图片文件、非法图片路径或嵌套目录 |
| `PACK_FILE_DUPLICATE` | error | zip 内重名条目 |
| `PACK_SYMLINK_REJECTED` | error | 包内出现符号链接 |
| `PACK_LIMIT_EXCEEDED` | error | 超过总大小/文件数/单文件/pack.json 上限 |
| `ZIP_UNSAFE_ENTRY` | error | 条目名含绝对路径、盘符、反斜杠或 `..` |
| `ZIP_ENTRY_CORRUPT` | error | 条目读取失败（CRC/声明大小不符或数据损坏） |
| `ZIP_READ_FAILED` | error | 不是有效 zip 或 zip 结构读取失败 |
| `DIR_READ_FAILED` | error | 目录/文件读取失败 |

> 当前 CLI 尚未接入城市字典（T05），因此每个合法包会附带一条 `CITY_CHECK_SKIPPED` 警告；T05 完成、校验器注入 `cityExists` 后该警告消失，`adminCode` 校验自动变为强制。

## 9. 质量检查清单

- [ ] `pack.json` 通过自动校验器（0 error；warning 已逐条确认）
- [ ] `city.adminCode` 在城市字典中；`center` 合理（T05 后由校验器强制）
- [ ] 所有 `poiId` / `sourceId` 引用存在；`id` 唯一；`days[].index` 连续
- [ ] 有坐标的 POI 能在示意图上投影；无坐标的已标 `geo: unknown` 且经纬度为 `null`
- [ ] `images/` 文件与引用一一对应；文件名 ASCII、扩展名小写
- [ ] 每日行程时间顺序合理，无重复 POI（除非来源如此）
- [ ] 门票/开放时间/耗时与素材一致
- [ ] `sources` 覆盖每个来源素材；没有编造作者、点赞、评分
- [ ] 日期、城市、坐标若有不确定，已在交付说明中列出

## 10. 可直接粘贴的整理提示词（模板）

```text
你是"路书整理助手"。请把用户提供的小红书攻略素材（截图/文本/链接内容）整理为 Trip Pack v1 的 pack.json。
只输出一个 JSON 对象，不要附加解释文字。顶层字段固定为：schemaVersion、revision、trip、city、pois、days、foods、guide、sources、meta，不得出现其它字段。
结构示例：
{
  "schemaVersion": 1,
  "revision": 1,
  "trip": {"id":"trip-01J9F2K3M4N5P6Q7R8S9T0ABCD","title":"重庆4日游","startDate":"2026-12-30","endDate":"2027-01-02","status":"planning"},
  "city": {"adminCode":"500000","name":"重庆","province":"重庆市","center":[106.5516,29.563]},
  "pois": [{"id":"p-hongyadong","name":"洪崖洞","cat":"spot","district":"渝中区","geo":"gcj02","lng":106.579,"lat":29.563,"ticket":"免费","hours":"全天","intro":null,"tips":null,"photo":null,"tags":["地标"],"sourceId":"s1"}],
  "days": [{"index":1,"items":[{"poiId":"p-hongyadong","time":"09:00","transit":{"mode":"walk","minutes":20,"note":null,"sourceId":"s1"}}]}],
  "foods": [{"poiId":null,"name":"某火锅店","dishes":["毛肚"],"price":"¥80","review":null,"photo":null,"sourceId":"s2"}],
  "guide": [{"section":"出行准备","blocks":[{"type":"list","content":["身份证","充电宝"]}]}],
  "sources": [{"id":"s1","type":"screenshot","ref":"截图描述的来源","author":null,"capturedAt":"2026-12-30","files":[]}],
  "meta": {"generatedBy":"pc-ai","generatedAt":"2026-12-30","license":"self-use"}
}
规则：
1) 只抽取素材中明确出现的信息；没有的值填 null，绝不编造作者、点赞、评分。
2) 每个条目用 sourceId 关联 sources；sources 覆盖全部来源素材。
3) 枚举：pois[].cat ∈ spot|food|transit|stay|other；sources[].type ∈ screenshot|text|link|note；transit.mode ∈ walk|taxi|metro；guide.blocks[].type ∈ text|list。
4) 指南块：text 的 content 是字符串；list 的 content 是非空字符串数组。
5) POI 坐标用工具查证后填 lng/lat（GCJ-02，经度 73-136、纬度 3-54）；查不到则 "geo":"unknown" 且 lng/lat 为 null。
6) city.adminCode 为 6 位数字；trip.id 用 ULID（可带 trip- 前缀）或 UUID；日期 YYYY-MM-DD 且真实存在；时间 HH:mm。
7) id 唯一；poiId/sourceId 引用必须存在；days[].index 从 1 连续递增；未知字段用 null，不要自造字段名。
8) 图片路径只能是 images/<ASCII 文件名>.webp|png|jpg|jpeg（扩展名小写，无子目录）；没有图片就写 null 或空数组。
9) 输出前按自动校验规则自检字段类型与引用。
素材如下：
<粘贴截图/文本>
```

## 11. 备注

- 坐标系统一为 GCJ-02（国内地图通用）；示意图只要求相对位置正确。
- 校验器的容量与安全常量在 `packages/core/src/limits.ts`，App 导入（T14）必须复用同一份常量与条目规则，避免口径漂移。
- 校验规则变更必须同步：`packages/core` schema/校验 → 本规范 → PRD §4 → CHANGELOG；破坏性变更需提升 `schemaVersion` 或写新 ADR。
