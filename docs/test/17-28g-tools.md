# 17.28G · 指令、工具披露与 Search 交互评测

使用 [17.28F](17-28f-recovery-dataset.md) 生成的扩展模式分组目录，Node 22.19+ 的 22.x 和已构建的 Host。以下命令从仓库根目录运行。若从头生成，请将 split 改为实际分组目录。报告和单题输出路径必须尚未存在。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
(cd host && npm run build)
split=evals/reports/1728f-split
batch=$(mktemp -d evals/reports/tools.XXXXXXXX)
echo "$batch"
node evals/recovery-trial.mjs "$split/confirm" search-12007 "$batch/task" confirm
node evals/agent-benchmark.mjs "$split" "$batch/disclosure.json"
node evals/search-baselines.mjs "$split" "$batch/policies.json" 10
node --test evals/agent-{prompts,tools,disclosure,benchmark}.test.mjs evals/search-session.test.mjs
```

## 指令与历史回放

单题导出默认保留原始指令。显式传入 test 或 confirm 时，按领域改写问法并保留任务参数。原任务和旧轨迹摘要不变。回放程序对三个集合分别渲染并检查规范化文本重叠，成功时生成含有内部 ID 的评测端报告。每个集合只有四种模板，每个领域一种。此检查没有评估语义近似。

工具名以领域为作用域，使用 Host 的 Ajv 校验必填字段、类型、取值范围及未知字段。full 提供完整工具定义。progressive 首先返回工具名和描述，首次使用前需 describe 获取参数约束。每个领域可额外展示两个无法执行的干扰工具。披露不会扩大可调用范围。

本机在同一批 216 条历史轨迹上比较四种配置。每组有 1,080 次参数合规的调用和 36 个预设参数错误。超时等故障也可能具有合规参数。两个混合组各有 432 次独立的干扰调用检查，全部被拒绝。

| 工具配置 | 初始目录字节 | 目录及 Schema 交互累计字节 |
| --- | ---: | ---: |
| 全量 | 347544 | 347544 |
| 渐进 | 116100 | 330246 |
| 全量及干扰 | 438858 | 438858 |
| 渐进及干扰 | 147150 | 361296 |

字节数为紧凑 JSON 的 UTF-8 长度之和。累计值按每条轨迹缓存已查 Schema，包含首次 describe 请求与回复，排除普通调用内容、独立拒绝探针、传输封装。回放已知下一步工具名，无法预测真实模型的探索成本或 token 消耗。

## 可交互 Search

```bash
node evals/search-session.mjs "$split" confirm search-12007 progressive
```

首行 stdout 返回指令、目录和回合上限。之后每行 stdin 输入一条 JSON，stdout 返回一条观察。以下是该样例的前两步。

```jsonl
{"op":"describe","name":"find_latest"}
{"op":"call","name":"find_latest","args":{"subject":"P-00429482","field":"module"}}
```

用返回值继续查询 series 和 delay_ms。查询 submit_answer 的 Schema 后提交 state、delayMs 和 citations。最高有效版本冲突或缺证时数值应为 null。第一次结构合法的提交结束交互。查询、披露及错误请求都占用 12 回合预算。只有覆盖三次必要检索且最终结论、引用均正确才通过，允许换序和冗余检索。评测端读取 stderr 终局分数，策略端只读取 stdout。该接口适用于可信本机评测，文件系统隔离需由调用方另行提供。

固定策略从指令取产品号，沿返回的编号查找证据。随机策略每轮均匀选择工具，参数仍由固定逻辑填写。九道基础题每配置运行一次固定策略、十次可复现随机策略。固定策略四组均通过 9/9，随机策略在全量、渐进、全量加干扰、渐进加干扰下分别通过 9/90、9/90、5/90、3/90。样本小且共享基础题。仅 Search 开放交互，其余领域使用历史动作回放。尚未接入真实模型。
