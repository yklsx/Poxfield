
## 角色交接与候选原型开发轨道 · 2026-12-04

`ADVANCED_WORKFLOW_V3@3.0.0` 与 `createAdvancedV2Registry({ roleAware: true, ... })` 显式消费 BasicAnalysisHandoff@9，使用 M2-INPUT/M2-HANDOFF@2.2.0。S-24、S-21、D-13/S-23 通过既有投射与验证逻辑执行，模型依赖保持独立，当前仅执行离线 fixture。旧入口默认继续要求 @7/@8。

`archetype-classifier-v2.ts` 增加 ArchetypeClassification@3 / ArchetypePolicy@3，保留旧分类器以回放。Storm 候选要求收益证据和连续施放支撑；重复组件路线只参与一次构筑投票。

## Phase 2 引擎发现轨道 · 2026-12-22

- 新增 [src/modules/deck-analysis/02-advanced-analysis/engine-discovery/engine-discovery-v1.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/engine-discovery/engine-discovery-v1.ts)：实现 `S-25@1.0.0`（`S25EngineDiscoveryRequest@1`、`DiscoveredEnginePackage@1`、`S25BindingRecord@1`、`S25EngineDiscoveryResult@1`），严格不读取 `cardScores`、支持 0–6 包 / 2–8 成员与零发现、执行牌面原文子串与无评分/无 Bracket 确定性校验。
- [workflow-v2.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/workflow-v2.ts) 新增 `AdvancedAnalysisHandoff@6`、`ADVANCED_WORKFLOW_V4@4.0.0`（`BasicAnalysisHandoff@7`）与 `ADVANCED_WORKFLOW_V5@5.0.0`（`BasicAnalysisHandoff@9`），DAG 拓扑为 `M2-INPUT@2.3.0 -> [S-24 || ([S-21 || D-13->S-23] -> S-25@1.0.0)] -> M2-HANDOFF@2.3.0`；旧工作流 `V2`/`V3` 与 `@4`/`@5` 交接保持原身份不改写。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [src/modules/deck-analysis/02-advanced-analysis/__tests__/m2-optimization.test.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/__tests__/m2-optimization.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/__tests__/v2-upgrades.test.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/__tests__/v2-upgrades.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/archetype-classifier-v2.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/archetype-classifier-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/engine-discovery/engine-discovery-v1.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/engine-discovery/engine-discovery-v1.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/index.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/workflow-v2.ts](../../../../src/modules/deck-analysis/02-advanced-analysis/workflow-v2.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
