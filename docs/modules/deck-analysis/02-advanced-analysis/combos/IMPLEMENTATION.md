# 组合技分析实现归属清单

[返回项目说明](../../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [fixed-combos.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/fixed-combos.ts) | 固定来源候选核查与出口基础值 | 模块实现 |
| [combo-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/combo-v2.ts) | `D-13@2.2.0` 词元级模板实例化（Kleene 三值逻辑、完整性与多模板回溯）与 `S-23@5.0.0` 确定性组合技评估（官方元数据直取、全库 1,352 词条边际递减评分、1:1 双射与结构化路线归并） | 模块实现 |
| [spellbook-metadata-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/spellbook-metadata-v2.ts) | Commander Spellbook 官方变体元数据提取与快照契约（`bracketTag`、`manaValueNeeded`、`features` 等结构化字段） | 模块实现 |
| [combo-feature-scoring.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/combo-feature-scoring.ts) | `ComboFeatureScorePolicy@1`：加载并校验 `ComboFeatureScoreCatalog@1` 全库评分表、规范名/官方 ID 双索引、同族去重、`mandatoryDraw` 阻断、`helperOnly` 纯垫子分层与 Headroom Noisy-OR 几何衰减评分 | 模块实现 |
| [combo-v3-deterministic.test.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/combo-v3-deterministic.test.ts) | `S-23@5.0.0` 确定性组合技评估、全库 1,352 词条完整性/评分与官方元数据回归测试 | 模块测试 |
| [src/lib/analysis-v2/combo-retrieval-v2.test.ts](../../../../../src/lib/analysis-v2/combo-retrieval-v2.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/combo-retrieval-v2.ts](../../../../../src/lib/analysis-v2/combo-retrieval-v2.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/combo-source-procedure.test.ts](../../../../../src/lib/analysis-v2/combo-source-procedure.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/combo-source-procedure.ts](../../../../../src/lib/analysis-v2/combo-source-procedure.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/known-combo-analysis.test.ts](../../../../../src/lib/analysis-v2/known-combo-analysis.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/known-combo-analysis.ts](../../../../../src/lib/analysis-v2/known-combo-analysis.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/spellbook-procedure-http.test.ts](../../../../../src/lib/analysis-v2/spellbook-procedure-http.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/spellbook-procedure-http.ts](../../../../../src/lib/analysis-v2/spellbook-procedure-http.ts) | 实现 | 保留原路径及源码身份 |
| [tests/fixtures/licenses/synthetic-combo-fixture.md](../../../../../tests/fixtures/licenses/synthetic-combo-fixture.md) | 目录说明 | 共享原位实现 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [src/lib/analysis-v2/combo-retrieval-v2.test.ts](../../../../../src/lib/analysis-v2/combo-retrieval-v2.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/combo-retrieval-v2.ts](../../../../../src/lib/analysis-v2/combo-retrieval-v2.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/combo-source-procedure.test.ts](../../../../../src/lib/analysis-v2/combo-source-procedure.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/combo-source-procedure.ts](../../../../../src/lib/analysis-v2/combo-source-procedure.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/known-combo-analysis.test.ts](../../../../../src/lib/analysis-v2/known-combo-analysis.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/known-combo-analysis.ts](../../../../../src/lib/analysis-v2/known-combo-analysis.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/spellbook-procedure-http.test.ts](../../../../../src/lib/analysis-v2/spellbook-procedure-http.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/spellbook-procedure-http.ts](../../../../../src/lib/analysis-v2/spellbook-procedure-http.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/deck-analysis/02-advanced-analysis/__tests__/combo-v3-deterministic.test.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/__tests__/combo-v3-deterministic.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/combos/combo-feature-scoring.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/combo-feature-scoring.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/combos/combo-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/combo-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/combos/fixed-combos.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/fixed-combos.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/combos/spellbook-metadata-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/combos/spellbook-metadata-v2.ts) | `implementation` | `module-owned` |
| [tests/fixtures/licenses/synthetic-combo-fixture.md](../../../../../tests/fixtures/licenses/synthetic-combo-fixture.md) | `documentation` | `shared-original` |
<!-- END:AUTO-INVENTORY -->
