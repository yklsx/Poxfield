# 智能辅助实现归属清单

[返回项目说明](../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。


详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。


### 组件部署的正常流程接入

显式新版工作流接入组件部署和共同资源状态，并允许不声明对手威胁。内部契约、消费者与报告版本同步，旧交接身份保留；来源、缓存和玩家嵌套输出继续严格核验。复用既有映射文件，私有方法、输入和实测留在忽略记录。此项不代表完整阶段或生产验收。


### 堆叠职能因素的消费

显式新版交接与工作流消费来源绑定的堆叠因素，保留条件、派生贡献和唯一归属；旧生产器与消费者保持身份。报告和分析包沿用安全投射，新增标识进入递归拦截。详细方法、真实输入和差异归因留在私有忽略记录，不代表整体阶段或生产验收。

### 递增抓牌的显式消费者

分析包接入对应新版评估交接，保留条件容量与真实对局预期的区别，拒绝混用旧消费者。内部参考、参数及派生值不进入玩家输出；历史版本继续按原身份回放。

### 触发抓牌的显式消费者

分析包接入对应新版职能评估，说明事件条件、限制和维持义务会影响结构性结论。内部规则因子与原始凭据不进入玩家投射，历史消费者按原身份保留。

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
