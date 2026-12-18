<div align="center">

# Amp

**Run tasks locally. Review changes before they land.**

在桌面上跟踪 Agent 任务，检查文件差异，批准后再写入工作区。

![Electron](https://img.shields.io/badge/Desktop-Electron-47848F?logo=electron&logoColor=white)
![React](https://img.shields.io/badge/UI-React-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/Host-TypeScript-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22.19%2B%20%2822.x%29-339933?logo=nodedotjs&logoColor=white)

[桌面预览](#demo) · [快速开始](#quick-start) · [第一次审批](#first-task) · [架构](#architecture) · [评测](#evaluation) · [开发与打包](#development)

</div>

## Demo

**开发版预览 · 创作室**　同一份 Blender 工程生成两个版本。左侧查看新版蓝色外壳，右侧保留橙色版本作对照。

[![Amp 创作室深色主题，左右并排显示两版桌面音箱渲染图](docs/screenshots/studio-dark.png)](docs/screenshots/studio-dark.png)

[查看浅色主题](docs/screenshots/studio-light.png) · [跳到当前 main 的实际界面](#first-task)

> 本节截图来自开发中的 Linux Electron 打包版，使用独立演示项目。新版布局、对话和训练指标面板尚未随本次文档更新发布。下方快速开始和审批示例对应 GitHub 当前的 `main`。

### 从提案到交付

以调整 ResNet 训练配置为例。先看清哪些参数将被修改，再决定是否写入。完成后可以从任务中找到对应文件和版本。点击图片可查看原图。

| 助手 · 检查变更范围 | 工作台 · 并排审阅 |
| --- | --- |
| [![助手按顺序展示 config.py 的原文和提案](docs/screenshots/assistant.png)](docs/screenshots/assistant.png) | [![深色工作台并排展示学习率和批大小的变化，等待用户审批](docs/screenshots/review.png)](docs/screenshots/review.png) |
| **交付 · 核对写入结果** | **对话 · 复盘实验** |
| [![批准后 config.py 已写入，可查看任务成果](docs/screenshots/delivery.png)](docs/screenshots/delivery.png) | [![演示对话中以表格对比三轮指标，并展示下一组实验参数](docs/screenshots/chat.png)](docs/screenshots/chat.png) |

### 训练记录

工作台从示例日志中提取每轮损失、准确率和耗时。第三轮准确率为 94.20%，比第二轮高 0.40 个百分点。这里展示的是日志回放，截屏时没有重新训练模型。

[![ResNet 训练记录，三轮结果与任务详情](docs/screenshots/training.png)](docs/screenshots/training.png)

[查看 700 像素宽的紧凑布局](docs/screenshots/compact.png)

## Quick Start

开发环境使用 **Node.js 22.x，最低 22.19**，以及 npm。桌面端会启动自己的 TypeScript Host。下面的本地示例无需 Python 或模型密钥。

```sh
git clone https://github.com/XiaoHeng999/Amp.git
cd Amp
npm --prefix host ci
npm --prefix desktop ci
npm --prefix desktop run electron:dev
```

看到 **Host 已连接** 后，点击 **选择工作区**，选一个用户主目录下的空文件夹。当前开发启动脚本使用本机端口 `5173`，启动前请确保它可用。

## First Task

以下两张截图来自 GitHub `main` 的 Linux 打包版。当前桌面端默认使用固定流程，你可以分别体验补充信息和审批写入。

| 普通任务 · 等待回复 | 文件任务 · 等待审批 |
| --- | --- |
| [![当前桌面端创建任务后，在等待处理区域填写回复](docs/screenshots/main.png)](docs/screenshots/main.png) | [![当前桌面端显示 result.txt 的新增内容及批准和拒绝按钮](docs/screenshots/approve.png)](docs/screenshots/approve.png) |

**体验一次文件审批**

1. 在「目标」中粘贴下方测试指令，点击「创建任务」，再点「开始任务」。
2. 在「等待处理」中检查文件名和差异。此时工作区内还没有 `result.txt`。
3. 点击「批准」，检查新文件的内容是否为 `approved`。刷新后可在「成果版本」中查看版本 1。若选择「拒绝」，提案不会写入。

```text
fixture:write:result.txt:YXBwcm92ZWQ=
```

这是仓库自带的确定性测试指令，末段是 `approved` 的 Base64 编码。也可以创建普通任务，例如「整理实验记录」，按提示提交以 `交付内容：` 开头的回复。

## Architecture

```text
Electron + React
       │  本机回环连接
TypeScript Host ────── SQLite · 任务、事件和版本
       │
  Task → Step → Run
       │
  文件提案 → 差异预览 → 用户批准 → 写入 → 成果版本
```

桌面端把 `amp.sqlite` 放在 Electron 的 `userData` 目录。退出应用时会关闭自己启动的 Host。需要单独调试 Host 时，在仓库根目录运行以下命令。

```sh
cd host
npm run build
npm start -- --data-dir ./local-data --port 0
```

首行 JSON 包含 PID、Pi 版本、数据目录和分配的本机 URL。访问该 URL 下的 `/health` 检查状态，按 Ctrl+C 退出。

## Evaluation

Amp 的评测同时检查任务输出和文件写入时机。真实模型文件题会检查必要输入是否读取、提案前工作区是否保持原样，以及审批后的文件是否符合预期。

| 已归档实验 | 结果 | 阅读报告 |
| --- | --- | --- |
| Ubuntu 离线回归 | 140 项基础测试、30 个固定样例、1,000 次进程中断和 10,000 次 HTTP 任务创建 | [离线基线](docs/test/08-baseline.md) |
| DeepSeek Flash 文件任务 | 27/27 通过，另有 3/3 个输入不足或矛盾的任务未生成提案 | [30 题实测](docs/test/11-deepseek-30-baseline.md) |

真实模型数据来自 2026-12-12 的单次实验。30 题共用 11,823 个输入 Token、4,053 个输出 Token。另测的运行中取消用例未通过，取消后仍出现文件读取。结果只适用于该轮样本与配置。

在 Ubuntu 上安装两端依赖并准备 Python 3.10+ 后，可从仓库根目录运行以下命令。完整回归还需要图形、浏览器和渲染工具，见[环境与运行手册](docs/test/07-running.md)。

```sh
python3 evals/run.py quick
python3 evals/run.py all
```

两条命令默认均不调用付费模型。真实模型实验可能将任务内容和选定文件发送给模型服务商并产生费用。请使用独立测试目录，避免放入密钥或私人文件。

## Development

### 检查与 Windows 打包

```sh
npm --prefix host run check
npm --prefix desktop run check
npm --prefix desktop test
npm --prefix desktop run build
npm --prefix desktop run syntax
```

在 Windows 上运行 `npm --prefix desktop run dist:win`，生成 `desktop/release/Amp-0.1.0-win.zip`。解压后启动 `Amp.exe`。打包版自带 Electron 运行时，当前产物未签名。

<details>
<summary>可选 Python 服务</summary>

使用 uv 和 Python 3.12，在仓库根目录运行以下命令。

```sh
cd backend
uv sync --locked --dev
uv run python -m app
```

健康检查地址为 `http://127.0.0.1:8000/health`。该服务独立运行，桌面端不负责启动或关闭它。

</details>

[实施手册](docs/steps/README.md) · [工程规范](docs/engineering-standards.md) · [测试计划](docs/test/README.md) · [Host 验收记录](docs/steps/01-host-validation.md)
