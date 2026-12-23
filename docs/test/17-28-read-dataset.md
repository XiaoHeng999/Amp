# 17.28 · PCB 与 Blender 只读任务包

`amp.read.v2` 为现有两套只读评测提供统一交换格式，保留旧版 `amp.bench.v1`。仅处理可信本地生成的输入。使用 Node 22.19+ 的 22.x、Host 依赖和 Blender 4.5.3。Blender 的生成器、Host 注册和评测脚本依赖当前工作区的 17.21A 实现，单独检出本次提交可能缺少这些文件。

## 复现

在仓库根目录执行。将 AMP_BLENDER_BIN 设为可信 Blender 可执行文件的绝对路径。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
source backend/.venv/bin/activate
(cd host && npm run build)
mkdir -p evals/reports
run=$(mktemp -d evals/reports/read.XXXXXXXX)
echo "$run"
python scripts/pcb/generate.py "$run/pcb" --seed 42 --count 12
python -m research.synthesis.inspection_suite --seed 42 --count 6 \
  --blender "$AMP_BLENDER_BIN" --output "$run/blender"
node evals/read-dataset.mjs "$run/pcb" "$run/blender" "$run/data"
node evals/pcb-suite.mjs "$run/pcb" "$run/pcb-report"
node evals/blender-suite.mjs "$run/blender" "$run/blender-report"
node evals/read-replay.mjs "$run/data" "$run/pcb-report" "$run/blender-report" "$run/replay"
node evals/read-score.mjs "$run/data" "$run/replay/submissions.jsonl" "$run/rescore.json"
node --test evals/read-dataset.test.mjs
```

已有输入可直接从打包开始。原始 runner 遇到失败会返回非零。若已写出 results.jsonl，可单独执行回放排查。所有输出都应选择新路径。

## 交换与评分

- 评测端保存 manifest.json、private/answers.jsonl 和报告。每题从 public/tasks.jsonl 取指令和工具范围，只复制 public/工程编号/src 到独立工作区的 src。执行端负责只读权限与工具限制。
- 工程摘要取按文件名排序的相对路径到文件 SHA-256 的映射，对其 JSON.stringify 结果计算 SHA-256。相同文件集合拒绝重复打包。几何相似、序列化不同的工程仍可能重复。划分数据集时同一工程的八道题应留在同一分组。
- 每条提交包含 task_id、task_digest、status。task_digest 取原始公开任务行去掉换行后的 UTF-8 字节 SHA-256，保持原字段顺序。回答时 status 为 answered，并提供 JSON 类型的 answer。失败可填 unavailable、tool_error、host_error 等，详见 read-score.mjs。漏题计 missing，保留在分母中。重复、未知或过期提交终止评分。
- 离线评分只检查答案及数据绑定。Blender spatial 每轴绝对误差至多 0.00001，其余严格比较。回放另查固定工具顺序、文件路径、主文件摘要与 PCB 修订一致性。旧报告没有完整任务摘要，回放按工程编号和题族匹配后补入摘要，必须使用同一批输入与报告。摘要不能鉴别恶意伪造的报告。
- replay/summary.json 按领域和题族汇总。mutations.jsonl 对每个答对的样本修改一个值，检查评分器能否拒绝。每题只测一种错误，无从推断任意错误的检出率。

本机使用现有 12 个 PCB 工程与 6 个 Blender 工程重新执行固定工具策略，96 + 48 题全部通过，144 个错误答案全部拒绝。这批输入共 18 个工程，限于只读操作。没有运行模型、修改工程或评测自主规划能力。
