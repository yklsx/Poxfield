# 初步计划实现归属清单

[返回项目说明](../../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

固定案例的新独立计划契约沿用四阶段、依赖和证据绑定的设计。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [fixed-plan.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/initial-plan/fixed-plan.ts) | 共享输入投影、A 路响应与证据定位 | 模块实现 |
| [plan-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2.ts) | S-24@4.1.0 完整曲线/产源摘要投影、去偏通用提示、词边界与双面卡引证校验及路径窗口/唯一性校验 | 模块实现 |
| [src/lib/analysis-v2/__fixtures__/deck-context-fixture.ts](../../../../../src/lib/analysis-v2/__fixtures__/deck-context-fixture.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/deck-context-adapter.ts](../../../../../src/lib/analysis-v2/deck-context-adapter.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/deck-context.test.ts](../../../../../src/lib/analysis-v2/deck-context.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/deck-context.ts](../../../../../src/lib/analysis-v2/deck-context.ts) | 实现 | 保留原路径及源码身份 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [src/lib/analysis-v2/__fixtures__/deck-context-fixture.ts](../../../../../src/lib/analysis-v2/__fixtures__/deck-context-fixture.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/deck-context-adapter.ts](../../../../../src/lib/analysis-v2/deck-context-adapter.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/deck-context.test.ts](../../../../../src/lib/analysis-v2/deck-context.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/deck-context.ts](../../../../../src/lib/analysis-v2/deck-context.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/deck-analysis/02-advanced-analysis/initial-plan/fixed-plan.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/initial-plan/fixed-plan.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2.ts](../../../../../src/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
