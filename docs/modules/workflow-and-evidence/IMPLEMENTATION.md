# 工作流与证据实现归属清单

[返回项目说明](../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [compare-v1-v2-analysis.ts](../../../scripts/compare-v1-v2-analysis.ts) | 只读运行 V2 确定性基础/机制与路线对比，生成 V1/V2 量化对照报告 | 模块命令 |
| [workflow-v2.ts](../../../src/modules/deck-analysis/02-advanced-analysis/workflow-v2.ts) | 模块二 V2 工作流 `2.0.0` 与 `AdvancedAnalysisHandoff@4` | 模块实现 |
| [v2-upgrades.test.ts](../../../src/modules/deck-analysis/02-advanced-analysis/v2-upgrades.test.ts) | 模块二 V2 升级全链路回归 | 模块测试 |
| [scripts/check-analysis-independent-chain.ts](../../../scripts/check-analysis-independent-chain.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/check-independent-analysis-fixture-gate.ts](../../../scripts/check-independent-analysis-fixture-gate.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/check-model-provider.ts](../../../scripts/check-model-provider.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/db-query.ts](../../../scripts/db-query.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/fetch-deck-corpus.ts](../../../scripts/fetch-deck-corpus.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/lib/independent-analysis-gate.ts](../../../scripts/lib/independent-analysis-gate.ts) | 脚本支撑库 | 保留原路径及源码身份 |
| [scripts/pox-npm.ps1](../../../scripts/pox-npm.ps1) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/test-deck-corpus.ts](../../../scripts/test-deck-corpus.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/test-moxfield-playwright.ts](../../../scripts/test-moxfield-playwright.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/verify-frozen-analysis-node.ts](../../../scripts/verify-frozen-analysis-node.ts) | 命令/脚本 | 保留原路径及源码身份 |
| [scripts/verify-project-structure.mjs](../../../scripts/verify-project-structure.mjs) | 命令/脚本 | 共享原位实现 |
| [src/app/favicon.ico](../../../src/app/favicon.ico) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/app/globals.css](../../../src/app/globals.css) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/app/layout.tsx](../../../src/app/layout.tsx) | Next.js 页面/API 入口 | 保留 Next.js 路由约定 |
| [src/lib/__tests__/fixtures/moxfield-nine-fingers.txt](../../../src/lib/__tests__/fixtures/moxfield-nine-fingers.txt) | 数据/固定验证资料 | 共享原位实现 |
| [src/lib/__tests__/fixtures/moxfield-plain-frodo-sam.txt](../../../src/lib/__tests__/fixtures/moxfield-plain-frodo-sam.txt) | 数据/固定验证资料 | 共享原位实现 |
| [src/lib/__tests__/fixtures/moxfield-sample.txt](../../../src/lib/__tests__/fixtures/moxfield-sample.txt) | 数据/固定验证资料 | 共享原位实现 |
| [src/lib/__tests__/fixtures/mtgch-kraum-tymna.txt](../../../src/lib/__tests__/fixtures/mtgch-kraum-tymna.txt) | 数据/固定验证资料 | 共享原位实现 |
| [src/lib/__tests__/fixtures/mtgso-sefris.txt](../../../src/lib/__tests__/fixtures/mtgso-sefris.txt) | 数据/固定验证资料 | 共享原位实现 |
| [src/lib/__tests__/fixtures/plain-text-sample.txt](../../../src/lib/__tests__/fixtures/plain-text-sample.txt) | 数据/固定验证资料 | 共享原位实现 |
| [src/lib/__tests__/llm-corpus-selection.test.ts](../../../src/lib/__tests__/llm-corpus-selection.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/model-provider-config.test.ts](../../../src/lib/__tests__/model-provider-config.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/model-provider-contracts.test.ts](../../../src/lib/__tests__/model-provider-contracts.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/mtgjson-deck-corpus.test.ts](../../../src/lib/__tests__/mtgjson-deck-corpus.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/openai-compatible-model-provider.test.ts](../../../src/lib/__tests__/openai-compatible-model-provider.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/owner-export-integration.test.ts](../../../src/lib/__tests__/owner-export-integration.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/phase3-gate-selection.test.ts](../../../src/lib/__tests__/phase3-gate-selection.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/phase3-gate1-artifact.test.ts](../../../src/lib/__tests__/phase3-gate1-artifact.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/phase4-frozen-vertical.test.ts](../../../src/lib/__tests__/phase4-frozen-vertical.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/phase6-run-contracts.test.ts](../../../src/lib/__tests__/phase6-run-contracts.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/plist-resolution.test.ts](../../../src/lib/__tests__/plist-resolution.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/private-deck-corpus.test.ts](../../../src/lib/__tests__/private-deck-corpus.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/repository-scope.test.ts](../../../src/lib/__tests__/repository-scope.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/role-taxonomy.test.ts](../../../src/lib/__tests__/role-taxonomy.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/workflow-contracts.test.ts](../../../src/lib/__tests__/workflow-contracts.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/workflow-deterministic-nodes.test.ts](../../../src/lib/__tests__/workflow-deterministic-nodes.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/workflow-engine.test.ts](../../../src/lib/__tests__/workflow-engine.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/workflow-output-validation.test.ts](../../../src/lib/__tests__/workflow-output-validation.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/workflow-run-contracts.test.ts](../../../src/lib/__tests__/workflow-run-contracts.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/workflow-sqlite-store.test.ts](../../../src/lib/__tests__/workflow-sqlite-store.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/workflow-v1.test.ts](../../../src/lib/__tests__/workflow-v1.test.ts) | 测试 | 共享原位实现 |
| [src/lib/analysis-v2/__fixtures__/online-source-fixture.ts](../../../src/lib/analysis-v2/__fixtures__/online-source-fixture.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/ability-contracts.test.ts](../../../src/lib/analysis-v2/ability-contracts.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/ability-contracts.ts](../../../src/lib/analysis-v2/ability-contracts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/ability-methods.ts](../../../src/lib/analysis-v2/ability-methods.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/agent-authoring-check.test.ts](../../../src/lib/analysis-v2/agent-authoring-check.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/agent-authoring-verification.ts](../../../src/lib/analysis-v2/agent-authoring-verification.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/agent-generation-context.test.ts](../../../src/lib/analysis-v2/agent-generation-context.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/agent-generation-context.ts](../../../src/lib/analysis-v2/agent-generation-context.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/agent-generation-executor.test.ts](../../../src/lib/analysis-v2/agent-generation-executor.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/agent-response-writer.test.ts](../../../src/lib/analysis-v2/agent-response-writer.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/agent-response-writer.ts](../../../src/lib/analysis-v2/agent-response-writer.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/capability-identity.test.ts](../../../src/lib/analysis-v2/capability-identity.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/capability-identity.ts](../../../src/lib/analysis-v2/capability-identity.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/frozen-adapters.ts](../../../src/lib/analysis-v2/frozen-adapters.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/frozen-node.test.ts](../../../src/lib/analysis-v2/frozen-node.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/frozen-node.ts](../../../src/lib/analysis-v2/frozen-node.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/frozen-source-registry.ts](../../../src/lib/analysis-v2/frozen-source-registry.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/gate-progression.test.ts](../../../src/lib/analysis-v2/gate-progression.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/gate-progression.ts](../../../src/lib/analysis-v2/gate-progression.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/independent-fixture-scope.test.ts](../../../src/lib/analysis-v2/independent-fixture-scope.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/independent-fixture-scope.ts](../../../src/lib/analysis-v2/independent-fixture-scope.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/independent-node-adapters.ts](../../../src/lib/analysis-v2/independent-node-adapters.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/mechanism-policy.ts](../../../src/lib/analysis-v2/mechanism-policy.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/request-static-contract.test.ts](../../../src/lib/analysis-v2/request-static-contract.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/request-static-contract.ts](../../../src/lib/analysis-v2/request-static-contract.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/request-static-types-v2.test.ts](../../../src/lib/analysis-v2/request-static-types-v2.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/request-static-types-v2.ts](../../../src/lib/analysis-v2/request-static-types-v2.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/request-static-types.test.ts](../../../src/lib/analysis-v2/request-static-types.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/request-static-types.ts](../../../src/lib/analysis-v2/request-static-types.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/rule-evidence.test.ts](../../../src/lib/analysis-v2/rule-evidence.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/rule-evidence.ts](../../../src/lib/analysis-v2/rule-evidence.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/deck-corpus-runner.ts](../../../src/lib/deck-corpus-runner.ts) | 实现 | 共享原位实现 |
| [src/lib/deck-corpus.ts](../../../src/lib/deck-corpus.ts) | 实现 | 共享原位实现 |
| [src/lib/game-changers.ts](../../../src/lib/game-changers.ts) | 实现 | 共享原位实现 |
| [src/lib/llm-corpus-selection.ts](../../../src/lib/llm-corpus-selection.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/mana-symbol-catalog.json](../../../src/lib/mana-symbol-catalog.json) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [src/lib/mtgjson-deck-corpus.ts](../../../src/lib/mtgjson-deck-corpus.ts) | 实现 | 共享原位实现 |
| [src/lib/private-deck-corpus.ts](../../../src/lib/private-deck-corpus.ts) | 实现 | 共享原位实现 |
| [src/lib/workflow/content-hash.ts](../../../src/lib/workflow/content-hash.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/contracts.ts](../../../src/lib/workflow/contracts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/engine.ts](../../../src/lib/workflow/engine.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/luna6-agent-artifacts.ts](../../../src/lib/workflow/luna6-agent-artifacts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/luna6-gate-attempt.ts](../../../src/lib/workflow/luna6-gate-attempt.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/model-provider-config.ts](../../../src/lib/workflow/model-provider-config.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/model-provider-contracts.ts](../../../src/lib/workflow/model-provider-contracts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/openai-compatible-model-provider.ts](../../../src/lib/workflow/openai-compatible-model-provider.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/phase4-contracts.ts](../../../src/lib/workflow/phase4-contracts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/phase6-contracts.ts](../../../src/lib/workflow/phase6-contracts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/role-taxonomy.ts](../../../src/lib/workflow/role-taxonomy.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/run-contracts.ts](../../../src/lib/workflow/run-contracts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/semantic-cache.ts](../../../src/lib/workflow/semantic-cache.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/semantic-contracts.ts](../../../src/lib/workflow/semantic-contracts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/semantic-invocation-records.ts](../../../src/lib/workflow/semantic-invocation-records.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/semantic-invocation-runtime.ts](../../../src/lib/workflow/semantic-invocation-runtime.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/sqlite-store.ts](../../../src/lib/workflow/sqlite-store.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/workflow-ids.ts](../../../src/lib/workflow/workflow-ids.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/workflow-v1.ts](../../../src/lib/workflow/workflow-v1.ts) | 实现 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/deep-clue-sea-mkc.txt](../../../tests/deck-corpus/decks/official-precons/deep-clue-sea-mkc.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/eldrazi-unbound-cmm.txt](../../../tests/deck-corpus/decks/official-precons/eldrazi-unbound-cmm.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/enduring-enchantments-cmm.txt](../../../tests/deck-corpus/decks/official-precons/enduring-enchantments-cmm.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/hail-caesar-pip.txt](../../../tests/deck-corpus/decks/official-precons/hail-caesar-pip.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/mutant-menace-pip.txt](../../../tests/deck-corpus/decks/official-precons/mutant-menace-pip.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/planeswalker-party-cmm.txt](../../../tests/deck-corpus/decks/official-precons/planeswalker-party-cmm.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/quick-draw-otc.txt](../../../tests/deck-corpus/decks/official-precons/quick-draw-otc.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/revenant-recon-mkc.txt](../../../tests/deck-corpus/decks/official-precons/revenant-recon-mkc.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/sliver-swarm-cmm.txt](../../../tests/deck-corpus/decks/official-precons/sliver-swarm-cmm.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/decks/official-precons/veloci-ramp-tor-lcc.txt](../../../tests/deck-corpus/decks/official-precons/veloci-ramp-tor-lcc.txt) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/latest-report.json](../../../tests/deck-corpus/latest-report.json) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/manifest.json](../../../tests/deck-corpus/manifest.json) | 数据/固定验证资料 | 保留原路径及源码身份 |
| [tests/deck-corpus/README.md](../../../tests/deck-corpus/README.md) | 目录说明 | 共享原位实现 |
| [src/modules/deck-analysis/02-advanced-analysis/archetype-classifier-v2.ts](../../../src/modules/deck-analysis/02-advanced-analysis/archetype-classifier-v2.ts) | 实现 | 共享套牌原型分类器（供模块二/四复用） |
| [src/modules/deck-analysis/02-advanced-analysis/m2-optimization.test.ts](../../../src/modules/deck-analysis/02-advanced-analysis/m2-optimization.test.ts) | 测试 | 模块二及原型分类优化回归测试 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

| [src/modules/workflow-and-evidence/cache-content-identity.test.ts](../../../src/modules/workflow-and-evidence/cache-content-identity.test.ts) | 测试 | 声明政策内容哈希、显式回放拒绝、旧缓存身份与凭据篡改回归；NodeCacheDependencies@1 |

NodeCacheDependencies@1 是可选的内部政策内容凭据，进入缓存身份及节点结果；调用方依赖与节点声明隔离。历史节点不补默认凭据，回放拒绝不匹配或被篡改的身份，不触发回退。公开测试使用合成政策，并从本地消费节点读取实际声明，不硬编码私有政策参数。

有限决策数学层增加独立的编译来源输入身份，历史研究契约继续按原版本解析和输出；新图不被当作模型调用、语义审计或节点 Gate。

| src/lib/analysis-feasibility/finite-event-families.ts | 确定性数学组件 | 在相同观察策略下形成事件族并集，保留原事件，不改变已编译的目标并集 |
| src/lib/analysis-feasibility/finite-event-families.test.ts | 测试 | 相关事件、共享策略、目标范围守恒与可重复身份 |

ObservedEventFamilyCompiler@1 只组合已有终止事件，不引入独立性假设、模型调用或路线执行结论。未知来源、重复身份和目标集合改变严格失败。


### 组件部署的正常流程接入

显式新版工作流接入组件部署和共同资源状态，并允许不声明对手威胁。内部契约、消费者与报告版本同步，旧交接身份保留；来源、缓存和玩家嵌套输出继续严格核验。复用既有映射文件，私有方法、输入和实测留在忽略记录。此项不代表完整阶段或生产验收。


### 堆叠职能因素的消费

显式新版交接与工作流消费来源绑定的堆叠因素，保留条件、派生贡献和唯一归属；旧生产器与消费者保持身份。报告和分析包沿用安全投射，新增标识进入递归拦截。详细方法、真实输入和差异归因留在私有忽略记录，不代表整体阶段或生产验收。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/check-analysis-independent-chain.ts](../../../scripts/check-analysis-independent-chain.ts) | `command` | `provenance-sensitive-original` |
| [scripts/check-independent-analysis-fixture-gate.ts](../../../scripts/check-independent-analysis-fixture-gate.ts) | `command` | `provenance-sensitive-original` |
| [scripts/check-model-provider.ts](../../../scripts/check-model-provider.ts) | `command` | `provenance-sensitive-original` |
| [scripts/compare-v1-v2-analysis.ts](../../../scripts/compare-v1-v2-analysis.ts) | `command` | `shared-original` |
| [scripts/db-query.ts](../../../scripts/db-query.ts) | `command` | `provenance-sensitive-original` |
| [scripts/fetch-deck-corpus.ts](../../../scripts/fetch-deck-corpus.ts) | `command` | `provenance-sensitive-original` |
| [scripts/lib/independent-analysis-gate.ts](../../../scripts/lib/independent-analysis-gate.ts) | `command-support` | `provenance-sensitive-original` |
| [scripts/pox-npm.ps1](../../../scripts/pox-npm.ps1) | `command` | `provenance-sensitive-original` |
| [scripts/test-deck-corpus.ts](../../../scripts/test-deck-corpus.ts) | `command` | `provenance-sensitive-original` |
| [scripts/test-moxfield-playwright.ts](../../../scripts/test-moxfield-playwright.ts) | `command` | `provenance-sensitive-original` |
| [scripts/verify-architecture.mjs](../../../scripts/verify-architecture.mjs) | `command` | `module-owned` |
| [scripts/verify-frozen-analysis-node.ts](../../../scripts/verify-frozen-analysis-node.ts) | `command` | `provenance-sensitive-original` |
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
| [src/lib/__tests__/llm-corpus-selection.test.ts](../../../src/lib/__tests__/llm-corpus-selection.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/model-provider-config.test.ts](../../../src/lib/__tests__/model-provider-config.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/model-provider-contracts.test.ts](../../../src/lib/__tests__/model-provider-contracts.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/mtgjson-deck-corpus.test.ts](../../../src/lib/__tests__/mtgjson-deck-corpus.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/openai-compatible-model-provider.test.ts](../../../src/lib/__tests__/openai-compatible-model-provider.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/owner-export-integration.test.ts](../../../src/lib/__tests__/owner-export-integration.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/phase3-gate-selection.test.ts](../../../src/lib/__tests__/phase3-gate-selection.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/phase3-gate1-artifact.test.ts](../../../src/lib/__tests__/phase3-gate1-artifact.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/phase4-frozen-vertical.test.ts](../../../src/lib/__tests__/phase4-frozen-vertical.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/phase6-run-contracts.test.ts](../../../src/lib/__tests__/phase6-run-contracts.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/plist-resolution.test.ts](../../../src/lib/__tests__/plist-resolution.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/private-deck-corpus.test.ts](../../../src/lib/__tests__/private-deck-corpus.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/repository-scope.test.ts](../../../src/lib/__tests__/repository-scope.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/role-taxonomy.test.ts](../../../src/lib/__tests__/role-taxonomy.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-contracts.test.ts](../../../src/lib/__tests__/workflow-contracts.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-deterministic-nodes.test.ts](../../../src/lib/__tests__/workflow-deterministic-nodes.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/workflow-engine.test.ts](../../../src/lib/__tests__/workflow-engine.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-output-validation.test.ts](../../../src/lib/__tests__/workflow-output-validation.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-run-contracts.test.ts](../../../src/lib/__tests__/workflow-run-contracts.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/workflow-sqlite-store.test.ts](../../../src/lib/__tests__/workflow-sqlite-store.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/workflow-v1.test.ts](../../../src/lib/__tests__/workflow-v1.test.ts) | `test` | `shared-original` |
| [src/lib/analysis-feasibility/finite-event-families.test.ts](../../../src/lib/analysis-feasibility/finite-event-families.test.ts) | `test` | `module-owned` |
| [src/lib/analysis-feasibility/finite-event-families.ts](../../../src/lib/analysis-feasibility/finite-event-families.ts) | `implementation` | `module-owned` |
| [src/lib/analysis-v2/__fixtures__/online-source-fixture.ts](../../../src/lib/analysis-v2/__fixtures__/online-source-fixture.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/ability-contracts.test.ts](../../../src/lib/analysis-v2/ability-contracts.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/ability-contracts.ts](../../../src/lib/analysis-v2/ability-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/ability-methods.ts](../../../src/lib/analysis-v2/ability-methods.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/agent-authoring-check.test.ts](../../../src/lib/analysis-v2/agent-authoring-check.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/agent-authoring-verification.ts](../../../src/lib/analysis-v2/agent-authoring-verification.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/agent-generation-context.test.ts](../../../src/lib/analysis-v2/agent-generation-context.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/agent-generation-context.ts](../../../src/lib/analysis-v2/agent-generation-context.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/agent-generation-executor.test.ts](../../../src/lib/analysis-v2/agent-generation-executor.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/agent-response-writer.test.ts](../../../src/lib/analysis-v2/agent-response-writer.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/agent-response-writer.ts](../../../src/lib/analysis-v2/agent-response-writer.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/capability-identity.test.ts](../../../src/lib/analysis-v2/capability-identity.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/capability-identity.ts](../../../src/lib/analysis-v2/capability-identity.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/frozen-adapters.ts](../../../src/lib/analysis-v2/frozen-adapters.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/frozen-node.test.ts](../../../src/lib/analysis-v2/frozen-node.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/frozen-node.ts](../../../src/lib/analysis-v2/frozen-node.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/frozen-source-registry.ts](../../../src/lib/analysis-v2/frozen-source-registry.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/gate-progression.test.ts](../../../src/lib/analysis-v2/gate-progression.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/gate-progression.ts](../../../src/lib/analysis-v2/gate-progression.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/independent-fixture-scope.test.ts](../../../src/lib/analysis-v2/independent-fixture-scope.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/independent-fixture-scope.ts](../../../src/lib/analysis-v2/independent-fixture-scope.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/independent-node-adapters.ts](../../../src/lib/analysis-v2/independent-node-adapters.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/mechanism-policy.ts](../../../src/lib/analysis-v2/mechanism-policy.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/request-static-contract.test.ts](../../../src/lib/analysis-v2/request-static-contract.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/request-static-contract.ts](../../../src/lib/analysis-v2/request-static-contract.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/request-static-types-v2.test.ts](../../../src/lib/analysis-v2/request-static-types-v2.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/request-static-types-v2.ts](../../../src/lib/analysis-v2/request-static-types-v2.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/request-static-types.test.ts](../../../src/lib/analysis-v2/request-static-types.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/request-static-types.ts](../../../src/lib/analysis-v2/request-static-types.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/rule-evidence.test.ts](../../../src/lib/analysis-v2/rule-evidence.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/rule-evidence.ts](../../../src/lib/analysis-v2/rule-evidence.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/deck-corpus-runner.ts](../../../src/lib/deck-corpus-runner.ts) | `implementation` | `shared-original` |
| [src/lib/deck-corpus.ts](../../../src/lib/deck-corpus.ts) | `implementation` | `shared-original` |
| [src/lib/game-changers.ts](../../../src/lib/game-changers.ts) | `implementation` | `shared-original` |
| [src/lib/llm-corpus-selection.ts](../../../src/lib/llm-corpus-selection.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/mana-symbol-catalog.json](../../../src/lib/mana-symbol-catalog.json) | `validation-data` | `provenance-sensitive-original` |
| [src/lib/mtgjson-deck-corpus.ts](../../../src/lib/mtgjson-deck-corpus.ts) | `implementation` | `shared-original` |
| [src/lib/private-deck-corpus.ts](../../../src/lib/private-deck-corpus.ts) | `implementation` | `shared-original` |
| [src/lib/workflow/content-hash.ts](../../../src/lib/workflow/content-hash.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/contracts.ts](../../../src/lib/workflow/contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/engine.ts](../../../src/lib/workflow/engine.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/feedback-recorder.ts](../../../src/lib/workflow/feedback-recorder.ts) | `implementation` | `shared-original` |
| [src/lib/workflow/luna6-agent-artifacts.ts](../../../src/lib/workflow/luna6-agent-artifacts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/luna6-gate-attempt.ts](../../../src/lib/workflow/luna6-gate-attempt.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/model-provider-config.ts](../../../src/lib/workflow/model-provider-config.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/model-provider-contracts.ts](../../../src/lib/workflow/model-provider-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/openai-compatible-model-provider.ts](../../../src/lib/workflow/openai-compatible-model-provider.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/phase4-contracts.ts](../../../src/lib/workflow/phase4-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/phase6-contracts.ts](../../../src/lib/workflow/phase6-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/role-taxonomy.ts](../../../src/lib/workflow/role-taxonomy.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/run-contracts.ts](../../../src/lib/workflow/run-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-cache.ts](../../../src/lib/workflow/semantic-cache.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-contracts.ts](../../../src/lib/workflow/semantic-contracts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-invocation-records.ts](../../../src/lib/workflow/semantic-invocation-records.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/semantic-invocation-runtime.ts](../../../src/lib/workflow/semantic-invocation-runtime.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/sqlite-store.ts](../../../src/lib/workflow/sqlite-store.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/workflow-ids.ts](../../../src/lib/workflow/workflow-ids.ts) | `implementation` | `provenance-sensitive-original` |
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
