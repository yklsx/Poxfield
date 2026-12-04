# 综合复核与评估实现归属清单

[返回项目说明](../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于生产认证或所有者最终验收；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [scripts/run-module3-v2-review.ts](../../../../scripts/run-module3-v2-review.ts) | 命令/脚本 | 模块内目录（V2 复核与验证 CLI） |
| [src/modules/deck-analysis/03-review-and-evaluation/contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/contracts.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/policies.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/policies.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/review-audit.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/review-audit.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/final-ledger-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/final-ledger-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/joint-feasibility.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/joint-feasibility.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/feature-aggregate-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feature-aggregate-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/structural-interval-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/structural-interval-v2.ts) | 实现 | 模块内目录（`StructuralPerformanceEnvelope@1` 非对称表现区间与差值感知归因） |
| [src/modules/deck-analysis/03-review-and-evaluation/power-estimate-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/power-estimate-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/bracket-policy-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/bracket-policy-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/evidence-confidence-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evidence-confidence-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/handoff.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/handoff.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/index.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/index.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts) | 测试 | 模块内测试（`R-41@2.4.0` 非对称结构区间与隐私边界） |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts) | 测试 | 模块内测试 |
| [src/lib/__tests__/phase5-policy.test.ts](../../../../src/lib/__tests__/phase5-policy.test.ts) | 测试 | 共享原位实现 |
| [src/lib/analysis-feasibility/finite-access-policy.test.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-feasibility/finite-access-policy.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-feasibility/finite-decision.test.ts](../../../../src/lib/analysis-feasibility/finite-decision.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-feasibility/finite-decision.ts](../../../../src/lib/analysis-feasibility/finite-decision.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/__fixtures__/candidate-plan-fixture.ts](../../../../src/lib/analysis-v2/__fixtures__/candidate-plan-fixture.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/analysis-candidate-pool.test.ts](../../../../src/lib/analysis-v2/analysis-candidate-pool.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/analysis-candidate-pool.ts](../../../../src/lib/analysis-v2/analysis-candidate-pool.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/candidate-plan.test.ts](../../../../src/lib/analysis-v2/candidate-plan.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/candidate-plan.ts](../../../../src/lib/analysis-v2/candidate-plan.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/complete-ledger-node.test.ts](../../../../src/lib/analysis-v2/complete-ledger-node.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/complete-ledger-node.ts](../../../../src/lib/analysis-v2/complete-ledger-node.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/final-ledger.test.ts](../../../../src/lib/analysis-v2/final-ledger.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/final-ledger.ts](../../../../src/lib/analysis-v2/final-ledger.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit-catalog.test.ts](../../../../src/lib/analysis-v2/online-audit-catalog.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit-catalog.ts](../../../../src/lib/analysis-v2/online-audit-catalog.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit-static.test.ts](../../../../src/lib/analysis-v2/online-audit-static.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit.test.ts](../../../../src/lib/analysis-v2/online-audit.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit.ts](../../../../src/lib/analysis-v2/online-audit.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/phase5-policy.ts](../../../../src/lib/workflow/phase5-policy.ts) | 实现 | 保留原路径及源码身份 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts) | 测试 | 模块三优化回归（`R-41@2.3.0` 刻度、`R-42@2.2.0` 实战 Bracket、`D-14` 清理与终结器泛化） |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts) | 测试 | Hard-10 试点盲评 7 处通用 Bug 修复与正反例回归 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。
