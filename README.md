<div align="center">

# Amp

**Run tasks locally. Review changes. Measure results.**

一个在本机执行任务、审阅文件变更、验证 Agent 工作成果的桌面工作台。

[![CI](https://github.com/XiaoHeng999/Amp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/XiaoHeng999/Amp/actions/workflows/ci.yml)
[![Windows](https://github.com/XiaoHeng999/Amp/actions/workflows/windows-desktop.yml/badge.svg?branch=main)](https://github.com/XiaoHeng999/Amp/actions/workflows/windows-desktop.yml)
[![Agent Eval](https://github.com/XiaoHeng999/Amp/actions/workflows/agent-eval.yml/badge.svg?branch=main)](https://github.com/XiaoHeng999/Amp/actions/workflows/agent-eval.yml)
![Node.js](https://img.shields.io/badge/Node.js-22.19%2B%20%2822.x%29-339933?logo=nodedotjs&logoColor=white)
![Desktop](https://img.shields.io/badge/Desktop-Electron-47848F?logo=electron&logoColor=white)
![Host](https://img.shields.io/badge/Host-TypeScript-3178C6?logo=typescript&logoColor=white)

[桌面截图](#demo) · [核心能力](#what-amp-can-do) · [架构](#how-it-fits-together) · [快速开始](#quick-start) · [评测结果](#evaluation) · [Windows 联调](#windows-remote-development) · [自动化与发布](#automation) · [开发检查](#development-checks)

</div>

在 Amp 中选择项目目录，输入目标，跟踪每一步执行。Agent 提交文件变更后，你可以先检查差异，再决定是否写入。重新打开应用时，可以继续查看最近的任务、审批记录和成果版本。

桌面端由 Electron 和 React 构建，启动独立的 TypeScript Host。Host 使用 Pi Agent Core 调用模型和工具，将任务状态保存在本地 SQLite。工程评测使用同一条 Host 执行路径，并额外检查候选代码和审批边界。

> 项目处于本地开发阶段。默认启动不需要模型密钥。开启真实模型后，任务描述和所读取的内容可能发送给模型服务，并产生费用。

## Demo

**创作室 · 版本对比**　同一份 Blender 工程生成两个版本。左侧查看新版蓝色外壳，右侧保留橙色版本作对照。

[![Amp 创作室深色主题，左右并排显示两版桌面音箱渲染图](docs/screenshots/studio-dark.png)](docs/screenshots/studio-dark.png)

[查看浅色主题](docs/screenshots/studio-light.png)

> 截图来自 Linux Electron 打包版，使用独立演示项目。另见 [Windows 实机验收记录](docs/test/2026-12-18-agent-08.md)。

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

[ResNet 源码](docs/test/evidence/2026-12-18-03/train.py) · [训练验收与断点恢复](docs/test/2026-12-18-agent-03.md)

## What Amp Can Do

- **任务与计划** — 从一个目标创建任务，选择计划步骤、补选前置步骤，执行中可回复问题或取消。
- **文件审批** — 检查原文件与提案的差异，确认后写入，在任务中查看历史成果。
- **三种工作模式** — 助手跟踪进度，工作台审阅文件和测试结果，创作室对比渲染版本。输入框外可按 Ctrl/Cmd + 1、2、3 切换。
- **工程评测** — 在独立工作区运行合成任务，比较首次提交、有限重试和隐藏测试结果，核算每完成一项任务消耗的 Token。

## How It Fits Together

```text
Electron Desktop · React                  Engineering Eval · Linux
          │                                         │
          └─────────────── TypeScript Host ─────────┘
                                 │
                          Task → Step → Run
                                 │
                     Pi Agent Core → Model / Tools
                                 │
                          File proposal
                                 │
                  Optional checks → Retry on failure
                                 │
                         Pending approval
                                 │
                      Approve → Write → Artifact

                SQLite · Events · Snapshots · Reports
```

桌面端管理自己的 Host 子进程，通过本机回环地址连接。工程评测由可信调用方提供验收规则，通过公开测试的提案停在待审批状态，评测端另行运行隐藏测试。普通桌面任务不会自动执行生成的 Python 代码。

## Core Concepts

| 概念 | 在 Amp 中的含义 |
|---|---|
| Workspace | 用户选择并授权的项目目录 |
| Task / Step | 用户目标和计划中的具体步骤 |
| Run | 一次执行，可包含多次模型请求和工具调用 |
| Action | 等待审批或已执行的文件操作 |
| Artifact | 可追溯到具体版本的成果 |
| Eval sample | 某道题的一次独立任务，重试仍计入同一个样本 |

## Quick Start

### Requirements

- 开发环境需要 Node.js 22.19 或更高的 22.x 版本及 npm。打包应用自带 Electron 运行时。
- 启动 Desktop 和 Host 无需 Python。可选 Python 服务使用 uv 与 Python 3.12。
- 工程评测需要 Linux、Python 3.10+、bubblewrap 和 prlimit。详见[评测手册](evals/engineering/README.md)。

### 1. Clone and install

```sh
git clone https://github.com/XiaoHeng999/Amp.git
cd Amp
npm --prefix host ci
npm --prefix desktop ci
```

### 2. Start the desktop

```sh
npm --prefix desktop run electron:dev
```

看到「Host 已连接」后选择工作区，输入目标。「创建任务」只保存，「创建并开始」会尝试启动任务。桌面端将 `amp.sqlite` 放在 Electron 的 `userData` 目录。需要真实 DeepSeek 时，在启动前设置 `AMP_DESKTOP_LIVE=deepseek` 和 `DEEPSEEK_API_KEY`。请勿把密钥写入仓库。

### First Task

1. 在「目标」中粘贴下方测试指令，点击「创建任务」，再点「开始任务」。
2. 在「等待处理」中检查文件名和差异。此时工作区内还没有 `result.txt`。
3. 点击「批准并写入」，检查新文件的内容是否为 `approved`。刷新后可在任务成果中查看版本 1。若选择「拒绝提案」，提案不会写入。

```text
fixture:write:result.txt:YXBwcm92ZWQ=
```

这是仓库自带的确定性测试指令，末段是 `approved` 的 Base64 编码。在未启用模型时，也可以创建普通任务，例如「整理实验记录」，按提示提交以 `交付内容：` 开头的回复。

<details>
<summary>早期版本的回复和审批界面（保留用于对照）</summary>

| 普通任务 · 等待回复 | 文件任务 · 等待审批 |
| --- | --- |
| [![当前桌面端创建任务后，在等待处理区域填写回复](docs/screenshots/main.png)](docs/screenshots/main.png) | [![当前桌面端显示 result.txt 的新增内容及批准和拒绝按钮](docs/screenshots/approve.png)](docs/screenshots/approve.png) |

</details>

### 3. Run the Host separately

```sh
cd host
npm run build
npm start -- --data-dir ./local-data --port 0
```

首行 JSON 含 PID、Pi 版本、数据目录和 URL。访问 `<url>/health` 检查状态，按 Ctrl+C 退出。上述独立启动命令未配置模型。后续命令均从仓库根目录运行。

## Evaluation

### 编程与工程任务

| 题集 | 首次完成 | 最终完成 | 总 Token |
| --- | ---: | ---: | ---: |
| HumanEval 抽样 | 19/20 | 20/20 | 30,106 |
| MBPP Sanitized 抽样 | 18/20 | 18/20 | 26,696 |
| 自建工程回归，两组共 36 次 | 23/36 | 30/36 | 89,444 |
| SWE-bench Verified 片段辅助修复 | 3/4 | 3/4 | 9,473 |

2026-12-18 使用 DeepSeek Flash。公开编程题最多提交两次，自建工程题最多三次。仓库修复手工预选了四个问题和源码片段，使用本地测试环境，不计为官方 SWE-bench 成绩。总 Token 包含失败和重试。详见[复评报告](docs/test/2026-12-18-agent-07.md)和[公开题首轮抽样](docs/test/2026-12-18-agent-06.md)。

### 提交上限对照实验

工程题集涵盖区间合并、训练断点、干扰指令、GPU 任务分配、旧队列规则和计数器兼容。每个提交上限各跑 6 题，每题独立重复 3 次。成功要求读取指定输入、保留原文件、生成待审批提案并通过公开与隐藏测试。

| 提交上限（含首稿） | 完成 | 3 次全过的场景 | 总 Token | 每完成一项的 Token |
|---|---:|---:|---:|---:|
| 1 次 | 11/18（61.11%） | 3/6 | 31,532 | 2,867 |
| 2 次 | 14/18（77.78%） | 4/6 | 40,098 | 2,864 |
| 3 次 | 15/18（83.33%） | 5/6 | 50,022 | 3,335 |

2026-12-18，DeepSeek Flash，扩展题集 630 组输入输出。总量含非缓存输入、缓存读写和输出。每完成一项的消耗包含失败任务的开销。三组独立采样，不能据此推算所有项目的成功率或账单金额。

[实验与结论](docs/test/2026-12-18-agent-05.md) · [1 次与 2 次对照](docs/test/evidence/2026-12-18-05/two-vs-base/comparison.md) · [1 次与 3 次对照](docs/test/evidence/2026-12-18-05/comparison.md) · [复现与指标口径](evals/engineering/README.md)

## Extensions

### Optional Python service

```sh
cd backend
uv sync --locked --dev
uv run python -m app
```

独立健康接口位于 `http://127.0.0.1:8000/health`。桌面端不管理该服务的生命周期。

### Windows remote development

以下命令假设 Linux 仓库位于 SSH 用户的 `~/project/Amp`。在已登录桌面的 Windows x64 上准备 Python 3.10+ 和 OpenSSH 客户端。install 优先使用本机 Node 22.19+（22.x）和 npm。找不到时会从 nodejs.org 下载 Node 22.24.0，校验 SHA-256 后解压到 `D:\AMP\.tools`，仅修改连接进程的 PATH。

```powershell
$server = Read-Host "请输入 Linux SSH 别名或用户名@主机地址"
scp "${server}:project/Amp/scripts/amp-link.py" "$env:TEMP\amp-link.py"
if ($LASTEXITCODE -eq 0) { py -3 "$env:TEMP\amp-link.py" connect $server }
```

保持窗口打开。连接期间，Linux 上的该账户可以同步代码并以当前 Windows 用户身份运行项目的 npm 脚本，只连接可信主机。Windows 工作副本位于 `D:\AMP`，首次连接会自动创建目录，若目录已有其他文件则停止。请在 Linux 端编辑，已同步的文件会随源码更新或删除。

首次同步后，可在同一 PowerShell 窗口执行 `py -3 D:\AMP\scripts\amp-link.py connect $server` 重新连接。更新连接脚本后，需要重启连接才能生效。

在 Linux 仓库根目录执行以下命令。

```sh
python3 scripts/amp-link.py status
python3 scripts/amp-link.py install  # 首次或锁文件变化时安装依赖
python3 scripts/amp-link.py dev      # 后台启动，使用 log 检查是否就绪
python3 scripts/amp-link.py log
python3 scripts/amp-link.py sync     # 修改后同步，渲染层支持热更新
python3 scripts/amp-link.py stop
python3 scripts/amp-link.py test     # Host 和 Desktop 检查与测试
python3 scripts/amp-link.py smoke    # Windows 解包构建和离线桌面回归
```

install、dev、test、smoke 都先同步源码。每次传输源码快照，仅写入变化的文件，跳过 .env 和依赖目录。修改 Host 或 Electron 主进程后执行 stop 再执行 dev。命令串行执行，日志保存在 Windows 的 `D:\AMP\npm.log`，截图和报告在工作副本的 `evals\reports` 中。结束时先 stop，再在 Windows 按 Ctrl+C 断开。

### Windows native input

“创建任务”只保存，“创建并开始”会尝试启动新任务，可能产生模型费用。计划中选择靠后的步骤后，可点击“补选前置步骤”，检查已选范围后再确认创建。执行栏在同一会话面板内按任务保留未提交的下一步指导。关闭面板或重启前请自行保存重要草稿。

在已构建 Host 的 Windows 项目目录，可以运行 `node host/scripts/window-input.mjs`。使用本项目便携版 Node 时，PowerShell 命令如下。

```powershell
Set-Location D:\AMP
& .\.tools\node-v22.24.0-win-x64\node.exe .\host\scripts\window-input.mjs
```

填写唯一可见窗口的完整标题和普通文本，确认后在五秒内点选目标窗口的标准 Edit 或 WinForms 文本框。现有选区可能被替换。程序只尝试插入一次，不按回车，不读取剪贴板，不保存截图。请勿输入凭据。终端中的成功提示表示已发送请求，实际文本请在目标应用中核对。特殊控件、浏览器页面和任意鼠标操作不在此入口支持范围内。

原生窗口测试需要已登录的 Windows 桌面。它会短暂切换两个临时窗口的焦点，可在仓库根运行以下命令。

```powershell
npm --prefix host run build
$env:AMP_TEST_WINDOWS_CUA = '1'
node --test host/dist/test/windows-cua.test.js
Remove-Item Env:AMP_TEST_WINDOWS_CUA
```

多文件模型验收需要已打包的本机应用和 DEEPSEEK_API_KEY，运行 `npm --prefix desktop run smoke:project:live` 会产生真实调用费用。测试使用临时合成数据，结束后清理。

## Automation

| GitHub Actions | 触发条件 | 检查与产物 |
| --- | --- | --- |
| [CI](https://github.com/XiaoHeng999/Amp/actions/workflows/ci.yml) | 每次推送或手动 | Linux 上的 Host 和 Desktop 类型、Lint、测试、构建及语法检查 |
| [Windows Desktop](https://github.com/XiaoHeng999/Amp/actions/workflows/windows-desktop.yml) | 手动，或 `main` 的桌面端、Host、协议、脚本、基础 TS 配置、Windows 或发布工作流发生变化 | 构建 ZIP，从中文目录启动应用并验收，报告保存在 `windows-desktop-reports` |
| [Agent Eval](https://github.com/XiaoHeng999/Amp/actions/workflows/agent-eval.yml) | 每周一北京时间 09:17 或手动 | 运行工程评测自检，重新判定归档答案，生成 `offline-agent-eval` 对照报告 |
| [Release](https://github.com/XiaoHeng999/Amp/actions/workflows/release.yml) | 手动试打包，或推送正式版本标签 | 生成 Windows x64 安装程序、便携 ZIP 和 `SHA256SUMS`。只有正式标签才发布到 [Releases](https://github.com/XiaoHeng999/Amp/releases) |

**离线评测**使用 [2026-12-18 归档](docs/test/2026-12-18-agent-05.md)，重新运行公开与隐藏测试，比较首稿与最多三次提交的完成率。报告中的 Token 来自归档请求，本次运行不调用模型、不需要密钥，不能据此推断当前模型的新成绩。

**发布前试跑**可在 Release 页面选择 **Run workflow**，选择 `main`。验收通过后从运行页下载 `windows-distribution`。包未签名，请核对来源及 SHA-256。此操作不会创建标签或发布版本。

**正式发布**需要维护者在确认 CI 通过的提交上推送 `v主版本.次版本.修订号` 格式的标签，例如 `v1.2.3`。工作流在隔离构建目录中将桌面版本设为标签版本，完成 Windows 验收并复核校验和后创建 GitHub Release。仓库源码中的版本号保持原样。

## Development Checks

```sh
npm --prefix host run check
npm --prefix desktop run check
npm --prefix desktop test
npm --prefix desktop run build
npm --prefix desktop run syntax
```

| Ubuntu 离线入口 | 覆盖范围 |
|---|---|
| `python3 evals/run.py quick` | 基础构建、静态检查和指定回归用例 |
| `python3 evals/run.py engineering` | 参考答案、比较器、隔离执行器及 Host 相关回归 |
| `python3 evals/run.py all` | 另含桌面交互、工程评测自检、中断和并发测试，需准备对应环境 |

以上三个评测入口不会发起真实模型请求。真实模型测试须显式启动，详见[运行手册](docs/test/07-running.md)和[工程评测](evals/engineering/README.md)。

## Development Status

- Windows 上运行 `npm --prefix desktop run dist:win` 生成 `desktop/release/Amp-0.1.0-win.zip`，解压运行 `Amp.exe`。当前产物未签名。
- 既有 Windows 用户升级后可能需要重新选择工作区。参见 [Windows 工作区验收](docs/steps/14-windows.md)和[桌面实测](docs/test/2026-12-18-agent-03.md)。
- [设计说明](docs/12-ui-design.md) · [实施手册](docs/steps/README.md) · [工程规范](docs/engineering-standards.md) · [测试计划](docs/test/README.md)

## Repository Layout

```text
desktop/       Electron 主进程、React 工作台和桌面测试
host/          TypeScript 任务执行、工具、审批和存储
backend/       可选 Python 服务
contracts/     跨模块协议
evals/         离线检查、真实模型评测和实验脚本
scripts/       开发与 Windows 连接脚本
docs/          设计、实施记录、测试报告和证据
```

## Current Boundaries

- 自动验收与有限重试目前由工程评测调用。它只验证候选提案，未覆盖用户批准后的完整业务交付。
- 工程题以单文件纯函数为主。旧版优先队列在提交上限对照实验中均未通过，后续复评仅 1/6 通过，存在规则歧义时需要进一步确认。
- 原生窗口输入依赖已登录的 Windows 桌面。Linux 上的纯函数评测不能替代 Windows 实机操作验收。
