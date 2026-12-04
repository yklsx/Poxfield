# 报告与分析包实现归属清单

[返回项目说明](../../../../README.md)

此表列出实际存在的源码、命令及测试。归属不等于本轮宏观新流程已实现；版本和验收以 NODES / BASELINE 为准。

| 文件 | 用途 | 放置方式 |
|---|---|---|
| [scripts/run-module4-v2-report.ts](../../../../scripts/run-module4-v2-report.ts) | 模块四只读 CLI（报告 + Markdown + 分析包） | 保留脚本目录 |
| [scripts/dev-analysis-v2-driver.ts](../../../../scripts/dev-analysis-v2-driver.ts) | 统一开发驱动 CLI（单牌表缺失语义准备、M1–M4 编排与盲评归档） | 保留脚本目录 |
| [scripts/bench-hard10-m1-m4.ts](../../../../scripts/bench-hard10-m1-m4.ts) | Hard-10 及自定义牌表 M1–M4 端到端基准测试与逐节点耗时统计 CLI | 保留脚本目录 |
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
