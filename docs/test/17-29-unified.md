# 17.29H.2–H.4 统一会话与四领域评测

按 [原生运行环境](17-28h-native.md) 配置 Node、Host、KiCad 和 Blender。输入为 17.28F 分组目录和 [领域样本生成器](17-29-layouts.md) 产生的两个目录。仅使用可信的本地工程。输出目录必须尚未创建。

```bash
splits=evals/reports/1728f-split
groups=evals/reports/1729f-constraints
composite=evals/reports/1729g6
node evals/agent-combined.mjs "$splits" "$groups" "$composite" evals/reports/unified-direct direct progressive
node evals/agent-combined.mjs "$splits" "$groups" "$composite" evals/reports/unified-recover recover progressive
```

原始 dev、test、confirm 保持原分组。groups 和 composite 为附加套件，不能将合计分数当作独立测试集成绩。复合场景每个种子只使用 direct 源文件，两个策略在相同输入上执行。recover 为 Code、PCB 单元件、Blender 引入可恢复的错误。Search 和 PCB 组移动沿用相同策略，组移动任务本身可能需要多次尝试。

## Blender 单会话

```bash
node evals/agent-session.mjs evals/reports/1729g6 composite composite-42 progressive
```

按行输入 JSON。渐进披露先用 {"op":"describe","name":"inspect_object"} 请求工具参数。检查资源和目标，读取定位块位置，按桌面参考轴规划。模拟审批、执行和重开验证后，返回 nextStage 为 material。此时暂存摆放结果，禁止发布，需重新检查对象和资源。规划改色后使用新版本审批，重开时同时检查桌面相对位置、接触、颜色和受保护对象。所有操作共享轮数预算、工具披露和版本序列。重置或关闭会话会释放临时场景。

## 数据和报告

- summary.json 汇总领域和分组，包含已交付文件、正确拒绝、检索作答和总轮数。执行失败保留在分母中。无法读取整套输入索引时会中止运行。
- episodes.jsonl 每行一个 amp.agent.episode.v1 对象。id、domain、split 标记来源，provenance 在原始套件未提供时为空。initial、history、score 记录策略输入、交互和评分。decision 取 delivered、answered、refused 或 failed。环境创建失败的记录保留错误信息，initial 和 score 为空。events 来自工具拒绝和补丁后测试失败，包含正常探索过程中预期的反馈。
- files 记录各题 candidate 目录中的文件名、字节数和 SHA-256。manifest.json 包含 JSONL 行数和整体摘要。导出时检查轮次、终止调用、评分一致性和交付文件存在性，不重新执行轨迹。
- index.html 为可搜索的本地轨迹报告。完整数据含评分和反馈，不能作为策略初始上下文。策略接口只接收 initial 和 step，发生在同一进程，适用于可信代码。

已有符合 runInteractive 输出结构的目录可单独执行导出。

```bash
node evals/agent-dataset.mjs evals/reports/1728h-four-direct evals/reports/legacy-episodes.jsonl
```

本地 progressive 对照实验的两组初始消息逐题一致。每组 60 题，交付 36 题、检索作答 9 题、正确拒绝 15 题。直接组 705 轮，恢复组 825 轮。这些结果仅验证脚本与环境的配合，未使用模型推理。
