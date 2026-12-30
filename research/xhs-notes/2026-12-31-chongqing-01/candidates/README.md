# 候选池（原始数据，未计入 manifest）

本目录保留全部 66 篇已抓到正文的原始页面解析结果，包括通过质量门槛的 34 篇和未入选的候选。

- `raw/<noteId>.json`：原始正文、作者、互动数、发布时间、图片 URL 等。
- `screening.json` / `screening.md`：每篇的筛选结论（include / candidate / exclude）、等级和原因。

正式素材库只使用 `../manifest.json` 和 `../notes/` 中通过质量门槛的笔记；这里的数据不会被导入正式 manifest。

注意：`exclude` 表示被判为低质量、疑似 AI/引流/软广/水帖，仅作留档；不要把其内容作为事实素材直接使用。
