# 套牌管理实现归属清单

[模块总览](README.md) · [项目说明](../../../README.md) · [全量归属表](../../../config/implementation-map.json)

本清单由 `config/implementation-map.json` 通过 `npm run structure:sync-docs` 自动同步，仅列出当前有效实现、命令与测试文件。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/test-deck-workbench.ts](../../../scripts/test-deck-workbench.ts) | `command` | `provenance-sensitive-original` |
| [scripts/workbench-autosave-scenario.ts](../../../scripts/workbench-autosave-scenario.ts) | `command` | `provenance-sensitive-original` |
| [scripts/workbench-grid-scenario.ts](../../../scripts/workbench-grid-scenario.ts) | `command` | `provenance-sensitive-original` |
| [scripts/workbench-management-scenarios.ts](../../../scripts/workbench-management-scenarios.ts) | `command` | `provenance-sensitive-original` |
| [src/app/api/decks/import-moxfield/route.test.ts](../../../src/app/api/decks/import-moxfield/route.test.ts) | `test` | `framework-convention` |
| [src/app/api/decks/import-moxfield/route.ts](../../../src/app/api/decks/import-moxfield/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/decks/import/route.test.ts](../../../src/app/api/decks/import/route.test.ts) | `test` | `framework-convention` |
| [src/app/api/decks/import/route.ts](../../../src/app/api/decks/import/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/decks/resolve/route.test.ts](../../../src/app/api/decks/resolve/route.test.ts) | `test` | `framework-convention` |
| [src/app/api/decks/resolve/route.ts](../../../src/app/api/decks/resolve/route.ts) | `next-entry` | `framework-convention` |
| [src/app/decks/[id]/page.tsx](../../../src/app/decks/[id]/page.tsx) | `next-entry` | `framework-convention` |
| [src/app/page.tsx](../../../src/app/page.tsx) | `next-entry` | `framework-convention` |
| [src/app/workbench.css](../../../src/app/workbench.css) | `next-entry` | `framework-convention` |
| [src/lib/__tests__/deck.test.ts](../../../src/lib/__tests__/deck.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/deck.ts](../../../src/lib/deck.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/import/deck-export-profiles.ts](../../../src/lib/import/deck-export-profiles.ts) | `implementation` | `compatibility-export` |
| [src/lib/import/deck-input.ts](../../../src/lib/import/deck-input.ts) | `implementation` | `compatibility-export` |
| [src/modules/deck-management/__tests__/deck-autosave.test.ts](../../../src/modules/deck-management/__tests__/deck-autosave.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-card-client.test.ts](../../../src/modules/deck-management/__tests__/deck-card-client.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-card-presentation.test.ts](../../../src/modules/deck-management/__tests__/deck-card-presentation.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-color-statistics.test.ts](../../../src/modules/deck-management/__tests__/deck-color-statistics.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-construction.test.ts](../../../src/modules/deck-management/__tests__/deck-construction.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-corpus-real.test.ts](../../../src/modules/deck-management/__tests__/deck-corpus-real.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-corpus.test.ts](../../../src/modules/deck-management/__tests__/deck-corpus.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-export-profiles.test.ts](../../../src/modules/deck-management/__tests__/deck-export-profiles.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-file.test.ts](../../../src/modules/deck-management/__tests__/deck-file.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-import-printing-integration.test.ts](../../../src/modules/deck-management/__tests__/deck-import-printing-integration.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-input-preview.test.ts](../../../src/modules/deck-management/__tests__/deck-input-preview.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-input.test.ts](../../../src/modules/deck-management/__tests__/deck-input.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-link.test.ts](../../../src/modules/deck-management/__tests__/deck-link.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-operations.test.ts](../../../src/modules/deck-management/__tests__/deck-operations.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-printing-picker.test.ts](../../../src/modules/deck-management/__tests__/deck-printing-picker.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-resolution-route.test.ts](../../../src/modules/deck-management/__tests__/deck-resolution-route.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-resolution.test.ts](../../../src/modules/deck-management/__tests__/deck-resolution.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-resolve-route.test.ts](../../../src/modules/deck-management/__tests__/deck-resolve-route.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-store.test.ts](../../../src/modules/deck-management/__tests__/deck-store.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-url-importer.test.ts](../../../src/modules/deck-management/__tests__/deck-url-importer.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/deck-workbench.test.ts](../../../src/modules/deck-management/__tests__/deck-workbench.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/game-changer-render.test.ts](../../../src/modules/deck-management/__tests__/game-changer-render.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/mana-symbol-ui.test.ts](../../../src/modules/deck-management/__tests__/mana-symbol-ui.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/management-render.test.ts](../../../src/modules/deck-management/__tests__/management-render.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/moxfield-importer.test.ts](../../../src/modules/deck-management/__tests__/moxfield-importer.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/__tests__/navigation-guard.test.ts](../../../src/modules/deck-management/__tests__/navigation-guard.test.ts) | `test` | `module-owned` |
| [src/modules/deck-management/card-resolution-cache.ts](../../../src/modules/deck-management/card-resolution-cache.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/CardDetails.tsx](../../../src/modules/deck-management/components/CardDetails.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/CardFlipButton.tsx](../../../src/modules/deck-management/components/CardFlipButton.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/CardImage.tsx](../../../src/modules/deck-management/components/CardImage.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/CardPreview.tsx](../../../src/modules/deck-management/components/CardPreview.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/DeckCards.tsx](../../../src/modules/deck-management/components/DeckCards.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/DeckImport.tsx](../../../src/modules/deck-management/components/DeckImport.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/DeckImportPreview.tsx](../../../src/modules/deck-management/components/DeckImportPreview.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/DeckSearch.tsx](../../../src/modules/deck-management/components/DeckSearch.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/DeckStatistics.tsx](../../../src/modules/deck-management/components/DeckStatistics.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/DeckStatus.tsx](../../../src/modules/deck-management/components/DeckStatus.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/DeckWorkbench.tsx](../../../src/modules/deck-management/components/DeckWorkbench.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/GameChangerBadge.tsx](../../../src/modules/deck-management/components/GameChangerBadge.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/NavigationGuard.tsx](../../../src/modules/deck-management/components/NavigationGuard.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/PrintingPicker.tsx](../../../src/modules/deck-management/components/PrintingPicker.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/components/VisualGrid.tsx](../../../src/modules/deck-management/components/VisualGrid.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-autosave.ts](../../../src/modules/deck-management/deck-autosave.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-card-contracts.ts](../../../src/modules/deck-management/deck-card-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-cards.ts](../../../src/modules/deck-management/deck-cards.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-color-statistics.ts](../../../src/modules/deck-management/deck-color-statistics.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-construction.ts](../../../src/modules/deck-management/deck-construction.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-printing-picker.ts](../../../src/modules/deck-management/deck-printing-picker.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-store.ts](../../../src/modules/deck-management/deck-store.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-version-store.ts](../../../src/modules/deck-management/deck-version-store.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/deck-workbench.ts](../../../src/modules/deck-management/deck-workbench.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/editor-default-printing.ts](../../../src/modules/deck-management/editor-default-printing.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/deck-export-profiles.ts](../../../src/modules/deck-management/import/deck-export-profiles.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/deck-file.ts](../../../src/modules/deck-management/import/deck-file.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/deck-import-contracts.ts](../../../src/modules/deck-management/import/deck-import-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/deck-input.ts](../../../src/modules/deck-management/import/deck-input.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/deck-link.ts](../../../src/modules/deck-management/import/deck-link.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/deck-url-importer.ts](../../../src/modules/deck-management/import/deck-url-importer.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/deck-xml.ts](../../../src/modules/deck-management/import/deck-xml.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/moxfield-contracts.ts](../../../src/modules/deck-management/import/moxfield-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/moxfield-importer.ts](../../../src/modules/deck-management/import/moxfield-importer.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/import/source-printing.ts](../../../src/modules/deck-management/import/source-printing.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/index.ts](../../../src/modules/deck-management/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-management/navigation-guard.ts](../../../src/modules/deck-management/navigation-guard.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
