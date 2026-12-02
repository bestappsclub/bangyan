# 估算方法（下载、收入、在涨）

写于 2026-12-02。代码在 `lib/estimate.mjs`、`lib/rising.mjs`，单测在 `test/site.test.mjs`。页面上所有数字都以区间显示，并标「估算」。

## 1. 月下载 ≈ 新增评分 × K

- 数据：`collect.mjs` 每天用 iTunes Lookup（`itunes.apple.com/lookup?id=…&country=us`，150 个 id 一次）记一次 `userRatingCount`，存在 `rating_snapshots`（每个 App、国家、UTC 日期一行）。
- 新增评分/天 = 最新一次 − 窗口内最早一次（最多 30 天）÷ 天数。少于 0.5 天或评分数变少（开发者重置了评分）就不估算。
- 月下载 = 新增评分/天 × 30 × K，K = 40 / 80 / 150（低 / 中 / 高）。
- K 的依据：常见经验是 iOS 只有约 1–2% 的下载会留下评分；会弹 `SKStoreReviewController` 的 App 比例更高（K 偏低）。**这个系数还没用真实后台数据校准**，校准方法见第 4 节。
- 评分数是分国家的：Lookup 加 `country=us` 拿到的是美区评分，所以这是美区下载估算。

## 2. 月流水 ≈ A × 畅销榜排名^−b

- 数据：Apple 旧版 iTunes RSS 畅销榜 `itunes.apple.com/us/rss/topgrossingapplications/limit=200/json`。2026-12-02 验证仍可用，返回 100 条（上限 100，不是 200）。
- 形状是幂律（Garg & Telang 2013, *Inferring App Demand from Publicly Available Data*, MIS Quarterly，用排名推需求的同一种形状）。
- 美区全部 App（iPhone）的日流水：低 A=$800k b=1.0；中 A=$1.4M b=0.92；高 A=$2.5M b=0.85。月 = 日 × 30，苹果分成前。
- 其他国家乘粗略比例（`COUNTRY_REVENUE_SCALE`：中国 0.85、日本 0.6、韩国 0.25、英国/德国 0.15……），只是量级参考。
- 只给进了畅销榜的 App 估收入；分类畅销榜没有用（曲线不同）。

## 3. 在涨（rising）

- 热度分 = 排名上升分 + 评分增速分。
  - 排名上升分：每个榜 `max(0, log2(之前排名 / 现在排名) × 10)` 相加；不在榜按 201 算。80→40 和 20→10 一样都是 10 分。
  - 评分增速分：`20 × log10(1 + 新增评分/天)`，9 条/天 = 20 分，99 条/天 = 40 分。
- 对比快照：约 7 天前最新的一次；没有就用最早的一次（至少 20 小时前）。
- 去掉大厂/头部（默认隐藏，可勾选显示）：发行商名包含 `BIG_PUBLISHERS` 里的任一项；或评分数 ≥ 100,000；或上架超过 4 年且评分数 ≥ 20,000。
- 口碑缺口：`(5 − 评分) × (101 − 排名)`，只看前 100、评分 < 4.0、评分数 ≥ 50。

## 4. 以后怎么校准

1. 拿有后台数据的 App 的每日下载数和同期 Lookup 评分增量，算真实 K，替换 `DOWNLOADS_PER_RATING`。
2. 有已知流水的 App 进畅销榜时，用它的真实流水校 A 和 b。
3. 改了系数要同步改 `test/site.test.mjs` 里的期望值，并在本文件写上日期和样本量。
