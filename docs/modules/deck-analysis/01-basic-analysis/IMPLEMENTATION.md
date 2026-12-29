# 基础信息分析实现归属清单

[模块总览](README.md) · [项目说明](../../../../README.md) · [全量归属表](../../../../config/implementation-map.json)

本清单由 `config/implementation-map.json` 通过 `npm run structure:sync-docs` 自动同步，仅列出当前有效实现、命令与测试文件。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [src/lib/__tests__/d10-card-facts-upgrade.test.ts](../../../../src/lib/__tests__/d10-card-facts-upgrade.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/d11-official-oracle-tags.test.ts](../../../../src/lib/__tests__/d11-official-oracle-tags.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/d11-rule-classification-integrity.test.ts](../../../../src/lib/__tests__/d11-rule-classification-integrity.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/d11-rule-classification.test.ts](../../../../src/lib/__tests__/d11-rule-classification.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/d12-mana-layout.test.ts](../../../../src/lib/__tests__/d12-mana-layout.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/i01-deck-ingest.test.ts](../../../../src/lib/__tests__/i01-deck-ingest.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/i02-i04-node-hardening.test.ts](../../../../src/lib/__tests__/i02-i04-node-hardening.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/mana-analysis.test.ts](../../../../src/lib/__tests__/mana-analysis.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/mana-fixtures.test.ts](../../../../src/lib/__tests__/mana-fixtures.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/tier0/mana.ts](../../../../src/lib/tier0/mana.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/d10-card-facts.ts](../../../../src/lib/workflow/nodes/d10-card-facts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/d11-rule-classification.ts](../../../../src/lib/workflow/nodes/d11-rule-classification.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/d12-mana-analysis.ts](../../../../src/lib/workflow/nodes/d12-mana-analysis.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i01-deck-ingest.ts](../../../../src/lib/workflow/nodes/i01-deck-ingest.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i02-card-resolve.ts](../../../../src/lib/workflow/nodes/i02-card-resolve.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i03-deck-validate.ts](../../../../src/lib/workflow/nodes/i03-deck-validate.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i04-snapshot-build.ts](../../../../src/lib/workflow/nodes/i04-snapshot-build.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/analysis-deck-key.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/analysis-deck-key.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/basic-entry.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/basic-entry.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/forge-stage-extraction.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/forge-stage-extraction.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/role-taxonomy-v3.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/role-taxonomy-v3.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/analysis-deck-key.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-deck-key.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/basic-handoff-contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/basic-handoff-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/forge-stage-extraction.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/forge-stage-extraction.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/role-classification.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/role-classification.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/stage-extraction.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/stage-extraction.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx](../../../../src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/construction-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/construction-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/foundation-nodes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/foundation-nodes.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/index.ts](../../../../src/modules/deck-analysis/01-basic-analysis/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/mana-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/mana/card-mana-classifiers.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana/card-mana-classifiers.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/mana/mana-contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana/mana-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/role-taxonomy-v3.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/role-taxonomy-v3.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-policy.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-policy.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/static/static-characteristics.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static/static-characteristics.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/workflow-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/workflow-v2.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
