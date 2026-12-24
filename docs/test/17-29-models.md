# 17.29I 本地模型工具调用评测

准备 [四领域输入包和替代场景](17-29-unified.md)。评测使用 Node 22 的 fetch 调用非流式 Chat Completions，服务需支持 tools、tool_calls 和工具返回消息。模型服务独立于评测器，模型没有直接文件操作权限。请只使用可信的配置文件和服务地址，远程服务将收到任务描述、公开工具和实际工具反馈。

## 运行

```bash
node evals/model-benchmark.mjs evals/model-local.example.json evals/reports/model-run
node evals/model-diagnostics.mjs evals/reports/stops.json evals/reports/model-run
```

示例选取六道题。base 是原始分组，groups 和 composite 是额外套件，scenes 指向 H.10 的替代场景目录。配置只需列出要使用的输入目录。ids 可以是明确的任务列表，也可以显式设置为 "all"。运行前验证选择，重复或缺失任务会停止实验。每个模型与模式组合使用同一份任务清单，每题重新建立环境。

在 models 数组内增加配置即可进行多模型对照。name 是唯一目录标签，model 是服务端模型名。baseURL 必须包含 API 前缀，客户端追加 /chat/completions。仅回环地址允许 HTTP，其他地址要求 HTTPS。可用 keyEnv 指向环境变量名，不在配置内写入密钥。默认超时 60000 毫秒、maxTokens 为 512、温度为 0、toolChoice 为 auto。可将同一模型以另一个 name 增加到列表，设置 toolChoice 为 required，对照服务端强制工具调用的效果。服务不支持时记录错误，不自动重试或切换模型。

full 模式提供完整工具参数。progressive 模式初始只提供 describe_tool，列出可查询的工具名称与描述。模型取得参数后才能调用对应工具。两种模式均计入环境交互预算。单个响应中的多个工具调用按顺序执行，在终止信号处立即停止。回复文本不作为交付，未返回工具调用记为 MODEL_NO_TOOL_CALL。解析失败的参数由环境拒绝并将反馈返回模型。

## 结果

- selection.json 和 comparison.json 记录任务清单、按模型与模式汇总的决策、交互轮数和用量。errors 为执行器捕获的异常数量，未涵盖所有未通过的任务。出现异常时 CLI 仍写入报告并返回非零退出码。
- 每个子目录保留 summary.json、episodes.jsonl、manifest.json、index.html 和 inference.json。usage 只统计成功解析的模型响应。供应商没有返回用量时对应总数为空。latencyMs 是各次成功模型请求耗时之和，未包含工具执行和服务启动。
- 诊断命令可在输出文件名后追加多个实验目录。它复验各运行的轨迹、统计及交付文件，并核对输入题目、工具描述和预算。repeated 统计相邻两轮请求完全相同的次数，rejected 统计环境返回 ok=false 的次数。no_tool_call、transport_error、protocol_error 与 budget_exhausted 分开统计。

## 本地复现条件

本次使用本地 Qwen3-0.6B 权重和 vLLM 0.28.0。以下示例需要先设置 QWEN_PATH 指向本机模型目录，GPU 占用比例根据本地资源调整。用独立终端启动服务，实验后关闭服务。

```bash
HF_HUB_OFFLINE=1 python -m vllm.entrypoints.openai.api_server \
  --model "$QWEN_PATH" --host 127.0.0.1 --port 19581 --served-model-name Qwen3-0.6B \
  --max-model-len 8192 --gpu-memory-utilization 0.09 --max-num-seqs 2 --enforce-eager \
  --enable-auto-tool-choice --tool-call-parser hermes \
  --default-chat-template-kwargs '{"enable_thinking":false}'
```

## 六题本地试跑结果

使用同一份 Qwen3-0.6B 权重，在六个固定任务上交叉测试两种调用设置与两种披露模式。auto 和 required 分别运行，目录名称为 1729i3-local 与 1729i3-required。各条件均为 0/6。统计环境交互轮次时，一次模型响应中的多个工具请求分别计数。

|工具选择|披露|轮数|相邻重复请求|终止情况|
|---|---|---:|---:|---|
|auto|full|105|91|3 题未继续调用，3 题耗尽预算|
|auto|progressive|32|0|6 题未继续调用|
|required|full|157|56|5 题耗尽预算，1 题缺少检索证据|
|required|progressive|164|102|6 题耗尽预算|

auto 的渐进组没有成功查询工具参数，32 次请求均被拒绝。required 的渐进组发出了 24 次工具描述查询。强制工具调用改变了停止方式，未提高该小样本的通过率。样本仅用于调用链诊断，不能据此推断其他模型或完整任务集的表现。多模型选择和异常保留另以本地模拟端点测试。

## 17.29I.4–I.5 工具预览与重复调用

保留默认 disclosure 为 catalog。模型配置中设置 disclosure 为 preview 时，渐进模式对未启用工具提供同名的空参数入口。第一轮只返回参数定义，模型必须再次发起调用才能执行。即使预览携带了实参，也只记录在 previewArgs 中，不自动代为执行。同一次模型响应中的所有调用使用相同的工具定义快照。

循环检测按顺序比较请求和反馈，忽略预算产生的 done 标记。对于长度 1 至 4、至少连续出现三次的相同片段，将首个周期后的重复轮次计入 loopTurns。反馈内容变化会打断匹配。重复的成功查询也可能被标记，因此统计只能作为诊断线索。默认不停机。设置 stopRejectedLoops 为 true 时，只有连续重复且每步均被拒绝才会触发 MODEL_REJECTED_LOOP。模型请求预算和环境预算继续生效。

```bash
node evals/model-benchmark.mjs evals/model-preview.example.json evals/reports/preview
node evals/model-benchmark.mjs evals/model-loop.example.json evals/reports/guard
node evals/model-diagnostics.mjs evals/reports/diagnostics.json \
  evals/reports/1729i3-local evals/reports/1729i3-required evals/reports/preview evals/reports/guard
```

模型提前停止或触发循环保护时，CLI 可能返回非零。先检查 comparison.json 和各运行目录的 manifest.json 是否完整，再执行离线诊断。

## 17.29J.1 失败轨迹导出

```bash
node evals/model-failures.mjs evals/reports/failures \
  evals/reports/1729i3-local evals/reports/1729i3-required evals/reports/preview evals/reports/guard
```

每个输入为模型评测根目录，输出必须为新目录。工具复核各运行的摘要、逐题轨迹、评分及配置一致性，拒绝重复运行。failures.jsonl 保存任务、公开初始消息、调用和观察、反馈类别、循环区间、终止原因与来源摘要。原始服务回复正文和 API 密钥不写入记录。无交互记录的停止、传输异常、协议错误、环境异常等单独列在 excluded.json。summary.json 包含各类计数及 JSONL 的 SHA-256。循环保护导致的终止带有 rejected_loop 标记，分析模型自然停止时应独立分组。

本地 Qwen3-0.6B 的六题对照中，preview 自动组 75 轮，强制组 160 轮，各发生 13 次描述查询。完整披露自动组开启循环保护后为 47 轮，其中三题触发保护。上轮完整披露自动组为 105 轮。各组均未通过任何题目。两轮共 7 个实验条件、42 条失败轨迹，其中 23 条有可检测的重复片段。它们来自同一组 6 个任务，不能视为 42 道独立题或用来推断其他模型的表现。

## 17.29J.2–J.5 从失败对照到 Search 专项评测

在仓库根目录用 Node 22 运行。输入为 J.1 失败批次及已验收的 scripted-direct 运行目录。每次生成请指定新输出目录。

```bash
R=evals/reports
node evals/model-pairs.mjs "$R/1729j1" "$R/1729h10/direct" "$R/1729j2"
node evals/model-divergence.mjs "$R/1729j2" "$R/1729j3"
node evals/search-chain.mjs "$R/1729j4" 12
node evals/search-chain-session.mjs "$R/1729j4" 0 progressive
```

前两步按 key 关联 pairs.jsonl 与 divergences.jsonl。配对检查任务编号、领域、分区、来源元数据、指令、轮数和工具目录，忽略初始 inputSchema 的披露差异。来源元数据缺失时无法证明底层文件完全相同。参考轨迹包括正确拒绝。按实际 call 顺序定位首次不同，保留原始轮号。合法的检查顺序变化也会计入差异，不能直接归因于模型错误。工具拒绝与最终停止独立记录。

本地 42 对中 18 对跨披露模式，首次差异为工具不同 34 对、参数不同 6 对、调用提前结束 2 对。36 条轨迹至少一次收到工具拒绝。两条 Search 轨迹在上一跳返回唯一记录后仍沿用旧主体查询下一字段。该规则只检测相邻的成功检索，不能覆盖所有依赖错误。

第三步独立合成上述失误类型。每个种子覆盖第 2 或第 3 跳、错误查询返回空集或诱饵记录。12 个种子从 90000 起，覆盖确定、冲突和缺失。48 组各运行直接、复用旧主体、补查纠错三条脚本路径，预期分别为 passed、missing_evidence、passed。纠错脚本预知注入位置，不能据此推断模型自主纠错能力。分析时按种子聚合，同一种子的四组应放在同一分区。

最后一步按从零开始的行号启动单题，可选 full 或 progressive。标准输入每行一个 JSON 请求，标准输出先给初始消息，再逐轮返回观察。终局评分写入标准错误。示例首轮请求为 `{"op":"describe","name":"find_latest"}`。评测端保管 chains.jsonl，其中包含答案和对照轨迹。被测策略只应连接标准输入输出，需由调用方隔离文件访问。

## 17.29J.6 Search 质量检查与分区

```bash
R=evals/reports
node evals/chain-quality.mjs "$R/1729j4" "$R/1729j6"
node evals/search-chain-session.mjs "$R/1729j6/test" 0 full
```

每个种子要求四种对照齐全，重新生成并比对任务、评分和全部调用。以指令和文档内容去重。无诱饵时两个错误注入点对应相同题目，发布时保留第二跳版本，原始批次仍保留两种轨迹。quality.json 记录去重映射和各分区摘要。每三个连续种子为一组，按组号轮换 dev、test、confirm，缺少任一分区时停止发布。建议从 90000 起生成 9 的倍数个种子以均衡分区。

本地 12 个种子的 48 组对照得到 36 道题，三个分区分别为 18、9、9 道。plain、decoy_2、decoy_3 表示无诱饵、第二跳诱饵、第三跳诱饵。难度排序需要独立模型实验验证。分区之间共享生成模板。

## 17.29J.7 Code 失败补丁与恢复评测

```bash
R=evals/reports
node evals/code-controls.mjs "$R/1728f-split" "$R/1729j7"
node evals/code-control-session.mjs "$R/1728f-split" "$R/1729j7" code-12000
```

使用已有分区中的受限 Python 小工程，按源文件摘要拒绝重复工程。controls.jsonl 保存直接修复、过早发布、回滚后修复三种脚本轨迹。后两者共享前四轮，包含基线测试、读取源码、错误补丁与失败复测。过早发布会得到 RETEST_REQUIRED，脚本主动结束该分支，状态为 closed。两条成功路径均需通过额外输入检查并与参考工程逐文件相符。

交互入口按题号重放并核验前四轮，使用 full 工具披露。首条消息含 history 及 remaining，原始上限 24 轮，接手时剩余 20 轮。此时修订号为 1。可先发送 `{"op":"call","name":"run_tests","args":{}}` 查看失败详情。只向被测策略提供标准输入输出，控制文件由评测端保管。最终评分写入标准错误。九个工程覆盖边界、偏移符号和倍率错误，每类三个。本地脚本验证不代表模型的自主修复率。

## 17.29J.8–J.9 KiCad 与 Blender 失败现场

使用已构建的 host、Node 22 和已配置的 AMP_KICAD_CLI、AMP_PCB_PYTHON、AMP_BLENDER_BIN。以下输入来自已有的分区和复合场景。输出目录必须不存在。

```bash
R=evals/reports
node evals/pcb-controls.mjs "$R/1728f-split" "$R/1729j8"
node evals/blender-controls.mjs "$R/1729g6" "$R/1729j9"
node evals/native-control-session.mjs "$R/1728f-split" "$R/1729j8" pcb-12000
node evals/native-control-session.mjs "$R/1729g6" "$R/1729j9" composite-42
```

最后两条命令分别启动单题 JSONL 服务。评测端持有 controls.jsonl、源工程和评分器。策略只接收公开消息，调用方负责文件隔离。工具以 full 模式披露。服务重放至首次失败，核对每轮响应。history 包含已用轮次，remaining 为剩余预算。示例均用掉 7 轮，还可执行 25 轮。标准错误输出最终评分。模拟审批只在基准环境内生效。

每题包含直接交付、失败后提前发布、纠错交付三条脚本轨迹。提前发布分支独立重放失败前缀，确认没有发布产物后由脚本结束。stop 保存拒绝原因，评分状态为 closed。成功轨迹记录通过验证的文件名，临时工程在会话结束后清理。

- PCB 九题各注入一次新增间距违规，执行返回 PCB_NEW_VIOLATIONS。此时没有可交付候选，发布返回 CANDIDATE_REQUIRED。恢复需重新规划、审批、执行并验证位移。
- Blender 三题在桌面局部 X 轴额外偏移 0.025 米。重开候选后几何验收失败，发布返回 VERIFICATION_REQUIRED。恢复路径先纠正位置，再重新检查依赖与对象，经历一次错误颜色验收后修正材质。复合场景沿用 composite 分区。

同一题的三条路径共享输入，统计时按题聚合。现有实验只验证脚本与工具反馈，未衡量模型自主恢复能力。

## 17.29J.10–J.11 四领域构建和质量报告

沿用 J.8 的原生工具环境，使用已有的三分区工程包和 Blender 复合场景。构建命令要求新的输出目录，末尾参数是 Search 种子数量，默认 12。每个领域的中间批次保留在独立子目录中。

```bash
R=evals/reports
node evals/control-build.mjs "$R/1728f-split" "$R/1729g6" "$R/1729j11" 12
```

已有 J.6 至 J.9 数据时可单独合并和审计。合并会重新执行 Search 对照并检查其他领域的记录。若要重新执行 Python、KiCad 和 Blender 验证，请使用上面的完整构建命令。

```bash
node evals/control-dataset.mjs "$R/1729j6" "$R/1729j7" "$R/1729j8" "$R/1729j9" "$R/merged"
node evals/control-quality.mjs "$R/merged" "$R/merged/quality.json"
```

完整构建的 dataset/tasks.jsonl 每行一个 amp.control.v1 任务。dataset/summary.json 记录原始 JSONL 的 SHA-256、任务数及轨迹数。quality.json 的 dataset 字段为按键排序后计算的记录数组指纹，两种摘要用途不同。构建中断可能留下中间目录，应以命令成功退出且质量报告写入为完成条件。

| 字段 | 含义 |
|---|---|
| key、id、domain、split | 统一键、任务标识、领域、原始分区 |
| source、origin | 输入摘要、原始格式和键、领域参数 |
| initial | 初始指令、工具定义、轮数上限 |
| failedTurn | 负例与恢复分支共享的错误发生轮次，从 1 开始。Search 的工具调用仍可能成功 |
| trials | 顺序为直接完成、负例、纠错恢复，保留原始策略名称、历史及评分 |

完整记录包含答案及参考轨迹，仅供评测端使用。审计按任务编号和领域内的输入摘要与指令组合检查重复。Search 按种子检查跨分区泄漏，其他领域按源摘要检查。相似模板、不同编码的等价工程和语义近重复仍需额外检查。

本地构建得到 33 个种子或工程组、57 道题、171 条轨迹。dev、test、confirm、composite 各有 24、15、15、3 道题。Search 去重前的 12 个冗余对照留在 raw。报告包含各领域条件分布、首次注入错误的轮次、负例结果、工具调用频次、恢复额外轮数及剩余预算。脚本恢复相对直接完成分别多用 Search 1 轮、Code 3 轮、PCB 4 轮、Blender 8 轮。该指标描述脚本执行成本，模型难度需要通过独立评测确定。

## 17.29J.12 统一恢复评测

沿用 J.10 的 Node、Python、KiCad 和 Blender 环境。每次评测指定新输出目录。下面两组命令分别执行参考恢复和负例重放。

```bash
R=evals/reports
D="$R/1729j11/dataset"
B="$R/1728f-split"
S="$R/1729g6"
node evals/control-runner.mjs "$D" "$B" "$S" "$R/reference-run" reference all
node evals/control-runner.mjs "$D" "$B" "$S" "$R/negative-run" negative all
```

最后的选择器支持 all、领域名、分区名或任务 ID。运行器先审核完整批次，再重建失败现场，检查公开初始消息和每轮反馈。两种重放模式都逐步比对后续观察和最终评分。negative 模式预期没有任务通过。任何重放不一致或环境初始化异常都会计入 errors 并令命令失败。

episodes.jsonl 记录完整调用与响应，failedTurn 为已有历史长度，newTurns 为接手后实际执行轮数。summary.json 保留全体任务及各领域的分母、通过数、错误数和数据指纹。初始化失败的任务没有可用评分。首次全量验证中参考恢复通过 57/57，负例通过 0/57，两组各有 0 个运行错误。此处测试的是脚本和环境的一致性。

对接 Agent 时使用 stdin 和单题 ID。标准输出首行给出 instruction、tools、limit、history 和 remaining，此后每行输入一条 JSON 请求，输出一条工具响应。最终评分写入标准错误。程序内可调用 runControls(input, {base, scenes}, out, policy, selector, pin)，策略回调只接收 initial 和 step，需逐轮等待 step 完成。评测端保管原始数据、版本包和参考轨迹，进程及文件访问隔离由调用方负责。

## 17.29J.13 本地版本发布与校验

```bash
P="$R/control-1.0.0"
PIN=$(node evals/control-release.mjs create "$D" "$P" 1.0.0)
node evals/control-release.mjs verify "$P" "$PIN"
node evals/control-runner.mjs "$P" "$B" "$S" "$R/code-session" stdin code-12000 "$PIN"
```

create 要求新目录和三段数字版本号。包内包括 tasks.jsonl、summary.json、quality.json 和 manifest.json。发布时重新计算质量报告，校验时检查文件集合、常规文件类型、各文件摘要和重新审计结果。创建命令输出清单的 SHA-256，请将其保存在包外的可信位置。运行器检测到 manifest.json 时必须提供该值，评测摘要记录版本和清单摘要。摘要用于固定内容，无法证明发布者身份。

本地 1729j13-1.0.0 的清单摘要为 `8119b022364496134940e6350125ecf8a23c11d9f5eade88ee07fdf8d2783219`。发布包只包含评测数据，运行时仍需对应的原始工程包和复合场景。运行发布集成测试时设置 `AMP_CONTROL_DATASET=evals/reports/1729j11/dataset`。

## 17.29J.14–J.15 恢复评分与离线报告

以下命令使用 J.12 的两个运行目录，末尾可选标签用于区分模型或实验条件。每次输出指定新文件。跨版本比较时，先用各自匹配的数据集计算指标，再把多个指标文件交给报告命令。

```bash
R=evals/reports
D="$R/1729j11/dataset"
node evals/control-metrics.mjs "$D" "$R/reference-run" "$R/direct-metrics.json" 参考恢复
node evals/control-metrics.mjs "$D" "$R/negative-run" "$R/negative-metrics.json" 负例重放
node evals/control-report.mjs "$R/recovery.html" "$R/direct-metrics.json" "$R/negative-metrics.json"
```

评分器检查数据指纹、选择范围、任务身份、交接历史、轮数与汇总结果。报告含完整轨迹，仅供评测端查看。领域和分区筛选会重新计算指标，评测组、结果和 ID 筛选只影响逐题列表。数据指纹或任务集合不一致时页面会提示。自定义标签由使用者提供。

| 指标 | 统计口径 |
|---|---|
| 恢复通过率 | 通过题数除以全部选中任务。初始化错误保留在分母中，不产生调用指标 |
| 工具一致率 | 接手后的 call 按位置对齐参考恢复，工具名一致次数除以逐题两侧较长调用数之和 |
| 参数一致率 | 同位置同工具的调用中完整请求相等的比例。两种一致率均可能低估合法替代路径 |
| 调用接受率 | 实际 call 中工具返回 ok 的比例，含最终评分失败的已接受请求 |
| 平均轮数与成功效率 | 接手后轮数含 describe。效率仅统计成功题，逐题取参考轮数与实际轮数之比，上限为 1，再取平均 |
| 证据补齐率 | Search 接手时缺少的必要查询中，后续成功执行的比例，重复查询不重复计分 |
| 工程验收率 | PCB 与 Blender 已启动任务中，最终同时完成验证与发布的比例 |

失败原因优先记录运行错误阶段，否则使用最后一条接手后反馈或终止状态。工具反馈包含最终通过的题目，不能直接视为失败根因。J.12 的两批脚本回放共 114 条记录，参考恢复通过 57 题，期间三次材质验证被拒。负例通过 0 题，仍有 48/69 次调用被接受。没有使用这些结果估算真实模型能力。

## 17.29K.1–K.2 本地模型恢复评测和失败提取

沿用 J.12 的工具环境与 J.13 的本地发布目录。使用 Node 22。示例配置连接本机 19581 端口的 Chat Completions 服务，需要支持 tools、tool_choice 和相应的工具调用解析器。使用其他发布包时，修改 input 和从可信位置取得的 pin。运行输出必须使用新目录或新文件。

```bash
R=evals/reports
D="$R/1729j13-1.0.0"
node evals/control-model.mjs evals/control-model.example.json "$R/1729k1"
node evals/control-failures.mjs "$D" "$R/1729k1" "$R/1729k2"
node evals/control-metrics.mjs "$D" "$R/1729k1" "$R/1729k1.json" Qwen3-0.6B
node evals/control-report.mjs "$R/1729k2.html" "$R/1729k1.json" \
  "$R/1729j15-reference.json" "$R/1729j15-negative.json"
```

最后两个 JSON 可替换成 J.14 对应的两份脚本指标文件，或省略以单独查看模型结果。模型接收完整工具定义和序列化的公开接手历史，实际执行与提示均使用剩余轮次。运行记录保留工具轨迹、成功解析的响应耗时和 token 用量。模型停止调用或触发拒绝循环保护会产生单题失败，推理与初始化异常额外计入 errors。CLI 在运行错误时返回非零。完整报告含评测端轨迹，勿作为模型输入。

提取命令先检查任务批次、运行摘要和共享历史。failures.jsonl 中 context 是接手历史，actions 是模型新增动作，循环只在新增动作中检测，轮号沿用原始轨迹。第一条有效反馈用于初步分类，终止原因单独统计。没有新增动作、运行错误和环境错误保留在 excluded.json，不用于行为样本扩充。summary.json 中 byStop 覆盖全部失败，byCategory 只覆盖保留样本。

本地 Qwen3-0.6B 使用 vLLM、Hermes 工具解析、关闭思考、温度 0、单次最多 512 token，开启重复拒绝保护。全量 auto 组共 57 题，成功 0，运行错误 0。44 题最终未返回工具调用，其中 10 题从未产生新动作。11 题触发拒绝循环保护，2 题耗尽预算。保留 47 条行为轨迹，首个反馈或停止类别为参数 21、工具 18、顺序 3、提前停止 5。这些结果仅描述该模型和当前配置。

PCB 对照复用同一批 9 题。将示例配置的 selector 设为 pcb，client.name 改为 qwen-pcb-required，client.toolChoice 改为 required，使用新输出目录。auto 时 9 题均未产生动作，required 时 113 次调用全部被拒，9 题首次反馈均为 CANDIDATE_REQUIRED。12 次重新规划均选错目标。8 题触发循环保护，1 题耗尽预算。两组恢复成功数均为零。该对照不能额外计作 9 道独立题。

## 17.29K.3 从真实失败生成 Search 与 PCB 专项对照

在 K.1 的同一发布包上完成全量 auto 和 PCB required 运行后执行。以下命令使用 Node 22 和 J.8 的 KiCad 工具环境。每条命令的输出位置须为新路径。

```bash
R=evals/reports
D="$R/1729j13-1.0.0"
G="$R/1729k3-gaps.json"
node evals/control-gaps.mjs "$D" "$G" "$R/1729k1" "$R/1729k1-pcb-required"
node evals/search-gap.mjs "$G" "$R/1729k3-search" 93000
node evals/pcb-gap.mjs "$G" "$R/1728f-split" "$R/1729k3-pcb-final" 11 2
node evals/gap-audit.mjs "$G" "$R/1728f-split" "$R/1729k3-audit.json" \
  "$R/1729k3-search" "$R/1729k3-pcb-final"
```

缺口报告从原始运行重新检查数据集指纹与历史，复用 K.2 分类器。报告按领域、反馈码、工具及参数字段聚合。tasks 按唯一任务计数，failures 按失败轨迹计数，first 统计首个反馈，occurrences 包含重复调用。hits 保留运行、失败记录、任务和轮号，可关联 K.2 的 key。无动作单列，基础设施错误排除。相同运行摘要不能重复输入。

本次两组共 66 次尝试，覆盖同一批 57 道题。20 种模式中选取 5 种，生成器只使用预设错误模板，原始模型参数不会直接执行。Search 分别注入不可用工具、把产品编号当作文档引用、组合错误。三个条件各覆盖确定、冲突和缺失三种答案。PCB 对三个开发工程各生成两种位移，先触发真实间距违规，再尝试验证不存在的候选、缺少审批直接执行和规划错误封装。正确恢复须重新规划、审批、执行、验证和交付。

两个 controls.jsonl 采用 amp.gap.control.v1。每题在独立会话执行直接完成、最终拒绝后主动停止、纠错完成三条路径。failedTurn 标记最后一次注入错误，负例结束状态为 closed。审计重新生成输入和三条轨迹，检查缺口报告指纹、重复输入、响应与评分。共 15 道开发题、12 个输入来源、45 条脚本轨迹。这些题受已有评测结果启发，PCB 还复用了开发板源文件。它们单独用于诊断，未加入 1.0.0 发布包，不能当作独立留出集或模型成绩。

## 17.29K.3.4–K.3.8 四领域专项构建、重建验收与覆盖分析

沿用 K.3 的真实缺口报告和原生工具环境。下面使用 J.8 的开发工程和 J.9 的复合场景。两个输出目录必须是新路径。

```bash
R=evals/reports
G="$R/1729k3-gaps.json"
B="$R/1728f-split"
S="$R/1729g6"
node evals/gap-build.mjs "$G" "$B" "$S" "$R/1729k37"
node evals/gap-diversity.mjs "$R/1729k37" "$R/1729j13-1.0.0" "$R/1729k38"
```

构建器保留 gaps.json 与各领域中间批次。每道题执行直接完成、最后一次注入错误后停止、纠错交付三条脚本轨迹，再从输入重建并逐项比较。通过后生成 dataset/controls.jsonl 和 audit.json。中断时可能保留中间目录，以命令成功且 audit.json 已写入为准。重建整批数据需要再次运行 Python、KiCad 和 Blender。

```bash
node evals/gap-audit.mjs "$G" "$B" "$R/rechecked.json" --scenes "$S" "$R/1729k37/dataset"
```

- Blender 复用三个复合场景，为每个场景指定新的材质颜色。先注入二维位移参数、提前改材质、未审批执行和几何偏移四种有模型记录支持的行为。几何验收通过后需重新检查依赖与对象。后续错误颜色来自既有脚本，属于额外验证条件。场景重开后核对几何、材质和保护对象。
- Code 使用开发分区的三个受限 Python 工程。首次错误补丁复测失败后，依次使用已失效的原行、过期修订号、未回滚时切换文件。三次拒绝必须保留原修订号。恢复路径回滚、修正并重新测试，两个成功分支的交付摘要都要匹配参考工程。
- 独立生成可使用 `node evals/blender-gap.mjs "$G" "$S" NEW_DIR` 或 `node evals/code-gap.mjs "$G" "$B" NEW_DIR`。

覆盖报告 diversity.json 分别统计来源复用、来源与指令同时相同、操作流程相似。流程分组保留工具顺序、错误码、查询字段、答案状态、代码模块和直接执行的规划目标，Blender 位移按微米量化。每组按 ID 字典序选一个样本写入精简批次，原始数据不变。分组属于规则近似，无法证明不同工程语义等价。extraTurns 是纠错轨迹比直接轨迹多用的轮数，remaining 是纠错完成后的剩余预算，rejections 只计工具明确拒绝的调用。模型难度需要另行评测。

本地批次 1729k37 共 21 题、18 个输入来源、63 条轨迹，关联 12 种真实反馈模式。1729k38 精简为 17 题、51 条轨迹。与 1.0.0 对比，12 题复用来源，其中 3 道 Code 题连指令也相同，只改变了故障路径。精简批次仍保留这些开发对照，不可用作独立留出集。两个批次均使用 amp.gap.control.v1，与 J.12 使用的 amp.control.v1 分开存放。

## 17.29K.4.1 专项集接入统一恢复评测

沿用 J.12 的 Node 22、Python、KiCad 与 Blender 环境。运行器和评分器读取 summary.json 的版本，支持原任务集 amp.control.v1 和专项集 amp.gap.control.v1。完整专项批次和精简批次均可运行。给每次运行分配新输出路径。

```bash
R=evals/reports
D="$R/1729k37/dataset"
for p in reference negative; do
  node evals/control-runner.mjs "$D" "$R/1728f-split" "$R/1729g6" "$R/1729k41-$p" "$p" || exit 1
  node evals/control-metrics.mjs "$D" "$R/1729k41-$p" "$R/1729k41-$p.json" || exit 1
done
node evals/control-report.mjs "$R/1729k41.html" "$R/1729k41-reference.json" "$R/1729k41-negative.json"
```

专项题交接点是最后一次注入的拒绝，模型能看到截至该轮的真实历史。先在原环境复现并核对响应，保留轮数消耗。reference 重放余下纠错动作。negative 在同一交接点主动停止，新增调用为零，因此只能用于验证停止时不能算通过。它与 J.12 主动提交错误答案或尝试提前发布的负例不同。Search 引用修正题可能在接手前已完成全部必要查询，剩余证据指标分母为零时显示 —。原有模型配置可修改 input、base、scenes、selector 后使用。这里的本地专项批次没有 J.13 发布清单，配置中需去掉原发布包的 pin。

## 17.29K.4.2 构建新来源留出集

```bash
R=evals/reports
B="$R/1729k42-sources"
D="$R/1729k42-holdout"
node evals/gap-sources.mjs "$B" 96009
node evals/gap-holdout.mjs build "$R/1729k3-gaps.json" "$B" "$R/1729k42-build" "$D" \
  "$R/1729j13-1.0.0" "$R/1729k37/dataset"
node evals/control-runner.mjs "$D" "$B" "$B/scenes" "$R/1729k42-reference" reference holdout
node evals/control-runner.mjs "$D" "$B" "$B/scenes" "$R/1729k42-negative" negative holdout
```

第一步生成三套 Python 工程、三块板和三个 Blender 复合场景，并执行原生检查。工程包沿用 dev 子目录布局，位于独立的来源根目录。第二步同时生成九道 Search 题，每块板只取一个位移，执行三条脚本路径并重新构建验收。最后与给定的每个基线及本批其他题目比较，发现冲突就停止导出。只有通过筛查的批次标为 holdout。summary.json 记录父批次和基线指纹。对已构建的中间目录可单独运行以下检查。

```bash
node evals/gap-holdout.mjs check "$R/1729k42-build" "$R/new-holdout" \
  "$R/1729j13-1.0.0" "$R/1729k37/dataset"
```

检查项包括源摘要、Search 首个查询主体、Code 基线输入和期望值、PCB 目标初始坐标、Blender 定位块及对象在桌面坐标系的位置（按微米量化）。仅比较指定基线。改变种子仍可能因生成器周期产生相同布局，遇到 SOURCE_OVERLAP 请重新选择种子和新目录。留出集隔离了所检查的来源特征，仍共享任务模板和错误注入策略，适合评估同类任务对新输入的泛化。

本地验收中，专项开发批次 21 题和留出批次 18 题的参考恢复分别通过 21 和 18 题，主动停止均为 0 题通过。四组运行均无运行错误。这些数据为脚本检查结果。

## 17.29K.4.3–K.4.5 多模型、披露方式和跨分区比较

沿用 K.4.1 的开发批次和 K.4.2 的新来源留出批次、工具链及对应工程目录。示例配置使用两个已启动的本地 Chat Completions 服务，端口 19581 和 19582，模型名分别为 Qwen3-0.6B 和 Qwen3-8B。推理服务须启用工具解析。每个策略使用独立的环境会话，输出根目录须为新目录。

```bash
R=evals/reports
C=evals/control-matrix.example.json
node evals/control-matrix.mjs "$C" "$R/1729k43"
node evals/control-comparison.mjs "$C" "$R/1729k43" "$R/1729k45"
```

矩阵入口按 datasets、clients、strategies 的笛卡尔积执行。可以通过修改数组只运行部分组。单组入口 control-model.mjs 也支持顶层 strategy，默认 full。对照命令可以离线重算，无需再次连接模型服务。它读取每组目录的 summary.json 和 episodes.jsonl，核对任务范围、数据指纹、发布包摘要（如有）、模型和策略设置。只有配置中的组都齐全才会生成总览。index.html 链接各分区的轨迹页，comparison.json 提供结果、同题配对和跨分区统计。

| 策略 | 接手时向模型展示的工具 | 查询规则 |
|---|---|---|
| full | 全部工具及参数定义 | 可直接调用 |
| progressive | describe_tool 和可选工具目录 | 先按名称查询，再调用已启用的工具 |
| preview | 全部工具名称和简化参数 | 首次调用只返回定义，后续请求才能执行 |

重放接手前历史使用原策略，之后重置工具可见性及相关计数，保留工程状态、证据和轮数。所有策略都能看到相同的公开交互历史，历史可能包含调用参数示例。每次查询消耗一轮。一次模型输出内多个工具请求使用同一份参数可见性快照。未披露工具的直接执行会被环境拦截。参数查询不计为实际调用尝试，实际调用被拒仍计入尝试。noCall 表示没有实际调用尝试且未出现运行错误的题数。token 仅统计成功解析的响应，服务缺少用量字段时显示空值。

同一数据集内，按任务键比较同模型的不同策略或同策略的不同模型。跨数据集不做逐题配对，只对同模型同策略的共同领域分别计算通过率，并等权平均。差值为配置中后组减前组。开发集 21 题，留出集 18 题，PCB 分别占 6 题和 3 题。样本量小，不能从单次排名推断普遍结论。异常题保留在分母并单列。

本地复现可在两个终端分别启动 vLLM。先设置本机权重目录、服务名、端口、空闲 GPU 和显存占比。此次使用 8192 上下文、温度 0、每次最多生成 512 token、自动工具选择、关闭思考和连续拒绝循环保护开启。两模型各自部署到一张 GPU。不同组的延迟受共享负载影响，未用于速度排名。

```bash
HF_HUB_OFFLINE=1 CUDA_VISIBLE_DEVICES="$GPU" VLLM_NO_USAGE_STATS=1 \
python -m vllm.entrypoints.openai.api_server --model "$WEIGHTS" \
  --served-model-name "$MODEL" --host 127.0.0.1 --port "$PORT" \
  --gpu-memory-utilization "$GPU_FRACTION" --max-model-len 8192 \
  --enforce-eager --enable-auto-tool-choice --tool-call-parser hermes \
  --default-chat-template-kwargs '{"enable_thinking":false}'
```

如需分批运行，可以使用 control-matrix.mjs 导出的 plan(config) 获取每组的 dir 与 config，将每组交给 control-model.mjs 的 runModel(config, join(root, dir))。本次实测分批按策略并发执行，每个策略先开发集再留出集。比较命令使用各组原始轨迹，无需合并汇总文件。客户端的 MODEL_NO_TOOL_CALL 仅表示该响应没有可执行的工具调用。实测两套服务的 Hermes 日志均记录过 JSON 解析失败，HTTP 返回成功不能排除解析失败。

### 本地结果

12 组共 234 次恢复尝试，开发和留出集共 39 道题。运行器记录 0 个运行错误。Qwen3-0.6B 的六组通过数均为 0，其中 progressive 共 100 次调用尝试全部触发 SCHEMA_REQUIRED。下表为 Qwen3-8B 的通过数，领域等权列取四个领域各自通过率的平均值。

| 分区 | 策略 | Search | Code | PCB | Blender | 总计 | 领域等权 |
|---|---|---|---|---|---|---|---|
| dev | full | 7/9 | 1/3 | 2/6 | 3/3 | 13/21 | 61.1% |
| dev | progressive | 6/9 | 0/3 | 0/6 | 0/3 | 6/21 | 16.7% |
| dev | preview | 8/9 | 1/3 | 6/6 | 1/3 | 16/21 | 63.9% |
| holdout | full | 7/9 | 2/3 | 1/3 | 3/3 | 13/18 | 69.4% |
| holdout | progressive | 7/9 | 1/3 | 0/3 | 0/3 | 8/18 | 27.8% |
| holdout | preview | 8/9 | 1/3 | 3/3 | 0/3 | 12/18 | 55.6% |

留出集的 full 与 preview 同时通过 9 题，仅 full 通过 4 题，仅 preview 通过 3 题，均未通过 2 题。策略切换有得有失。PCB 与 Blender 的样本少，适合进一步按任务类型复测。可用 1729k45/index.html 进入分区轨迹页。
