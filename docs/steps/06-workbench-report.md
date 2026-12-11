# 06 工作台交接与验收记录

## 页面操作

1. 选择主目录内的工作区，创建任务。任务列表按当前工作区过滤。
2. 点击任务，查看按事件序号排列的时间线、等待问题或动作预览。普通问题可提交回复。
3. 对待审批动作点击“批准”或“拒绝”。冲突和过期结果在动作卡片显示。
4. 批准成功后，在“成果版本”选择版本，查看原始与实际成果的 diff，点击“打开此版本文件”。打开的是 Host 保存的成果字节，独立于当前工作副本。
5. 已完成任务可点击“再次运行”，产生下一版成果。成果 ID 可关联动作、Task、Step 和执行 Run。

完整引用样例：[workbench-artifact-flow.json](../../contracts/examples/workbench-artifact-flow.json)。

## 故障与恢复

- A：在待审批时关闭并重开 Desktop，再批准原动作。`smoke:workbench` 对打包产物执行该流程。
- B：提案后手动改目标，再点批准。卡片显示 `preflight_conflict`，文件保持手改内容。`smoke:workbench:cases` 执行该流程，同时验证拒绝后文件保持原值及两版成果选择。
- C：启动 Desktop 时设置 `AMP_ENABLE_TEST_FAULTS=1`，待审批动作写入前，在数据目录的 `amp.sqlite` 中执行 `INSERT INTO fault_actions (action_id) VALUES ('<动作 ID>')`，然后从页面批准。Host 在写入后、成功事务提交前退出。重开后 Host 核实已写字节，登记成果；动作 `attempt_count` 保持 1。`smoke:workbench -- <产物路径> <报告路径> --fault` 自动执行。

## 验证结果

运行环境：Linux x64，Electron 45.7.0，打包产物 `desktop/release/linux-unpacked/amp-desktop`。

| 检查 | 结果 |
|---|---|
| Host typecheck、lint、单元测试、语法测试 | 通过；65 项测试，64 通过、1 项已有的真实模型测试跳过 |
| Desktop typecheck、lint、单元测试、语法测试 | 通过；17 项测试全部通过 |
| Linux 打包与 Host 启停 | 通过；Host PID 在退出后消失 |
| 打包态任务恢复 | 通过；同一 Task ID 和事件在重启后可见 |
| 打包态审批恢复 A | 通过；原动作经重启批准，得到成果 |
| 打包态写入故障恢复 C | 通过；重启后成果可见，尝试数为 1 |
| 打包态拒绝、冲突、两版成果 | 通过；拒绝未改文件，冲突保留手改，两版可选择 |
| Windows 打包产物 | 未在 Windows 环境实测；需在 Windows 上运行相同验收脚本 |

2026-12-11 在 Linux x64 上复验：使用仓库内 Node 22.24.0 重新运行 Host `check`（64 通过、1 跳过）、Desktop `check`／`test`／`syntax`（17 通过），重新执行 `pack:linux`，并对新产物运行以下三组 `smoke:workbench` 验收命令，结果均通过。Windows 实机验收仍待执行。

复现命令（使用 Node 22.19 及以上版本）：

```sh
npm --prefix host run check
npm --prefix desktop run check
npm --prefix desktop test
npm --prefix desktop run syntax
npm --prefix desktop run pack:linux
xvfb-run -a npm --prefix desktop run smoke:workbench -- "$PWD/desktop/release/linux-unpacked/amp-desktop" /tmp/amp-workbench-a.json
xvfb-run -a npm --prefix desktop run smoke:workbench -- "$PWD/desktop/release/linux-unpacked/amp-desktop" /tmp/amp-workbench-c.json --fault
xvfb-run -a npm --prefix desktop run smoke:workbench:cases -- "$PWD/desktop/release/linux-unpacked/amp-desktop" /tmp/amp-workbench-cases.json
```
