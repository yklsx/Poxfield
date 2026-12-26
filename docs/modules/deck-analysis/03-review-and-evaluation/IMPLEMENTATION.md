# 综合复核与评估实现归属清单

`top-selection-access.ts` 与 `__tests__/top-selection.test.ts` 实现和验证来源绑定的固定数量查看、直接移入手牌与剩余牌置底程序，保留支付、观察和物理副本约束。属于待接入正常流程的执行原语；旧声明不自动获得该能力，具体来源和验收记录在本地忽略路径。

`top-selection-projection.ts` 提供独立后续来源投射及政策身份，按完整物理副本选择来源、排除角色重叠并保留未支持原因。`source-bound-access.ts` 的独立后续工厂消费该机制，包含支付后观察、选择结算、区域知识和来源身份；正常 D-14 报告、主/共享消费与阶段退出仍须另行显式接入。

`__tests__/top-selection-consumption.test.ts` 验证固定选择的后续采样、主报告、共享支援与复用生产合同，以及旧选择和旧完整工作流的混用拒绝。独立节点执行与完整消费者切换分别验收；前版政策及运行保持原身份，量化凭据在本地忽略路径保存。

抓牌支付范围由显式新版基础交接、复核声明和覆盖记录进入正常聚合及归因，旧消费端拒绝混用。未选择的条件分支保持未量化，政策数值未调整；规则方法、真实输入与完整验证仅在本地私有记录保存。此项不代表完整阶段验收。

[返回项目说明](../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于生产认证或所有者最终验收；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [scripts/run-module3-v2-review.ts](../../../../scripts/run-module3-v2-review.ts) | 命令/脚本 | 模块内目录（V2 复核与验证 CLI） |
| [src/modules/deck-analysis/03-review-and-evaluation/contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/contracts.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/policies.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/policies.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/review-audit.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/review-audit.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/final-ledger-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/final-ledger-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/joint-feasibility.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/joint-feasibility.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/feature-aggregate-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feature-aggregate-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/structural-interval-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/structural-interval-v2.ts) | 实现 | 模块内目录（`StructuralPerformanceEnvelope@1` 非对称表现区间与差值感知归因） |
| [src/modules/deck-analysis/03-review-and-evaluation/power-estimate-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/power-estimate-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/bracket-policy-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/bracket-policy-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/evidence-confidence-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evidence-confidence-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/handoff.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/handoff.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/index.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/index.ts) | 实现 | 模块内目录 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts) | 测试 | 模块内测试 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts) | 测试 | 模块内测试（`R-41@2.4.0` 非对称结构区间与隐私边界） |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts) | 测试 | 模块内测试 |
| [src/lib/__tests__/phase5-policy.test.ts](../../../../src/lib/__tests__/phase5-policy.test.ts) | 测试 | 共享原位实现 |
| [src/lib/analysis-feasibility/finite-access-policy.test.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-feasibility/finite-access-policy.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-feasibility/finite-decision.test.ts](../../../../src/lib/analysis-feasibility/finite-decision.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-feasibility/finite-decision.ts](../../../../src/lib/analysis-feasibility/finite-decision.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/__fixtures__/candidate-plan-fixture.ts](../../../../src/lib/analysis-v2/__fixtures__/candidate-plan-fixture.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/analysis-candidate-pool.test.ts](../../../../src/lib/analysis-v2/analysis-candidate-pool.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/analysis-candidate-pool.ts](../../../../src/lib/analysis-v2/analysis-candidate-pool.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/candidate-plan.test.ts](../../../../src/lib/analysis-v2/candidate-plan.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/candidate-plan.ts](../../../../src/lib/analysis-v2/candidate-plan.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/complete-ledger-node.test.ts](../../../../src/lib/analysis-v2/complete-ledger-node.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/complete-ledger-node.ts](../../../../src/lib/analysis-v2/complete-ledger-node.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/final-ledger.test.ts](../../../../src/lib/analysis-v2/final-ledger.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/final-ledger.ts](../../../../src/lib/analysis-v2/final-ledger.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit-catalog.test.ts](../../../../src/lib/analysis-v2/online-audit-catalog.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit-catalog.ts](../../../../src/lib/analysis-v2/online-audit-catalog.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit-static.test.ts](../../../../src/lib/analysis-v2/online-audit-static.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit.test.ts](../../../../src/lib/analysis-v2/online-audit.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/analysis-v2/online-audit.ts](../../../../src/lib/analysis-v2/online-audit.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/phase5-policy.ts](../../../../src/lib/workflow/phase5-policy.ts) | 实现 | 保留原路径及源码身份 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts) | 测试 | 模块三优化回归（`R-41@2.3.0` 刻度、`R-42@2.2.0` 实战 Bracket、`D-14` 清理与终结器泛化） |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts) | 测试 | Hard-10 试点盲评 7 处通用 Bug 修复与正反例回归 |
| [src/modules/deck-analysis/03-review-and-evaluation/discovered-engine-audit.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/discovered-engine-audit.ts) | 实现 | Phase 2 `A-31@3.6.0` 确定性分批审计、跨批义务闭合与 `A-32@4.5.0` 引擎裁决台账 |
| [src/modules/deck-analysis/03-review-and-evaluation/discovered-engine-evaluation.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/discovered-engine-evaluation.ts) | 实现 | Phase 2 `D-14@2.68.0` 条件可达与前提修正、`R-40@2.44.0` 去重上限归属、`R-42@2.5.0` 分档前提联动、`R-43@2.42.0` 差异归因 |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/phase2-engine-discovery.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/phase2-engine-discovery.test.ts) | 测试 | Phase 2 Gate 1–3 离线契约、单节点/分批审计、13 类失败样本与 M2→M3→M4 隐私零泄露回归 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

## 职能单位消费开发轨道 · 2026-12-04

- `REVIEW_WORKFLOW_V3` 和 `runReviewEvaluationWorkflowV3` 显式选择 `BasicAnalysisHandoff@9 → Module3AlignedInput@2`、D-14@1.4.0、R-40@2.4.0 与 R-41@2.5.0。旧入口的 schema 校验保留。
- R-40 按有效单位消费补牌、互动、导师广度和恢复。R-41 的六维结构沿用既有政策；引擎表现区间消费有效可重复补牌单位。
- 新通道字段加入递归玩家输出拦截。九节点工作流使用离线合成契约 fixture 验证，不代表新语义或新输入整链验收。

## 物理来源与访问窗口 · 2026-12-04

Basic@9 不执行旧低生物数快捷规则来免除已声明的置顶组件。未来前提修正须绑定在本次接受台账上。旧入口保留旧行为作控制组，比较命令 `scripts/audit-role-evidence.ts --compare-feasibility <explicit-m1-paths...>` 同时记录封存输出、当前旧输入控制组和变更输入组。该命令将旧语义作为隔离测试 fixture，保留原始身份。

## 职能升级新增实现清单

| 文件 | 作用 |
|---|---|
| `role-effectiveness.ts` | 已支持角色单位分通道聚合及来源 |
| `archetype-finalization.ts` | 已审路线/计划的最终原型，速度独立 |
| `slot-acquisition.ts` | 一来源一槽位的物理匹配，共同样本多路线事件，显式预算和依赖界限 |
| `plan-window-state.ts` | 共享颜色/生命支付及部分区域/保护/恢复条件探针 |
| `__tests__/plan-window-state.test.ts` | 支付、目标、区域、反击限制、非指定放逐、就绪、绑定失败 |
| `__tests__/tutor-access-fixture.json` | 导师费用/去向的原封存局部事实 |
| `__tests__/library-prerequisite-fixture.json` | 已声明置顶组件不得因低生物数自动消失 |
| `__tests__/route-support-fixture.json` | 保护/反击/恢复的原文能力局部 fixture |
| `scripts/audit-role-evidence.ts` | 显式 M1/M2/M3 源身份比较，保留 changed-input 标签 |
| `scripts/audit-archetype-policy.ts` | 原型政策隔离对照 |

Basic@9 的 `accessEventAnalysis` 只评价声明见牌数下的组件访问事件；完整资源、区域和干扰的联合过程仍待完成。`supportWindowAnalysis` 为单异能、声明资源的条件探针，不产生无条件存活概率。新字段均属于内部数据。完整来源及待办见 `docs/references/ROLE_UPGRADE_TRACEABILITY_2026-12-04.md`。

## 去除模式的消费与暴露证据 · 2026-12-04

R-40 保留单解/扫场渠道，并按同一物理牌的 `exclusiveGroup` 在互动总量中选择一次兑现。`wipeExposure` 仅统计本套牌印刷永久物在假想战场区域与选择器的潜在匹配，包含指挥区候选，不包括衍生物或已知实际战场；不推断死亡或实际自损，不另行扣分，避免和 S-21 负协同重复。

比较脚本新增 `--compare-evaluation`，在显式封存 M1/M2/M3 身份上分别计算旧输入控制组和 Basic@9 变更组的 D-14/R-40/R-41。输出包括三栏分数、六维、数值特征变化、政策哈希和实现文件哈希；每副完成时检查实现未在运行中变化。该入口是隔离计算，不替代身份兼容的语义整链验收。

## 计算覆盖与显式免费支付 · 2026-12-04

| 文件 | 作用 |
|---|---|
| `calculation-coverage.ts` | 唯一角色使用目录、已量化计数一致性及正/负/未支持窗口覆盖 |
| `__tests__/calculation-coverage.test.ts` | 真实零收益、去重、条件支付、缺证据和错误政策的回归 |
| `__tests__/free-payment.test.ts` | 主将在场、手牌/颜色/生命、另一物理副本、不能自动换支付、正常 D-14 场景生产 |
| `__tests__/free-payment-fixture.json` | CEDH01 三张原始实卡及源 SHA，未生成语义 |

R-43@2.4.0 / 政策 2.1.0 为新 Basic@9 的显式选择。旧 2.3.0 / 2.0.0 保留。PlanWindowStatePolicy@2 增加放逐与明确的替代施放来源，@1 契约仍可读。覆盖目录、比例、支付凭据和声明区域进入内部交接，玩家只见经过投影的限制说明。24 副兼容测试隔离原始 R-43 函数及当前明确依赖，不能替代全历史工作流回放。


### 导师目标广度消费修正

RoleAggregationPolicy@2 将每条搜索贡献与其自身 definitionId / locator 的目标池匹配，先折算广度后比较同卡替代用途。有效单位保留 effectiveTutorContributions，验证每个物理 Oracle 只选一个贡献拥有者及总量守恒。旧政策摘要保持可读。D-14 支持通过具体搜索引用选择费用/去向，错误引用不借用同卡其他搜索。新增内部字段在公共 API、JSON、Markdown 与分析包边界统一拦截。完整多模式机会及上下文仍在实施。


### 职能产费进入综合评价

R-40 的 Basic@9 分支分别消费持续与爆发职能，R-41 使用显式版本化消费政策，R-43 扰动相应通道。具体参数和计算方法仅保留在本地私有政策与验证记录中。新政策缺少必需通道时明确失败；旧输入继续使用其原版本。完整窗口支付、资源竞争与上下文仍在实施。

角色感知节点通过 NodeCacheDependencies@1 声明政策内容身份，显式回放同时校验输入和政策凭据；历史未声明节点保持原身份。保护使用的量化覆盖与未决对象状态分别保留，不把无正向贡献推断为没有保护能力。

## 来源绑定的抓牌状态转移组件 · 2026-12-05

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/access-window.ts | 确定性消费组件 | 已声明牌库顺序下的来源绑定施放与连续支付，保留物理副本、区域和观察身份 |
| src/modules/deck-analysis/03-review-and-evaluation/dynamic-tutor.ts | 确定性消费组件 | 来源绑定的动态选择、支付、区域移动及进场结算；内部政策与输入仅存本地 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/access-window.test.ts | 测试 | 从本地只读子集消费规则事实；声明局面仅用于运行内状态测试 |

召集支付工具按显式选择保留物理生物的横置状态与法术力余额，允许新受控生物参与并拒绝重复用途；它仅处理所选施放费用，搜索、结算及窗口集成继续由对应执行器负责。

BoundAccessResolution@1 / BoundAccessSequence@1 不增加工作流节点，不产生回合达成概率。组件保留同一状态的费用竞争、回置顺序和连续观察身份；不支持的洗牌、变量、触发和额外条件显式报告。正常 D-14 仍未消费完整状态分布，本组件不能替代该项开发与验收。原始语义、私有政策和运行数据均不进入公开文档。

## 来源绑定的条件访问概率组件 · 2026-12-05

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/source-bound-access.ts | 确定性消费组件 | 以共同资源和可观测信息编译有限访问图，读取本地规则来源，不生成语义或单卡分 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-bound-access.test.ts | 测试 | 本地只读来源、合成局面、有限穷举、支付时序及事件相关性 |

BoundAccessProgram@1 是抓牌程序的共同规则解释，Ordered 执行和条件图均消费该程序。FiniteObservedDecision@2 / SourceBoundDecisionResult@1 与旧研究接口分别声明身份，共用精确数学运算；不升级旧产物。SourceBoundAccessModel@1 / SourceBoundAccessResult@1 只表示声明资源下的访问事件，不是完整回合可行性或工作流 Gate。所有未支持规则和容量失败显式报告，原始图与中间数值不向玩家展示。实际产费、落地时点、持续引擎、恢复和对手条件仍需合入正常 D-14。


## 来源绑定的产费与回合访问组件 · 2026-12-05

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/mana-window.ts | 确定性组件 | 固定来源的施放投入、激活支付、产色选择、物理消耗与回合资源状态 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/mana-window.test.ts | 测试 | 独立只读来源、就绪条件、共享横置、一次性来源及多人抓牌规则 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/mana-source-fixture.json | 本地夹具 | 忽略的封存来源子集，不进入 Git |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-bound-turn-access.test.ts | 测试 | 同一观察分布中的来源到手、土地落地、抓牌施放与路线支付 |

BoundManaSourceProgram@1 / BoundManaResolution@1 显式校验固定版综合规则及牌面、异能和证据绑定。SourceBoundTurnAccessModel@1 / SourceBoundTurnAccessResult@1 / SourceBoundTurnAccessCompiler@1 在共同状态中消费产费和抓牌程序，区别于旧声明资源条件模型。组件保留未支持规则和容量失败，不生成新语义，不升级现有节点身份。它仍未进入正常 D-14；完整组合规则链、主将访问、持续引擎、导师、恢复及对手条件继续开发。内部程序、支付状态与原始数值不进入玩家报告。


## D-14 的新计算契约与显式节点 · 2026-12-05

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/joint-window-contracts.ts | 契约 | 分开声明组件/预算支持、未量化路线执行及原始计算凭据 |
| src/modules/deck-analysis/03-review-and-evaluation/d14-window-evaluation.ts | 私有确定性实现 | 将来源程序、最终台账和同一资源分布对齐，保留逐项未支持原因 |
| src/modules/deck-analysis/03-review-and-evaluation/d14-window-node.ts | 节点适配 | 构造 D-14 的破坏式新版，验证快照数量/区域、台账哈希、规则和回放输出绑定 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-window-evaluation.test.ts | 测试 | 槽位竞争、共同政策、明确零值、未量化与计算 DTO 投影守恒 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-window-node.test.ts | 测试 | 声明式引擎中的来源契约、旧快照的显式开发复用和错误身份失败 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-node-fixture.json | 本地夹具 | 忽略的历史输入及确定性升级，不进入 Git，不生成新语义 |

createD14WindowNode 构造 D-14@2.0.0 / JointFeasibilityReport@2，按政策内容和固定规则分别绑定缓存。旧 @1 契约和 REVIEW_WORKFLOW_V2/V3 保持原身份；新版尚未被当前完整综合工作流选用，后续消费端必须显式迁移，不能把新报告交给旧概率/评分消费端。

原始计算结果在内部完整保留，摘要概率必须与同一计算和政策对应。未接受候选、未知预算、缺少区域/支付程序及真实零结果分别表达；预算或契约失败不会补数。真实封存输入的隔离对照只证明新节点契约与已记录的覆盖缺口，不代表路线可行性、新版整链或 Phase 1 退出。逐组件区域、主将启动、组合步骤、导师/恢复和下游消费仍是当前实施范围。

## 已知来源的启动就绪契约 · 2026-12-05

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/combo-readiness-contracts.ts | 内部契约 | 保留原来源区域、牌面语义、启动费用、条件、步骤及逐项绑定 |
| src/modules/deck-analysis/03-review-and-evaluation/combo-readiness.ts | 私有确定性实现 | 从只读来源编译需求，不产生新语义、分值或组合技出口 |
| src/modules/deck-analysis/03-review-and-evaluation/d14-readiness-contracts.ts | 内部契约 | 显式来源交接、候选变体、共同策略事件族与未计算的执行状态 |
| src/modules/deck-analysis/03-review-and-evaluation/d14-readiness-evaluation.ts | 私有确定性实现 | 将支持的启动需求接入共同资源状态；不支持的前提保留原因 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/combo-readiness.test.ts | 测试 | 原区域/牌面/费用绑定、模板竞争、未知条件及来源伪造 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-readiness-evaluation.test.ts | 测试 | 条件模式、真实产色、共同支付、已知零与未支持的区别 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-readiness-node.test.ts | 测试 | 配置引擎执行、完整上游身份、旧绑定拒绝与输出回放检查 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/combo-readiness-fixture.json | 本地夹具 | 被忽略的只读来源子集，不进入 Git |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/readiness-window-fixture.json | 本地夹具 | 被忽略的历史输入子树，用于隔离计算验证 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/readiness-node-fixture.json | 本地夹具 | 被忽略的原模块二输入；重绑定反例不代表新整链 |

D-14@2.1.0 / JointFeasibilityReport@3 显式核验完整高级交接与 Basic@9 的身份，再投影 KnownComboWindowInput@1；原始来源程序在回放校验时重新绑定。SourceBoundTurnAccessCompiler@2 保留旧编译器身份，状态等价政策内容进入缓存依赖。就绪窗口不是完整执行、获胜、保护或恢复概率。普通 REVIEW_WORKFLOW_V3 尚未切换到新契约；真实完整牌表仍存在容量失败，不把合成局面通过写成 Phase 1 完成。具体证据与限制在本地完整实施对照维护。

## 同状态资源与回放校验补足 · 2026-12-05

SourceBoundTurnAccessCompiler@2 继续补足剩余观察、支付启动与事件槽位的关系，保留不同资源取舍及下一次观察的独立性。单次编译内的资源转移复用不读取历史运行产物、不复用未来概率；内部缓存及容量统计继续受玩家投影拦截。D-14@2.1.0 的回放验证同时核验所选输入/政策指纹及配置窗口全集。此项未改变普通工作流选版或声明完整路线量化完成，完整因素与验证范围保留在本地实施对照。

## 当前父输入的审计闭合与职能上下文证据 · 2026-12-05

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/review-context.ts | 来源验证 | 重建规范快照、复验完整审计并重建确定性台账，绑定当前父交接 |
| src/modules/deck-analysis/03-review-and-evaluation/reviewed-window-node.ts | 显式节点 | 校验当前审计后调用来源就绪计算，保持旧节点与计算组件身份 |
| src/modules/deck-analysis/03-review-and-evaluation/role-context-evidence.ts | 结构证据 | 将主将收益端及接受计划绑定到具体职能异能/指令，保留未落实条件 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-context-fixtures.ts | 合成测试支持 | 新建规范化总体和审计输入，不重标历史产物 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-context.test.ts | 测试 | 当前父交接、快照内容、审计正文、派生摘要及台账的错绑反例 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/reviewed-window-node.test.ts | 测试 | 显式配置执行、来源不符失败与回放校验 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-context-evidence.test.ts | 测试 | 收益方向、换主将、异能/指令错配、条件与计划依赖 |

D-14@2.2.0 / ReviewedJointFeasibilityReport@1 使用内部 ReviewedAnalysisContext@1 回执，内含原计算组件的 JointFeasibilityReport@3。回执必须从当前父输入重建，不能仅凭自身哈希授予消费权限。开发夹具仍不得冒充生产发布或语义验收。新节点可通过显式配置选择，普通 REVIEW_WORKFLOW_V3 尚未迁移。

ReviewedRoleContextEvidence@1 仅表达结构相关性；绑定成功不表示已支付启动、已触发收益或获得额外计分。条件未落实、只有卡牌共现、缺少具体异能引用及被审阅改写的计划均保留覆盖缺口。上下文权重、独占贡献归属与 R-40 实际计分消费仍待接入，未据此改变旧评分。新增内部字段同时进入玩家输出递归拦截。

## 上下文计分及显式工作流消费 · 2026-12-06

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/role-context-contracts.ts | 内部契约 | 职能上下文增量、唯一收益归属及未量化来源 |
| src/modules/deck-analysis/03-review-and-evaluation/contextual-role-effectiveness.ts | 私有确定性实现 | 保留基础记录，按已绑定上下文计算选中使用模式的贡献 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/contextual-role-effectiveness.test.ts | 测试 | 换主将/计划、数量、重复证据、已知零、模式选择与独占收益 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/contextual-workflow.test.ts | 测试 | 实际消费链、来源反例、回放及玩家输出 |

REVIEW_WORKFLOW_V4 显式选择 R-40@2.5.0、R-43@2.5.0 和 M3-HANDOFF@1.2.0。RoleContextEvaluation@1 与 ContributionAttribution@2 保留增量来源和独占归属；原 RoleDeckSummary@1 与离线单卡分保持独立。归属上下文的协同收益不再进入独立协同组、链及相应数值特征；未量化上下文交给 R-43 表达限制。R-40 和交接校验重新核对当前父输入、审计、台账及所选可行性，不能只信任自洽回执。

此工作流是上下文消费的显式升级，仍选用既有 D-14@1.4.0，不代表已迁移到来源就绪报告或完成精确联合概率。旧 V2/V3 不隐式升级。已准备来源卡的隔离消费测试不冒充新语义或真实牌表 Gate；24 副封存输入的组件对照仍有引用和当前审计身份缺口，详见本地完整对照与验证记录。原方案和 TXT 全部范围继续。

## 来源证明的异能引用细化 · 2026-12-06

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/role-ability-scope-contracts.ts | 契约 | 原始异能范围、来源身份和指令细化见证 |
| src/modules/deck-analysis/03-review-and-evaluation/role-context-scope.ts | 确定性组件 | 复验既有固有来源，细化无歧义异能引用，保留条件和计划依赖 |
| src/modules/deck-analysis/03-review-and-evaluation/role-context-scoped-evidence.ts | 来源验证 | 从当前已审父输入生成版本化范围证据，原记录只读 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-context-scope.test.ts | 测试 | 单指令、多效果、多模式、产色选择及来源伪造反例 |

REVIEW_WORKFLOW_V5 显式选择 R-40@2.6.0 和 M3-HANDOFF@1.3.0，消费 ReviewedRoleContextEvidence@2 / RoleContextEvaluation@2。旧 V4 和 Evidence@1 的严格指令引用规则保持不变。只有来源验证通过、单一原子指令且没有竞争模式或未落实条件时，整项异能引用才获得确定性细化；不以卡名、前缀或同 Oracle 共现补匹配。原始引用、指令、来源范围及绑定见证内部保留，回放重新校验父输入。产色选择与效果模式分开，超载等竞争模式保留未量化。新增凭据和派生字段加入递归隐私拦截。

当前仍使用旧 D-14@1.4.0；真实回合、启动/执行/保护/恢复联合计算及当前审计兼容的整链没有因引用细化而完成。完整原方案、TXT 补充及 Phase 2 继续实施。

## 确定性资源边界比较 · 2026-12-06

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/resource-frontier.ts | 确定性数学组件 | 按精确分组求安全整数资源向量的极大元，保留原输入顺序和重复项首个见证 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/resource-frontier.test.ts | 测试 | 有限二维子集、三维有序三元组的穷举对照、资源权衡、预算传播与非法坐标 |

来源访问编译器的新版本在清理和重置后的边界使用该组件，保持原支配条件；不跨受保护区域分组比较。按字典序先处理可能的支配者，只与当前极大元比较，调用方比较预算继续生效。组件政策身份进入来源编译输入，旧版本回放路径不变。动作重排仍须保留首次达成目标时的完整辅助收益，不能仅核对目标概率。

槽位匹配复用只保存同一事件、相同物理候选资格图的最大匹配数，使用有界 LRU。当前区域与乐观可达性仅在全部资格边相同时共享结果，费用、生命、剩余观察次数及未来概率独立重算。无访问程序的闭合语法另用乐观产费上限取得总法术力获取下界：放宽永久物部署、就绪及竞争模式，库内组件产费源免费计入；与颜色获取下界取最大值而非相加。有限费用、混合/生命支付、组件区域和初始手牌状态对照未优化编译器；不据此宣称完整路线执行已建模。

待观察阶段还可在全部事件均为目标、且乐观获取下界已超过待抽与未来自然抓牌总量时，合并必败分支。存在独立辅助事件时保留原分支，防止丢失辅助收益。相关反例及有限世界对照覆盖开局观察和不同初始手牌。新增编译政策字段同时进入玩家输出递归拦截。

### 职能投射变更后的显式测试输入

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-fixture-rebuild.ts | 测试支持 | 在已声明的隔离契约测试中重建过期的确定性基础投射，保留原始来源和静态事实身份 |

D-14 窗口与来源就绪节点测试显式选择该重建步骤；历史 JSON 不修改，过期职能投射直接进入当前运行时仍须失败。静态特征、规则依赖或源绑定不一致时不重建。此帮助函数不进入产品运行时，也不授权重绑历史语义审计或冒充新整链。

## 互斥模式的显式消费升级 · 2026-12-06

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/role-mode-contracts.ts | 内部契约 | 可选能力全集、选中与未选使用、未量化边界及合法选项基数 |
| src/modules/deck-analysis/03-review-and-evaluation/role-mode-allocation.ts | 本地私有实现 | 核对牌面选项、绑定指令、枚举合法组合并保留来源及数值归属 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-mode-allocation.test.ts | 测试 | 单选、多选、条件扩张、同模式独立收益、来源冲突及预算失败 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/modal-source-fixture.json | 本地忽略夹具 | 单张已有来源子集，供隔离消费验证，不是玩家牌表或新语义 Gate |

REVIEW_WORKFLOW_V6 显式选择 R-40@2.7.0、R-43@2.6.0、M3-HANDOFF@1.4.0。旧 V2–V5 的入口和选择不变。角色事实保留全部潜在能力；数值聚合按来源证明的合法组合分配，未选模式与无法证明的模式分别记录。仅已有数值消费且实际产生新增贡献的职能可以取得独占协同归属。尚未消费的通道保留其独立协同，不能提前扣除。回放及最终交接重建当前父输入和分配结果，内部新字段继续递归拦截。

这是确定性结构分配，不是实战行动策略、可达概率或完整新评估整链。完整 Phase 1、原附件和 TXT 保持既定范围；Phase 2 的新语义须先独立模拟并经所有者检验，真实模型 API 测试等待另行明确指令。

## 显式固定策略抽样与来源覆盖 · 2026-12-06

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/seeded-policy-evaluation.ts | 数学实现与内部契约 | 固定种子、整数概率质量、共享世界的路线并集、完整试验、声明的同时误差区间及保留输出重验 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/seeded-policy-evaluation.test.ts | 合成测试 | 精确小世界、相关事件、策略差距、覆盖率、重复性、伪造区间、非法策略和预算失败 |
| src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-policy-sampling.test.ts | 来源契约测试 | 同一合法转换核的按需展开、精确对照、共享牌与支付、样本身份和预算 |

本地私有 source-bound-access 提供独立选择的 SourceBoundTurnSampling@1/@2 方法和 SourceBoundTurnPolicyEstimate@1，执行前声明策略、种子、试验数、区间方法与总预算；不先生成完整精确图，不在精确失败后截断或回退。旧精确入口保持原选择。抽样区间仅约束声明策略和支持模型；最优策略差距和真实模型简化误差另列为未量化。每个窗口是各自的条件模型，不宣称跨窗口共用一条策略轨迹。

本地 mana-window 增加显式 BoundManaSourcePolicy@2 / BoundManaSourceProgram@2，核对基本地类别、完整原文选项、固定单色或 choose-one 指令、费用及同一实体横置，支持规则授予的双色地产费。未选择的新政策不改变旧程序和旧身份。进场替代、检索和其他不支持动作仍单列。此方法目前是隔离计算通道，正常工作流及评分消费尚未迁移，不记为完整 Phase 1 或新语义 Gate 通过。

玩家输出递归拦截新增抽样字段，并拦截字符串中的内部 DTO 标识和序列化内部字段，覆盖 JSON 字符串和 Markdown 代码块。参数、牌表和逐卡输出留在忽略路径。

### accepted 来源的正式估算节点

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/d14-sampled-contracts.ts | 内部契约 | 显式方法配置、条件估计报告、路线族、区间/种子/投射/窗口一致性 |

D-14@2.3.0 / JointFeasibilityReport@4 使用独立 sampledReadiness 输出通道，输入完整 Basic@9、Advanced@4、FinalLedger 与固定规则，配置显式声明样本/种子/区间/每窗口预算和产费政策。节点内容缓存绑定配置、规则与方法政策；重验父输入、源程序、源模型、路线、动作目录和完整窗口。来源准备与旧精确求解分开，旧 @2.1/@2.2 不改身份。路线族由每条完整试验的同一终态产生，不合并独立边际概率。没有 accepted 事件时不调用抽样，保留拒绝/未决及未量化。

声明工作流已有正负配置执行测试；这是独立确定性节点的正常配置生成能力，不是主 REVIEW_WORKFLOW_V6 的消费迁移，也不是新语义整链。下一步仍须迁移评分/归因消费者，继续固定 Phase 1 必需项。

### 主评估声明流程的估算信息消费

REVIEW_WORKFLOW_V7@7.0.0 显式选择 D-14@2.4.0、R-40@2.8.0、R-43@2.7.0、M3-HANDOFF@1.5.0；其余版本及 V2–V6 的选择不变。D-14 保留原结构报告的身份并另写 JointFeasibilityReport@4，方法/规则/配置进入缓存内容；V7 的 Phase 1 入口只接受显式审阅包，不发起模型调用。R-40 要求单独报告通道并重验来源，在内部特征中保留估算；R-43 使用动作和路线覆盖区分部分量化，追加面向玩家的定性范围说明。交接再次重验配置与源模型，不能无校验上下文接受嵌入报告。

此项是主流程的信息与覆盖消费。R-41 的六维强度和旧结构可行性仍保留各自计算身份，没有把启动概率替换为完整路线概率或直接加进分数。完整数值消费、过滤/其他区域访问与实际共享场景仍是固定必需项；不得把这一迁移记为 Phase 1 完成。报告与分析包通过既有显式版本接收 V7 的玩家安全投射，内部抽样字段不透出。

### 过滤的实际数值消费

REVIEW_WORKFLOW_V8@8.0.0 显式选择 R-40@2.9.0、R-41@2.6.0、R-43@2.8.0、M3-HANDOFF@1.6.0；D-14 沿用 V7 的 @2.4.0。RoleFilteringConsumptionPolicy@1、RoleNumericConsumptionPolicy@2 和 RoleContextScorePolicy@3 集中并绑定本地下游消费政策，不修改固有 RoleEffectivenessPolicy@1、卡库或单卡分快照。

过滤按已有来源绑定的有效单位形成内部顺滑度特征，进入 R-41 稳定性既有资源预算；不会增加净手牌补充、持续抓牌引擎、资源压力或直接改变 Bracket。已充分覆盖的预算不重复累加。跨通道合法模式分配和上下文归属使用相同消费目标，未产生边际贡献的增强不吸收独立协同；其他区域访问仍不提前取得数值归属。R-43 和报告说明选牌与获得牌张不同，内部政策和派生数值继续禁止透出。

V7 及更早版本保留原节点/缓存选择。V8 的源校验、阶段配置、角色投射、报告和分析包实际贯通。当前仍是结构启发式，真实使用窗口和其他区域资源访问评价须继续；完整 Phase 1 不能因此退出。

### 区域访问的来源结算与实际使用状态链 · 2026-12-07

| 路径 | 类型 | 范围 |
|---|---|---|
| src/modules/deck-analysis/03-review-and-evaluation/resource-permission-contracts.ts | 内部契约 | 来源模式、精确许可成员、费用/期限/产色权限、物理状态及可机械核验的使用链 |
| src/modules/deck-analysis/03-review-and-evaluation/resource-permission-window.ts | 本地私有实现 | 完整原文/AST/模式绑定，来源支付和实际放逐，同回合许可使用与产费共用状态 |

ResourceAccessGrantProgram@1 / ResourcePermissionGrant@1 / ResourcePermissionSequence@1 以当前明确牌序和规则版本计算单选来源模式。授予许可时来源费用真实消耗，来源移至坟场，实际牌库对象移至放逐；许可数量不自动等于实际使用量。期限与任意颜色支付权限从完整原文复核，不能把“可按任意颜色支付”当免费。选择异能之外的额外条款、未知进场/触发/背景影响不忽略。

使用链从来源输入重新计算，不接受任意伪造 grant DTO。受支持的同回合普通费用产费来源、下地、施放、激活与牺牲共用现有 mana-window 状态，记录实体使用和每步状态哈希，重复使用、错误成员、错误下地次数、费用不足以及断链失败。免费/特殊支付、对手完整牌库、跨回合使用及其他法术完整结算仍须后续程序；本组件不将它们默认为零，也未把许可容量直接送入 R-40 评分。主 D-14/R-40 的进一步场景消费仍是必需工作。

### 区域许可的特殊支付与条件使用分布

本地私有支付和执行程序新增显式版本，核对免费施放、支付颜色权限及激活费用的不同语义；旧选择与历史身份保留。新版重放保留不同支付历史，后续动作只能延续已经选择的状态链。通用契约位于 resource-permission-contracts.ts，合成性质回归位于 access-window.test.ts，玩家输出递归拦截同步。

本地私有资源许可内核支持独立选择的条件策略模型，可复用通用精确小图与固定种子抽样验证。内核先固定来源支付，随后观察实际放逐成员，再按声明策略使用；组件资格、实体数量、区域和所需费用在同一状态中核验。来源快照在按需展开前冻结，预算耗尽失败，不交付截断概率。来源结算、条件分布、正常 D-14 节点及最终数值消费分别记录，不能相互替代验收。实现与量化证据留在本地忽略记录。

### 正常声明流程的区域许可时间线

REVIEW_WORKFLOW_V9 显式选择升级的来源许可方法及 JointFeasibilityReport@5；独立 D-14 节点与主流程的双报告节点分别版本化。自然到达、来源施放、实际放逐、合法使用与后续回合共用一份物理状态；区域、费用、下地和许可期限不能通过静态单位替代。旧方法仍使用原契约，旧工作流拒绝新版选择。

R-40、R-43 和交接同步验证当前父输入、源程序和配置，并把条件估算及覆盖信息交给既有玩家安全报告投射。新内部状态和决策见证不进入玩家输出。当前接入证明配置、信息消费和正常数据流；区域访问的最终数值贡献及唯一归属仍须另行完成，不能因报告接入而记为完整 Phase 1。


### 正常声明流程的区域访问数值与归属

REVIEW_WORKFLOW_V10 显式选择新的来源绑定资源参考和相应消费版本；保留手牌补充、区域访问及其上下文证据的不同身份。合法模式分配、贡献归属、评分、稳定性、交接与报告安全投射均消费同一来源结果，旧选择不改。无法完整表达的支付有明确覆盖范围，不能冒充已实现收益。

来源、政策、契约、manifest 与缓存选择同步；新增嵌套与序列化隐私回归。详细方法、参数、真实案例及验证留在本地忽略记录。直接顶牌、其他来源、重复使用和完整真实输入闭环仍属于必需工作，不因局部消费宣称阶段完成。


### 顶牌职能输入的版本边界

新的基础顶牌投射以 RoleEvidence@2 明确区分来源记录。现有模块三入口在相应消费适配前显式拒绝该版本；不把新顶牌职能当作零贡献或沿用旧政策宣称已完成分析。旧 RoleEvidence@1 的声明流程保留。


### 顶牌职能的显式正常消费

REVIEW_WORKFLOW_V11 显式消费 RoleEvidence@2，版本化区分来源职能、参考场景与实际联合可达性。模式、上下文归属、评分、稳定性、交接和报告同步选择对应契约；精确绑定且已接受的计划可提供本职能窗口。未知覆盖保留，内部来源窗口与派生结果不进入玩家输出。旧声明版本保留。此交付不是完整 Phase 1 或语义验收，完整必需场景继续实施；量化证据和方法留在本地忽略记录。


### 声明护航/恢复的独立计算节点

现有 d14-window-node.ts 与 d14-sampled-contracts.ts 增加独立的来源支持契约，复用当前接受的来源事件及自然到达、部署、区域和支付状态。启动、保护或恢复与再次启动预算不能重复使用同一资源；未知规则和不完整接受变体显式失败。节点保留完整输入、规则与政策缓存身份，并阻断内部结果进入玩家输出。该计算仍是声明单次干扰的条件模型；尚未合并进主评估消费，不代表无条件存活率、整条路线执行或 Phase 1 完成。详细方法与量化证据留在本地忽略记录。


### 共享支持结果的正常声明消费

REVIEW_WORKFLOW_V12 显式将来源支持计算接入特征、覆盖说明和交接，源结果及所选配置在各消费边界重新核验。条件支持与启动就绪保持不同含义，不直接形成额外强度奖励或无条件存活率；玩家只接收有边界的定性说明。旧工作流保持原选择。实现复用现有工作流、特征、置信度和交接文件，内部记录完整保留，原必需场景及真实固定输入退出继续实施。


### 导师搜索的独立来源就绪契约

现有来源执行、窗口评估与节点契约增加显式导师选择。完整静态目标事实与运行时实际牌库分别校验，搜索、支付、区域变化及后续真实抓取共用物理状态；不完整或不支持的机制保留覆盖边界。新独立节点不自动升级旧主流程，后续仍需对应消费契约。实现与验证复用现有归属文件，私有方法、数据与量化证据留在忽略记录。


### 导师与条件支持的正常主流程消费

REVIEW_WORKFLOW_V13 显式消费当前搜索来源与支持方法，保持启动就绪、指定干扰支持和完整路线执行的边界。导师目标与区域、共享支付、已接受事件以及来源程序在特征和交接重新校验。旧消费者拒绝新配置；玩家只获得明确覆盖范围的定性结论，不把就绪概率直接作为新评分奖励。实现复用现有节点、契约和工作流文件，完整数据及量化方法留在本地忽略记录。


### 单张窄搜索的版本化完整消费

REVIEW_WORKFLOW_V14 显式选择扩展搜索语法，核验打印品质与实际 selector 等价、来源数量、揭示对象及目的地。以新的来源内核和方法契约接入就绪、声明支持、特征、归因与交接；旧选择保留接受范围和哈希身份。实现及回归复用现有映射文件，私有 fixture、方法与性能证据留在忽略记录。必需进场/激活/重复动作继续实施。


### 导师来源静态准备的等价复用

来源执行器预先验证并保存不可变程序，复用完整输入指纹的静态准备；每次调用继续校验当前物理状态、费用、区域和目标，不缓存动态成功结果。现有显式模型工厂接入复用，完整回执和估计结果与原路径等价。代码与回归沿用已有映射文件，私有方法细节与实测记录留在忽略目录；方法与节点版本不因纯计算复用而重标。


### 永久物导师的生命周期消费

REVIEW_WORKFLOW_V15 显式选择来源绑定的进场与激活搜索。部署、横置、消耗和重复费用进入同一物理状态；新鲜指挥区先核对身份，实际施放历史独立保存。独立节点、主流程、特征、归因及交接校验完整来源；旧选择保留边界。仍明确区分起始框架、条件支持和完整路线，私有量化方法及来源留在忽略记录。


### 来源起始帧的当前区域检查

沿现有组合前提与来源内核实现，逐张核对实际区域、物理数量、牌面、控制时机与剩余启动支付，保留原手牌检查边界。新方法显式绑定原始来源事件，当前内核与正常 D-14 投射分别记录，不把条件帧检查当完整路线或未知部署已支持。私有来源、方法细节与验证在忽略记录，既有映射路径不新增模块入口。


### 原始来源区域的正常估算消费

REVIEW_WORKFLOW_V16明确选择逐卡来源区域与启动前提，在同一物理到达和支付模型中消费。新观察策略保留剩余颜色需求，等价类额外保留当前来源谓词需要的名字与牌面类别；有完整Oracle参考，容量失败显式终止。旧方法保持身份，未支持的部署、复杂前提和恢复重验继续单列，不把供应好的状态当实际搭建已完成。实现复用既有映射文件，方法和实测留在私有忽略记录。

### 恢复后的物理状态与再次启动

REVIEW_WORKFLOW_V17显式选择恢复后的物理重验。指定移除对象、来源消耗、返场后的控制历史、真实生命和剩余支付贯通当前帧；未知战场效果明确拒绝。单次恢复窗口与持续引擎、未完成的部署及其他共享支持动作分开验收。实现沿用既有映射文件，量化政策及案例留在私有忽略记录。

### 响应支付后保留实际组件

REVIEW_WORKFLOW_V18显式选择反击／保护的物理支付，保留各实体的支付资格，并在响应后重验组件和源前提。原始起始帧支付与剩余条件检查分别执行，避免重复扣费。配置、特征、归因和交接一致绑定新方法；旧方法保持回放身份。既有映射文件复用，私有输入、方法细节和实测留在忽略记录。

### 组件部署与指挥区施放内核

沿既有访问、资源与来源内核文件补充完整的本体部署程序，实际支付、主将历史及进场／控制状态贯通回合动作。未执行的激活能力保持未兑现；未知触发、替代和持续义务严格拒绝。原语与回合内核已独立验证，正常D-14投射和新消费版本仍待接入，不以旧主链回归代替完成。新增内部标识进入递归隐私拦截，私有来源和验证继续忽略。


### 组件部署的正常流程接入

显式新版工作流接入组件部署和共同资源状态，并允许不声明对手威胁。内部契约、消费者与报告版本同步，旧交接身份保留；来源、缓存和玩家嵌套输出继续严格核验。复用既有映射文件，私有方法、输入和实测留在忽略记录。此项不代表完整阶段或生产验收。


### 堆叠职能因素的消费

显式新版交接与工作流消费来源绑定的堆叠因素，保留条件、派生贡献和唯一归属；旧生产器与消费者保持身份。报告和分析包沿用安全投射，新增标识进入递归拦截。详细方法、真实输入和差异归因留在私有忽略记录，不代表整体阶段或生产验收。

### 生命周期职能的正常消费

显式新工作流消费加速、限制和恢复的模式记录，维持主将/计划上下文、唯一收益归属和覆盖检查。已审自身冲突只沿已有扣减路径计入；当前与旧入口分别验证。报告和分析包同步显式消费者与递归隐私边界，方法与真实输入保留私有记录，本项不代表完整阶段或生产验收。


### 条件职能的版本化交接

显式消费者区分已知不可用与尚未量化的条件职能，沿用现有状态方法与唯一贡献归属。来源绑定、覆盖、缓存及旧版本复验同步；原需求总核对仍决定阶段退出。


### 条件就绪的评估消费

显式新版工作流将来源绑定的条件就绪参考接入路线归属与计划评估，区分未量化、零估算及未接受规则；保留共享贡献与旧版本。内部契约、父数据重算、缓存和隐私同步，具体方法及数值验证仅存私有记录。


### Bracket的条件窗口证据

显式新分支将Bracket的时间依据绑定到已接受路线的条件来源帧；预算与旧代理不当作执行证明。目录下限与强度分独立边界保留，来源证据、节点回放和最终交接分别重算；详细方法与验证数据存私有记录。

### 递增抓牌的实际消费

显式新版工作流将来源绑定的递增抓牌参考接入补牌及引擎贡献，保留其他异能的独立归属。覆盖统计、父输入重算、节点及交接身份同步；条件容量与真实触发次数、路线执行概率分别表达。详细方法和差异归因仅存私有记录。

### 触发抓牌的实际消费

显式新版工作流接入触发条件、次数限制及资源负担的职能贡献，保持其他职能和重复收益的归属。内部契约、覆盖、缓存及交接版本同步，旧版本保留身份；结构性比较不称为对手选择概率或真实对局收益。详细方法与差异验证仅存私有记录。

### 导师事实的消费边界

显式新版复核流程消费绑定的导师去向，按来源自身的进场事件保留相应访问，额外或未量化支付交给独立状态评价。输入对齐、可行性节点和特征聚合均拒绝版本混用；覆盖、证据归因及交接重算同步。玩家输出递归检查覆盖新增事实字段及其序列化契约标识；复杂支付的完整评价继续待办。

### 永久物导师的可选搜索与实际支付

显式新版状态编译器和计算节点支持绑定的单张可选搜索、条件展示及逐次物理弃牌支付，保留原语义、旧编译结果和规则身份。支援、特征、置信度及完整复核交接已通过对应新版接入；方法、缓存和父输入重算同步，旧入口拒绝混用。小规模条件模型区分抽样误差与策略差距；其他动态支付与目标限制继续待办，详细验证与来源仅存私有记录。

### 动态导师的声明式消费

独立版本的复核声明接入动态费用、物理牺牲、目标选择及已绑定自身进场结算。临时特征和入场凭据随同一资源状态传递；离场、重新进场和跨回合分别清理。支援与起动检查使用显式选择的方法，旧入口拒绝新状态。完整流程、来源重算、失败记录及验证范围在本地私有验收记录维护；不将合成契约验证标记为真实牌表或模型验收。

### 固定策略的延迟求值

独立内核与复核声明按当前观察和终止收益排序，避免为排序展开未选中的后继节点。新方法使用声明的边与编译预算，容量失败不返回部分估计；旧方法和缓存身份保留。完整来源输入的确定性生产、条件窗口的实测与语义来源兼容性分别记录，性能和精度验收仍以私有证据及未结项为准。

### 抽样机会分支与预先预算

显式新版声明按需实现已抽中的机会后继；完整机会权重、物理数量及容量计数保留。仅在支持规则无法区分且无动态搜索时允许合并机会类别，有动态搜索仍保留对应身份。新建内部预算规划文件已进入实现映射，在观察抽样结果前固定样本数和精度声明，超容量明确失败。资源许可复用同一战场生命周期验证；旧工作流及政策身份保持原选择。具体方法、参数、真实输入和验证结果仅存忽略记录，本项不代表整体阶段或新语义验收。

### 额外施放费用的独立执行

新增内部来源程序将额外施放支付与搜索结算连接到同一物理状态，保留完整来源和规则版本，未建模的离场义务明确拒绝。普通搜索的新显式版本核对目标描述与原选择器的一致性，保留已有支付负担；旧编译与结算身份不变。新增文件已忽略并登记映射，内部标识加入玩家内容拦截。本项为独立计算原语；正常概率窗口和消费版本的接入仍待完成，不能以此证明完整路线可达。

### 额外导师支付的正常声明消费

后续显式新版声明已将额外导师、素材部署与普通搜索的更新接入同一回合内核、概率节点和共享支援，再交给特征、归因及报告消费。实际费用、移区、次数及物理组件约束在同一状态中执行；结构上无法满足的共享物理槽位保留对应事件，并按规则证据处理动作规划。新版本同步来源、政策与缓存身份，旧工作流保持原选择。真实输入的来源目录与合成契约窗口、完整正常流程分别验证，不把固定策略或开发抽样当作完整对局模拟；私有证据和未结项继续决定阶段退出。

### 选择与牌库位置的独立执行

`selection-access.ts` 与 `__tests__/selection-access.test.ts` 登记为本模块的来源执行与回归文件。显式后续内核保留来源费用、结算顺序和可观测信息边界；早期版本继续使用原选择。此计算通道尚待正常声明流程与下游契约接入，不能据此宣称完成完整职能或阶段验收。详细机制、数值、规则来源和未结项仅存于本地忽略记录。

后续显式声明已把该执行接入正常就绪、共享支援、特征归属、证据诊断、交接及报告消费。纯选择进入来源目录，同牌面条款由完整程序执行；输入、政策、节点、缓存及新旧消费者身份分别校验。合成完整声明与当前固定输入的静态对照分别保留，不冒充真实语义整链。未支持的必需机制及单卡协作整定继续实施，完整阶段未据此退出。
### 触发机会记录的正常消费

显式后续复核版本消费新的来源职能记录，保留费用、条件、模式归属与声明活动参照之间的区别。特征、证据诊断、完整交接和报告同步选版，旧声明继续按原身份复验。结构参照不等同于实际对手活动，未知机制及完整阶段退出仍按原规格核验；私有方法与量化证据不进入此清单。

### 可变支付与已声明模式的访问消费

`modal-selection-access.ts` 登记为本模块内部来源执行文件。后续显式声明将施放时的可变支付、模式和目标绑定到同一物理状态，再按原文顺序结算。所选模式之外的效果保留覆盖边界；就绪、共享支援、特征、证据归因和交接分别绑定新版本，早期声明继续沿用原身份。完整职能与阶段退出仍按私有逐项证据核验。
### 逐牌选择与自然阶段职能的消费

新版复核声明消费相应的逐牌选择和自身阶段记录，保持支付范围、条件参照及实际可达性计算之间的来源区别。特征、诊断和完整交接分别核对新旧契约与政策，未实际执行的持续引擎不能凭参照被标为已执行。旧复核身份保留，完整阶段退出继续按逐项证据核验。

### 持续来源的显式阶段执行

`scheduled-draw-access.ts` 与 `__tests__/scheduled-draw-access.test.ts` 登记为来源程序及其规则回归。后续显式声明把受支持永久来源的部署、普通回合阶段、真实抓牌记录和逐牌支付接入同一物理状态；就绪、共享支援及下游消费者分别绑定相应契约。对手行动和未声明模式不自动兑现，历史声明保持原身份。完整阶段退出、覆盖边界与量化证据继续在本地私有记录核验。

### 装备来源的死亡抓牌执行

`attachment-draw-access.ts` 与 `__tests__/attachment-draw-access.test.ts` 登记为绑定来源执行及其回归。显式后续声明按同一实体、资源和时间线执行来源部署、装备支付、受支持目标的状态动作和死亡抓牌；后续特征与报告同步选择对应契约。完整覆盖和阶段退出以本地私有证据为准。

### 补牌与过滤的来源收益归属

`role-benefit-ownership.ts` 与 `__tests__/role-benefit-ownership.test.ts` 登记为已选来源收益的归属原语及回归。同一来源指令只保留一个归属，不同来源指令保留独立贡献；调用方仍负责合法模式选择和源绑定。该原语尚待显式正常消费者接入，不能据此记为主流程修复完成。内部回执及派生字段由玩家投射守卫拦截。

### 独立来源收益的正常消费

显式 Review40／Report32 将来源指令归属用于模式选择、上下文、特征和稳定性消费，并同步证据诊断、交接与报告。内部归属回执及派生值以源重算核验，保持玩家投射隔离；历史声明保持原身份。详细方法、参数、验证与阶段剩余项仅存于本地私有记录。


### 保护装备的显式状态执行

`equipment-protection.ts` 与 `__tests__/equipment-protection.test.ts` 登记为来源绑定的装备部署、转移、目标合法性和启动检查。该原语按真实物理对象保留附着、共享支付及离场后的附着清理；已成立的保护与响应时转移分开。当前仅为显式动作执行，尚未接入正常估算声明，不记为整体阶段完成；具体适用范围和私有证据留在本地记录。


### 装备保护的来源与声明节点

现有来源内核、法术力就绪检查、起始帧及D-14契约增加显式后续选择；`__tests__/equipment-source.test.ts` 登记来源时序、共享支付和小规模精确参照。新增 `targeted-counter-protection.ts` 保留受支持目标保护响应的完整结算效果及物理对象状态。已有工作流保持原选择，完整消费者迁移与阶段验收仍在进行；算法和量化证据只存本地私有记录。

### 装备来源的完整消费声明

`__tests__/equipment-consumer.test.ts` 登记来源人口、后续复核与报告声明的一致性及玩家投射边界。完整消费者显式选择对应基础投射、就绪与共享支持契约；交接重算保留相同选择并拒绝错配。旧声明和历史产物不改绑，具体排序、方法和验收证据仅存本地私有记录。

### 单次估算内的图复用

`shared-policy-kernel.ts` 提供显式的单次评价图复用原语，保留采样器独立试验计数和节点/策略稳定性核验。`__tests__/shared-policy-kernel.test.ts` 覆盖累计观察预算、跨评价隔离与完整估计一致性。执行回执独立版本化；正式工作流接入须另行显式选版，不能据原语测试宣称已经切换所有消费者。

### D-14 复用执行的独立生产契约

`d14-reusable-node.ts` 提供独立声明的复用估算生产端，将来源模型结果与各窗口的执行回执完整绑定。`__tests__/d14-reusable-node.test.ts` 覆盖来源重算、概率一致性、错配与漏窗口拒绝、预算缓存身份及玩家输出隔离。原生产端继续使用原执行方式；完整消费者和共享支援迁移状态见本地私有记录。

### 复用执行的完整声明流程

基础阶段传输修订的编码标签和副类别条目同样属于内部数据，递归玩家投射检查覆盖字段、序列化字符串及裸契约名称；不新增玩家展示入口。

`d14-reusable-support-node.ts` 与 `__tests__/d14-reusable-support.test.ts` 覆盖共享支援复用执行及来源回执。`reusable-workflow-v1.ts` 通过声明式桥接将模型结果交给确定性评分节点，并在最终内部交接保留执行依据；`__tests__/reusable-workflow.test.ts` 验证完整复核/报告流程、来源重算、执行篡改拒绝及玩家输出隔离。新执行工作流与原计算契约的身份分别保留，原流程不自动切换。
### Current numeric role scoring handoff

`numeric-role-consumption.ts` validates the current basic handoff and consumes numeric role references, including provisional values. Review44 for BasicHandoff@7 supplies the same bound evaluation to D-14@2.67.0 and R-40@2.43.0. D-14 uses it for plan-aware draw, sustained-ramp and interaction adequacy diagnostics; R-40 uses it for feature aggregation. R-40 recomputes D-14 from the current parents and the same evaluation before continuing. R-41@2.12.0 consumes the resulting features, while R-43@2.41.0 carries the provisional status and sensitivity into evidence notes. M3-HANDOFF@1.40.0 and Report35 preserve the version chain. The current route requires no D-14 sampling profile. Review43 remains separately available for BasicHandoff@9 runs with full sampled-window context and R-40@2.42.0. Provisional values never create mechanism evidence, and player projections do not expose the internal evaluation.

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/audit-archetype-policy.ts](../../../../scripts/audit-archetype-policy.ts) | `command` | `module-owned` |
| [scripts/run-module3-v2-review.ts](../../../../scripts/run-module3-v2-review.ts) | `command` | `module-owned` |
| [src/lib/__tests__/phase5-policy.test.ts](../../../../src/lib/__tests__/phase5-policy.test.ts) | `test` | `shared-original` |
| [src/lib/analysis-feasibility/finite-access-policy.test.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-feasibility/finite-access-policy.ts](../../../../src/lib/analysis-feasibility/finite-access-policy.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-feasibility/finite-decision.test.ts](../../../../src/lib/analysis-feasibility/finite-decision.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-feasibility/finite-decision.ts](../../../../src/lib/analysis-feasibility/finite-decision.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/__fixtures__/candidate-plan-fixture.ts](../../../../src/lib/analysis-v2/__fixtures__/candidate-plan-fixture.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/analysis-candidate-pool.test.ts](../../../../src/lib/analysis-v2/analysis-candidate-pool.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/analysis-candidate-pool.ts](../../../../src/lib/analysis-v2/analysis-candidate-pool.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/candidate-plan.test.ts](../../../../src/lib/analysis-v2/candidate-plan.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/candidate-plan.ts](../../../../src/lib/analysis-v2/candidate-plan.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/complete-ledger-node.test.ts](../../../../src/lib/analysis-v2/complete-ledger-node.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/complete-ledger-node.ts](../../../../src/lib/analysis-v2/complete-ledger-node.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/final-ledger.test.ts](../../../../src/lib/analysis-v2/final-ledger.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/final-ledger.ts](../../../../src/lib/analysis-v2/final-ledger.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/online-audit-catalog.test.ts](../../../../src/lib/analysis-v2/online-audit-catalog.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/online-audit-catalog.ts](../../../../src/lib/analysis-v2/online-audit-catalog.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/online-audit-static.test.ts](../../../../src/lib/analysis-v2/online-audit-static.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/online-audit.test.ts](../../../../src/lib/analysis-v2/online-audit.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/analysis-v2/online-audit.ts](../../../../src/lib/analysis-v2/online-audit.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/phase5-policy.ts](../../../../src/lib/workflow/phase5-policy.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/access-window.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/access-window.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/attachment-draw-access.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/attachment-draw-access.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/bracket-readiness-evidence.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/bracket-readiness-evidence.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/calculation-coverage.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/calculation-coverage.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/combo-readiness.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/combo-readiness.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/contextual-role-effectiveness.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/contextual-role-effectiveness.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/contextual-workflow.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/contextual-workflow.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-readiness-evaluation.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-readiness-evaluation.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-readiness-node.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-readiness-node.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-reusable-node.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-reusable-node.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-reusable-support.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-reusable-support.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-window-evaluation.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-window-evaluation.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-window-node.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/d14-window-node.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/equipment-consumer.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/equipment-consumer.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/equipment-protection.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/equipment-protection.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/equipment-source.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/equipment-source.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/free-payment.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/free-payment.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/joint-feasibility.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/m3-optimization.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/mana-window.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/mana-window.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/phase2-engine-discovery.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/phase2-engine-discovery.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/pilot-fixes-regression.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/plan-window-state.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/plan-window-state.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/readiness-value-consumption.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/readiness-value-consumption.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/resource-frontier.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/resource-frontier.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/reusable-workflow.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/reusable-workflow.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-audit-and-ledger.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-context-fixtures.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-context-fixtures.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-context.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/review-context.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/reviewed-window-node.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/reviewed-window-node.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-benefit-ownership.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-benefit-ownership.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-context-evidence.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-context-evidence.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-context-scope.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-context-scope.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-fixture-rebuild.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-fixture-rebuild.ts) | `test-support` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-mode-allocation.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/role-mode-allocation.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/scheduled-draw-access.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/scheduled-draw-access.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/scoring-and-privacy.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/seeded-policy-evaluation.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/seeded-policy-evaluation.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/selection-access.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/selection-access.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/shared-policy-kernel.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/shared-policy-kernel.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-bound-access.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-bound-access.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-bound-turn-access.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-bound-turn-access.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-policy-sampling.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/source-policy-sampling.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-interval-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-power.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/structural-power.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/test-fixtures.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/top-selection-consumption.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/top-selection-consumption.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/top-selection.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/top-selection.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/__tests__/workflow-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/access-window.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/access-window.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/additional-cost-tutor.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/additional-cost-tutor.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/attachment-draw-access.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/attachment-draw-access.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/combo-readiness-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/combo-readiness-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/combo-readiness.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/combo-readiness.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/dynamic-tutor.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/dynamic-tutor.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/equipment-protection.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/equipment-protection.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/mana-source-compiler.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/mana-source-compiler.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/mana-window.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/mana-window.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/modal-selection-access.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/modal-selection-access.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/resource-permission-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/resource-permission-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/resource-permission-window.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/resource-permission-window.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/scheduled-draw-access.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/scheduled-draw-access.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/selection-access.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/selection-access.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound-access.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound-access.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/access-compiler.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/access-compiler.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/contracts-and-policies.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/contracts-and-policies.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/extended-kernel-factories.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/extended-kernel-factories.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/physical-recovery-executor.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/physical-recovery-executor.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/physical-support-executor.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/physical-support-executor.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/support-and-tutor-factories.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/support-and-tutor-factories.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/turn-and-sampling-factories.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/source-bound/turn-and-sampling-factories.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/targeted-counter-protection.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/targeted-counter-protection.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/access/top-selection-access.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/access/top-selection-access.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/archetype-finalization.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/archetype-finalization.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-audit.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-audit.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-evaluation.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-evaluation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/final-ledger-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/final-ledger-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/review-audit.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/review-audit.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/audit/review-context.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/audit/review-context.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/contribution-attribution.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/contribution-attribution.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/non-combo-closers.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/aggregate/non-combo-closers.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/bracket-policy-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/bracket-policy-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/evidence-confidence-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/evidence-confidence-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/feature-aggregate-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/feature-aggregate-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/power-estimate-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/power-estimate-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-interval-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-interval-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/combo-clock.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/combo-clock.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/index.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/mana-horizon.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/mana-horizon.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-estimate.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-estimate.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-policy.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/power-policy.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/role-signal-cleanup.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-power/role-signal-cleanup.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-readiness-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-readiness-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-readiness-evaluation.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-readiness-evaluation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-reusable-node.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-reusable-node.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-reusable-support-node.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-reusable-support-node.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-sampled-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-sampled-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-window-evaluation.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-window-evaluation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-window-node.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/d14-window-node.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint-feasibility.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint-feasibility.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint-window-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint-window-contracts.ts) | `contract` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/combo-requirements.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/combo-requirements.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/route-diagnostics.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/route-diagnostics.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/slot-probability.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/slot-probability.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/win-line-reachability.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/joint/win-line-reachability.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness-value-consumption.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness-value-consumption.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness-value-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness-value-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/readiness-policies.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/readiness-policies.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/readiness-preparers.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/readiness-preparers.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/sampled-readiness-evaluators.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/sampled-readiness-evaluators.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/support-readiness-evaluators.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/readiness/support-readiness-evaluators.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/reviewed-window-node.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/reviewed-window-node.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/feasibility/top-selection-projection.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/feasibility/top-selection-projection.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/handoff.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/handoff.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/index.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/calculation-coverage.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/calculation-coverage.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/plan-window-state.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/plan-window-state.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/policy-sampling-budget.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/policy-sampling-budget.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/resource-frontier.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/resource-frontier.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/seeded-policy-evaluation.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/seeded-policy-evaluation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/shared-policy-kernel.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/shared-policy-kernel.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/kernel/slot-acquisition.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/kernel/slot-acquisition.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/policies.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/policies.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/reusable-workflow-v1.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/reusable-workflow-v1.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/contextual-role-effectiveness.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/contextual-role-effectiveness.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/numeric-role-consumption.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/numeric-role-consumption.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-ability-scope-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-ability-scope-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-benefit-ownership.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-benefit-ownership.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-evidence.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-evidence.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-scope.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-scope.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-scoped-evidence.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-context-scoped-evidence.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-effectiveness.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-effectiveness.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-mode-allocation.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-mode-allocation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/roles/role-mode-contracts.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/roles/role-mode-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-alignment.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-alignment.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-declarations.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-declarations.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-core.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-core.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-phase2.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-registry-phase2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-runners.ts](../../../../src/modules/deck-analysis/03-review-and-evaluation/workflow/workflow-runners.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
