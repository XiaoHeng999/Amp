# 09 · 验证 Windows 发布、升级与恢复

Windows 发布按当次启用的能力验收。升级和备份恢复分别使用含旧任务和历史文件的数据副本。

## 基本功能点

### 安装

- [ ] **09.01 干净安装**（Windows 安装包）。验证新用户环境能启动 Host。
  - 前置　01.10、06.17
  - 验收　干净机器启动后完成 06 的文件交付。
- [ ] **09.02 关窗行为**（Windows 生命周期）。记录关闭窗口时 Host 状态。
  - 前置　09.01
  - 验收　按发布约定可观察到对应进程与调度状态。
- [ ] **09.03 重启数据目录**（Windows 生命周期）。验证退出再启动使用同一数据集。
  - 前置　09.01
  - 验收　退出后旧 PID 消失，重开找回同一 Task。

### 诊断

- [x] **09.04 诊断关联**（Host 诊断）。按动作定位 Run 与提供方调用。
  - 前置　06.15
  - 验收　指定失败动作可找到对应原因。
- [x] **09.05 用量汇总**（Host 诊断）。按 Run 汇总模型用量与耗时。
  - 前置　09.04
  - 验收　样例汇总与原始用量记录相符。
- [x] **09.06 导出范围**（Host 诊断导出）。过滤超出范围的凭据和用户内容。
  - 前置　09.04
  - 验收　带已知标记的凭据不会出现在导出文件。

### 升级与恢复

- [x] **09.07 备份数据**（Host 备份）。一致地保存数据库与被引用快照。
  - 前置　06.14
  - 验收　在备份中可解析全部被引用的快照摘要。
- [ ] **09.08 升级迁移**（Windows 升级）。迁移含待审批动作和历史成果的旧数据。
  - 前置　09.07、09.01
  - 验收　升级后原审批可继续，旧成果能打开。
- [x] **09.09 独立恢复**（Host 恢复）。将备份恢复到另一数据目录。
  - 前置　09.07
  - 验收　打开任务后 ID 与历史内容逐字节核对一致。
- [x] **09.10 缺件处理**（Host 恢复）。将缺少快照的审批标为待核实。
  - 前置　09.09
  - 验收　移除一份备份快照再恢复，审批无法执行。

### 发布

- [ ] **09.11 打包回归**（发布验收）。从产物运行此次启用能力的样例。
  - 前置　09.01、06.17
  - 验收　审批 A/B/C 均有结果，已启用包可查其单项验收记录。
- [x] **09.12 发布记录**（发布文档）。登记本次构建、环境、证据和未验证项。
  - 前置　09.11
  - 验收　接手者能据记录定位产物、安装命令与对应结果。

发布时分别记录模型断流、工具超时、取消及已启用 IM 的重复回调结果。

## 2026-12-12 本次记录

构建环境为 Linux x64，内核 `5.15.0-48-generic`，开发 Node `22.24.0`，打包 Electron `45.7.0`。从仓库根目录运行 `npm --prefix desktop run dist:win` 生成 `desktop/release/Amp-0.1.0-win.zip`（177440748 字节，SHA-256 `05e1adb107b43128b4fdac120e9b3895f4e6d1d7b6a63d4b1391296715f3d851`）。该 ZIP 未签名，使用方式是在 Windows 上解压后运行 `Amp.exe`；它不是安装器。

Host 的实现入口是 `host/src/tasks/release-diagnostics.ts`、`host/src/storage/release-backup.ts` 和 `host/src/release-cli.ts`。在 `host/` 运行以下命令，备份目标和恢复目标必须是尚不存在的目录：

```sh
npm run release -- backup <现有数据目录> <新备份目录>
npm run release -- restore <备份目录> <新数据目录>
npm run release -- diagnose <数据目录> <工作区绝对路径> <Run-ID>
```

备份使用 SQLite 在线备份，并在副本上检查外键和每个快照的 SHA-256。独立恢复核对任务 ID 和历史原始字节；含旧迁移版本的副本恢复后，历史成果仍可查询，待审批动作可继续。缺少审批快照时，恢复将动作标为 `verify`，不允许执行。诊断导出仅含任务、步骤、Run 和动作 ID、状态代码及用量，省略任务正文、提示词和模型配置。

检查结果：`npm --prefix host run check` 通过（137 通过、1 跳过）；`npm --prefix desktop run check`、`npm --prefix desktop test`（18 通过）、`npm --prefix desktop run build`、`npm --prefix desktop run syntax` 通过。`backend/` 的 Ruff 检查、格式检查、mypy 与 Python 编译检查通过。Host 全量测试曾因 CUA 窗口写入异步时序偶发失败，已让测试等待最终文本落盘并重跑通过。

Linux 打包产物的启动、健康响应、退出后 PID 消失结果在[09-release-linux.json](../evidence/09-release-linux.json)；拒绝、冲突及成果版本样例在[09-workbench-cases-linux.json](../evidence/09-workbench-cases-linux.json)。两份记录的 `passed` 均为 `true`。这些是 Linux 产物证据，Windows ZIP 已交叉构建，但 09.01–09.03、09.08 的 Windows 升级操作以及 09.11 的 Windows 产物回归仍待 Windows 实机执行。09.01 依赖的 01.10 也尚未完成。

Windows 接手时，在 PowerShell 从仓库根目录运行：

```powershell
npm --prefix desktop run pack:win
$ampExe = (Resolve-Path desktop\release\win-unpacked\Amp.exe).Path
npm --prefix desktop run smoke:package -- $ampExe docs\evidence\09-release-windows.json
npm --prefix desktop run smoke:workbench:cases -- $ampExe docs\evidence\09-workbench-cases-windows.json
```

还需用含旧任务、待审批动作和历史成果的真实数据副本完成 Windows 升级与重启操作，记录关窗时进程及调度状态。模型断流、工具超时、取消和已启用 IM 的重复回调尚无本次 Windows 打包产物的证据，须在该环境补录。
