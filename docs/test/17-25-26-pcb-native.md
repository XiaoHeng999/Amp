# 17.25–17.26A · KiCad 原生规则与移动评测

这两套评测使用生成的教学工程。脚本指定动作、模拟审批，并调用真实 KiCad 验证结果。通过率衡量生成器、执行器和判定逻辑的回归表现，不能推断模型自主完成率。

## 从仓库根目录复现

准备好 Host 的 npm 依赖、Node、Python 3、KiCad 9 的 CLI 和能导入同版本 pcbnew 的 Python。以下路径对应本机的独立安装，其他机器请改用相应可执行文件的绝对路径。工具和报告均不随 Git 分发。只运行可信的本地生成工程，临时副本不能提供操作系统级隔离。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_KICAD_CLI="$PWD/.tools/kicad9/kicad-cli"
export AMP_PCB_PYTHON="$PWD/.tools/kicad9/python-pcb"
"$AMP_KICAD_CLI" version
"$AMP_PCB_PYTHON" -c 'import pcbnew; print(pcbnew.GetBuildVersion())'
(cd host && npm run build)
mkdir -p evals/reports
run=$(mktemp -d evals/reports/native.XXXXXXXX)
echo "$run"
python3 scripts/pcb/rule_cases.py "$run/input" --seed 42
node evals/pcb-rules.mjs "$run/input" "$run/rules"
node evals/pcb-moves.mjs "$run/moves" 42 3
```

每次用新目录保留历史证据。两套评测都写入各自的 `summary.json`。以下结果来自 KiCad 9.0.9。

## 规则对照

种子 42 生成 8 个工程，每个分别检查 DRC 和 ERC。16 个预期均满足，其中 15 次完成原生检查，缺少原理图的 1 次 ERC 记为 `not_applicable`。多数原理图是空白对照，不能据此判断实际电路的电气正确性。

| 对照 → 变体 | 预期新增 |
| --- | --- |
| blank → open | invalid_outline |
| base → clearance | clearance |
| routed → disconnected | unconnected_items |
| blank → dangling | wire_dangling 和两条 unconnected_wire_endpoint |

排查时先看 `rules/*-diff.json`，再按对象 ID 对照归一化报告与 `*.raw.json`。保留重复项有助于识别同类违规数量的变化。

## 受控移动

当前仅覆盖受支持的矩形教学板、正面零旋转且只有一个居中矩形贴片焊盘的封装。排除覆铜区、孔等复杂结构。调用方负责可信工具路径和审批。指纹绑定源工程、移动参数和输出版本。执行器检查基线 DRC，在副本中移动并保存重开，核对元件、焊盘和走线，再检查新增 DRC 问题。成功才发布独立版本。

种子 42–44 各跑 11 类场景。M01、M02 共 6 次生成候选版本。M03–M11 覆盖锁定、越界、碰撞、间距不足、断连、拒绝审批、源配置变化、基线错误和目标缺失，共 27 次按预期拦截。三轮复用场景模板，统计时分别查看候选和拒绝结果。

- 查看 `moves/results.jsonl` 定位种子和场景。
- 在 `moves/42/M01/artifacts/pcb-v1/` 查看成功生成的工程。
- 在 `moves/42/M07/` 对照 `overlay.svg` 和 `delta.json`。移动使走线悬空并产生断连，保留诊断证据，不发布候选。前置条件失败的场景不会生成完整的前后 DRC 报告。
