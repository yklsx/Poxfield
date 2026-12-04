# 真实牌表 Corpus

本目录保存 pox 的真实 Commander 牌表验收库。`manifest.json` 是来源、版本、可见性、分组和客观预期的权威记录；`latest-report.json` 只有在全部牌表通过后才会更新。

## 当前基线

- Corpus 版本：`2026-12-04.1`；
- 10 副 MTGJSON 官方 Commander 预组，仓库内不包含私有玩家牌表；
- 共 10 副；
- split 保留 development、calibration 和 holdout 三组历史场景分区，只用于选择不同验收样本，不承载人工标签或统计校准语义；
- 具体分组、来源、牌表文件和客观预期以 `manifest.json` 为准。

当前正式门禁覆盖默认确定性工作流：文本导入、卡牌唯一解析、Commander 合法性、不可变快照、印刷事实、直接 Scryfall Oracle Tags 和法术力概率。Phase 3 已通过独立 Luna Gate 0～5 和冻结 artifact 纵向验收，并在 2026-09-05 用本 Corpus 的 Planeswalker Party 完成第三套 staged 模拟；在线语义质量仍未并入这条默认 Corpus 门禁，也不由 22/22 结果证明。

官方预组和玩家牌表的客观字段不提供主观强度真值。项目不建设人工标签；角色、协同和游戏计划通过结构/证据 Gate 与 Codex EDH 评审验收，强度保持版本化启发式估计，Bracket 保持独立政策判断。

## 数据准入

新牌表必须满足：

1. 来源是玩家主动提交、平台允许访问的公开导出，或明确许可的数据集；
2. 声明指挥官、主要游戏计划、可见性和允许使用的 split；
3. 多指挥官牌表在 `expected.commanderNames` 中逐一声明；
4. 私有牌表在 manifest 中标记 `visibility: private`；
5. 提交者姓名和可反查身份信息不进入仓库；
6. 未知来源或禁止自动访问平台的批量抓取牌表不得加入；
7. 基于真实牌表生成的测试变体必须标记 `derived-mutation`，不能冒充真实玩家牌表。

## 隐私规则

私有牌表只能在本地测试和获得授权的模型评估中使用。网页、API、日志和公开报告不得输出：

- 完整或局部牌表；
- 牌名和指挥官名；
- 文件路径；
- 可反查提交者或牌表来源的标识。

允许公开的内容仅限匿名聚合，例如通过数量、耗时区间和不包含牌表特征的错误类别。

## 命令

```powershell
# 从 MTGJSON 重建来源明确的官方预组，需要网络
.\scripts\pox-npm.ps1 run corpus:fetch

# 导入默认本地私有牌表包（data/private-inputs/player-deck-bundle.txt）
.\scripts\pox-npm.ps1 run corpus:import-private

# 显式指定其他已授权的本地私有牌表包
.\scripts\pox-npm.ps1 run corpus:import-private -- <文件路径>

# 运行全部真实牌表门禁
.\scripts\pox-npm.ps1 run corpus:test
```

默认私有输入已从根目录 `temp` 迁至被 Git 忽略的 `data/private-inputs/player-deck-bundle.txt`；原始字节与修改时间保留。既有 manifest 的 `private-local://temp#segment-*` 是历史来源身份，保持原值，不因文件归整重新生成 manifest 或验收报告。导入命令会写入 Corpus，只在需要显式重建时运行。

任一牌表失败时命令返回非零退出码，并且不得写入部分成功的 `latest-report.json`。开发新工作流节点前必须先运行该门禁。
