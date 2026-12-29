# 综合复核与评估实现归属清单

[模块总览](README.md) · [项目说明](../../../../README.md) · [全量归属表](../../../../config/implementation-map.json)

本清单由 `config/implementation-map.json` 通过 `npm run structure:sync-docs` 自动同步，仅列出当前有效实现、命令与测试文件。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [src/lib/__tests__/phase5-policy.test.ts](../../../../src/lib/__tests__/phase5-policy.test.ts) | `test` | `shared-original` |
| [src/lib/analysis-feasibility/finite-access-policy.test.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-feasibility/finite-access-policy.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-feasibility/finite-decision.test.ts](../../../../src/lib/analysis-feasibility/finite-decision.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-feasibility/finite-decision.ts](../../../../src/lib/analysis-feasibility/finite-decision.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/phase5-policy.ts](../../../../src/lib/workflow/phase5-policy.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/phase2-engine-discovery.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/phase2-engine-discovery.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/plan-window-state.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/plan-window-state.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-power.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-power.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/archetype-finalization.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/archetype-finalization.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-audit.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-audit.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-evaluation.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-evaluation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/final-ledger-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/final-ledger-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/review-audit.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/review-audit.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/contribution-attribution.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/contribution-attribution.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/non-combo-closers.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/non-combo-closers.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/bracket-policy-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/bracket-policy-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/evidence-confidence-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/evidence-confidence-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/feature-aggregate-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/feature-aggregate-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-interval-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-interval-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/combo-clock.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/combo-clock.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/index.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/mana-horizon.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/mana-horizon.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-estimate.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-estimate.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-policy.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-policy.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/role-signal-cleanup.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/role-signal-cleanup.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint-feasibility.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint-feasibility.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/combo-requirements.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/combo-requirements.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/route-diagnostics.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/route-diagnostics.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/slot-probability.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/slot-probability.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/win-line-reachability.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/win-line-reachability.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness-value-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness-value-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/handoff.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/handoff.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/index.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/plan-window-state.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/plan-window-state.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/slot-acquisition.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/slot-acquisition.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/policies.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/policies.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-alignment.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-alignment.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-declarations.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-declarations.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-core.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-core.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-phase2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-phase2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-runners.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-runners.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
