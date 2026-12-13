# DeepSeek 首轮真实模型结果（2026-12-12）

[路线图](09-deepseek-evaluation.md) · [运行说明](07-running.md)

使用根目录 `.env` 中的凭据，实际调用 DeepSeek `deepseek-flash`。Host 基于提交 `9cd1c23`，运行时工作区有未提交改动；题目、运行器和本文档也在未跟踪的测试目录中。本轮为一次运行，不能代表稳定成功率。

| 测试 | 结果 | 检查范围 |
|---|---|---|
| F01 去重 | 通过 | 按首次出现顺序输出，审批后核对文件 |
| F02 文件清单 | 通过 | 读取清单及两个文件，核对 UTF-8 字节数 |
| F03 金额汇总 | 通过 | 处理带引号的 CSV 字段，逐字核对金额 |
| F04 多文件待办 | 通过 | 读取三份文件，核对人名、事项及来源 |
| F05 局部配置 | 通过 | 核对提案及审批后文件，嵌套字段保持不变 |
| HTTP Host 真实端到端 | 通过 | 建立任务、读取、提案、审批、核对字节及 Host 用量 |
| 中文与流式响应 | 通过 | 输出匹配，增量文本拼接等于最终文本 |
| 英文与多轮上下文 | 通过 | 两次真实请求后取回前文约定的代号 |
| JSON | 通过 | 解析并严格核对字段、类型和值 |
| 无效凭据 | 通过部分检查 | Provider 返回错误终态，未验证具体诊断文字 |

五道文件题累计 Host 记录输入 2,192、输出 665 Token，单题约 1.6–2.7 秒；不含 HTTP 端到端和额外能力检查。SDK 检查中用量为正，但本轮没有把 Host 用量逐项同提供方原始数据核对，不能宣称 LLM-010 已完全验收。SDK 返回的 `responseModel` 字段为空，因此只确认请求所选模型 ID，未独立核对提供方返回的实际模型 ID。费用未核算。

运行证据在本机 [报告目录](../../evals/reports/20261212-222954-529807/index.html)，包含 `live.json`、`deepseek-capabilities.json`、日志和题目指纹。HTTP 端到端测试在编译后的 `host/dist/test/pi-real-model.test.js` 单独执行，1 项通过。报告目录被 Git 忽略，路径仅对当前工作区有效。

本轮没有验证取消后不再启动新动作、超时、预算耗尽、断流保护、推理模式、长期稳定性或 30/100 题；也未比较其他模型。真实文件题使用现有自动批准逻辑，仅在目标和提案内容匹配预期后批准，测试工作区为临时目录。

复现文件题：

```bash
AMP_REAL_MODEL_PROVIDER=deepseek AMP_REAL_MODEL_ID=deepseek-flash \
  .tools/node/node_modules/.bin/node --env-file=.env -e \
  "const {spawnSync}=require('node:child_process'); const r=spawnSync('python3',['evals/run.py','live'],{stdio:'inherit',env:process.env}); process.exit(r.status ?? 1)"
```

额外能力检查通过 `evals/deepseek-live.mjs` 运行，须设置 `AMP_EVAL_EVIDENCE` 指向已有报告目录并用 Node `--env-file=.env` 加载凭据。真实请求会产生费用，当前没有本地硬金额或总 Token 上限。
