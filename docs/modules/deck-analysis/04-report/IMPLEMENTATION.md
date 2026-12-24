# 报告与分析包实现归属清单

[返回项目说明](../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [scripts/run-module4-v2-report.ts](../../../../scripts/run-module4-v2-report.ts) | 模块四只读 CLI（报告 + Markdown + 分析包） | 保留脚本目录 |
| [scripts/dev-analysis-v2-driver.ts](../../../../scripts/dev-analysis-v2-driver.ts) | 统一开发驱动 CLI（单牌表缺失语义准备、M1–M4 编排与盲评归档） | 保留脚本目录 |
| [scripts/bench-hard10-m1-m4.ts](../../../../scripts/bench-hard10-m1-m4.ts) | Hard-10 及自定义牌表 M1–M4 端到端基准测试与逐节点耗时统计 CLI | 保留脚本目录 |
| [scripts/run-phase2-full-chain.ts](../../../../scripts/run-phase2-full-chain.ts) | Phase 1 (`Basic@9`) + Phase 2 (`S-25` + `A-31@3.6.0` 分批 + `2026-12-14` Bracket 规则) 全链路真机/重放驱动 CLI | 保留脚本目录 |
| [src/modules/deck-analysis/04-report/contracts.ts](../../../../src/modules/deck-analysis/04-report/contracts.ts) | V2 报告、Rule 0、分析包与版本对比契约 | 模块目录实现 |
| [src/modules/deck-analysis/04-report/policies.ts](../../../../src/modules/deck-analysis/04-report/policies.ts) | `REPORT_POLICY_V2` 默认策略 | 模块目录实现 |
| [src/modules/deck-analysis/04-report/report-enrichers-v2.ts](../../../../src/modules/deck-analysis/04-report/report-enrichers-v2.ts) | `P-51@2.0.0` 原型识别、Rule 0 对局体验画像、起手/免费调度模拟、咒语流速、针对轴脆弱性与 100 卡目录/高亮分组构建器 | 模块目录实现 |
| [src/modules/deck-analysis/04-report/report-compose-v2.ts](../../../../src/modules/deck-analysis/04-report/report-compose-v2.ts) | `P-51@2.0.0` 报告组装（`reportVersion: 2.2.0`）、Bracket 调档杠杆、Markdown 与叙事绑定校验 | 模块目录实现 |
| [src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx](../../../../src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx) | 面向玩家的交互式英文报告面板（单卡悬停联动左侧预览、分类/枢纽悬停或点击高亮右侧牌表） | 模块目录实现 |
| [src/modules/deck-analysis/04-report/assistant-pack-v2.ts](../../../../src/modules/deck-analysis/04-report/assistant-pack-v2.ts) | `P-52@1.0.0` `AssistantAnalysisPack@1` 与精确快照解锁守卫 | 模块目录实现 |
| [src/modules/deck-analysis/04-report/version-diff-v2.ts](../../../../src/modules/deck-analysis/04-report/version-diff-v2.ts) | `DeckVersionDiffV2@1` 同套牌版本差异对比 | 模块目录实现 |
| [src/modules/deck-analysis/04-report/workflow-v2.ts](../../../../src/modules/deck-analysis/04-report/workflow-v2.ts) | `REPORT_WORKFLOW_V2`（`M4-INPUT` → `P-51 ‖ P-52` → `M4-HANDOFF`） | 模块目录实现 |
| [src/modules/deck-analysis/04-report/index.ts](../../../../src/modules/deck-analysis/04-report/index.ts) | 模块四统一导出 | 模块目录实现 |
| [src/modules/deck-analysis/04-report/__tests__/report-compose-v2.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/report-compose-v2.test.ts) | `P-51@2.0.0` 报告、Rule 0、调档杠杆与叙事校验测试 | 模块测试 |
| [src/modules/deck-analysis/04-report/__tests__/assistant-pack-and-diff-v2.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/assistant-pack-and-diff-v2.test.ts) | `P-52@1.0.0` 分析包、快照解锁与版本对比测试 | 模块测试 |
| [src/modules/deck-analysis/04-report/__tests__/workflow-v2-and-privacy.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/workflow-v2-and-privacy.test.ts) | `REPORT_WORKFLOW_V2` 并行编译与零泄露隐私负面测试 | 模块测试 |
| [src/modules/deck-analysis/04-report/__tests__/analysis-report-view.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/analysis-report-view.test.ts) | 交互式报告面板与牌表悬停预览/高亮联动渲染测试 | 模块测试 |
| [src/modules/deck-analysis/04-report/__tests__/m4-optimization.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/m4-optimization.test.ts) | 模块四优化回归（Rule 0 摘要、`ruleFloorMismatchNote`、精确起手概率与零隐私泄露） | 模块测试 |

详细算法和子节点流程继续在本目录维护；移动来源对照及兼容说明见项目结构文档。

## 角色交接与最终原型报告开发轨道 · 2026-12-04

显式 `REPORT_WORKFLOW_V3` / `runReportAndAssistantPackageWorkflowV3` 消费 BasicAnalysisHandoff@9，产出 Module4AlignedInput@2，节点为 M4-INPUT@1.2.0、P-51@2.4.0、P-52@1.4.0、M4-HANDOFF@1.3.0。报告优先使用模块三最终原型，Storm 主题标签与最终结论保持一致。原型依据和内部职能单位继续受递归隐私约束。旧报告入口保留原输入与版本。

新版报告与分析包读取模块三已脱敏的公开诊断，维度解释使用卡牌数量、已识别类别与成立条件，保留最终维度分数；不会从内部原始诊断重新转述职能单位或效率指数。目标或战场状态未量化时保留条件说明。相邻契约测试覆盖 JSON、Markdown、分析包及合成未知状态。


### 来源支持说明的版本化报告与分析包

REPORT_WORKFLOW_V4 显式接收新版综合评估交接。报告沿用安全公开摘要，分析包的新消费节点加入定性 confidenceSummary；内容必须与当前报告和来源版本相同。旧入口拒绝新支持交接，旧包保持原字段。内部来源结果、统计、参数及审计凭据继续递归阻断。新功能仅说明声明条件下的支持覆盖，不保证完整路线执行；方法和实测证据留在本地忽略记录。


### 导师支持的新交接消费

REPORT_WORKFLOW_V5 显式选择新的评估交接，验证当前来源版本、报告与分析包的安全摘要一致。旧报告入口拒绝新版来源；内部搜索、区域、费用与支持 DTO 不进入玩家输出。P-51 继续使用既有允许投射，新增解释来自当前已验证公开摘要，相关实现与回归复用原文件。


### 扩展单张搜索的报告选择

REPORT_WORKFLOW_V6 明确选择新评估版本，验证来源与摘要一致性，报告和分析包保留限定搜索的安全说明。旧入口拒绝新来源，新增计算配置仍递归隐藏。实现复用现有契约、工作流和分析包构造文件。


### 永久物导师的新报告入口

REPORT_WORKFLOW_V7 显式验证新版综合评估来源，报告与分析包一致解释永久物部署和每次激活的资源约束。新增计算字段和序列化内部标识沿现有递归隐私校验阻断，旧入口拒绝新来源，既有报告保持原身份。


### 来源区域方法的新报告消费

REPORT_WORKFLOW_V8显式匹配新版评估交接，报告与分析包同步解释受支持路线的区域要求及模型外搭建边界。新计算选择、分组策略和来源标识递归隐藏；旧报告消费者拒绝新来源，既有包保持原身份。

### 返场后行动条件的报告消费

REPORT_WORKFLOW_V9显式匹配恢复重验版本，报告与分析包说明返场后能否行动及是否具备重启资源。新增绑定与支付标识继续递归隐藏；旧入口拒绝新来源，既有产物不重标。

### 响应支付的报告消费

REPORT_WORKFLOW_V10显式匹配新版支持方法，报告与分析包解释支付后仍须保留路线组件及条件。新增内部选择、绑定、政策与序列化标识继续递归隐藏；旧入口拒绝新来源。实现沿用既有工作流、契约和分析包文件。


### 组件部署的正常流程接入

显式新版工作流接入组件部署和共同资源状态，并允许不声明对手威胁。内部契约、消费者与报告版本同步，旧交接身份保留；来源、缓存和玩家嵌套输出继续严格核验。复用既有映射文件，私有方法、输入和实测留在忽略记录。此项不代表完整阶段或生产验收。


### 堆叠职能因素的消费

显式新版交接与工作流消费来源绑定的堆叠因素，保留条件、派生贡献和唯一归属；旧生产器与消费者保持身份。报告和分析包沿用安全投射，新增标识进入递归拦截。详细方法、真实输入和差异归因留在私有忽略记录，不代表整体阶段或生产验收。

### 生命周期职能的报告交接

报告与分析包增加对应显式消费者，核对来源和工作流身份，保持允许公开的定性说明与最终结论。新增内部模式、派生参考及其序列化标识由统一隐私检查递归阻断。具体方法和验收输入保留私有忽略记录。


### 条件职能的版本化交接

报告与分析包同步显式条件职能消费者，保留安全的最终结论。新增条件、支付和目标来源字段及其序列化标识递归拦截，详细方法与验证输入留在私有忽略记录。


### 条件就绪的评估消费

显式新版报告与分析包区分条件就绪与路线执行；未量化的执行概率和完成回合不会由旧代理填补。契约校验测量范围，页面与Markdown正确显示未知，内部标识在嵌套对象及正文统一拦截。旧消费者按原身份复验。


### Bracket的条件窗口证据

报告与分析包支持对应显式消费者，区分条件早期setup与未知完成时序。新增规则继续保留卡牌标记和修改指引，内部证据字段统一拦截；旧消费者保持身份。

### 递增抓牌的消费边界

报告与分析包支持对应显式新版交接，说明有限条件参考的范围，内部派生记录和凭据继续递归拦截。旧报告版本保持身份；该确定性验证不等于新语义验收。

### 触发抓牌的规则消费边界

报告与分析包支持对应新版职能交接，保留结构性容量与对手行为预期的区别。内部事件、支付、派生因子及凭据继续递归拦截，旧消费者不隐式升级。

### 导师事实的消费边界

报告和分析包通过显式新版消费对应复核产物，保持契约身份、父输入核验及内部字段拦截。绑定去向的结构参考与额外支付的状态评价分别说明，旧报告入口拒绝混用；确定性夹具核验不等于独立语义验收。

### 有界永久物导师的支援消费

报告与分析包通过显式新版接入实际支付后的就绪及支援结果，保持来源归属和未量化替代路线的区别。完整交接重算、旧入口拒绝和玩家投射检查同步；结构参考与最终分数分别表达，新增可执行来源不保证最终分数上升。

### 动态导师的报告消费

独立报告声明消费相应复核版本，内部保留动态支付、进场与支援的来源核验；玩家投射拦截新增状态及凭据。旧报告声明保持原有身份，完整验收范围和当前限制在本地私有记录维护。

延迟求值的复核产物由独立报告声明消费，内部方法标记及序列化字段继续进入隐私拦截；条件就绪结果不扩大为完整路线执行或现实对局结论。

新增导师支付的共享窗口通过独立复核和报告版本接入正常声明，报告与分析包保持准确的来源及计算覆盖边界。原始支付选择、内部政策和派生数据不进入玩家投射；旧声明仍按原身份回放。

抓牌支付范围由独立报告声明消费对应复核版本，继承未量化分支及证据覆盖边界；新增内部范围、缓存标记及序列化内容继续拦截。旧报告声明保持原身份，不透出内部评分方法或凭据。
### 触发机会消费的报告版本

后续显式报告模式接受对应复核交接，沿用玩家允许的最终结论和隐私投射。内部触发机会引用及政策元数据经递归拦截，不展示原始因素或权重。新旧报告模式分别绑定来源和节点版本；真实语义认证及完整阶段验收继续单列。

可变支付与已声明模式的访问结果由相应新版报告声明消费，继承来源覆盖和条件范围。模式、目标、支付回执及其序列化字段进入递归隐私检查；未经计算的其他模式不产生玩家收益结论。
逐牌选择的新版报告声明绑定对应复核产物。玩家允许的结论继承费用、条件及计算覆盖边界；逐牌历史、选择回执、内部参照和派生数值继续经嵌套及序列化隐私检查。

### 持续来源声明的同步消费

显式后续版本 Review38／Report30 将受支持持续来源的部署与普通自身阶段执行，连同就绪、共享支援、归因和报告契约同步消费；早期声明保持原身份。结构参照与实际动作结果分别绑定，不默认外部事件或未声明用途；完整阶段退出继续由本地逐项证据核验。

### 装备来源执行的报告消费

Report31 显式消费 Review39 对应的就绪、共享支援和特征归因。装备来源的内部程序、费用、实体历史及回执继续由玩家投射守卫隔离；历史声明和报告保持原身份。范围与验证结果见本地私有验收记录。

### 独立来源收益的正常消费

显式 Review40／Report32 将来源指令归属用于模式选择、上下文、特征和稳定性消费，并同步证据诊断、交接与报告。内部归属回执及派生值以源重算核验，保持玩家投射隔离；历史声明保持原身份。详细方法、参数、验证与阶段剩余项仅存于本地私有记录。

### 装备来源的后续报告声明

显式后续报告与完整复核消费者对应，严格校验交接版本。内部投射政策、物理对象及期限状态继续受递归和序列化玩家输出守卫隔离。旧报告声明保持原身份；具体结果与阶段验收仅存本地私有记录。

### 复用执行依据的报告消费

`reusable-workflow-v1.ts` 提供独立报告声明，导入时核验复核封装及原始执行来源，再组装玩家报告和分析包。内部最终交接完整保留执行回执，玩家投射保持既有允许展示的字段。历史声明和产物不改绑；验证及量化证据仅存于本地私有记录。

### 当前数值职能评价的正常入口

`scripts/dev-analysis-v2-driver.ts` 和 `scripts/run-module4-v2-report.ts --case` 使用 Report 35（M4-HANDOFF@1.35.0、P-52@1.36.0）消费 Review 44 的 BasicHandoff@7 数值交接；Review44 已在 D-14/R-40/R-41/R-43 逐级消费带绑定的暂估评价，报告和 AssistantAnalysisPack 保留允许展示的分析结论，不暴露数值记录。Report 34 继续消费带完整采样上下文的 Review 43。`--from-files` 按复核交接版本分流，历史产物继续走原报告版本。

<!-- BEGIN:AUTO-INVENTORY -->
## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）

| 文件 | 角色 | 放置分类 |
|---|---|---|
| [scripts/bench-hard10-m1-m4.ts](../../../../scripts/bench-hard10-m1-m4.ts) | `command` | `module-owned` |
| [scripts/dev-analysis-v2-driver.ts](../../../../scripts/dev-analysis-v2-driver.ts) | `command` | `preserved-source` |
| [scripts/run-module4-v2-report.ts](../../../../scripts/run-module4-v2-report.ts) | `command` | `preserved-source` |
| [scripts/run-phase2-full-chain.ts](../../../../scripts/run-phase2-full-chain.ts) | `command` | `module-owned` |
| [src/app/api/decks/analyze/[runId]/route.ts](../../../../src/app/api/decks/analyze/[runId]/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/decks/analyze/lookup/route.ts](../../../../src/app/api/decks/analyze/lookup/route.ts) | `next-entry` | `framework-convention` |
| [src/app/api/decks/analyze/route.ts](../../../../src/app/api/decks/analyze/route.ts) | `next-entry` | `framework-convention` |
| [src/modules/deck-analysis/04-report/__tests__/analysis-report-view.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/analysis-report-view.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/assistant-pack-and-diff-v2.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/assistant-pack-and-diff-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/m4-optimization.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/m4-optimization.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/report-compose-v2.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/report-compose-v2.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/__tests__/workflow-v2-and-privacy.test.ts](../../../../src/modules/deck-analysis/04-report/__tests__/workflow-v2-and-privacy.test.ts) | `test` | `module-owned` |
| [src/modules/deck-analysis/04-report/assistant-pack-v2.ts](../../../../src/modules/deck-analysis/04-report/assistant-pack-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx](../../../../src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/components/VersionDiffView.tsx](../../../../src/modules/deck-analysis/04-report/components/VersionDiffView.tsx) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-labels.ts](../../../../src/modules/deck-analysis/04-report/compose/report-labels.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-mana-and-roles.ts](../../../../src/modules/deck-analysis/04-report/compose/report-mana-and-roles.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-markdown.ts](../../../../src/modules/deck-analysis/04-report/compose/report-markdown.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/compose/report-sections.ts](../../../../src/modules/deck-analysis/04-report/compose/report-sections.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/contracts.ts](../../../../src/modules/deck-analysis/04-report/contracts.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/index.ts](../../../../src/modules/deck-analysis/04-report/index.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/policies.ts](../../../../src/modules/deck-analysis/04-report/policies.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/report-compose-v2.ts](../../../../src/modules/deck-analysis/04-report/report-compose-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/report-enrichers-v2.ts](../../../../src/modules/deck-analysis/04-report/report-enrichers-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/reusable-workflow-v1.ts](../../../../src/modules/deck-analysis/04-report/reusable-workflow-v1.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/version-diff-v2.ts](../../../../src/modules/deck-analysis/04-report/version-diff-v2.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/workbench-analysis-runner.ts](../../../../src/modules/deck-analysis/04-report/workbench-analysis-runner.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/workbench-analysis-store.ts](../../../../src/modules/deck-analysis/04-report/workbench-analysis-store.ts) | `implementation` | `module-owned` |
| [src/modules/deck-analysis/04-report/workflow-v2.ts](../../../../src/modules/deck-analysis/04-report/workflow-v2.ts) | `implementation` | `module-owned` |
<!-- END:AUTO-INVENTORY -->
