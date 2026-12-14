# 12 · 工作台验收记录

[工单](12-ui.md) · 2026-12-14

## 12.01 改造前

源码 ad2c23d，quick 白名单 Host 126、Desktop 18 通过。另用本机已有 Linux 包运行 smoke-workbench-cases，证据目录 evals/reports/20261214-185817-590917。旧包用于界面对照，不能代表最新 Host。

| 操作 | 数据与预期 |
|---|---|
| 选择工作区、创建任务 | workspace、goal、requestId → taskId，重开恢复最新事件 |
| 开始、回复、取消 | task.start、task.reply、task.cancel，按任务快照显示下一步 |
| 审批和拒绝 | fixture:write 样例，拒绝保留原件，外部修改后冲突，批准生成版本 |
| 再次运行、打开成果 | 两版 versions.txt，按 artifactId 查询 |
| 切换报告与渲染 | smoke-domains 的失败报告和两个预览，按 jobId 打开 |

旧界面按纵向顺序显示所有模块，等待与审批分开。旧脚本未采集 IPC 次数，不据此推算性能提升。
