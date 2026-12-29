# 报告与分析包实现归属清单

[模块总览](README.md) · [项目说明](../../../../README.md) · [全量归属表](../../../../config/implementation-map.json)

本清单由 `config/implementation-map.json` 通过 `npm run structure:sync-docs` 自动同步，仅列出当前有效实现、命令与测试文件。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/bench-hard10-m1-m4.ts](../../../../scripts/bench-hard10-m1-m4.ts) | `command` | `module-owned` |
| [scripts/run-phase2-full-chain.ts](../../../../scripts/run-phase2-full-chain.ts) | `command` | `module-owned` |
| [src/app/api/decks/analyze/[runId]/route.ts](../../../../src/app/api/decks/analyze/[runId]/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/decks/analyze/lookup/route.ts](../../../../src/app/api/decks/analyze/lookup/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/decks/analyze/route.ts](../../../../src/app/api/decks/analyze/route.ts) | `next-entry` | `framework-convention` |
| [src/modules/deck-analysis/04-report/__tests__/analysis-report-view.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/analysis-report-view.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/assistant-pack-and-diff-v2.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/assistant-pack-and-diff-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/m4-optimization.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/m4-optimization.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/report-compose-v2.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/report-compose-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/workflow-v2-and-privacy.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/workflow-v2-and-privacy.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/assistant-pack-v2.ts](../../../../src/modules/deck-analysis/04-report/assistant-pack-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx](../../../../src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/components/VersionDiffView.tsx](../../../../src/modules/deck-analysis/04-report/components/VersionDiffView.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-labels.ts](../../../../src/modules/deck-analysis/04-report/compose/report-labels.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-mana-and-roles.ts](../../../../src/modules/deck-analysis/04-report/compose/report-mana-and-roles.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-markdown.ts](../../../../src/modules/deck-analysis/04-report/compose/report-markdown.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-sections.ts](../../../../src/modules/deck-analysis/04-report/compose/report-sections.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/contracts.ts](../../../../src/modules/deck-analysis/04-report/contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/index.ts](../../../../src/modules/deck-analysis/04-report/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/policies.ts](../../../../src/modules/deck-analysis/04-report/policies.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/report-compose-v2.ts](../../../../src/modules/deck-analysis/04-report/report-compose-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/report-enrichers-v2.ts](../../../../src/modules/deck-analysis/04-report/report-enrichers-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/version-diff-v2.ts](../../../../src/modules/deck-analysis/04-report/version-diff-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/workbench-analysis-runner.ts](../../../../src/modules/deck-analysis/04-report/workbench-analysis-runner.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/workbench-analysis-store.ts](../../../../src/modules/deck-analysis/04-report/workbench-analysis-store.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/workflow-v2.ts](../../../../src/modules/deck-analysis/04-report/workflow-v2.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
