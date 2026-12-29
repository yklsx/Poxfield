# pox

[English](README.md) | **简体中文**

pox 是一个本地优先的 MTG 指挥官（EDH）套牌管理器、可审计的套牌评估器，以及对话式组牌助手。玩家在全画布工作台中导入和编辑套牌列表，针对当前套牌快照运行四个模块的分析，使每一条结论都能追溯到确定性或经过审计的证据；分析完成后可解锁助手，讨论卡牌选择，并生成经过约束校验的换牌方案，由玩家显式审阅后再应用。

本仓库用于展示项目的设计与实现。由于本地卡牌数据库、编译后的语义目录以及少量被 gitignore 的内部 schema/权重文件未包含在内，全新克隆的仓库无法直接启动，也无法开箱即用地运行完整流水线。详见[仓库范围与已知限制](#仓库范围与已知限制)。

## 产品组成

| 组件 | 目标 | 状态 |
|---|---|---|
| 套牌管理 | 在全画布英文工作台中导入、识别、查看、编辑、版本化、保存和导出套牌列表 | 已完成 |
| 套牌分析 | 理解套牌能力、Combo、协同与游戏计划；给出可解释的纯结构强度估计、独立的官方 Bracket 以及证据置信度 | 已实现，并已接入工作台 UI |
| 助手 | 对话式指挥官顾问，具备按套牌维护的决策档案、本地检索，以及按需生成的双层换牌方案，并经确定性规则、策略与美元预算校验 | 已实现，并已接入工作台 UI |

三个组件共享同一数据基础（`Scryfall` 本地 SQLite + `CR-IR` 静态规则 + 确定性 `ForgeCardIR@1` 编译器 + 按套牌获取的 Commander Spellbook 快照）和同一个声明式 LangGraph.js 工作流引擎。提升稳定性、降低强度/Bracket、保留主题、增强韧性和控制预算被视为同等目标；系统从不默认追求更高强度。

## 分析与助手流水线

一次分析按顺序运行四个版本化模块（`Basic@9 -> Advanced@6 -> Review V46 -> Report V37`）。在模块 2 中，初始游戏计划（`S-24`）、已知 Combo（`D-13 -> S-23`）和确定性 Forge 协同引擎（`S-21@7.0.0`）并行运行，随后进行有界的引擎发现（`S-25`），再交给模块 3。快照分析成功后，玩家即可解锁助手 V2（`ASSISTANT_WORKFLOW_V2`）：

```mermaid
flowchart TD
    D["数据基础<br/>(Scryfall SQLite + ForgeCardIR@1 + CR-IR)"] --> M1["模块 1<br/>基础分析 (0-LLM)"]
    M1 --> P["模块 2A<br/>初始计划 (S-24 · LLM)"]
    M1 --> C["模块 2B<br/>已知 Combo (D-13/S-23 · 0-LLM)"]
    M1 --> S["模块 2C<br/>协同 (S-21@7.0.0 · 0-LLM)"]
    C --> E["模块 2D<br/>引擎发现 (S-25 · LLM)"]
    S --> E
    P --> M3["模块 3<br/>审查与评估 (Review V46)"]
    E --> M3
    M3 --> M4["模块 4<br/>报告与助手数据包 (Report V37 · 0-LLM)"]
    M4 --> A["助手 V2<br/>对话式顾问与换牌方案"]
```

编辑套牌后的重新分析始终由玩家显式触发（没有自动后台循环）。

| 模块 | 职责 | 入口 |
|---|---|---|
| 数据基础 | 本地 Scryfall 卡牌/印刷版本/别名/`oracle_tags` SQLite 查询、静态综合规则（`CR-IR`）、确定性 `ForgeCardIR@1` 编译器（`forge-compiler/`）及只读目录消费端 | [`src/modules/data-foundation/`](src/modules/data-foundation/) |
| 套牌管理 | 多来源导入、印刷版本选择、自动保存、不可变版本历史、本地统计，以及全画布三模式工作台（`Deck Editor` / `Analysis` / `AI Assistant`） | [`src/modules/deck-management/`](src/modules/deck-management/) |
| 1 基础分析 | 合法性检查（`I-03`）、卡牌事实（`D-10`）、原生 `ForgeCardIR@1` 角色/搜索池提取（`B-01`，`BasicRolePolicy@4` 8×56 细分角色 + `structuralTraits`）、三视图法术力曲线与 Kuhn/MC 可施放性（`D-12`），以及静态 Bracket 下限（`BasicAnalysisHandoff@9`） | [`01-basic-analysis/`](src/modules/deck-analysis/01-basic-analysis/) |
| 2 进阶分析 | 并行的 `S-24` 初始计划（LLM）、确定性 `D-13 -> S-23` Spellbook Combo 评估（0-LLM）、基于原生 `ForgeCardIR@1` 的确定性 `S-21@7.0.0` 协同/反协同/链/循环/锚点引擎（0-LLM）、有界 `S-25` 引擎发现（LLM），以及原型分类器（`AdvancedAnalysisHandoff@6`） | [`02-advanced-analysis/`](src/modules/deck-analysis/02-advanced-analysis/) |
| 3 审查与评估 | 分批有界规则审计（`A-31`，LLM）、确定性最终账本（`A-32`）、100 张牌联合可行性（`D-14`）、细粒度事件去重特征聚合（`R-40`）、纯结构 6 轴启发式强度 + 非对称包络（`R-41@3.0.0`、`HeuristicPowerPolicy@3`、`ManaHorizonPolicy@2`）、独立的 `2026-12-14` 指挥官 Bracket 评估（`R-42`）、证据置信度（`R-43`），以及零泄漏交接（`REVIEW_WORKFLOW_V46`） | [`03-review-and-evaluation/`](src/modules/deck-analysis/03-review-and-evaluation/) |
| 4 报告与分析数据包 | 零 LLM 英文玩家报告（`P-51`，交互式 [`AnalysisReportView.tsx`](src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx)）、快照锁定的 `AssistantAnalysisPack@1`（`P-52`）、同套牌版本差异（`DeckVersionDiffV2@1`）、工作台运行器/存储，以及双通道递归隐私闸门（`REPORT_WORKFLOW_V37`） | [`04-report/`](src/modules/deck-analysis/04-report/) |
| 助手 | `ASSISTANT_WORKFLOW_V2` SSE 流式顾问、`DeckDecisionDossier@1` 持久化、`AssistantDerivedIndex@5`（3.2 万张牌的 Forge 角色/信号 + 双向 `DeckHas`/`DeckNeeds`/`DeckHints` 协同检索）、按需双层换牌方案、确定性合法性/策略/美元预算校验、本地化悬停卡牌预览，以及支持回滚的原子应用 | [`src/modules/assistant/`](src/modules/assistant/) |

所有工作流都通过 [`src/lib/workflow/engine.ts`](src/lib/workflow/engine.ts)（LangGraph.js）声明式编译；引擎从不按节点 ID 硬编码业务路由。

## 实现状态

| 部分 | 状态 | 详情 |
|---|---|---|
| 套牌管理工作台 | 已完成 | 全画布三模式工作台（`Deck Editor` / `Analysis` / `AI Assistant`）、多来源导入、印刷版本选择器、自动保存、不可变版本历史和导出。 |
| 确定性数据与规则基础 | 已完成 | 本地 Scryfall 快照（32,643 个指挥官合法 Oracle + 多语言印刷版本/别名 + `oracle_tags`）、静态 `CR-IR` 规则，以及确定性 `ForgeCardIR@1` 编译器（覆盖率 32,642 / 32,643 = 99.997%，单卡 LLM 调用为 0）。 |
| 四个分析模块（M1–M4）与工作台 UI | 已实现，并已在本地实测验证 | 通过 `/api/decks/analyze` 端到端接通，支持 `analysisDeckKey` 缓存、交互式报告面板和 `DeckVersionDiffV2@1` 版本对比。已在 407 套套牌（388 套去重）上验证 0-LLM 分布行为，并完成实时 LLM 的 CLI 和浏览器工作台运行。 |
| 助手 V2（`ASSISTANT_WORKFLOW_V2`） | 已实现，并已在本地实测验证 | 通过 `/api/assistant/chat`（SSE）和 `/api/assistant/propose` 接通，包含 `AssistantDerivedIndex@5`、`DeckDecisionDossier@1`、本地化悬停预览、确定性校验、原子应用和回滚。 |
| 生产环境提供方认证 | 待完成 | 实时 OpenAI 兼容提供方已在代表性套牌和完整浏览器流程中使用，但多套牌故障注入、成本评估和生产发布认证仍待完成。 |

## 设计原则

- **确定性的单卡语义；有界的套牌级 LLM。** 单卡语义（`ForgeCardIR@1` + `CR-IR`）、角色提取、法术力模拟、协同检测、Combo 估值、账本裁定、联合可行性、强度/Bracket/置信度计算、报告组装和换牌校验均为 100% 确定性代码。在线 LLM 调用仅限于套牌级推理（`S-24`、`S-25`、分批 `A-31`）以及助手对话/方案生成。
- **严格失败。** 工作流从版本化配置编译。任何必需的提供方、数据集、契约或不变量失败时，执行都会以带类型的错误中止——不会静默重试、切换模型、输出部分报告或回退到历史结果。
- **强度、Bracket 与证据置信度保持解耦。** `R-41`（`calibrationStatus: "uncalibrated"`）、`R-42`（`2026-12-14` 指挥官 Bracket 策略下的 `floorBracket` 与 `gameplayBracket`）和 `R-43` 各自独立计算与报告。
- **零泄漏的玩家边界。** 内部分数、小计、权重、边分数、原始 DTO 和内部 DSL 标签会被递归隐私闸门拦截，不会进入玩家 UI、API、导出、报告或发往助手 LLM 的外部请求。
- **未检测到不等于不存在。** 确定性引擎只陈述其覆盖到的内容；未映射的能力会被透明地展示，而不是被静默丢弃。

## 目录结构

```text
src/app/                      Next.js App Router 页面与 API 路由
src/modules/                  领域模块、UI 组件与测试
  data-foundation/            Scryfall SQLite 读取器、CR-IR 规则、ForgeCardIR@1 编译器与消费端
  deck-management/            套牌导入、编辑、版本历史与工作台 UI
  deck-analysis/              四个分析模块（01-basic 至 04-report）
  assistant/                  助手 V2 工作流、检索索引、校验器与 UI
  workflow-and-evidence/      共享的工作流内容标识回归测试
src/lib/                      声明式 LangGraph 引擎、导入/法术力节点、Spellbook HTTP 适配器、数学内核
scripts/                      卡牌数据、Forge 编译器、基准、评估与架构守卫脚本
tests/                        套牌语料与固定验证夹具
config/                       冻结的策略快照、外部数据边界、实现映射
docs/modules/                 各模块自动同步的实现清单
```

[`config/implementation-map.json`](config/implementation-map.json) 将 `src/`、`scripts/` 和 `tests/` 下每个受跟踪文件映射到其所属模块。新增、移动或删除文件后，请更新该映射，运行 `npm run structure:sync-docs`，并用 `npm run structure:check` 进行验证。

## 技术栈

- TypeScript 5
- Next.js 16（App Router）、React 19、Tailwind CSS 4
- Zod 4，用于严格的节点与交接契约
- LangGraph.js，用于声明式工作流编译与执行
- better-sqlite3，用于本地只读卡牌/语义/派生 SQLite 索引和分析运行存储
- IndexedDB（`idb-keyval`），用于本地浏览器套牌列表、不可变版本历史和决策档案
- Vitest 与 Playwright Core
- Node.js 22

## 外部数据

卡牌事实基于 Scryfall 批量数据在本地构建；单卡语义从上游 Forge 声明式卡牌脚本离线编译（GPL-3.0，本地存放于被 gitignore 的 `.runtime/forge-upstream/`）；已知 Combo 在分析时从 Commander Spellbook 公共 API 按套牌获取。上述外部数据集均不在本仓库中镜像或再分发；相关边界记录在 [`config/external-data/`](config/external-data/) 下。卡图直接链接到所选印刷版本的 Scryfall URL。

## 仓库范围与已知限制

本公开仓库旨在供查阅架构与实现。以下本地资产已通过 `.gitignore` 有意排除：

- **本地数据库与运行时缓存**（`data/`、`.runtime/`）：Scryfall 卡牌 SQLite 快照可通过 [`scripts/fetch-scryfall.ts`](scripts/fetch-scryfall.ts) 和 [`scripts/activate-card-data.ts`](scripts/activate-card-data.ts) 在本地构建；Forge 语义目录可通过 [`scripts/build-forge-semantic-catalog.ts`](scripts/build-forge-semantic-catalog.ts) 离线构建。
- **私有评估表与遗留桥接 schema**：少量被 gitignore 的文件（例如 `combo-feature-scores-v1.json`，以及兼容桥仍在导入的内部 `rule-declarations-*.ts` / `intrinsic-semantics/` 过渡 schema）未公开。
- **全新克隆的构建/测试注意事项**：由于上述被 gitignore 的本地 schema 和数据集缺失，在未补充这些文件和本地数据的情况下，`tsc --noEmit`、`npm test` 以及实时分析流水线无法在裸克隆上运行。
- **零依赖结构守卫**：`npm run structure:check` 仅使用 Node.js 内置模块，可直接在全新克隆上运行，用于验证模块归属、架构分层、运行时导入无环以及清单同步。
