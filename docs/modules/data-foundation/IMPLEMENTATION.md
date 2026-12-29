# 数据基础实现归属清单

[模块总览](README.md) · [项目说明](../../../README.md) · [全量归属表](../../../config/implementation-map.json)

本清单由 `config/implementation-map.json` 通过 `npm run structure:sync-docs` 自动同步，仅列出当前有效实现、命令与测试文件。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/activate-card-data.ts](../../../scripts/activate-card-data.ts) | `command` | `provenance-sensitive-original` |
| [scripts/build-forge-semantic-catalog.ts](../../../scripts/build-forge-semantic-catalog.ts) | `command` | `module-owned` |
| [scripts/fetch-scryfall-resources.ts](../../../scripts/fetch-scryfall-resources.ts) | `command` | `provenance-sensitive-original` |
| [scripts/fetch-scryfall.ts](../../../scripts/fetch-scryfall.ts) | `command` | `provenance-sensitive-original` |
| [scripts/sync-mana-symbols.ts](../../../scripts/sync-mana-symbols.ts) | `command` | `provenance-sensitive-original` |
| [src/app/api/cards/details/route.ts](../../../src/app/api/cards/details/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/cards/printings/route.ts](../../../src/app/api/cards/printings/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/cards/search/route.ts](../../../src/app/api/cards/search/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/cards/version/route.ts](../../../src/app/api/cards/version/route.ts) | `next-entry` | `framework-convention` |
| [src/app/cards/page.tsx](../../../src/app/cards/page.tsx) | `next-entry` | `framework-convention` |
| [src/lib/__tests__/cards.test.ts](../../../src/lib/__tests__/cards.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/printing-face-render.test.ts](../../../src/lib/__tests__/printing-face-render.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/scryfall-card-data.test.ts](../../../src/lib/__tests__/scryfall-card-data.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/scryfall-oracle-tags-integrity.test.ts](../../../src/lib/__tests__/scryfall-oracle-tags-integrity.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/scryfall-oracle-tags.test.ts](../../../src/lib/__tests__/scryfall-oracle-tags.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/scryfall-resources.test.ts](../../../src/lib/__tests__/scryfall-resources.test.ts) | `test` | `shared-original` |
| [src/lib/card-dataset-location.ts](../../../src/lib/card-dataset-location.ts) | `implementation` | `compatibility-export` |
| [src/lib/cards.ts](../../../src/lib/cards.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/scryfall-card-data.ts](../../../src/lib/scryfall-card-data.ts) | `implementation` | `compatibility-export` |
| [src/lib/scryfall-oracle-tags.ts](../../../src/lib/scryfall-oracle-tags.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/scryfall-resources.ts](../../../src/lib/scryfall-resources.ts) | `implementation` | `compatibility-export` |
| [src/modules/data-foundation/__tests__/card-browser-routes.test.ts](../../../src/modules/data-foundation/__tests__/card-browser-routes.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-dataset-location.test.ts](../../../src/modules/data-foundation/__tests__/card-dataset-location.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-detail-route.test.ts](../../../src/modules/data-foundation/__tests__/card-detail-route.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-details-render.test.ts](../../../src/modules/data-foundation/__tests__/card-details-render.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-query.test.ts](../../../src/modules/data-foundation/__tests__/card-query.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-resolution-cache.test.ts](../../../src/modules/data-foundation/__tests__/card-resolution-cache.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/cards-lifecycle.test.ts](../../../src/modules/data-foundation/__tests__/cards-lifecycle.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/editor-default-printing.test.ts](../../../src/modules/data-foundation/__tests__/editor-default-printing.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/v2-upgrades.test.ts](../../../src/modules/data-foundation/__tests__/v2-upgrades.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/capability-contracts.ts](../../../src/modules/data-foundation/capability-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/card-contracts.ts](../../../src/modules/data-foundation/card-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/card-dataset-location.ts](../../../src/modules/data-foundation/card-dataset-location.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/card-details.ts](../../../src/modules/data-foundation/card-details.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/card-faces.ts](../../../src/modules/data-foundation/card-faces.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/card-facts-v2.ts](../../../src/modules/data-foundation/card-facts-v2.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/card-query.ts](../../../src/modules/data-foundation/card-query.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/card-search.ts](../../../src/modules/data-foundation/card-search.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/components/CardSearch.tsx](../../../src/modules/data-foundation/components/CardSearch.tsx) | `implementation` | `module-owned` |
| [src/modules/data-foundation/components/ManaSymbols.tsx](../../../src/modules/data-foundation/components/ManaSymbols.tsx) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/__tests__/cr-107-118-costs.test.ts](../../../src/modules/data-foundation/cr-rules/__tests__/cr-107-118-costs.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/cr-rules/__tests__/cr-205-types.test.ts](../../../src/modules/data-foundation/cr-rules/__tests__/cr-205-types.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/cr-rules/__tests__/cr-602-614-abilities.test.ts](../../../src/modules/data-foundation/cr-rules/__tests__/cr-602-614-abilities.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/cr-rules/__tests__/cr-709-712-715-multiface.test.ts](../../../src/modules/data-foundation/cr-rules/__tests__/cr-709-712-715-multiface.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/cr-rules/__tests__/cr-903-commander.test.ts](../../../src/modules/data-foundation/cr-rules/__tests__/cr-903-commander.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/cr-rules/__tests__/cr-mechanics-registry.test.ts](../../../src/modules/data-foundation/cr-rules/__tests__/cr-mechanics-registry.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/cr-rules/cr-107-118-costs.ts](../../../src/modules/data-foundation/cr-rules/cr-107-118-costs.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/cr-205-types.ts](../../../src/modules/data-foundation/cr-rules/cr-205-types.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/cr-602-614-abilities.ts](../../../src/modules/data-foundation/cr-rules/cr-602-614-abilities.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/cr-709-712-715-multiface.ts](../../../src/modules/data-foundation/cr-rules/cr-709-712-715-multiface.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/cr-903-commander.ts](../../../src/modules/data-foundation/cr-rules/cr-903-commander.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/cr-mechanics-registry.ts](../../../src/modules/data-foundation/cr-rules/cr-mechanics-registry.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/cr-text-utils.ts](../../../src/modules/data-foundation/cr-rules/cr-text-utils.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/index.ts](../../../src/modules/data-foundation/cr-rules/index.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/cr-rules/profile.ts](../../../src/modules/data-foundation/cr-rules/profile.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/__tests__/forge-compiler.test.ts](../../../src/modules/data-foundation/forge-compiler/__tests__/forge-compiler.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/card-matcher.ts](../../../src/modules/data-foundation/forge-compiler/card-matcher.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/compatibility-adapter.ts](../../../src/modules/data-foundation/forge-compiler/compatibility-adapter.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/contracts.ts](../../../src/modules/data-foundation/forge-compiler/contracts.ts) | `contract` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/count-and-cost-parser.ts](../../../src/modules/data-foundation/forge-compiler/count-and-cost-parser.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/cross-validator.ts](../../../src/modules/data-foundation/forge-compiler/cross-validator.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/forge-catalog-store.ts](../../../src/modules/data-foundation/forge-compiler/forge-catalog-store.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/forge-selector-evaluator.ts](../../../src/modules/data-foundation/forge-compiler/forge-selector-evaluator.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/index.ts](../../../src/modules/data-foundation/forge-compiler/index.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/lexer-and-faces.ts](../../../src/modules/data-foundation/forge-compiler/lexer-and-faces.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/selector-parser.ts](../../../src/modules/data-foundation/forge-compiler/selector-parser.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/svar-resolver.ts](../../../src/modules/data-foundation/forge-compiler/svar-resolver.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/forge-compiler/verb-lowering.ts](../../../src/modules/data-foundation/forge-compiler/verb-lowering.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/index.ts](../../../src/modules/data-foundation/index.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/printing-selection.ts](../../../src/modules/data-foundation/printing-selection.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/scryfall-card-data.ts](../../../src/modules/data-foundation/scryfall-card-data.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/scryfall-resources.ts](../../../src/modules/data-foundation/scryfall-resources.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/semantics/capability-projection-v2.ts](../../../src/modules/data-foundation/semantics/capability-projection-v2.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/semantics/capability-projection.ts](../../../src/modules/data-foundation/semantics/capability-projection.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/semantics/catalog-consumer.ts](../../../src/modules/data-foundation/semantics/catalog-consumer.ts) | `implementation` | `module-owned` |
| [src/modules/data-foundation/semantics/selector-evaluator.ts](../../../src/modules/data-foundation/semantics/selector-evaluator.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
