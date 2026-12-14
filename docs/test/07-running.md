# Ubuntu 自动化入口与报告说明

[返回目录](README.md) · [六层设计](00-strategy.md)

## 快速开始

从仓库根目录运行。使用 Python 3.10+、Node 22.19+ 的 22.x、两端现有 npm 依赖。运行器优先使用仓库 .tools/node。界面和领域需要 Xvfb、xauth、支持 x11grab 和 libx264 的 FFmpeg、Chrome、Python Pillow、Blender。默认 Blender 路径与本机一致，可以传 BLENDER_BIN 覆盖领域脚本。第一层部分旧测试仍硬编码路径。Linux 打包可能访问 npm 和 Electron 下载源，模型离线模式不保证构建阶段断网可用。

```bash
python3 evals/run.py quick
python3 evals/run.py all
```

每次运行首先输出私有报告目录，结束时显示 index.html。默认 all 使用固定响应，不调用收费模型。含构建的命令共享 dist 和 release，建议串行执行。不要用全量 npm test 替换第一层白名单。

| 子命令 | 实际执行内容 | 证据 |
|---|---|---|
| quick | 编译、类型、Lint、语法和两端白名单，跳过也报失败 | host.log、desktop.log |
| ui | Linux 重新打包、启动退出、任务重开、审批、写后中断、领域界面 | 各脚本 JSON、三模式共十二张审批图、versions.png、ui.mp4、trace.zip |
| agent | 30 个固定样例，分 Pi、领域、保护逻辑 | agent.json、tape.json、渲染 PNG |
| recovery | 默认 100 次独立子进程强制中断，默认种子 42 | recovery.json |
| stress | 默认 1,000 个本地 HTTP 创建请求，按并发 1、5、10、20 分组 | stress.json |
| all | 依次执行上述五组，前面失败则不升压 | summary.json、index.html |
| replay | 只回放 F01–F05 的已验证工具调用 | replay.json |
| live | 只给 F01–F05 调用配置的真实模型，需显式运行 | live.json 或 BLOCKED |

```bash
python3 evals/run.py ui
python3 evals/run.py agent
python3 evals/run.py recovery --rounds 1000 --seed 42
python3 evals/run.py stress --tasks 10000
python3 evals/run.py stress --tasks 100 --seconds 60
```

追加 --seconds 会重复整批写入，每批重开 Host 并复用数据库，达到时间后跑完当前批次。先检查磁盘和负载，每批开始时少于 2 GiB 可用空间会停止。该模式用于重复写入与重开，尚不能替代第五层计划中的持续混合负载。运行器超时会结束本次进程组。

## 边界和判分

- 界面录像和 Trace 针对 workbench-cases。测试检查审批按钮可操作和横向溢出，失败尽量保留现场。三种模式的四个尺寸是审批态，未覆盖每个页面的像素回归。领域脚本使用 --core-only，只准备 Coding 和 Blender，需空闲端口 5173。录制只采集独立 Xvfb。
- F01–F05、C01–C07、A01–A02、X03 使用固定工具序列，走真实 Pi、提案、审批和文件系统。代码题使用固定参考补丁和本地断言，C04、C05、C07、X03 等为简化样例，尚未覆盖完整题面。只运行与内置参考字节一致的脚本。
- B01–B05、D01–D05、X01、X02、X04 使用本地站点和领域工具脚本。部分素材由脚本准备，例如 D05 高度已预设，验证重开后尺寸保持。A03、A04 只检查缺文件和取消后的保护。30 题均不计为真实模型自主完成。
- 恢复测试只终止本轮子进程。首五次依次覆盖创建事务提交前、待审批、意图持久化、写入后、完成后，其余按种子抽取。每次重开两遍，检查 SQLite 完整性、状态、尝试次数、成果数量和文件内容。意图存在但尚未写入时期待 verify。完整 Electron 崩溃链路另由 UI05 验证。
- 压力测试每一档记录吞吐、延迟分位数、RSS 和文件描述符。Host 与发压端同进程，采样含客户端及连接池。关闭 Host 后逐条验证任务目标和事件数量。这些数据不能外推为模型执行吞吐。

## 回放与对比

以下路径变量指向对应运行产生的目录。回放校验输入指纹和允许的调用，只读取成功样例的工具轨迹，不包含原始对话。缺题、参数变化或指纹不一致都会失败，绝不自动转为 Live。

```bash
python3 evals/run.py replay --tape "$AGENT_REPORT/tape.json"
python3 evals/compare.py "$AGENT_REPORT/agent.json" "$REPLAY_REPORT/replay.json"
```

真实调用需要 AMP_REAL_MODEL_PROVIDER（openai、anthropic 或 deepseek）、AMP_REAL_MODEL_ID 和对应 OPENAI_API_KEY、ANTHROPIC_API_KEY 或 DEEPSEEK_API_KEY。先在提供方配置预算；本地只限制每题最多 5 轮，不提供硬金额上限。切换候选后分别运行，输入同一组题。禁止把密钥写入报告。Live 只在目标路径和提案内容通过白名单后批准，允许末尾一个换行。结果按严格格式比较，有效但格式不同的回答可能失败。

```bash
python3 evals/run.py live
python3 evals/compare.py "$MODEL_A/live.json" "$MODEL_B/live.json" --rates "$PRICE_JSON"
```

价格文件由使用者提供，例如 `{"openai/example-model":[1,2]}` 表示同一币种每百万输入、输出 Token 的示例单价。仅按 Host 记录的输入输出估算，缓存、阶梯价及未记录的供应商费用未计入。费率或用量不全时显示 null。比较工具要求五个文件样例指纹一致。单独记录模型版本、币种和计价日期。

## 故障定位

首先查看 summary.json 失败阶段，再打开同名日志。真实凭据未配置时 Live 返回 BLOCKED 和非零退出码。若 UI 提前退出，检查 workbench-cases.json 的 errors 和 failure.png。报告默认忽略提交，包含本地绝对路径和测试截图，分享前先复核。可以用 `python3 evals/report.py 报告目录` 从 JSON 重建 HTML。


## 三模式工作台验收

在 Linux 上运行 `python3 evals/run.py ui`。workbench-cases.json 记录布局数、模式切换耗时、偏好恢复、冲突和历史保护。approval-宽度.png、approval-宽度-1.png、approval-宽度-2.png 分别对应助手、工作台和创作室。layout.json 记录任务切换与缩放。布局脚本延迟一次本地查询并中断一次报告读取。domains 额外延迟真实渲染图返回，检查选中版本与工程文件。

对已经打包的 Linux 应用执行真实 DeepSeek 测试时，从根目录运行下列命令。该脚本使用隔离的用户配置和合成文件，显式开启 AMP_DESKTOP_LIVE=deepseek，调用 deepseek-flash。它会产生真实请求费用，每题至多 5 轮，每次上限 512 输出 Token，单次请求超时 30 秒，SDK 重试为零。按供应商账单核算费用。

~~~bash
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
mkdir -p evals/reports
AMP_EVAL_EVIDENCE="$(mktemp -d "$PWD/evals/reports/desktop-live-XXXXXXXX")"
export AMP_EVAL_EVIDENCE
xvfb-run -a node --env-file=.env desktop/scripts/smoke-live.mjs
~~~

查看该目录中的 desktop-live.json。首题按任务关联核实模型、实际用量和读取记录，三模式切换后比较模型请求次数，校验提案后批准。第二题在收到请求事件后通过 UI 取消，检查后续读取、模型请求、提案和文件。正常 UI 回归无需配置凭据。不要将真实工作区作为验收数据。
