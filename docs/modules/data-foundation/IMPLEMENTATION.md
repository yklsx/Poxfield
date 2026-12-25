# 数据基础实现归属清单

[返回项目说明](../../../README.md)

此表列出仓库内包含的源码、命令及测试。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [capability-projection.ts](../../../src/modules/data-foundation/semantics/capability-projection.ts) | 逐面行动和已审表达的版本化投影 | 模块实现 |
| [capability-projection.test.ts](../../../src/modules/data-foundation/__tests__/capability-projection.test.ts) | 派生反例和显式启用的两副冻结牌对照 | 模块测试 |
| [verify-capability-projection.ts](../../../scripts/verify-capability-projection.ts) | 冻结来源、隔离严格读取、归档重验与投影凭据 | 模块命令 |

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [scripts/activate-card-data.ts](../../../scripts/activate-card-data.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/fetch-scryfall-resources.ts](../../../scripts/fetch-scryfall-resources.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/fetch-scryfall.ts](../../../scripts/fetch-scryfall.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/sync-mana-symbols.ts](../../../scripts/sync-mana-symbols.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [src/app/api/cards/details/route.ts](../../../src/app/api/cards/details/route.ts) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/app/api/cards/printings/route.ts](../../../src/app/api/cards/printings/route.ts) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/app/api/cards/search/route.ts](../../../src/app/api/cards/search/route.ts) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/app/api/cards/version/route.ts](../../../src/app/api/cards/version/route.ts) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/app/cards/page.tsx](../../../src/app/cards/page.tsx) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/legacy/data-foundation/card-printings.ts](../../../src/legacy/data-foundation/card-printings.ts) | 实现 | 历史兼容代码隔离 |
| [src/lib/__tests__/cards.test.ts](../../../src/lib/__tests__/cards.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/printing-face-render.test.ts](../../../src/lib/__tests__/printing-face-render.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/scryfall-card-data.test.ts](../../../src/lib/__tests__/scryfall-card-data.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/scryfall-oracle-tags-integrity.test.ts](../../../src/lib/__tests__/scryfall-oracle-tags-integrity.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/scryfall-oracle-tags.test.ts](../../../src/lib/__tests__/scryfall-oracle-tags.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/scryfall-resources.test.ts](../../../src/lib/__tests__/scryfall-resources.test.ts) | 测试 | 共享原位实现 |
| [src/lib/analysis-v2/s20-abilities-v2.test.ts](../../../src/lib/analysis-v2/s20-abilities-v2.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities-v2.ts](../../../src/lib/analysis-v2/s20-abilities-v2.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities-v3.test.ts](../../../src/lib/analysis-v2/s20-abilities-v3.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities-v3.ts](../../../src/lib/analysis-v2/s20-abilities-v3.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities-v4.test.ts](../../../src/lib/analysis-v2/s20-abilities-v4.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities-v4.ts](../../../src/lib/analysis-v2/s20-abilities-v4.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities-v5.test.ts](../../../src/lib/analysis-v2/s20-abilities-v5.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities-v5.ts](../../../src/lib/analysis-v2/s20-abilities-v5.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities.test.ts](../../../src/lib/analysis-v2/s20-abilities.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/s20-abilities.ts](../../../src/lib/analysis-v2/s20-abilities.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/card-dataset-location.ts](../../../src/lib/card-dataset-location.ts) | 实现 | 兼容旧路径的薄导出 |
| [src/lib/cards.ts](../../../src/lib/cards.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/scryfall-card-data.ts](../../../src/lib/scryfall-card-data.ts) | 实现 | 兼容旧路径的薄导出 |
| [src/lib/scryfall-oracle-tags.ts](../../../src/lib/scryfall-oracle-tags.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/scryfall-resources.ts](../../../src/lib/scryfall-resources.ts) | 实现 | 兼容旧路径的薄导出 |
| [src/modules/data-foundation/__tests__/card-browser-routes.test.ts](../../../src/modules/data-foundation/__tests__/card-browser-routes.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/card-dataset-location.test.ts](../../../src/modules/data-foundation/__tests__/card-dataset-location.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/card-detail-route.test.ts](../../../src/modules/data-foundation/__tests__/card-detail-route.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/card-details-render.test.ts](../../../src/modules/data-foundation/__tests__/card-details-render.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/card-printings.test.ts](../../../src/modules/data-foundation/__tests__/card-printings.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/card-query.test.ts](../../../src/modules/data-foundation/__tests__/card-query.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/card-resolution-cache.test.ts](../../../src/modules/data-foundation/__tests__/card-resolution-cache.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/cards-lifecycle.test.ts](../../../src/modules/data-foundation/__tests__/cards-lifecycle.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/__tests__/editor-default-printing.test.ts](../../../src/modules/data-foundation/__tests__/editor-default-printing.test.ts) | 测试 | 已按模块迁移 |
| [src/modules/data-foundation/card-dataset-location.ts](../../../src/modules/data-foundation/card-dataset-location.ts) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/card-details.ts](../../../src/modules/data-foundation/card-details.ts) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/card-faces.ts](../../../src/modules/data-foundation/card-faces.ts) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/card-query.ts](../../../src/modules/data-foundation/card-query.ts) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/card-search.ts](../../../src/modules/data-foundation/card-search.ts) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/components/CardSearch.tsx](../../../src/modules/data-foundation/components/CardSearch.tsx) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/components/ManaSymbols.tsx](../../../src/modules/data-foundation/components/ManaSymbols.tsx) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/printing-selection.ts](../../../src/modules/data-foundation/printing-selection.ts) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/scryfall-card-data.ts](../../../src/modules/data-foundation/scryfall-card-data.ts) | 实现 | 已按模块迁移 |
| [src/modules/data-foundation/scryfall-resources.ts](../../../src/modules/data-foundation/scryfall-resources.ts) | 实现 | 已按模块迁移 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

| [src/modules/data-foundation/card-facts-v2.ts](../../../src/modules/data-foundation/card-facts-v2.ts) | 实现 | D-10@1.3.0 嵌套提示/引号屏蔽、忠诚/Saga/Ward/模态继承与多词副类别行分类 |
| [src/modules/data-foundation/semantics/selector-evaluator.ts](../../../src/modules/data-foundation/semantics/selector-evaluator.ts) | 实现 | 共享选择器求值器（支持 numeric/is-not/color/MDFC/Adventure 分区牌面） |
| [src/modules/data-foundation/semantics/capability-projection-v2.ts](../../../src/modules/data-foundation/semantics/capability-projection-v2.ts) | 实现 | PreparedCapabilityProjection@2 通用 AST 投影与 split/adventure/meld/flip 布局 |
| [src/modules/data-foundation/__tests__/v2-upgrades.test.ts](../../../src/modules/data-foundation/__tests__/v2-upgrades.test.ts) | 测试 | 数据基础 V2 升级回归 |
| [src/modules/data-foundation/semantics/semantic-catalog.ts](../../../src/modules/data-foundation/semantics/semantic-catalog.ts) | 实现 | `SemanticCatalog@1` 共享开发语义库索引、倒排标签检索、内容寻址复用/停用政策与冻结选择清单 |
| [src/modules/data-foundation/semantics/catalog-consumer.ts](../../../src/modules/data-foundation/semantics/catalog-consumer.ts) | 实现 | 只读多包共享语义库消费适配器（按选版清单逐包复验哈希并投影） |
| [src/modules/data-foundation/__tests__/catalog-consumer.test.ts](../../../src/modules/data-foundation/__tests__/catalog-consumer.test.ts) | 测试 | 多包共享库只读消费、哈希防篡改与缺卡失败回归 |


### 历史规则归档路径只读兼容

prepared-snapshot-v3.ts 的 archivedArtifactPathSchema 保留 docs/policies/comprehensive-rules-YYYY-MM-DD.json 作为历史不可变包的精确归档键；当前 config/policies 和 data/rules 路径照常使用。不进行路径重写或迁移，不恢复已删除实体文件，也不绕过 manifest/database/receipt/profile/facts/dependencies 哈希。prepared-path-compatibility.test.ts 覆盖两代固定规则路径与遍历、额外目录、任意 docs 文件、扩展名注入和绝对路径拒绝。此修复用于只读消费旧包，不发起数据生成、卡库更新或重标生产认证。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/activate-card-data.ts](../../../scripts/activate-card-data.ts) | `command` | `provenance-sensitive-original` |
| [scripts/build-forge-semantic-catalog.ts](../../../scripts/build-forge-semantic-catalog.ts) | `command` | `module-owned` |
| [scripts/fetch-scryfall-resources.ts](../../../scripts/fetch-scryfall-resources.ts) | `command` | `provenance-sensitive-original` |
| [scripts/fetch-scryfall.ts](../../../scripts/fetch-scryfall.ts) | `command` | `provenance-sensitive-original` |
| [scripts/sync-mana-symbols.ts](../../../scripts/sync-mana-symbols.ts) | `command` | `provenance-sensitive-original` |
| [scripts/verify-capability-projection.ts](../../../scripts/verify-capability-projection.ts) | `command` | `module-owned` |
| [src/app/api/cards/details/route.ts](../../../src/app/api/cards/details/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/cards/printings/route.ts](../../../src/app/api/cards/printings/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/cards/search/route.ts](../../../src/app/api/cards/search/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/cards/version/route.ts](../../../src/app/api/cards/version/route.ts) | `next-entry` | `framework-convention` |
| [src/app/cards/page.tsx](../../../src/app/cards/page.tsx) | `next-entry` | `framework-convention` |
| [src/legacy/data-foundation/card-printings.ts](../../../src/legacy/data-foundation/card-printings.ts) | `implementation` | `legacy-isolated` |
| [src/lib/__tests__/cards.test.ts](../../../src/lib/__tests__/cards.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/printing-face-render.test.ts](../../../src/lib/__tests__/printing-face-render.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/scryfall-card-data.test.ts](../../../src/lib/__tests__/scryfall-card-data.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/scryfall-oracle-tags-integrity.test.ts](../../../src/lib/__tests__/scryfall-oracle-tags-integrity.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/scryfall-oracle-tags.test.ts](../../../src/lib/__tests__/scryfall-oracle-tags.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/scryfall-resources.test.ts](../../../src/lib/__tests__/scryfall-resources.test.ts) | `test` | `shared-original` |
| [src/lib/analysis-v2/s20-abilities-v2.test.ts](../../../src/lib/analysis-v2/s20-abilities-v2.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities-v2.ts](../../../src/lib/analysis-v2/s20-abilities-v2.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities-v3.test.ts](../../../src/lib/analysis-v2/s20-abilities-v3.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities-v3.ts](../../../src/lib/analysis-v2/s20-abilities-v3.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities-v4.test.ts](../../../src/lib/analysis-v2/s20-abilities-v4.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities-v4.ts](../../../src/lib/analysis-v2/s20-abilities-v4.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities-v5.test.ts](../../../src/lib/analysis-v2/s20-abilities-v5.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities-v5.ts](../../../src/lib/analysis-v2/s20-abilities-v5.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities.test.ts](../../../src/lib/analysis-v2/s20-abilities.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/s20-abilities.ts](../../../src/lib/analysis-v2/s20-abilities.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/card-dataset-location.ts](../../../src/lib/card-dataset-location.ts) | `implementation` | `compatibility-export` |
| [src/lib/cards.ts](../../../src/lib/cards.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/scryfall-card-data.ts](../../../src/lib/scryfall-card-data.ts) | `implementation` | `compatibility-export` |
| [src/lib/scryfall-oracle-tags.ts](../../../src/lib/scryfall-oracle-tags.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/scryfall-resources.ts](../../../src/lib/scryfall-resources.ts) | `implementation` | `compatibility-export` |
| [src/modules/data-foundation/__tests__/capability-projection.test.ts](../../../src/modules/data-foundation/__tests__/capability-projection.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-browser-routes.test.ts](../../../src/modules/data-foundation/__tests__/card-browser-routes.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-dataset-location.test.ts](../../../src/modules/data-foundation/__tests__/card-dataset-location.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-detail-route.test.ts](../../../src/modules/data-foundation/__tests__/card-detail-route.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-details-render.test.ts](../../../src/modules/data-foundation/__tests__/card-details-render.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-printings.test.ts](../../../src/modules/data-foundation/__tests__/card-printings.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-query.test.ts](../../../src/modules/data-foundation/__tests__/card-query.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/card-resolution-cache.test.ts](../../../src/modules/data-foundation/__tests__/card-resolution-cache.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/cards-lifecycle.test.ts](../../../src/modules/data-foundation/__tests__/cards-lifecycle.test.ts) | `test` | `module-owned` |
| [src/modules/data-foundation/__tests__/catalog-consumer.test.ts](../../../src/modules/data-foundation/__tests__/catalog-consumer.test.ts) | `test` | `module-owned` |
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
| [src/modules/data-foundation/semantics/semantic-catalog.ts](../../../src/modules/data-foundation/semantics/semantic-catalog.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
