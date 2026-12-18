# Amp 优化与实机复测 · 存档 02

2026 年 12 月 18 日 · Windows x64 / Linux · Node 22.24.0 · Electron 45.7.0

## 结论

可以继续内部试用。Windows 已能向指定的普通文本框插入文字，失焦时停止。三步真实 AI 项目按顺序交付，三次审批分别核对了落盘内容。开发依赖的严重和高危告警降至零。发布前仍需处理 11 项中等告警，验证更多真实应用窗口和更长的项目链。

[本轮证据](evidence/2026-12-18-02/) · [上一轮基线](2026-12-18-p0-p1.md)

## 1. Windows 窗口操作

**起因。** 上轮 Windows 绑定窗口返回 xdotool ENOENT。原来的窗口查找、焦点判断和截图依赖 Linux X11，调整 PowerShell 路径不能解决这个差异。

**实施。** 在 Host 的 CuaWindow 下新增 Windows 分支，用本机 Windows PowerShell 调用 Win32。输入数据通过标准输入传递，与脚本分开。只接受唯一可见标题，同时核对窗口句柄、进程、标题、前台焦点和控件归属。输入通过目标文本框的 EM_REPLACESEL 完成，不使用全局键盘或剪贴板。截图只取绑定窗口客户区。失焦或受保护控件触发停止。

**遇到的问题。** 第一次临时窗口已发出 ready 信号，绑定却返回 WINDOW_NOT_FOUND。测试进程隐藏了本应展示的窗口。将测试窗口显式显示并激活后通过，未放宽窗口唯一性和焦点判断。另加了两个同名窗口的反例，验证绑定失败后旧绑定也被清除。

**实测。** 在 D 盘 Windows 实机启动两个随机标题的 WinForms 测试窗口。未授权写入被拒绝，带中文和美元符号的文字准确落入目标框，序列取消后第二段未写入。切走焦点后输入、截图都停止，另一个窗口未收到文字。只读框与密码框均拒绝写入。PNG 前后内容不同，并从同一 Run 的 SQLite 记录读回逐字节核对。最终专项用例耗时约 5.28 秒，包含窗口启动和多次 PowerShell 调用。

**适用范围。** 支持标准 Edit 和 WinForms 文本框。尚未覆盖浏览器内部编辑器、任意鼠标操作、全桌面代理、管理员权限差异或高频连续输入。窗口标题可能重复，用户应确认唯一标题。输入请求被系统接受不保证第三方应用最终保存，需查看目标窗口。测试只操作临时窗口。

**使用。** 当前 Windows 工作副本已编译。在 D:\AMP 下运行以下命令，输入窗口标题、单行文本并确认 YES，五秒内点选目标框。若有选区，文字将替换选区。命令行入口不保存截图，不自动重试。不要填入密码或密钥。

```powershell
& .\.tools\node-v22.24.0-win-x64\node.exe .\host\scripts\window-input.mjs
```

此入口是本机交互命令。已检查脚本语法，自动测试直接调用同一底层适配器，没有代替用户在真实第三方应用中确认。

## 2. 多文件 AI 项目和任务交互

**起因。** 用户选最后一步时，过去需要手动追溯各级依赖。执行栏按任务重新挂载，未提交指导保存在子组件中，切换时会丢失。普通任务创建后还要再点击一次才能运行。

**实施。** 根据步骤编号逆序收集未分配的前置步骤，明确列出缺项并提供“补选前置步骤”。用户仍需确认创建，不会因补选自动运行。下一步指导在同一执行面板内按任务 ID 保留，未增加磁盘持久化。主界面保留“创建任务”，另增“创建并开始”。后者用工作区和新任务 ID 绑定一次性启动意图，切换任务或工作区后清除。写文件依旧单独审批。

**实测项目。** Linux 打包版通过 Playwright 操作真实 Electron 和 DeepSeek，输入均为合成数据。用会话接口预置三步计划，通过界面只选第 3 步、补选依赖、确认创建、切换指导草稿并逐次批准。用工作流接口预约后两步。未让模型自行猜测依赖，也未扩大其文件访问范围。

| 步骤 | 交付 | 核验 |
|---|---|---|
| 1 | sales.txt | East 120、West 80，核对总额 200 |
| 2 | profit.txt | 销售额 200 减成本 65，核对利润 135 |
| 3 | summary.json | 解析 JSON 并校验 sales、cost、profit 三个数值为 200、65、135 |

本次真实调用记录 5 次文件读取、6 次模型请求。每步审批前文件不存在，下一步还没有提案。批准后各写入一次，保存内容与审批快照一致，两个输入文件内容不变，目录最终恰有五个文件。依赖控制执行顺序，后续步骤仍从获准的原始输入独立计算。未验证任意规模工程或运行耗时上限。本轮模型可能产生费用，未向 Windows 传递密钥。

**交互复测。** 双击“创建任务”只创建一条待开始任务，双击“创建并开始”只触发一次 run.started。两端均验证可以取消。输入一万字后在 360、420、640、900、1366 像素宽度检查页面、顶栏和主区，无横向溢出。工作区不可用时草稿保留，原始错误没有直接露出。

**踩坑。** 首次复测在重新打包完成前打开了旧产物，找不到新增按钮。等打包结束后按钮用例通过。随后发现离线提示检测偶发失败，原因是模型配置异步返回，而脚本点开对话后立即计数。改为等待提示实际可见，再检查结果。多文件真实模型测试在增加快捷启动前执行，快捷启动由最终两端离线包验证，未重复计费。

## 3. 依赖与构建

| npm audit 范围 | 严重 | 高危 | 中等 |
|---|---:|---:|---:|
| Desktop 全量，存档 01 | 1 | 1 | 13 |
| Desktop 全量，本轮 | 0 | 0 | 11 |
| Desktop 生产依赖，本轮 | 0 | 0 | 0 |
| Host 全量，本轮 | 0 | 0 | 0 |

上轮常规 audit fix 无法解决锁定版本。此次将 Vite 从 5.4.21 升至 8.4.4，React 插件升级为 6.3.1，移除不再使用的 wait-on。通过 npm overrides 指定 tar 8.1.9 和 app-builder-lib 使用的 semver 7.8.6。首次安装仍保留嵌套 semver 7.7.4，定向更新锁文件后再次审计，告警从中间值 12 降到 11。Vite 提示 CommonJS 配置兼容性问题，已改用 vite.config.mts，同时更新类型检查和同步后缀。Windows 清装依赖后复用了已核验的 Electron 压缩包，验证了开发启动及解包构建。

**剩余风险。** 11 是 npm 标记的受影响包数，直接关联 glob 和 minimatch 的 3 条公告及依赖传播。现有打包工具仍引入 glob 7、minimatch 9/10 等版本。直接跨多个大版本覆盖可能影响文件匹配和打包内容，本轮未强制覆盖。应在独立分支比对应用归档文件清单、安装器和多平台构建，再更新这条依赖链。生产依赖计数不代表所有内置二进制文件均无风险。参见 [glob 公告](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)、[minimatch 匹配复杂度公告](https://github.com/advisories/GHSA-g3hv-75wg-m249) 和 [minimatch 转义公告](https://github.com/advisories/GHSA-c859-jr93-m5j4)。

## 4. 验收与证据

| 验证项 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|
| Windows Host | 186 | 0 | 8 |
| Linux Host | 192 | 0 | 2 |
| Windows Desktop | 22 | 0 | 0 |
| Linux Desktop | 22 | 0 | 0 |
| Windows 解包版交互场景组 | 11 | 0 | 0 |
| Linux 解包版交互场景组 | 11 | 0 | 0 |
| Windows 原生窗口专项 | 1 | 0 | 0 |
| Linux 真实模型三步项目 | 1 | 0 | 0 |

常规 Windows Host 跳过 6 项 X11、1 项真实 Pi 和 1 项显式启用的 Windows 原生测试。Linux 跳过真实 Pi 和 Windows 专项。原生专项单独运行，避免每次开发回归都切换用户焦点。真实模型专项独立于常规 Pi 测试。各组粒度不同，不累计为单一通过率。

Windows 证据位于 `D:\AMP\evals\reports\win32-1797565714558`，含 24 张窗口截图、JSON 和两份 TAP。Linux 交互记录位于 `evals/reports/linux-1797565696070`。压缩包中的证据包含脱敏摘要、测试脚本和关键源码校验值，不含密钥、完整工作区、窗口截图或模型对话。原生窗口专项的临时截图随测试档案清理。诊断过程中临时调整 Windows 副本的 npm 命令来运行专项、复用已安装 Electron 和采集结果，之后已同步恢复标准脚本。

### 复测入口

Windows 在已安装依赖的项目目录运行，专项会切换临时窗口焦点。运行时请勿手动切换窗口。

```powershell
npm --prefix host run check
npm --prefix desktop run check
npm --prefix desktop test
$env:AMP_TEST_WINDOWS_CUA = '1'
node --test host/dist/test/windows-cua.test.js
Remove-Item Env:AMP_TEST_WINDOWS_CUA
npm --prefix desktop run pack:win -- -c.electronDist=node_modules/electron/dist
$env:AMP_TEST_WORKSPACE_PARENT = 'D:\AMP'
npm --prefix desktop run smoke:desktop
```

Linux 已安装依赖、配置 DeepSeek 并接受真实调用费用后，可按下列命令复现多文件测试。测试使用临时档案和合成项目，退出后自动清理。

```sh
npm --prefix desktop run pack:linux
xvfb-run -a npm --prefix desktop run smoke:project:live
```
