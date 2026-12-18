# 14 · Windows 工作区和验收入口

以 Windows x64 为首发目标，保留 Linux 回归。按下列顺序独立提交。

1. Host 注册工作区。桌面模式下由已认证主进程提交目录，返回本次进程有效的 ID。普通任务请求头只带 ID，数据库继续按真实目录关联任务。保留独立 Host 的原有协议。
2. Electron 通过系统选目录对话框获取授权。允许用户选取其他盘符的工程，主进程只恢复上次选择，拒绝渲染进程自行构造的路径。旧版首次使用需要重新选择一次目录。
3. 验证中文、空格、超过 200 字符的路径、授权隔离、进程重启、文件审批和真实模型调用。自动化只代替文件夹对话框的人工选择。
4. 为 Windows 打包测试提供原生入口，复用主题、布局、工作台和模型回归。更新 Windows ZIP，区分交叉构建和实机结果。

后续单独处理任务执行器、凭据设置、安装升级与系统集成。本轮不自动扩展权限到整块磁盘。

## 用户可见的变化

首次升级时，在「请重新确认工作区」里选择原文件夹。历史记录仍按规范化目录关联。可以在同一会话内选择多个目录，关闭后只保留最近一个。主进程保存的是路径，工作区 ID 每次启动时重新生成。磁盘未挂载或原路径指向其他规范路径时，需要重新选择。只修改渲染器的本地存储不能获得访问权限。

选中目录本身及其内容会作为可用工作区。建议选择项目文件夹，避免选整个盘符。单独启动的 Host 仍沿用原来的工作区根目录和 HTTP 协议。

## Windows x64 验收

在 Windows 桌面会话中使用 Node 22.19+（22.x），从仓库根目录执行以下 PowerShell 命令。

```powershell
npm --prefix host ci
npm --prefix desktop ci
npm --prefix desktop run dist:win
node --test desktop/dist-electron/test/task-reconnect.test.js
npm --prefix desktop run smoke:desktop
```

默认执行解包构建目录里的 Amp.exe。可通过 `AMP_TEST_EXECUTABLE` 指定从 ZIP 解压的 exe 绝对路径。将 `AMP_TEST_WORKSPACE_PARENT` 设为用户目录所在盘之外的已有可写目录，可在另一盘验证审批、写入中断和可选模型测试。测试只清理自己新建的临时目录。报告保存在 `evals/reports/win32-时间戳/`。

普通回归不加载模型密钥。需要真实模型回归时，在已设置 `DEEPSEEK_API_KEY` 的环境运行 `npm --prefix desktop run smoke:desktop -- --live`，会产生 API 费用。应用本身仍需设置 `AMP_DESKTOP_LIVE=deepseek` 和模型密钥才能启用真实模型。

Windows 验收时，先运行 `npm --prefix desktop run dist:win` 构建 ZIP，解压至中文路径，将 `AMP_TEST_EXECUTABLE` 指向解压后的 Amp.exe，再运行 `npm --prefix desktop run smoke:desktop` 进行非付费回归。自动化提供系统选择框的返回值，原生文件夹对话框、实际多盘、不同系统 DPI 和断开移动盘仍需实机补验。

## 2026-12-14 本地结果

- Linux 快速检查 `20261214-223415-685669` 通过，Host 127 项、Desktop 20 项。长路径测试使用真实子进程，在包含空格和中文的 200 字符以上目录创建提案，验证进程重启后旧 ID 失效、重新登记后可查原任务。
- Linux 打包回归 `20261214-223242-029780` 全部通过，含无授权旧配置的重新确认。该目录下的 `desktop-live.json` 记录了真实 DeepSeek Flash 中文工作区测试，审批写入一次，另一任务运行中切换主题后取消成功。
- Linux 交叉构建 Amp 0.1.0 Windows x64，ZIP 的 SHA-256 为 `da54fc7bf9c8619dec5356ff0f0eb5a69c6b0d5744425e3f5a035092d7df83ed`。已校验压缩数据，核对可执行文件、应用归档和 Host 入口与解包目录一致。产物未签名，尚未执行 Windows 工作流或实机验收。
