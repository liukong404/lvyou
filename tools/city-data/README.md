# T05 城市字典数据

本目录生成 `packages/core/src/city-data.ts`，覆盖中国内地地级及以上行政区。

## 数据来源

- 项目：[xiangyuecn/AreaCity-JsSpider-StatsGov](https://github.com/xiangyuecn/AreaCity-JsSpider-StatsGov)
- 版本：`2025.251231.260403`（源仓库数据更新日期 2026-04-03）
- 许可：MIT
- 数据源：国家地名信息库、腾讯地图行政区划、高德地图行政区划（源仓库 README 所列）
- 坐标：高德 `GCJ-02` 城市中心点

下载 release 中的 `ok_data_level3-4.csv.7z` 与 `ok_geo.csv.7z`，解压后取
`ok_data_level3.csv` 与 `ok_geo.csv`。生成脚本默认读取
`.tmp/city-source/extracted/`，也可以用第一个参数指定解压目录：

```bash
node tools/city-data/build-city-registry.mjs [解压目录]
```

## 收录口径

- 四个直辖市：以省级行本身作为 City（`110000` / `120000` / `310000` / `500000`），不采用来源中的“市辖区/城区/郊县”虚拟下级行；
- 其他省份：取地级行政区（地级市、地区、自治州、盟）；
- 排除：省直辖县级行政区（`419001`、`4290xx`、`4690xx`、`6590xx`）、港澳台和国外占位行；
- 当前版本：**337 个**内地地级及以上行政区。

字段：`adminCode`（6 位）、`name`（短名，适合标签）、`fullName`（来源正式名）、
`province`、`center`（`[lng, lat]`，GCJ-02）。原始 CSV 的 `ext_id` 为 12 位，取前 6 位。

生成结果由 `packages/core/test/city-registry.test.ts` 校验数量、唯一性、直辖市口径、
坐标范围与搜索行为。`pack-validator` CLI 通过 `hasCityAdminCode` 接入城市代码存在性校验。
