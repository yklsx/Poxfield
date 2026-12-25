# 基础信息分析实现归属清单

`finite-closeout-reference.ts` 与 `finite-closeout-reference.test.ts` 提供显式选择的有限收口职能政策及回归，复用旧来源并保留目标广度、控制权转移、随机弃牌和装备费用证据。旧交接继续原政策，新审阅版本不自动混入旧正常流程；具体参数、排序、原因和所有者验收记录仅存本地忽略路径。

`serializable-workflow-v2.ts` 提供显式版本化的 JSON 安全阶段交接，将运行时副类别集合编码为有序条目；消费者明确解码，旧版不自动迁移。`serializable-stage.test.ts` 验证来源重算、内容身份、JSON/SQLite 往返、完整声明回放及内部字段隔离。原计算政策和历史产物保持身份，具体实卡验证记录只保存在本地忽略路径。

[返回项目说明](../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [analysis-content-identity.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-content-identity.ts) | AnalysisContentIdentity@1，按主牌和指挥区分别汇总 Oracle 数量并计算内容哈希。运行及证据仍绑定 I-04 快照和版本 | 模块实现 |
| [analysis-content-identity.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-content-identity.test.ts) | 固定哈希、改名与重导入、分区角色和旧快照哈希回归 | 模块测试 |
| [static-characteristics.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static-characteristics.ts) | 已审自身 CDA 的静态类别投影与逐牌证据 | 模块实现 |
| [static-characteristics-policy.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static-characteristics-policy.ts) | 固定规则来源与非基本地副类别政策 | 模块实现 |
| [contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/contracts.ts) | 选择、构筑、法术力、能力与交接契约 | 模块实现 |
| [capability-features.ts](../../../../src/modules/deck-analysis/01-basic-analysis/capability-features.ts) | 能力投影绑定、四类角色、逐面费用与产源 | 模块实现 |
| [capability-features.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/capability-features.test.ts) | 新工作流版本、派生反例和两副冻结案例对照 | 模块测试 |
| [foundation-nodes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/foundation-nodes.ts) | I-03、I-04、D-12 新版本及 B-01 能力绑定 | 模块实现 |
| [basic-entry.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic-entry.test.ts) | 固定案例节点及失败回归 | 模块测试 |
| [src/lib/__tests__/d10-card-facts-upgrade.test.ts](../../../../src/lib/__tests__/d10-card-facts-upgrade.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/d11-official-oracle-tags.test.ts](../../../../src/lib/__tests__/d11-official-oracle-tags.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/d11-rule-classification-integrity.test.ts](../../../../src/lib/__tests__/d11-rule-classification-integrity.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/d11-rule-classification.test.ts](../../../../src/lib/__tests__/d11-rule-classification.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/d12-mana-layout.test.ts](../../../../src/lib/__tests__/d12-mana-layout.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/i01-deck-ingest.test.ts](../../../../src/lib/__tests__/i01-deck-ingest.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/i02-i04-node-hardening.test.ts](../../../../src/lib/__tests__/i02-i04-node-hardening.test.ts) | 测试 | 共享原位实现 |
| [src/lib/__tests__/mana-analysis.test.ts](../../../../src/lib/__tests__/mana-analysis.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/__tests__/mana-fixtures.test.ts](../../../../src/lib/__tests__/mana-fixtures.test.ts) | 测试 | 保留原路径及源码身份 |
| [src/lib/tier0/mana.ts](../../../../src/lib/tier0/mana.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/d10-card-facts.ts](../../../../src/lib/workflow/nodes/d10-card-facts.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/d11-rule-classification.ts](../../../../src/lib/workflow/nodes/d11-rule-classification.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/d12-mana-analysis.ts](../../../../src/lib/workflow/nodes/d12-mana-analysis.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i01-deck-ingest.ts](../../../../src/lib/workflow/nodes/i01-deck-ingest.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i02-card-resolve.ts](../../../../src/lib/workflow/nodes/i02-card-resolve.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i03-deck-validate.ts](../../../../src/lib/workflow/nodes/i03-deck-validate.ts) | 实现 | 保留原路径及源码身份 |
| [src/lib/workflow/nodes/i04-snapshot-build.ts](../../../../src/lib/workflow/nodes/i04-snapshot-build.ts) | 实现 | 保留原路径及源码身份 |
| [src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx](../../../../src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx) | 实现 | 已按模块迁移 |
| [construction-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/construction-v2.ts) | 实现 | I-03@1.5.0 官方合法性证据、正面指挥官资格、全搭档规则、限张特例与行侣区隔离校验 |
| [static-characteristics-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static-characteristics-v2.ts) | 实现 | StaticCardCharacteristics@2 区分固有 CDA 与战场持续地类别授予 |
| [mana-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana-v2.ts) | 实现 | D-12@2.1.0 MDFC 互斥与背面速度、加权横进地与概率竖进替代、找地并集调色/零目标排除、无产费地排除、离散 producer-aware、早期抓牌与自身替代费用 |
| [basic-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic-v2.ts) | 实现 | B-01@2.1.0 / B-02@2.1.0 角色子分类（导师/回收/抓滤/互动）、可重复与一次性拆分、构筑门禁、跨阶段对齐与 BasicAnalysisHandoff@7 |
| [workflow-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/workflow-v2.ts) | 实现 | 模块一 V2 声明式工作流 `basic-analysis-development@2.0.0`（`BASIC_WORKFLOW_V2`：`I-03@1.5.0 → D-10@1.3.0 → B-01@2.1.0 → D-12@2.1.0 → B-02@2.1.0`）与节点注册表 |
| [role-taxonomy-v3.ts](../../../../src/modules/deck-analysis/01-basic-analysis/role-taxonomy-v3.ts) | 实现 | 56 细角色 × 大类映射分类体系（对齐 CommanderSalt 角色口径并支持多类别统计） |
| [role-taxonomy-v3.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/role-taxonomy-v3.test.ts) | 测试 | 56 细角色分类与边界卡回归测试 |


详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

### 费用和变量产出补足 · 2026-12-04

- `role-evidence.ts` 投射免费替代支付的互斥模式、单源指示物抓牌增长和带来源证据的减费覆盖。通用费用节省按实际印刷费用上限截取，复杂施放路径留待模块三。
- `role-cost-fixture.json` 是从 CEDH01、CEDH03、OWN03 显式封存输入抽取的局部事实与能力 fixture。只供确定性回归。原文、源身份和逐异能绑定完整保留，套内目标池裁为 fixture 中的卡。
- 新增数据的玩家输出拦截由模块三递归隐私回归覆盖。

Basic@9 的静态目标池识别不增加谓词的搜索对象描述，保留真实限制的精确性缺口；旧入口保持原解析口径。相应正反例纳入 v2-upgrades.test.ts。

## 职能升级新增文件与首轮手牌事实

| 文件 | 作用 |
|---|---|
| `role-evidence.ts` | 异能/指令绑定、条件费用、净手牌、查看深度、产费与覆盖投射 |
| `role-effectiveness-policy.ts` | RoleEffectivenessPolicy@1 的通道曲线与查看深度上限 |
| `role-cost-fixture.json` | 原封存费用/指示物/减费事实局部 fixture，旧字节保留 |
| `role-access-fixture.json` | CS086 / OWN06 四张实卡的原始能力/事实及源 SHA-256，检验首轮手牌与选择深度 |

`drawAccessModes` 的 cast-from-hand setup 与后续结算分开，不将 ETB 留下的身体转为手牌净增。未识别深度不记作已知零。查看深度初始曲线与排序性质的测试位于 `v2-upgrades.test.ts`。

## 目标与支付模式绑定 · 2026-12-04

| 新增文件 | 作用 |
|---|---|
| `interaction-modes.ts` | 从精确牌面/异能/目标选择器投射单解、扫场、超载及合法模态组合；补偿、额外支付、变量阈值与控制者分别保留 |
| `interaction-modes.test.ts` | 真实封存实卡及明确标注的运行时反事实，覆盖费用、目标、范围、补偿、模式预算、已知零与未量化 |
| `interaction-mode-fixture.json` | 15 张原始实卡能力/事实及各封存源 SHA；未生成或发布新语义 |

`RoleEffectivenessPolicy@1.removal` 集中类别权重、限制、补偿和明确单边因子。B-01 的去除贡献只消费绑定的模式，旧角色找不到支持模式时产生 `unbound-removal-mode`。相位、重定向与保护继续由各自职能处理。变量阈值或额外支付未获得状态前不计作已知零。模态选项或组合超预算显式失败。

### 条件支付的异能绑定

B-01 的 conditionalContributions 保存 paymentDefinitionId 和 paymentAbilityPointer，与原始 costEvidenceIds 一起供模块三明确选择。角色基础单位不会因“可免费”字样无条件改为零费用。实际支付与状态变化由 PlanWindowStatePolicy@2 校验，计划窗口出现率仍待联合模型。


### 搜索模式的目标池绑定

显式 @9 的 staticSearchPools 附带 searchBinding，绑定 definitionId、locator、queryPointer、faceIndex、evidenceIds；@7/@8 的提取输出保持原字段。RoleEvidence.tutorCoverage 按搜索指令分组并校验源引用，不能按 Oracle 合并不同搜索的广度。未绑定的历史池不用于特定异能的量化广度；旧产物继续按原入口读取。v2-upgrades.test.ts 使用实卡来源和运行时绑定反事实验证错异能、错牌面、错证据与错选择器引用。


### 固定数量的选择颜色产费

mana-choice-fixture.json 从六份显式封存 M1 中精确摘取九张代表牌及其主将颜色背景，保存源文件 SHA；不生成新固有语义或回写卡库。projectFixedManaModes 支持 production.fixed、常量数量的 choose-color 与 commander-colors，保留产色选项、来源牌面/异能/指令/证据。Arcane Signet 的颜色读取本副主将颜色身份，无色背景为已知零而非虚构无色法术力；Birds of Paradise 保留召唤失调。Bloom Tender 变量数量、Fellwar Stone 对手地牌颜色与 Mox Diamond 的进场支付继续需状态。首轮净产费、后续产能和回本回合仍沿用原式。

该输入是单元测试所需的精确来源子集，原 receipt 等 provenance 保留但不冒充新的完整语义快照或 Gate 数据。生产投射只读当前显式选择的共同输入；新增产费模式不自动获得完整计划窗口或实际出现概率。


### 抓牌的手牌支出核算

| 文件 | 职责 |
|---|---|
| draw-hand-accounting.ts | 按来源/牌面/异能/指令核算激活弃牌、额外施放弃牌、结算弃牌与从手中移走的牌；保留费用时点、原文与最低其他手牌需求 |
| draw-hand-accounting.test.ts | 实卡、同机制改名及仅在运行时存在的条款拆分反例；验证净手牌、过滤、条件支付、未支持分支和绑定失败 |
| draw-hand-fixture.json | 十一张既有实卡能力/事实来源子集与封存 M1 SHA；不是新语义快照或 Gate 产物 |

projectDrawAccessModes 记录 additionalCostCardsFromHand、resolutionCardsFromHand、minimumOtherHandCards、handExpenseRefs、handAccountingStatus/reasons。首次净变化扣除施放自身；后续结算净变化保留部署之外的费用。Brainstorm 回置两张、Faithless Looting 弃两张、Big Score 静态额外弃牌按实际来源扣除，Treasure 或身体不换成手牌。选择颜色与固定产费的前一轨道不受此核算改写。

同牌面同一次施放的必需条款可跨 profile 的 spell 条款核算；多段抓牌需要共享费用归属、跨条款条件无法闭合、可替代额外支付或整手变量时保留 requires-state，不选择最有利分支。conditional-as-printed 只表示给定所述选择/支付后数量可读，不代表该状态必然发生或已算可达率。旧 @7/@8 主流程不新增此记录。


### 本地已审代表牌与区域分离

role-reference-fixture.json 来自显式选定的两个 PreparedSemanticSnapshot@3 包，正式只读 reader 验证四张实卡的 facts/semanticKey/profile/receipt/dependencies，保留历史 producer 和开发 Fixture 身份。没有调用模型，卡库 SHA 在读取前后保持一致。Teferi's Protection、Flawless Maneuver、Snakeskin Veil 的保护因素仍待继续完善，不因资料可读即声明评价完成。

Farewell 真实输入进入 interaction-modes.test.ts：四项任选一项或多项产生15个模式。纯坟场清除归现有 stax/墓地干扰通道，不表示持续封锁；混合模式的扫场费用/广度只按战场效果计算，坟场效果保留用于解释。总互动按互斥施放组去重。受限坟场清除没有对应政策时明确未支持，不虚构为已知零。此变更修复了只清坟被当成宽扫场以及加坟场选项抬高战场广度的问题。


temporary-exile-fixture.json 从 CEDH06 封存 M1 精确摘取 Mnemonic Betrayal，来源 SHA 和历史能力/事实不改写。interaction-modes.test.ts 验证同异能中的 linked-object 放逐引用与结束步骤归还条款；linkedReturnRefs 保存绑定与原文。临时清坟的持续性政策未完成前，不将其作为永久墓地干扰计分；放逐区施放的能力仍独立保留。跨区域评分与所选条款的合法性核查分开，不能因只计战场广度而丢掉坟场条款的未决目标义务。


### 保护范围、费用与覆盖模式

| 文件 | 职责 |
|---|---|
| protection-modes.ts | 保护的受益对象、选择器、威胁覆盖、持续时间、施放/激活/装备支付与来源绑定；同次结算联合覆盖，不逐条叠加 |
| protection-modes.test.ts | 八张真实代表牌、同机制改名、演员引用、装备绑定、条件支付、源本体排除与覆盖统计 |
| protection-fixture.json | 明确的既有已审开发包与封存 M1 子集，保留历史来源身份，不是新语义生成 |

RoleEffectivenessPolicy@1.protection 集中初始范围与威胁权重，单位是结构政策，不是对手频率或存活概率。protectionModes 进入 Basic@9 的 RoleEvidence；R-40 只接收 deck-protection 的已量化模式，source-only-diagnostic 不成为整副牌护航。已覆盖模式不再走整行正则补分。玩家端拦截新字段。R-43 使用模式目录计覆盖，同一异能内多个保护效果只记一次，免费支付仍独立带前提。实际计划窗口与目标可达性仍由模块三处理。

保护使用模式保留牌面、异能、受益对象、期限、支付与原文绑定；来源自身诊断、重定向目标要求和受限对象与通用保护区分。具体评价参数、源语义子集与逐卡结果仅保留在本地私有文件，公开测试从本地子集读取。

### 指定误标回归与异名机制对照

| 文件 | 职责 |
|---|---|
| role-mislabel-fixture.json | 原指定样本与异名对照的既有只读来源子集；原文、逐卡预期和来源凭据保留在忽略路径 |
| role-mislabels.test.ts | 核验 Oracle、参考印刷、牌面、异能及应出现/排除的细类；比较同机制异名、真实激活支付、目标范围和伪造绑定 |

RoleFactProjectionPolicy@1 区分目标堆叠对象、自身结算去向、可选目标、选择新目标及复制品目标，识别 cast/play permission 和覆盖不同控制者的激活限制。目标资格和原指令绑定始终保留；没有以卡名修补分类。堆叠回手的目标广度从当前指令的选择器读取。参考印刷与输入事实处于同一数据版本并逐面核对，不声称它是历史玩家提交的印刷。

BASIC_WORKFLOW_V9@2.3.0 显式选择 B-01@2.4.0、B-02@2.4.0，D-12 保持 2.3.0。两个数据产出节点的缓存都绑定职能事实投射政策内容；BasicAnalysisHandoff@9 的契约不变。旧 BASIC_WORKFLOW_V2 的节点和缓存身份不增加此政策。旧开发产物保留原版本，不重标成新投射结果；需要当前结果的隔离测试显式重建确定性输入，不放宽运行时来源校验。

### 其他区域资源访问的内部模式 · 2026-12-06

| 文件 | 职责 |
|---|---|
| resource-access-modes.ts | 本地私有事实投射；绑定区域、施放/使用许可、选择容量、支付、时机和待满足前提 |
| resource-access-modes.test.ts | 数量来源、选择、非地限制、正常费用与免费许可、每位玩家上界、结算时机和错误绑定 |
| resource-access-fixture.json | 本地忽略的既有来源子集；只读事实和规则性质，不是新语义或玩家牌表 |

BASIC_WORKFLOW_V9@2.4.0 显式选择 B-01/B-02@2.5.0、BasicExtractedStageV2@3 和 ResourceAccessProjectionPolicy@1；D-12 保持原版本。新阶段和 Basic@9 重新核验完整投射，缺字段或伪造投射失败。旧提取通道和 @7/@8 保持历史行为。资源访问容量不等于实际牌差，是否能用、付费、满足时机及转化收益仍交模块三；本次事实扩充没有自动加入新的评分贡献。


### 显式顶牌访问职能投射

BASIC_WORKFLOW_V9_LIBRARY 使用单独的 B-01/B-02 版本和阶段契约，输出带新版职能证据的 BasicAnalysisHandoff@9。直接牌库顶许可与先放逐后使用分开；兼容的土地/咒语许可共享同一个顶牌流，普通支付、免付法术力和按法术力值付生命分别绑定原文与查询。持续访问不虚构固定牌数，一次查看只保留相应结算范围，触发、次数与源状态前提完整留存。

阶段输出和交接都重新核对当前源，旧入口与原角色分类选择保持；当前模块三尚需显式适配新版记录，不允许静默漏算。真实案例、方法及开发验证保留本地忽略记录。


### 堆叠职能的来源因素

新增独立的堆叠职能投射及回归文件，保留对象、区域、处理方式、支付、条件与证据。显式新版基础声明与交接消费该记录，旧来源身份不改。详细方法和来源数据保存在私有忽略文件；实现映射同步，阶段完成仍按完整规格核验。

### 加速、限制与恢复的职能因素

新增来源绑定的生命周期职能投射、机制回归与显式基础生产器；保留费用、区域、对象、次数、条件和证据。旧版本保持身份，新交接与当前阶段严格核对。方法、来源及数值验证均在私有忽略记录，公开清单仅记录实现归属；完整阶段按原规格核验。


### 条件职能的版本化交接

新增显式条件职能生产版本，保留变量支付、效果与目标来源绑定；旧生产器与历史记录保持身份。新机制样例和数值方法保存在私有忽略文件，当前阶段与交接重新验证来源。

### 递增抓牌的来源参考

新增来源绑定的递增抓牌参考与性质回归，保留部署、激活、源牌消耗、计数物变化及相关生命负担。显式新版生产器与交接校验完整记录，旧版本保持原身份；具体参数、方法与实卡验证保存在私有忽略文件。

### 触发抓牌的规则因素

新增固定数量触发抓牌的来源投射与性质回归，保留触发事件、条件、次数、支付及维持义务。显式新版职能生产器实际消费这些因素，正常维持机会与硬性回合次数限制分别表达。具体比较政策、既有语义选版和实卡验证保存在私有忽略记录，不推断真实事件频率。

新增版本化的支付范围投射及回归，按原始证据保留模式和条件分支。显式新版基础生产及下游已消费该投射，旧生产器继续原版本并拒绝混用。详细规则方法、适用范围和验证保存在本地私有记录，不据局部功能宣称完整阶段验收。

### 导师使用要求的来源提取

新增导师事实提取器及来源绑定回归，保留搜索对象与关联去向、支付选择器、符号费用、施放额外要求和结算负担。显式新版基础、复核与报告工作流已携带并核验这些事实，旧生产及消费端拒绝混用；已有系数保持原值。复杂支付与动态目标池的完整评价继续待办。详细来源、排序和验证保存在私有忽略记录。

### 搜索目标池的描述解释

[search-pool-interpretation.ts](../../../../src/modules/deck-analysis/01-basic-analysis/search-pool-interpretation.ts) 在显式新版基础生产端解释不新增目标谓词的描述及规则附注，类型描述必须由绑定选择器的每个分支蕴含。原文、动态限制与旧产物保留；解释身份进入阶段、绑定及缓存，旧生产端拒绝混用。相应来源及反例仅在私有记录保存。
### 抓牌触发机会的显式后续版本

后续基础生产器将绑定来源的触发机会类别、限制及声明参照纳入内部职能记录，并提供独立政策和缓存身份。旧生产器保持原分支，新字段经完整来源复算核验；正常下游已采用对应版本。实施细节、参数、实际排序和验证凭据仅保留在本地忽略记录，不能据此宣称完成完整阶段或真实语义认证。
### 逐牌抓取选择与自身阶段的来源记录

`draw-choice-reference.ts` 及其性质回归 `draw-choice-reference.test.ts` 归属本模块。后续显式生产版本保留逐牌支付或放回、实际本回合抓取资格、自然抓牌与触发的先后关系。基础职能只消费明确声明的条件参照，互斥分支的收益分别记账；早期生产版本继续使用原身份。具体参数、单卡排序及量化证据在本地忽略路径维护。

### 装备受益对象的显式引用

`provisional-role-evaluation.test.ts` 验证显式数值评价的完整性、来源绑定、暂估状态和消费边界。覆盖缺口可按声明政策产生可消费数值，身份或契约错误仍失败；暂估值不构成规则机制证据。旧产物及默认工作流身份保持独立，详细政策与审阅结果只存本地忽略路径。

`equipment-protection-reference.test.ts` 验证已绑定装备与受益对象的来源关联、费用和时机，拒绝任意关联对象及错误投射身份。新版基础声明由独立注册表选择，旧版输出保持原身份。数值、来源样本和验收记录仅存本地忽略路径。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [src/lib/__tests__/d10-card-facts-upgrade.test.ts](../../../../src/lib/__tests__/d10-card-facts-upgrade.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/d11-official-oracle-tags.test.ts](../../../../src/lib/__tests__/d11-official-oracle-tags.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/d11-rule-classification-integrity.test.ts](../../../../src/lib/__tests__/d11-rule-classification-integrity.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/d11-rule-classification.test.ts](../../../../src/lib/__tests__/d11-rule-classification.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/d12-mana-layout.test.ts](../../../../src/lib/__tests__/d12-mana-layout.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/i01-deck-ingest.test.ts](../../../../src/lib/__tests__/i01-deck-ingest.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/i02-i04-node-hardening.test.ts](../../../../src/lib/__tests__/i02-i04-node-hardening.test.ts) | `test` | `shared-original` |
| [src/lib/__tests__/mana-analysis.test.ts](../../../../src/lib/__tests__/mana-analysis.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/__tests__/mana-fixtures.test.ts](../../../../src/lib/__tests__/mana-fixtures.test.ts) | `test` | `provenance-sensitive-original` |
| [src/lib/tier0/mana.ts](../../../../src/lib/tier0/mana.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/d10-card-facts.ts](../../../../src/lib/workflow/nodes/d10-card-facts.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/d11-rule-classification.ts](../../../../src/lib/workflow/nodes/d11-rule-classification.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/d12-mana-analysis.ts](../../../../src/lib/workflow/nodes/d12-mana-analysis.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i01-deck-ingest.ts](../../../../src/lib/workflow/nodes/i01-deck-ingest.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i02-card-resolve.ts](../../../../src/lib/workflow/nodes/i02-card-resolve.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i03-deck-validate.ts](../../../../src/lib/workflow/nodes/i03-deck-validate.ts) | `implementation` | `provenance-sensitive-original` |
| [src/lib/workflow/nodes/i04-snapshot-build.ts](../../../../src/lib/workflow/nodes/i04-snapshot-build.ts) | `implementation` | `provenance-sensitive-original` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/analysis-content-identity.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/analysis-content-identity.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/analysis-deck-key.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/analysis-deck-key.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/basic-entry.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/basic-entry.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/capability-features.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/capability-features.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/draw-choice-reference.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/draw-choice-reference.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/draw-hand-accounting.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/draw-hand-accounting.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/draw-scaling-reference.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/draw-scaling-reference.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/draw-trigger-factors.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/draw-trigger-factors.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/equipment-protection-reference.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/equipment-protection-reference.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/finite-closeout-reference.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/finite-closeout-reference.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/forge-stage-extraction.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/forge-stage-extraction.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/interaction-modes.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/interaction-modes.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/lifecycle-role-modes.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/lifecycle-role-modes.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/protection-modes.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/protection-modes.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/provisional-role-evaluation.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/provisional-role-evaluation.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/resource-access-modes.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/resource-access-modes.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/role-mislabels.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/role-mislabels.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/role-taxonomy-v3.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/role-taxonomy-v3.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/serializable-stage.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/serializable-stage.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/stack-interaction-modes.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/stack-interaction-modes.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/__tests__/tutor-use-facts.test.ts](../../../../src/modules/deck-analysis/01-basic-analysis/__tests__/tutor-use-facts.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/analysis-content-identity.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-content-identity.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/analysis-deck-key.ts](../../../../src/modules/deck-analysis/01-basic-analysis/analysis-deck-key.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/basic-handoff-contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/basic-handoff-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/forge-stage-extraction.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/forge-stage-extraction.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/role-classification.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/role-classification.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/basic/stage-extraction.ts](../../../../src/modules/deck-analysis/01-basic-analysis/basic/stage-extraction.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/capability-features.ts](../../../../src/modules/deck-analysis/01-basic-analysis/capability-features.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx](../../../../src/modules/deck-analysis/01-basic-analysis/components/ManaLab.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/construction-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/construction-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/foundation-nodes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/foundation-nodes.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/index.ts](../../../../src/modules/deck-analysis/01-basic-analysis/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/mana-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/mana/card-mana-classifiers.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana/card-mana-classifiers.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/mana/mana-contracts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/mana/mana-contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-choice-reference.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-choice-reference.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-hand-accounting.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-hand-accounting.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-scaling-reference.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-scaling-reference.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-trigger-factors.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/draw/draw-trigger-factors.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/finite-closeout-reference.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/finite-closeout-reference.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/modes/interaction-modes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/modes/interaction-modes.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/modes/lifecycle-role-modes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/modes/lifecycle-role-modes.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/modes/protection-modes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/modes/protection-modes.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/modes/resource-access-modes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/modes/resource-access-modes.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/modes/stack-interaction-modes.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/modes/stack-interaction-modes.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/provisional-role-evaluation.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/provisional-role-evaluation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/role-effectiveness-policy.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/role-effectiveness-policy.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/role-evidence.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/role-evidence.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/role-taxonomy-v3.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/role-taxonomy-v3.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/search-pool-interpretation.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/search-pool-interpretation.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/roles/tutor-use-facts.ts](../../../../src/modules/deck-analysis/01-basic-analysis/roles/tutor-use-facts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/serializable-workflow-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/serializable-workflow-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/source-binding.ts](../../../../src/modules/deck-analysis/01-basic-analysis/source-binding.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-policy.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-policy.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/static/static-characteristics.ts](../../../../src/modules/deck-analysis/01-basic-analysis/static/static-characteristics.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/01-basic-analysis/workflow-v2.ts](../../../../src/modules/deck-analysis/01-basic-analysis/workflow-v2.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
