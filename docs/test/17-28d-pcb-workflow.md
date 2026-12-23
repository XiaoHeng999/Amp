# 17.28D.1–2 · PCB 多步骤工作流

使用 [17.26 的本机 KiCad 环境](17-25-26-pcb-native.md) 和 Node 22.19+ 的 22.x。在仓库根目录运行，按需替换两个可执行文件的绝对路径。仅使用本地生成的教学工程。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_KICAD_CLI="$PWD/.tools/kicad9/kicad-cli"
export AMP_PCB_PYTHON="$PWD/.tools/kicad9/python-pcb"
(cd host && npm run build)
node --test evals/{workflow,pcb-workflow}.test.mjs
mkdir -p evals/reports
batch=$(mktemp -d evals/reports/workflow.XXXXXXXX)
echo "$batch"
node evals/pcb-workflow.mjs "$batch/run" 42 3
node evals/pcb-workflow-audit.mjs "$batch/run" "$batch/audit.json"
```

执行器只接受新输出目录、起始种子和种子数量。审批结果由本地脚本模拟。移动使用原 Host 的指纹校验、临时副本、原生保存重开和前后 DRC。无模型调用、训练或桌面写回。

## 轨迹语义

- amp.workflow.v1 的 task.json 记录源摘要、指令、动作参数及有序步骤图。needs 表示必须先完成的依赖，条件分支由执行策略处理。步骤定义按拓扑顺序给出。
- amp.trace.v1 的 trace.json 绑定任务 JSON 摘要，每步记录动作、参数、观察或错误及耗时。计数单位是工作流步骤，包含审批、校验和汇报。移动执行器内部的两次 DRC 共同属于一次受控编辑，delta 步骤另行复核差异。
- private/expected.json 根据生成参数独立推导。校验器要求与参考分支的顺序、参数和观察精确匹配。等价的其他执行策略尚未纳入。报告 rules 为 null 表示未执行 DRC 差异比较，空列表表示已比较且没有新增问题。
- run.json 决定复核分母。每题从种子目录和输入副本重建绑定关系，核对原始 DRC、归一化结果、增量与发布状态。对已发布的版本重新读取工程并检查位置、封装、网络和摘要。拒绝的编辑不会保留候选板，离线只能核对留存的检查证据。审计依赖可信的本地运行目录，不能防止成套伪造。

| 编号后缀 | 预期分支 | 步骤数 |
| --- | --- | --- |
| 1、2 | 水平、二维移动，发布新版本 | 9 |
| 3、4 | 网络不匹配、目标锁定，停止规划 | 5 |
| 5 | 规划发现越界 | 6 |
| 6 | 模拟拒绝审批，禁止调用编辑器 | 7 |
| 7、8 | 间距不足、布线断连，保留证据并拒绝发布 | 9 |

## 本机结果

KiCad 9.0.9，种子 42–44。6 次交付和 18 次拒绝均符合预期。每条轨迹分别注入任务错绑、漏步、乱序、错误工具、错误网络参数和颠倒发布结论，144 次全部按预期归因。样本复用八种分支模板。结果反映固定策略与验证器的回归表现，无法衡量 Agent 自主规划能力。

可对照 42-1/artifacts/pcb-v1、42-6/trace.json 与 42-8/delta.json 查看成功交付、审批拒绝和真实断连三类结果。
