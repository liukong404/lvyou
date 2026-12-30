# 中国足迹地图数据（T25）

## 来源与合规记录

- 来源：国家地理信息公共服务平台（天地图）· 行政区划可视化
- 页面：<https://cloudcenter.tianditu.gov.cn/administrativeDivision>
- 数据接口：`https://cloudcenter.tianditu.gov.cn/api/portal/region/map?gb=156000000&level=2`
- 官方页面显示：**数据更新时间 2026 年 10 月**；**审图号 GS（2024）0650号**；**该数据仅供地图可视化使用**。
- 坐标系：CGCS2000（EPSG:4490，约等于 WGS84）；城市字典中心为 GCJ-02，足迹地图渲染前做 `gcj02ToWgs84`。
- 抓取日期：2026-12-31。
- 许可/使用边界：不是开源许可；按官方页面“仅供地图可视化使用”的口径用于本项目地图展示。公开发布/上架前仍需按 NFR-05 完成地图审核与分发合规复核。

## 文件

| 文件 | 内容 |
|---|---|
| `china-provinces.geojson` | 34 个省级区域，Polygon/MultiPolygon，含台湾省、香港特别行政区、澳门特别行政区、海南省及南海诸岛几何；未简化、未裁剪、未改写坐标 |
| `china-boundary-lines.geojson` | 官方返回的 8 组境界线（LineString/MultiLineString），单独保存并绘制 |
| `map-manifest.json` | `validateMapManifest` 校验通过的清单：来源、审图号、版本、许可说明、CRS、未简化、sha256、生成日期 |
| `scripts/build-map-data.mjs` | 可重复构建：下载官方 gzip + 位打包数据 → 解码 → 按几何类型分文件 → 生成清单 |

## 生成

```bash
node packages/map-data/scripts/build-map-data.mjs
```

脚本不修改任何边界坐标，只解析官方数据并按几何类型拆分，`simplified` 恒为 `false`。
`map-manifest.json` 的 `sha256` 是 `china-provinces.geojson` 的 SHA-256。

## 数据使用说明

- 界面应常显“审图号：GS（2024）0650号 · 地图数据：天地图行政区划可视化”，并在“关于地图”展示来源、版本、许可与 CRS。
- 本数据只用于足迹地图的省级区域与边界可视化，不做导航、不用于测量；不采用在线瓦片、不发起运行时网络请求。
- 台湾省、香港特别行政区、澳门特别行政区按官方返回数据完整呈现；海南省几何包含南海诸岛，境界线单独渲染。
- 若后续要公开分发，需重新核验官方最新版、审图号、数据许可与衍生地图审核要求，并回写 ADR-0007。
