# 17.28C · 成对只读任务与新种子确认

同一工程种子生成两个版本，公开问题完全相同。PCB 只切换 U98 与 U99，另随种子增加 1 至 4 个探针与对应网络。Blender 两边都增加一个空对象，名称分别为 Marker_A 与 Marker_B，固定查询 Marker_A。两边的对象数相同。项目 ID 使用不直接暴露标签的数字。因两侧共享生成种子，拆分时强制同组。

## 复现

从仓库根目录运行，使用 [17.28](17-28-read-dataset.md) 的环境、[17.28B](17-28b-read-quality.md) 的原始划分及同批次 Blender 基础工程。把下方输入路径替换为本机生成目录。需要工作区已有的 Blender Host 工具、blender-suite.mjs 和 research.synthesis.inspection_suite。运行器仅用于可信本地生成输入。报告留在评测端。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_BLENDER_BIN="$HOME/.cache/blender-video/blender-4.5.3-linux-x64/blender"
source backend/.venv/bin/activate
(cd host && npm run build)
run=$(mktemp -d evals/reports/paired.XXXXXXXX)
echo "$run"
python scripts/pcb/generate.py "$run/pcb" --seed 42 --count 12 --paired
node evals/blender-pairs.mjs evals/reports/1721a-v1 "$run/blender"
evaluate_read_pairs() {
  local dir="$1"
  node evals/read-dataset.mjs "$dir/pcb" "$dir/blender" "$dir/data"
  node evals/read-quality.mjs "$dir/data" "$dir/quality.json"
  node evals/pcb-suite.mjs "$dir/pcb" "$dir/pcb-run"
  node evals/blender-suite.mjs "$dir/blender" "$dir/blender-run"
  node evals/read-replay.mjs "$dir/data" "$dir/pcb-run" "$dir/blender-run" "$dir/replay"
}
evaluate_read_pairs "$run"
node evals/read-pair-gate.mjs "$run/data" "$run/gate.json"
node evals/read-pair-compare.mjs evals/reports/1728-split "$run/data" "$run/matched"

python scripts/pcb/generate.py "$run/new-pcb" --seed 9001 --count 6 --paired
python -m research.synthesis.inspection_suite --seed 9001 --count 4 \
  --blender "$AMP_BLENDER_BIN" --output "$run/base"
node evals/blender-pairs.mjs "$run/base" "$run/new-blender"
node evals/read-confirm.mjs "$run/new-pcb" "$run/new-blender" "$run/confirm"
evaluate_read_pairs "$run/confirm"
node evals/read-pair-gate.mjs "$run/confirm/data" "$run/confirm/gate.json" "$run/data"
node evals/read-audit.mjs "$run/data" "$run/confirm/data" "$run/confirm/audit.json"
```

## 判定与结果

门禁要求每个来源恰有两个不同主文件，八题的指令与工具范围一致，存在性答案相反，其他七题答案相同。重复主文件、整套答案重复和非 coverage 题族的恒定答案都会导致失败。单一模板与恒定的 pcb.coverage 产生警告。只读工具没有运行官方 DRC/ERC，保留真实 not_run 状态。传入参考包时还会拒绝来源、工程指纹或同题族规范化文本重叠。门禁无法识别全部语义近似或未被八题覆盖的工程差异。

| 样本 | 固定工具回放 | 错答拒绝 | 众数猜测 |
| --- | --- | --- | --- |
| 原始 18 个工程 | 144/144 | 144/144 | 15/40 |
| 相同来源 18 对 | 288/288 | 288/288 | 19/80 |
| 新来源 10 对 | 160/160 | 160/160 | 54/160 |

前两行仅在原定测试种子上测猜测率，开发集与测试集的来源分配保持一致。恒定题族从四个减至一个。第三行使用整个 288 题包的众数预测新批次，训练和测试模型均未参与。三个结果的分母与来源不同，不能将第三行与第二行直接作为同一测试集的前后变化。

新批次与成对参考包无检测到的工程、原文和规范化模板重叠。新批次内部仍有 12 个题族仅一种规范化模板，另有一项 coverage 警告。相同生成器和固定工具策略仍会限制泛化结论。运行器使用预先确定的查询参数，无法检验模型是否理解新问法。
