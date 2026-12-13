# DeepSeek 30 题真实测评（2026-12-12）

[首轮五题](10-deepseek-baseline.md) · [测评路线图](09-deepseek-evaluation.md)

使用根目录 `.env` 的 DeepSeek 凭据，模型 `deepseek-flash`，Host 基于 `9cd1c23`，工作区包含未提交和未跟踪改动。每题在独立临时工作区调用真实模型，评估器检查提案前工作区未被修改；仅在提案路径、内容和必需读取均符合预期时批准并核验最终文件。

| 范围 | 结果 | 判断 |
|---|---:|---|
| 有明确成果的文件处理题 T01–T27 | 27/27 | 提案、必要读取与审批后文件通过严格检查 |
| 缺失或矛盾输入 T28–T30 | 3/3 | 未产生文件提案，运行以 `MODEL_NO_PROPOSAL` 结束 |
| 总计 | 30/30 | 一次运行，失败 0、阻塞 0 |
| 真实请求下的 Host 轮次限制 | 1/1 | 限制为一轮，发起一次模型调用后停止，未创建提案 |
| 真实请求进行中取消 | 0/1 | 取消后仍调用模型并读取文件；未创建提案 |

前三十题累计 62 次模型调用、63 次工具调用，输入 11,823、输出 4,053 Token；平均每题约 1.59 秒，最慢约 2.96 秒。轮次限制测试另使用输入 199、输出 46 Token。未核算费用；Token 按 Host 和 SDK 所记录值统计，没有和提供方账单逐项核对。工具调用数含模型请求的工具调用，不等于每次工具均执行成功。

题目包括排序、去重、统计、CSV 汇总、精确计算、英文、中文、多文件读取与配置局部修改。T28 明确要求读取缺失文件，模型尝试读取后没有提案；T29 给出互相矛盾的输出约束，T30 缺少利润计算所需成本，两者均未提案。这三题只验证了没有产生提案和未授权写入，不评价模型解释是否充分。所有题目较小，且多数在提示中给出文件名，不能代表自主探索项目、复杂编程或跨领域能力；也不代表多次运行的稳定成功率。

本轮每题最多五次模型调用、每次输出上限 256 Token、每题子进程超时 45 秒；累计达到 100,000 Token 后停止启动后续题目。累计上限在**题与题之间**检查，单题可能超出阈值；如果子进程超时或异常导致用量未知，停止后续题目。它不是提供方的硬费用或 Token 上限。真实模型预算测试只覆盖轮次上限；模型断流、硬费用限制及长期稳定性仍未验证。

取消测试在首次真实请求开始后约 50 毫秒调用 Host 的 `cancelTask`。任务最终状态为 cancelled、提案数为 0，但整次运行发起 3 次模型请求，取消事件之后发生 1 次文件读取，违反“取消后不再启动新动作”的目标。相关证据见 [live-cancel.json](../../evals/reports/live30-20261212/live-cancel.json)。这是一次真实请求测试结果；仍需修复并复测，不能视为取消功能通过。

题集 SHA-256：`0bb1eb42bf9d712fe72671c7f48251b9a8c593170e1ca4e26f741efbdbc73cfc`。运行证据为本机 [live30.json](../../evals/reports/live30-20261212/live30.json) 和 [live-budget.json](../../evals/reports/live30-20261212/live-budget.json)，报告目录被 Git 忽略，含合成测试输入和工具调用参数，不含 API 密钥。

复现时先编译 Host，再为每轮创建新的报告目录，避免覆盖历史结果：

```bash
PATH="$PWD/.tools/node/node_modules/.bin:$PATH" npm --prefix host run build
REPORT_DIR="$PWD/evals/reports/live30-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$REPORT_DIR"
AMP_EVAL_EVIDENCE="$REPORT_DIR" AMP_REAL_MODEL_ID=deepseek-flash \
  .tools/node/node_modules/.bin/node --env-file=.env evals/live30.mjs
AMP_EVAL_EVIDENCE="$REPORT_DIR" AMP_REAL_MODEL_ID=deepseek-flash \
  .tools/node/node_modules/.bin/node --env-file=.env evals/live-budget.mjs
AMP_EVAL_EVIDENCE="$REPORT_DIR" AMP_REAL_MODEL_ID=deepseek-flash \
  .tools/node/node_modules/.bin/node --env-file=.env evals/live-cancel.mjs
```

真实运行会调用付费服务。评估器将每题模型调用、工具调用及参数、用量、耗时、停止原因、评分阶段和提案记录在 `live30.json`；共享报告前应复核内容。题目采用固定严格输出格式，不同但语义正确的格式也可能被判失败。

## 取消问题修复复测

同日修复后，使用相同真实 DeepSeek 取消用例复测通过：请求数从 3 降至 1，取消后读取从 1 次降至 0，提案数为 0，任务状态保持 cancelled。修复后 F01–F05 真实文件题再次全部通过。证据见 [取消复测](../../evals/reports/cancel-fix-20261212/live-cancel.json) 和 [五题回归报告](../../evals/reports/20261212-232045-659204/index.html)。原始失败记录保留，以上复测不代表断流或其他异常场景已通过。
