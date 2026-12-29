# 智能辅助实现归属清单

[模块总览](README.md) · [项目说明](../../../README.md) · [全量归属表](../../../config/implementation-map.json)

本清单由 `config/implementation-map.json` 通过 `npm run structure:sync-docs` 自动同步，仅列出当前有效实现、命令与测试文件。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/eval-assistant-dialogue.ts](../../../scripts/eval-assistant-dialogue.ts) | `command` | `module-owned` |
| [src/app/api/assistant/chat/route.ts](../../../src/app/api/assistant/chat/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/assistant/propose/route.ts](../../../src/app/api/assistant/propose/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/assistant/validate-selection/route.ts](../../../src/app/api/assistant/validate-selection/route.ts) | `next-entry` | `framework-convention` |
| [src/modules/assistant/__tests__/assistant-pipeline.test.ts](../../../src/modules/assistant/__tests__/assistant-pipeline.test.ts) | `test` | `module-owned` |
| [src/modules/assistant/__tests__/assistant-v2-chat.test.ts](../../../src/modules/assistant/__tests__/assistant-v2-chat.test.ts) | `test` | `module-owned` |
| [src/modules/assistant/__tests__/forge-derived-index.test.ts](../../../src/modules/assistant/__tests__/forge-derived-index.test.ts) | `test` | `module-owned` |
| [src/modules/assistant/apply-command.ts](../../../src/modules/assistant/apply-command.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/card-facts.ts](../../../src/modules/assistant/card-facts.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/card-preview.ts](../../../src/modules/assistant/card-preview.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/chat-workflow.ts](../../../src/modules/assistant/chat-workflow.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/components/AssistantPanel.tsx](../../../src/modules/assistant/components/AssistantPanel.tsx) | `implementation` | `module-owned` |
| [src/modules/assistant/components/CardMentionText.tsx](../../../src/modules/assistant/components/CardMentionText.tsx) | `implementation` | `module-owned` |
| [src/modules/assistant/context-builder.ts](../../../src/modules/assistant/context-builder.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/contracts.ts](../../../src/modules/assistant/contracts.ts) | `contract` | `module-owned` |
| [src/modules/assistant/preflight.ts](../../../src/modules/assistant/preflight.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/privacy-gate.ts](../../../src/modules/assistant/privacy-gate.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/prompts.ts](../../../src/modules/assistant/prompts.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/retrieval/candidate-retriever.ts](../../../src/modules/assistant/retrieval/candidate-retriever.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/retrieval/card-search-tool.ts](../../../src/modules/assistant/retrieval/card-search-tool.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/retrieval/derived-index.ts](../../../src/modules/assistant/retrieval/derived-index.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/rich-text.ts](../../../src/modules/assistant/rich-text.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/session-store.ts](../../../src/modules/assistant/session-store.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/validator.ts](../../../src/modules/assistant/validator.ts) | `implementation` | `module-owned` |
| [src/modules/assistant/workflow.ts](../../../src/modules/assistant/workflow.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
