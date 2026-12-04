# 基础信息分析实现归属清单

[返回项目说明](../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [analysis-content-identity.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-content-identity.ts) | AnalysisContentIdentity@1，按主牌和指挥区分别汇总 Oracle 数量并计算内容哈希。运行及证据仍绑定 I-04 快照和版本 | 模块实现 |
| [analysis-content-identity.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-content-identity.test.ts) | 固定哈希、改名与重导入、分区角色和旧快照哈希回归 | 模块测试 |
| [static-characteristics.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static-characteristics.ts) | 已审自身 CDA 的静态类别投影与逐牌证据 | 模块实现 |
| [static-characteristics-policy.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static-characteristics-policy.ts) | 固定规则来源与非基本地副类别政策 | 模块实现 |
| [contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/contracts.ts) | 选择、构筑、法术力、能力与交接契约 | 模块实现 |
| [capability-features.ts](../../../../src/modules/deck-analysis/01-basic-analysis/capability-features.ts) | 能力投影绑定、四类角色、逐面费用与产源 | 模块实现 |
| [capability-features.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/capability-features.test.ts) | 新工作流版本、派生反例和两副冻结案例对照 | 模块测试 |
| [foundation-nodes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/foundation-nodes.ts) | I-03、I-04、D-12 新版本及 B-01 能力绑定 | 模块实现 |
| [basic-entry.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic-entry.test.ts) | 固定案例节点及失败回归 | 模块测试 |
| [src/lib/__tests__/d10-card-facts-upgrade.test.ts](../../../../src/lib/__tests__/d10-card-facts-upgrade.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/d11-official-oracle-tags.test.ts](../../../../src/lib/__tests__/d11-official-oracle-tags.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/d11-rule-classification-integrity.test.ts](../../../../src/lib/__tests__/d11-rule-classification-integrity.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/d11-rule-classification.test.ts](../../../../src/lib/__tests__/d11-rule-classification.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/d12-mana-layout.test.ts](../../../../src/lib/__tests__/d12-mana-layout.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/i01-deck-ingest.test.ts](../../../../src/lib/__tests__/i01-deck-ingest.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/i02-i04-node-hardening.test.ts](../../../../src/lib/__tests__/i02-i04-node-hardening.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/mana-analysis.test.ts](../../../../src/lib/__tests__/mana-analysis.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/mana-fixtures.test.ts](../../../../src/lib/__tests__/mana-fixtures.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/tier0/mana.ts](../../../../src/lib/tier0/mana.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/d10-card-facts.ts](../../../../src/lib/workflow/nodes/d10-card-facts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/d11-rule-classification.ts](../../../../src/lib/workflow/nodes/d11-rule-classification.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/d12-mana-analysis.ts](../../../../src/lib/workflow/nodes/d12-mana-analysis.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i01-deck-ingest.ts](../../../../src/lib/workflow/nodes/i01-deck-ingest.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i02-card-resolve.ts](../../../../src/lib/workflow/nodes/i02-card-resolve.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i03-deck-validate.ts](../../../../src/lib/workflow/nodes/i03-deck-validate.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i04-snapshot-build.ts](../../../../src/lib/workflow/nodes/i04-snapshot-build.ts) | 实现 | 保留原路径及源码身份 |
| [src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx](../../../../src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx) | 实现 | 已按模块迁移 |
| [construction-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/construction-v2.ts) | 实现 | I-03@1.5.0 官方合法性证据、正面指挥官资格、全搭档规则、限张特例与行侣区隔离校验 |
| [static-characteristics-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static-characteristics-v2.ts) | 实现 | StaticCardCharacteristics@2 区分固有 CDA 与战场持续地类别授予 |
| [mana-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana-v2.ts) | 实现 | D-12@2.1.0 MDFC 互斥与背面速度、加权横进地与概率竖进替代、找地并集调色/零目标排除、无产费地排除、离散 producer-aware、早期抓牌与自身替代费用 |
| [basic-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic-v2.ts) | 实现 | B-01@2.1.0 / B-02@2.1.0 角色子分类（导师/回收/抓滤/互动）、可重复与一次性拆分、构筑门禁、跨阶段对齐与 BasicAnalysisHandoff@7 |
| [workflow-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/workflow-v2.ts) | 实现 | 模块一 V2 声明式工作流 `basic-analysis-development@2.0.0`（`BASIC_WORKFLOW_V2`：`I-03@1.5.0 → D-10@1.3.0 → B-01@2.1.0 → D-12@2.1.0 → B-02@2.1.0`）与节点注册表 |
| [role-taxonomy-v3.ts](../../../../src/modules/deck-analysis/01-basic-analysis/role-taxonomy-v3.ts) | 实现 | 56 细角色 × 大类映射分类体系（对齐 CommanderSalt 角色口径并支持多类别统计） |
| [role-taxonomy-v3.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/role-taxonomy-v3.test.ts) | 测试 | 56 细角色分类与边界卡回归测试 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。
