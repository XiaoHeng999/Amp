# 17.28E · 四域故障注入与恢复基准

使用 [17.28D 的本机环境](17-28d-blender-workflow.md)、Python 3、Node 22.19+ 的 22.x 和已安装的 Host 依赖。从仓库根目录运行。所有输出目录和报告文件应为新路径。只处理本地生成的可信输入。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_BLENDER_BIN="$HOME/.cache/blender-video/blender-4.5.3-linux-x64/blender"
export AMP_KICAD_CLI="$PWD/.tools/kicad9/kicad-cli"
export AMP_PCB_PYTHON="$PWD/.tools/kicad9/python-pcb"
(cd host && npm run build)
mkdir -p evals/reports
batch=$(mktemp -d evals/reports/recovery.XXXXXXXX)
echo "$batch"
node evals/recovery-benchmark.mjs "$batch/run" 42 3
node evals/recovery-audit.mjs "$batch/run" "$batch/audit.json"
node --test evals/*workflow*.test.mjs evals/*recovery*.test.mjs evals/read-*.test.mjs
```

只测 PCB 和 Blender 时可用 engineering-recovery.mjs 替换 recovery-benchmark.mjs。Code 与 Search 的单独测试可运行 node --test evals/{code,search}-recovery.test.mjs。

## 场景和判定

每个领域每个种子先生成一个基础任务，再为六种条件分别提供独立输入副本。适配器指定一个可重试读步骤和一个禁止重试的写步骤，提供任务、参考路径、执行策略和工程检查器。保留每次尝试。仅在失败类型、次数、参数和位置与评测配置匹配后，才复用工作流评分器核对后续动作。发生真实执行异常时不会自动重试。

| 条件 | 注入及预期 |
| --- | --- |
| control | 无注入，成功交付 |
| transient | 读调用超时一次，重试一次后交付 |
| repair | 为参数添加多余字段并模拟参数报错，恢复预设参数后交付 |
| exhausted | 两次读超时，耗尽预算后停止 |
| stale | 模拟源版本失效，立即停止 |
| write_timeout | 在写操作执行前模拟超时，禁止重试或交付 |

超时、版本失效及参数错误均在调度前合成。没有故意延迟真实进程，也未测试写操作已落盘但回执丢失的情形。审批与恢复策略由脚本指定。该基准衡量执行器、恢复规则和评分器的一致性，无法推断模型自主决策能力。

## 四个适配器

- PCB 使用 J1 平移任务，在查询网络或创建候选板前注入，实际执行采用 KiCad 9 和 pcbnew。
- Blender 使用共享材质隔离任务，在资源检查或编辑前注入，候选工程经原生重开验证。
- Code 生成一个区间端点错误的 Python 文件和六个测试输入。先复现失败，再在副本中修复，交付后对更大区间复查。仅执行内置模板，使用 Python 隔离模式，未提供运行任意提交代码的系统沙箱。
- Search 本地目录每组七份结构化文档，先按型号查模块，再按模块查延迟。过滤过期记录与相似编号，核对两份有序引用。无联网检索。

## 结果与质量检查

本机种子 42–44 共 12 个基础任务，72 条轨迹。12 次对照交付、24 次恢复交付和 36 次停止均符合预期。每个领域各 18 条。重复故障条件共享工程来源，后续划分应按领域和种子整体分组。

每个案例保留 task.json、trace.json、private/oracle.json 及 evidence.json。私有参考路径、调度计划和目录名均不能暴露给待评模型。离线复核从 run.json 枚举完整分母，检查每个任务与对照绑定、失败前缀、恢复后的逻辑观察及产物摘要。原生文件按各自摘要验证，不要求两个独立生成的 BLEND 文件字节相等。删除对照会使对应组失去比较依据。审计信任本地配置和参考答案，无法防止整套记录被伪造。
