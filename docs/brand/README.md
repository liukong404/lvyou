# lvyou 品牌标识

设计：暖象牙底 + 松绿旅行定位针，针内是奶油色三节点路线折线与陶土红终点。
定位针对应「旅行」，节点折线对应「不断生长的攻略图数据库 / 路线搜索」。

## 文件

- `logo-1024.png`：满版图标母版（应用图标、商店图标源）
- `logo-rounded-512.png`：圆角预览 / 品牌展示
- `logo.svg`：矢量母版（满版）
- `logo-wordmark.png`：横版字标（图标 + lvyou.）

App 内静态资源位于 `apps/mobile/src/static/brand/`（`logo.png`、`logo-256.png`、`logo-wordmark.png`、`logo.svg`）。

## 色值

| 用途 | 色值 |
|---|---|
| 底色渐变 | `#FDF8EF` → `#F2E7D4` |
| 定位针渐变 | `#2C6758` → `#153A32` |
| 路线 / 节点 | `#FBF6EC` |
| 终点 / 品牌强调 | `#E86A44` |
| 字标墨色 | `#1E483E` |

## 重新生成

```bash
python tools/brand/generate_logo.py
```

脚本会同时生成 `docs/brand/`、`apps/mobile/src/static/brand/` 与 `.tmp/logo/launcher/` 下的 Android 启动图标（ldpi–xxxhdpi）。

## 使用约束

- 不拉伸、不倾斜字标，不改变定位针与路线节点的相对位置。
- 图标内不加 emoji 或说明文字；≥48px 时定位针与三个节点必须可辨。
- 品牌色只作为品牌强调，不替代 design tokens 的语义色。
