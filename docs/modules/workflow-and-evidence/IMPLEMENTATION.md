# 工作流与证据实现归属清单

[模块总览](README.md) · [项目说明](../../../README.md) · [全量归属表](../../../config/implementation-map.json)

本清单由 `config/implementation-map.json` 通过 `npm run structure:sync-docs` 自动同步，仅列出当前有效实现、命令与测试文件。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/check-model-provider.ts](../../../scripts/check-model-provider.ts) | `command` | `provenance-sensitive-original` |
| [scripts/db-query.ts](../../../scripts/db-query.ts) | `command` | `provenance-sensitive-original` |
| [scripts/fetch-deck-corpus.ts](../../../scripts/fetch-deck-corpus.ts) | `command` | `provenance-sensitive-original` |
| [scripts/pox-npm.ps1](../../../scripts/pox-npm.ps1) | `command` | `provenance-sensitive-original` |
| [scripts/test-deck-corpus.ts](../../../scripts/test-deck-corpus.ts) | `command` | `provenance-sensitive-original` |
| [scripts/test-moxfield-playwright.ts](../../../scripts/test-moxfield-playwright.ts) | `command` | `provenance-sensitive-original` |
| [scripts/verify-architecture.mjs](../../../scripts/verify-architecture.mjs) | `command` | `module-owned` |
| [scripts/verify-project-structure.mjs](../../../scripts/verify-project-structure.mjs) | `command` | `shared-original` |
| [src/app/favicon.ico](../../../src/app/favicon.ico) | `next-entry` | `framework-convention` |
| [src/app/globals.css](../../../src/app/globals.css) | `next-entry` | `framework-convention` |
| [src/app/layout.tsx](../../../src/app/layout.tsx) | `next-entry` | `framework-convention` |
| [src/lib/__tests__/fixtures/moxfield-nine-fingers.txt](../../../src/lib/__tests__/fixtures/moxfield-nine-fingers.txt) | `validation-data` | `shared-original` |
| [src/lib/__tests__/fixtures/moxfield-plain-frodo-sam.txt](../../../src/lib/__tests__/fixtures/moxfield-plain-frodo-sam.txt) | `validation-data` | `shared-original` |
| [src/lib/__tests__/fixtures/moxfield-sample.txt](../../../src/lib/__tests__/fixtures/moxfield-sample.txt) | `validation-data` | `shared-original` |
| [src/lib/__tests__/fixtures/mtgch-kraum-tymna.txt](../../../src/lib/__tests__/fixtures/mtgch-kraum-tymna.txt) | `validation-data` | `shared-original` |
| [src/lib/__tests__/fixtures/mtgso-sefris.txt](../../../src/lib/__tests__/fixtures/mtgso-sefris.txt) | `validation-data` | `shared-original` |
| [src/lib/__tests__/fixtures/plain-text-sample.txt](../../../src/lib/__tests__/fixtures/plain-text-sample.txt) | `validation-data` | `shared-original` |
| [src/lib/__tests__/model-provider-config.test.ts](../../../src/lib/__tests__/model-provider-config.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/model-provider-contracts.test.ts](../../../src/lib/__tests__/model-provider-contracts.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/mtgjson-deck-corpus.test.ts](../../../src/lib/__tests__/mtgjson-deck-corpus.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/openai-compatible-model-provider.test.ts](../../../src/lib/__tests__/openai-compatible-model-provider.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/owner-export-integration.test.ts](../../../src/lib/__tests__/owner-export-integration.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/phase3-gate1-artifact.test.ts](../../../src/lib/__tests__/phase3-gate1-artifact.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/phase4-frozen-vertical.test.ts](../../../src/lib/__tests__/phase4-frozen-vertical.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/plist-resolution.test.ts](../../../src/lib/__tests__/plist-resolution.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/private-deck-corpus.test.ts](../../../src/lib/__tests__/private-deck-corpus.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/repository-scope.test.ts](../../../src/lib/__tests__/repository-scope.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/role-taxonomy.test.ts](../../../src/lib/__tests__/role-taxonomy.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-contracts.test.ts](../../../src/lib/__tests__/workflow-contracts.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-deterministic-nodes.test.ts](../../../src/lib/__tests__/workflow-deterministic-nodes.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/workflow-engine.test.ts](../../../src/lib/__tests__/workflow-engine.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-output-validation.test.ts](../../../src/lib/__tests__/workflow-output-validation.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-v1.test.ts](../../../src/lib/__tests__/workflow-v1.test.ts) | `test` | `shared-original` |
| [src/lib/analysis-v2/ability-contracts.test.ts](../../../src/lib/analysis-v2/ability-contracts.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/ability-contracts.ts](../../../src/lib/analysis-v2/ability-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/ability-methods.ts](../../../src/lib/analysis-v2/ability-methods.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/rule-evidence.test.ts](../../../src/lib/analysis-v2/rule-evidence.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/rule-evidence.ts](../../../src/lib/analysis-v2/rule-evidence.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/deck-corpus-runner.ts](../../../src/lib/deck-corpus-runner.ts) | `implementation` | `shared-original` |
| [src/lib/deck-corpus.ts](../../../src/lib/deck-corpus.ts) | `implementation` | `shared-original` |
| [src/lib/game-changers.ts](../../../src/lib/game-changers.ts) | `implementation` | `shared-original` |
| [src/lib/mana-symbol-catalog.json](../../../src/lib/mana-symbol-catalog.json) | `validation-data` | `provenance-sensitive-original` |
| [src/lib/mtgjson-deck-corpus.ts](../../../src/lib/mtgjson-deck-corpus.ts) | `implementation` | `shared-original` |
| [src/lib/private-deck-corpus.ts](../../../src/lib/private-deck-corpus.ts) | `implementation` | `shared-original` |
| [src/lib/workflow/content-hash.ts](../../../src/lib/workflow/content-hash.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/contracts.ts](../../../src/lib/workflow/contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/engine.ts](../../../src/lib/workflow/engine.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/feedback-recorder.ts](../../../src/lib/workflow/feedback-recorder.ts) | `implementation` | `shared-original` |
| [src/lib/workflow/model-provider-config.ts](../../../src/lib/workflow/model-provider-config.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/model-provider-contracts.ts](../../../src/lib/workflow/model-provider-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/openai-compatible-model-provider.ts](../../../src/lib/workflow/openai-compatible-model-provider.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/phase4-contracts.ts](../../../src/lib/workflow/phase4-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/phase6-contracts.ts](../../../src/lib/workflow/phase6-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/role-taxonomy.ts](../../../src/lib/workflow/role-taxonomy.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-cache.ts](../../../src/lib/workflow/semantic-cache.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-contracts.ts](../../../src/lib/workflow/semantic-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-invocation-records.ts](../../../src/lib/workflow/semantic-invocation-records.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-invocation-runtime.ts](../../../src/lib/workflow/semantic-invocation-runtime.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/workflow-v1.ts](../../../src/lib/workflow/workflow-v1.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/workflow-and-evidence/__tests__/cache-content-identity.test.ts](../../../src/modules/workflow-and-evidence/__tests__/cache-content-identity.test.ts) | `test` | `module-owned` |
| [tests/deck-corpus/decks/official-precons/deep-clue-sea-mkc.txt](../../../tests/deck-corpus/decks/official-precons/deep-clue-sea-mkc.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/eldrazi-unbound-cmm.txt](../../../tests/deck-corpus/decks/official-precons/eldrazi-unbound-cmm.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/enduring-enchantments-cmm.txt](../../../tests/deck-corpus/decks/official-precons/enduring-enchantments-cmm.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/hail-caesar-pip.txt](../../../tests/deck-corpus/decks/official-precons/hail-caesar-pip.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/mutant-menace-pip.txt](../../../tests/deck-corpus/decks/official-precons/mutant-menace-pip.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/planeswalker-party-cmm.txt](../../../tests/deck-corpus/decks/official-precons/planeswalker-party-cmm.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/quick-draw-otc.txt](../../../tests/deck-corpus/decks/official-precons/quick-draw-otc.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/revenant-recon-mkc.txt](../../../tests/deck-corpus/decks/official-precons/revenant-recon-mkc.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/sliver-swarm-cmm.txt](../../../tests/deck-corpus/decks/official-precons/sliver-swarm-cmm.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/decks/official-precons/veloci-ramp-tor-lcc.txt](../../../tests/deck-corpus/decks/official-precons/veloci-ramp-tor-lcc.txt) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/latest-report.json](../../../tests/deck-corpus/latest-report.json) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/manifest.json](../../../tests/deck-corpus/manifest.json) | `validation-data` | `provenance-sensitive-original` |
| [tests/deck-corpus/README.md](../../../tests/deck-corpus/README.md) | `documentation` | `shared-original` |
<!-- END:AUTO-INVENTORY -->
