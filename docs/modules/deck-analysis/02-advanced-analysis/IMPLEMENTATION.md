
## 角色交接与候选原型开发轨道 · 2026-12-04

`ADVANCED_WORKFLOW_V3@3.0.0` 与 `createAdvancedV2Registry({ roleAware: true, ... })` 显式消费 BasicAnalysisHandoff@9，使用 M2-INPUT/M2-HANDOFF@2.2.0。S-24、S-21、D-13/S-23 通过既有投射与验证逻辑执行，模型依赖保持独立，当前仅执行离线 fixture。旧入口默认继续要求 @7/@8。

`archetype-classifier-v2.ts` 增加 ArchetypeClassification@3 / ArchetypePolicy@3，保留旧分类器以回放。Storm 候选要求收益证据和连续施放支撑；重复组件路线只参与一次构筑投票。
