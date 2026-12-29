# 协同与机制实现归属清单

[返回项目说明](../../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

新方向为在线无模型规则匹配；下表旧 S-22 LLM 及其测试只保留原轨道身份，不能视为新方向已完成。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [mechanism-engine-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/mechanism-engine-v2.ts) | S-21@7.0.0 零模型倒排索引协同/反协同/等价折叠/多跳链与候选环发现入口（Forge 原生路径为生产主路径，旧路径冻结仅保留给旧单测） | 模块实现 |
| [synergy-scoring-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/synergy-scoring-v2.ts) | SynergyBaseScorePolicy@1 内部边级协同/反协同基础评分（独立相对量纲 `(0, 1.0]`，支持 ForgeCardIR@1 原生打分、combatDamageOnly、oncePerTurn 衰减、非施放载体 Axis 3 豁免与单源特异性衰减） | 模块实现 |
| [scripts/check-analysis-s22-gate.ts](../../../../../scripts/check-analysis-s22-gate.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/__fixtures__/mechanism-fixture.ts](../../../../../src/lib/analysis-v2/__fixtures__/mechanism-fixture.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/mechanism-analysis.test.ts](../../../../../src/lib/analysis-v2/mechanism-analysis.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/mechanism-analysis.ts](../../../../../src/lib/analysis-v2/mechanism-analysis.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/mechanism-candidates.test.ts](../../../../../src/lib/analysis-v2/mechanism-candidates.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/mechanism-candidates.ts](../../../../../src/lib/analysis-v2/mechanism-candidates.ts) | 实现 | 保留原路径及源码身份 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/check-analysis-s22-gate.ts](../../../../../scripts/check-analysis-s22-gate.ts) | `command` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/__fixtures__/mechanism-fixture.ts](../../../../../src/lib/analysis-v2/__fixtures__/mechanism-fixture.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/mechanism-analysis.test.ts](../../../../../src/lib/analysis-v2/mechanism-analysis.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/mechanism-analysis.ts](../../../../../src/lib/analysis-v2/mechanism-analysis.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/mechanism-candidates.test.ts](../../../../../src/lib/analysis-v2/mechanism-candidates.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/mechanism-candidates.ts](../../../../../src/lib/analysis-v2/mechanism-candidates.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/deck-analysis/02-advanced-analysis/__tests__/forge-synergy-engine.test.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/__tests__/forge-synergy-engine.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/__tests__/forge-synergy-v7-channels.test.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/__tests__/forge-synergy-v7-channels.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/__tests__/forge-synergy-v7-foundation.test.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/__tests__/forge-synergy-v7-foundation.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/anti-synergy-detector.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/anti-synergy-detector.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/chain-and-anchor-synthesis.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/chain-and-anchor-synthesis.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/core-synergy-detectors.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/core-synergy-detectors.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/extended-synergy-detectors.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/extended-synergy-detectors.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/forge-signal-index.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/forge-signal-index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/forge-synergy-engine.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/forge-synergy-engine.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/forge-token-matcher.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/forge-token-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/anti-synergy-matcher.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/anti-synergy-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/event-bus-matcher.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/event-bus-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/multiplier-matcher.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/multiplier-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/resource-and-scaling-matcher.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/resource-and-scaling-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/topdeck-and-opponent-matcher.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/topdeck-and-opponent-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/zone-and-topdeck-matcher.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/matchers/zone-and-topdeck-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/mechanism-contracts.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/mechanism-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/engine/selector-predicates.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/engine/selector-predicates.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/mechanism-engine-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/mechanism-engine-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/synergies/synergy-scoring-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/synergies/synergy-scoring-v2.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
