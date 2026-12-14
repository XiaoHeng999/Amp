# Amp

Amp 的 Electron + React 桌面端启动独立 TypeScript Host。Host 加载锁定的 Pi Agent Core，提供回环健康接口；Python 服务保留为后续领域工具入口。

## 环境

- 开发：Node.js 22.19 或更新的 22.x，以及 npm。
- Python 工具：uv 与 Python 3.12（启动 Desktop/Host 不需要 Python）。
- 打包应用自带 Electron 运行时，无需用户安装 Node。

## 安装与启动

从仓库根目录运行：

```sh
npm --prefix host ci
npm --prefix desktop ci
npm --prefix desktop run electron:dev
```

页面会显示 Host 连接状态，可输入目标创建任务，并显示 Task ID 和最新事件。重开应用后会按最近 Task ID 恢复显示。Desktop 将 `amp.sqlite` 放在 Electron `userData` 目录，退出时等待自己的 Host 结束。

独立运行 Host：

```sh
cd host
npm run build
npm start -- --data-dir ./local-data --port 0
```

首行 JSON 给出 PID、Pi 版本、数据目录和 URL；请求 `<url>/health` 可读取健康信息。`--port 0` 自动分配回环端口；也可指定固定端口。Ctrl+C 退出。当前只加载 Pi，不会请求模型或使用 API key。

## 桌面工作台

使用顶部的助手、工作台和创作室切换同一任务，也可在输入框外使用 Ctrl/Cmd + 1、2、3。选择工作区后输入目标，创建任务，再点击开始任务。助手查看进度，工作台审阅文件和测试结果，创作室查看和比较渲染版本。查看历史成果时先返回待审批提案才能写入。用“布局”切换主题、折叠侧栏或重置当前布局。

参见[设计说明](docs/12-ui-design.md)、[执行记录](docs/steps/12-ui-report.md)和[真实桌面测评](docs/test/07-running.md#三模式工作台验收)。

## 无头 Ubuntu 专项回归

在根目录运行 `python3 evals/run.py quick` 执行基础白名单，或运行 `python3 evals/run.py all` 加上 Linux 工作台、离线样例、进程中断及并发测评。两者均排除 PCB、Computer Use 和真实模型调用。详见[运行手册](docs/test/07-running.md)和[六层测试计划](docs/test/README.md)。下方通用检查命令的测试范围更广。

## 检查与打包

```sh
npm --prefix host run check
npm --prefix desktop run check
npm --prefix desktop test
npm --prefix desktop run build
npm --prefix desktop run syntax
npm --prefix desktop run dist:win
```

Windows ZIP 位于 `desktop/release/Amp-0.1.0-win.zip`，解压后运行 `Amp.exe`。当前产物未签名。Windows 实机运行验收尚待执行，命令及现有证据见[Host 验收记录](docs/steps/01-host-validation.md)。

Windows 用户升级时需重新选择一次原工作区。中文目录、跨盘授权和打包测试入口见 [Windows 工作区验收](docs/steps/14-windows.md)。

Python 健康服务仍可独立运行：

```sh
cd backend
uv sync --locked --dev
uv run python -m app
```

地址为 `http://127.0.0.1:8000/health`；不参与 Desktop 的 Host 生命周期。

目录与类型规范见[工程规范](docs/engineering-standards.md)，开发任务见[实施手册](docs/steps/README.md)。
