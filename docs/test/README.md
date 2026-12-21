# Amp 测试与评测手册

[Agent 工具小型评测与提示词记录](17-agent-tools.md) · [分步工单](../steps/17-agent-tools.md)

[Windows 实机回归](2026-12-18-agent-08.md) · [编程与上下文复评](2026-12-18-agent-07.md) · [公开编程题](2026-12-18-agent-06.md) · [ResNet 训练与恢复](2026-12-18-agent-03.md)

[任务完成度与 Token 评测](2026-12-18-agent-05.md) · [工程评测手册](../../evals/engineering/README.md) · [自动修复实验](2026-12-18-agent-04.md)

运行 `python3 evals/run.py engineering` 可离线检查评测工具和 Host。真实模型实验需显式启动，报告按任务计分，重试不会增加样本量。

[DeepSeek 30 题真实测评](11-deepseek-30-baseline.md) · [首轮真实模型结果](10-deepseek-baseline.md) · [真实模型测评与优化路线图](09-deepseek-evaluation.md)

[首轮实测结果与性能基线](08-baseline.md)

**已落地入口**　见 [运行命令、覆盖边界与报告](07-running.md)。在根目录执行 `python3 evals/run.py all`。下方六层文档保留完整设计目标，实际覆盖以运行说明为准。

先读 [完整流程与测评方案](00-strategy.md)，了解如何从一次代码改动走到可比较的能力报告。要立即执行，直接进入 [第一层](01-regression.md) 和 [第二层](02-electron.md)。

## 分层大纲

| 层级 | 核心问题 | 文档内容 | 交付证据 |
|---|---|---|---|
| [01 基础回归](01-regression.md) | 各模块的结果是否正确？ | 环境、用例白名单、Host、Desktop、领域工具 | TAP、构建日志 |
| [02 Electron](02-electron.md) | 用户能否完成操作？ | Xvfb、打包程序、审批、重启、布局 | JSON、截图、录像 |
| [03 Agent 能力](03-agent.md) | 一句话能否得到正确成果？ | 首批 30 题、样例、判分、扩展至 100 题 | 成果、评分明细 |
| [04 异常恢复](04-recovery.md) | 断流或崩溃后会不会丢失或重复执行？ | 故障点、重放、持久化核对 | 时间线、摘要、次数 |
| [05 性能与稳定性](05-stability.md) | 任务量增加后还能否稳定运行？ | 并发、长跑、资源回收、阈值 | 分位数、资源曲线 |
| [06 模型对比](06-models.md) | 哪个模型更适合哪类任务？ | Mock、Replay、Live、预算、公平比较 | 成功率、耗时、成本 |

## 全册范围

仅覆盖无头 Ubuntu。**排除 PCB、Computer Use（包括 Linux 模拟）、安装/升级/卸载、系统权限与 UAC、Windows 原生 API 及其他 Windows 专属操作**。浏览器只操作受控网页，Electron 只操作 Amp 应用内控件。数据备份恢复只用同版本临时目录。

“已有”代表仓库中有对应测试或脚本。“待建”代表设计用例，未实现或尚需补足断言。“建议目标”需要首轮基线校准。本文不将历史全量测试结果当作本范围的通过记录。
