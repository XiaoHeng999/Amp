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
