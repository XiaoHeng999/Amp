# 17.28B · 只读数据的覆盖、分组与泄漏审计

使用 [17.28 的任务包](17-28-read-dataset.md)，在仓库根目录运行。要求 Node 22.19+ 的 22.x。分析端持有完整可信任务包，报告包含私有答案统计，不应放入 Agent 工作区。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
data=evals/reports/1728-data
run=$(mktemp -d evals/reports/quality.XXXXXXXX)
echo "$run"
node evals/read-quality.mjs "$data" "$run/quality.json"
node evals/read-split.mjs "$data" "$run/split" 42 0.25
node evals/read-audit.mjs "$run/split/dev" "$run/split/test" "$run/audit.json"
node --test evals/read-{dataset,quality}.test.mjs
```

## 读报告

质量分析先使用离线评分器校验清单、任务、私有答案与文件摘要。仅支持每工程八题的两种只读套件。每个题族记录原文数、模板数、答案种类与众数频次。对象键顺序不影响答案统计，数组顺序保留。空间坐标做频次统计时精确分组，评分时仍采用原容差。

按预期操作把题族粗分为直接查询 direct、指定对象查询 targeted 和结构化分析 structured。这是人工指定的复杂度标签，尚未用模型难度或完成时间校准。

划分器将工程编号、完整文件集合摘要、主文件摘要、同领域同生成器同种子、同领域全套题族答案完全一致作为五种关联条件。任一条件匹配即合并，传递关联也同组。按领域分别以种子排序，贪心逼近目标测试工程数，至少各留一组给两侧。不能拆分时退出。拆出的 dev 和 test 各自包含独立文件、答案和清单，可直接使用 read-score.mjs。split.json 记录父任务摘要与分配清单。

审计器可比较任意两个同格式任务包。五类冲突会导致非零退出并停止基线计算。原文和模板复用另行统计，按同领域同题族匹配。模板使用 NFKC、转小写、数字替换和去空白，可能合并不同位号。无法检测全部语义改写或重新序列化的近似工程。

## 本地样本结果

种子 42，目标测试占比 25%。开发集 13 个工程 104 题，测试集 5 个工程 40 题。小样本按领域取整后实际测试占比 27.8%。已有 Host 提交拆分复核分别通过 104 和 40 题。将开发集与自身比较触发 65 条冲突，即 13 个工程各命中五项。

| 指标 | 结果 |
| --- | --- |
| direct / targeted / structured | 48 / 42 / 54 |
| 跨集合工程冲突 | 0 |
| 测试题原文在开发集出现 | 38 / 40 |
| 测试题模板在开发集出现 | 40 / 40 |
| PCB 开发集众数基线 | 11 / 24 |
| Blender 开发集众数基线 | 4 / 16 |

预测器按领域与题族取开发集最高频答案，平局按规范 JSON 字符串升序选取，未见题族留空。总计 15/40。全批次的 pcb.overview、pcb.absent、pcb.coverage 和 blender.missing 各自只有一种答案，合计 42 题。建议优先生成目标存在与缺失的成对工程，改变板层、封装与网络数量。coverage 需有真实检查证据才能改变答案。

这批工程已用于开发和回放，当前划分适合检查流程与答案偏差。正式评估前应冻结生成器和评分器，另取未参与开发的工程与新模板。
