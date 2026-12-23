# 17.28F · 四域恢复数据集与扩展任务

沿用 [17.28E 的故障条件](17-28e-recovery.md)。从仓库根目录运行，使用可信的本地工具、Python 3、Node 22.19+ 的 22.x 和已有 Host 依赖。替换本机程序路径后，使用新目录保存每次运行。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_BLENDER_BIN="$HOME/.cache/blender-video/blender-4.5.3-linux-x64/blender"
export AMP_KICAD_CLI="$PWD/.tools/kicad9/kicad-cli"
export AMP_PCB_PYTHON="$PWD/.tools/kicad9/python-pcb"
(cd host && npm run build)
mkdir -p evals/reports
batch=$(mktemp -d evals/reports/dataset.XXXXXXXX)
echo "$batch"
node evals/recovery-benchmark.mjs "$batch/base" 42 3 classic
node evals/recovery-dataset.mjs "$batch/base" "$batch/previous"
node evals/recovery-benchmark.mjs "$batch/live" 12000 9 extended
node evals/recovery-audit.mjs "$batch/live" "$batch/audit.json"
node evals/recovery-dataset.mjs "$batch/live" "$batch/data"
node evals/recovery-quality.mjs "$batch/data" "$batch/quality.json"
node evals/recovery-split.mjs "$batch/data" "$batch/split"
node evals/recovery-gate.mjs "$batch/previous" "$batch/data" "$batch/split" "$batch/gate.json"
node evals/recovery-trial.mjs "$batch/split/confirm" search-12007 "$batch/agent"
node --test evals/*workflow*.test.mjs evals/*recovery*.test.mjs evals/read-*.test.mjs
```

## 数据边界

每个领域和种子对应一个基础任务和六条私有轨迹。打包前重跑离线审计，失败或输入不在允许范围时停止。manifest.json 绑定 public/tasks.jsonl 与 private/trials.jsonl。任务行记录工作流和输入文件摘要，轨迹行包含故障条件、预期路径、实际尝试和产物摘要。原始运行目录需另行保留以复核候选文件。

仅向待评系统挂载 recovery-trial.mjs 创建的单题目录。整包索引有种子和步骤定义，可能泄漏分支信息。单题 request.json 只含指令、输入文件名和排序后的工具名。合成内容本身仍可能携带生成规律。此命令不提供操作系统隔离或模型执行能力。

## 扩展模式

- Code 生成 config.py、convert.py、policy.py 及公开测试。系数、偏移符号、边界运算符三类错误分别出现在不同文件。固定策略根据四个测试的失败模式选择修改点，再额外检查 27 个整数。只将与模板一致的代码写入新临时目录执行，未支持运行任意仓库。
- Search 生成九份结构化记录。沿产品、模块、系列查找延迟。有效记录中最高版本冲突时保留冲突引用并拒绝给出数值，证据不足时只引用已确定的链路。最终结果有 resolved、conflict、insufficient 三种。
- PCB 和 Blender 继续使用原生移动与共享材质场景。六种故障仍在调用前注入，控制策略固定。没有模型训练或自主决策测试。

## 分组和门禁

按工作流依赖图最长路径标注 short（1–3）、medium（4–5）和 long（6 及以上），不代表实测模型难度。每个种子跨领域绑定，按分支组合分层。每层至少三个种子，最大的留给确认集，第二大给测试集，剩余进入开发集。数据包加载时复核输入、任务、故障、轨迹和证据。版本门禁要求所有分组覆盖八个扩展分支，拒绝源任务缺失、内容变化、重复分配、跨集合种子重叠和领域样本减少。

本机 12000–12008 共 36 个任务、216 条轨迹，全部通过。各子集 12 个任务、72 条轨迹。相较旧包，单文件和两跳分支仅保留在 classic 模式。确认集 12 条指令全部复用开发集规范化模板。确认结果仅支持新参数和输入下的回归检查。版本门禁比较的是覆盖与完整性，不能据此推断模型准确率变化。
