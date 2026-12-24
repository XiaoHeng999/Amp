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

## 17.29H.5 反馈分类

```bash
direct=evals/reports/1729h4-direct
retry=evals/reports/1729h4-recover
node evals/agent-attribution.mjs "$direct/episodes.jsonl" evals/reports/direct-feedback.json
node evals/agent-attribution.mjs "$retry/episodes.jsonl" evals/reports/retry-feedback.json
```

分类依据为工具返回码、补丁后测试结果与最终任务状态。每条反馈记录轮次、工具和代码。Search 即使提交调用成功，也可能因为证据不足或答案错误而未通过。Code 修复前的基线测试失败不计为错误补丁。未知错误保留为 unknown。分类只反映可观测现象，无法据此判定模型内部推理过程。

本地直接组有 42 题未出现失败反馈、3 题反馈后通过、15 题正确拒绝。恢复组对应 12、33、15 题。反馈条数与题数分别统计，同一次正确拒绝可以包含多条约束反馈。

## 17.29H.6 版本与完整性

```bash
node evals/agent-release.mjs create "$direct" evals/reports/direct-v1.json 1.0.0
node evals/agent-release.mjs verify "$direct" evals/reports/direct-v1.json
```

对每个独立运行目录创建版本记录，保留版本号、策略、模式、分组、JSONL 摘要和各类结果总数。验证时从逐题文件重建记录、计算候选文件摘要，并重新统计领域、分组和全局计数。已记录的失败可被保留，避免因移除失败而高估通过率。版本记录应独立保存。该检查不提供外部签名，也不重新运行 KiCad 或 Blender。

## 17.29H.7 重复与跨分组检查

```bash
node evals/agent-overlap.mjs "$splits" "$groups" "$composite" evals/reports/task-overlap audit "$direct" "$retry"
node evals/agent-overlap.mjs "$splits" "$groups" "$composite" evals/reports/task-filtered quarantine "$direct" "$retry"
```

需要原始三个输入目录和 H.4 的完整运行目录。每次写入新目录。先复核运行数据，再按规范化 JSON 去掉完全相同的记录。不同策略的记录分别保留。按任务 ID 聚合后检查跨分组的源文件摘要和近似目标。Code 使用工程文件内容摘要，Search 对文档标识符作有限归一化，单元件 PCB 与材质编辑使用观测结构和预期参数。附加套件按题面比较。规则可能漏掉语义改写或不可观测的结构差异。

- audit 输出报告并保留近似匹配。源摘要跨组重复、来源或题面不符仍阻止导出。
- strict 遇到跨组近似匹配或无法观测结构的任务时返回非零状态，只写报告。
- quarantine 将所有近似冲突双方的全部策略记录移出副本，再执行严格复验。遇到来源冲突、结构无法检查或结果为空时拒绝导出。原始目录不变。

本次两个运行共 120 条记录，无完全重复或源摘要跨组复用。发现 4 对 Blender 同结构同颜色任务。严格模式阻止导出。隔离副本保留 52 题共 104 条轨迹，逐题核对两种策略的初始输入一致。每组剩余 PCB 30、Code 9、Search 9、Blender 4 题。该副本改变了领域权重，不宜直接与原始 60 题总分比较。副本只含轨迹和报告，交付文件仍保存在原运行目录。

## 17.29H.8 配对与恢复成本

```bash
node evals/agent-pairs.mjs evals/reports/1729h7-quarantine/episodes.jsonl evals/reports/pairs.json
```

按任务 ID 配对 scripted-direct 和 scripted-recovery，核对领域、分组、工具披露模式、初始消息和来源。缺少策略或出现重复时中止。Code 以补丁后测试失败为反馈，PCB 单元件以 DRC 新增违规为反馈，Blender 以材质验收失败为反馈。examples 保存错误动作、反馈和后续通过验证的修正动作。它们是同一恢复轨迹里的片段，两条完整轨迹都可能成功。

extraTurns 为恢复组相对直接组多出的交互轮数，包含查询工具描述。extraCalls 仅计工具调用。recoveryTurns 从失败反馈到下一次成功验收，不包括最终交付。Search 与 PCB 组移动没有额外注错，作为对照，即使原任务本身要求多次尝试也不计为新增恢复。

## 17.29H.9–H.10 按分组补充场景并构建数据集

准备前文的三个输入目录与原生工具。命令使用新的输出路径。最后一个参数是可选的直接策略筛查运行目录，省略时先跑一次直接策略完成筛查。

```bash
node evals/agent-build.mjs evals/reports/1728f-split evals/reports/1729f-constraints evals/reports/1729g6 evals/reports/build-v1 1.1.0 evals/reports/1729h4-direct
```

1. 校验筛查运行的文件、轨迹及统计，要求目录包含每个预期任务且基线通过。核对源文件身份、分组和题面。
2. 将近似任务双方一起隔离。仅自动补充 dev、test、confirm 中的 Blender 材质任务，最多 18 个。其他领域出现冲突时中止。按原分组逐一替换，保留原任务 ID 到新任务 ID 的映射。新场景使用不同的邻件数量、父级关系和目标位置。平衡目标是恢复每个分组原有的任务数量。
3. 重新执行直接策略和恢复策略，分别输出交互记录、候选文件、评分、归因与 HTML 报告。筛查运行不计入最终数据。脚本基线出现失败时停止生成最终清单，保留已有运行目录用于排查。
4. 复验分组隔离和配对完整性，通过后写出 episodes.jsonl、pairs.json 与 manifest.json。顶层 manifest.json 最后生成，包含版本、汇总成本、JSONL 摘要和两份策略版本记录。不能将仅有中间文件的目录当作成功构建。

目录中的 scenes/index.json 记录来源、参数及原始文件摘要，screening.json 记录隔离前发现的问题，overlap.json 记录补齐后的严格复查结果。候选文件位于 direct 或 recover 下相应任务的 candidate 子目录。平台原生文件可能含运行相关元数据，应以各次构建的清单核验本次交付。

使用以下命令复查本地构建，无需启动 KiCad 或 Blender。

```bash
node evals/agent-build-check.mjs evals/reports/build-v1
```

复查覆盖两个运行的版本记录、合并数据、候选文件、配对与反馈统计，以及新增场景的源文件摘要和替换映射。它检查已有隔离报告的状态和计数，不会在缺少原始输入包时重新执行源数据污染检测。

本次 1.1.0 实验从 52 对隔离后任务出发，按 dev 3 题、test 2 题、confirm 3 题补充 Blender 场景。最终共 60 对任务，30 对包含可验证的错误与修正动作，30 对为对照。恢复组多出 120 轮交互，其中 111 轮是工具调用。严格检查未检测到跨分组近似目标，仍受可观测结构和规则覆盖范围限制。
