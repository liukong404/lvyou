# Vendor notice

本目录的 `xhs_xs_xsc_56.cjs`、`xhs_xray.cjs`、`xhs_xray_pack1.cjs`、`xhs_xray_pack2.cjs`
来自作者本人的 TripStar 项目（`E:\demo\github\TripStar-main\backend\app\services\xhs_sign`），
按 ADR-0008 的用户授权复用于 lvyou 的 Node 个人网关，仅在 Worker 线程内加载。

- 用途：生成小红书 Web API 请求头 `x-s`、`x-t`、`x-s-common` 与 `x-xray-traceid`；不进入 App/WebView。
- 仅改名扩展名为 `.cjs`，并把 xray 的 `require` 相对路径改为同目录 `.cjs` 文件；签名算法未修改。
- 这些文件是上游第三方代码，lvyou 主仓库许可证不自动覆盖它们；对外分发前须重新确认许可。
- 签名可能随小红书前端更新而失效；失效时只需替换本目录文件并补充回归测试。
