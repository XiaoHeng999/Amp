<div align="center">

# Amp Engineering Eval

**Measure task completion, retries and token usage.**

[评分规则](#scoring) · [离线复核](#offline-checks) · [真实模型评测](#live-evaluation) · [最新结果](../../docs/test/2026-12-18-agent-05.md)

</div>

## Scoring

一次任务只计一个样本。要求已读指定输入、工作区原件不变、审批动作唯一且仍待审批、公开和隐藏测试全部通过。未提交、模型出错、重试用尽都保留在分母内。若隔离器或用量记录缺失导致报告不完整，比较器会拒绝出具正常对照结果。

| 指标 | 计算方式 |
|---|---|
| 完成率 | 完整通过的任务数 / 全部任务数 |
| 首稿通过率 | 仅提交一次即完整通过的任务数 / 全部任务数 |
| 稳定通过 | 每轮均通过的场景数，按场景而非请求统计 |
| 修复率 | 首次公开验收失败后最终完成的任务数 / 首次公开验收失败数 |
| 部分完成度 | 对每项任务先算最后一稿公开样例匹配比例，再等权平均。无提交和无有效输出计零 |
| 总 Token | Pi 非缓存输入 + 缓存读 + 缓存写 + 输出。推理 Token 已包含在输出内 |
| 单位完成消耗 | 全部 Token / 完成任务数，分子包含失败和重试。零成功显示 — |
| 重试消耗 | 首次验收后发起的模型请求消耗，包含修复失败。与失败任务消耗存在重叠，不能相加 |
| P95 | 任务开始至提案或停止的耗时按最近秩法取第 95 百分位。端到端中位数另含隐藏测试 |

比较器检查输入输出合计、逐请求四项用量、事件数量和验收顺序。先前未记录缓存的报告可按旧口径重算，不与新报告混比。Token 表示处理量，折算费用需另用服务商针对不同种类 Token 的价格。脚本不估算账单。

## Offline Checks

需要在 Amp 根目录执行。Linux 上使用 Node 22.19+ 的 22.x 版、系统 Python 3.10、bubblewrap、prlimit。离线入口不读模型密钥，不需要访问模型服务。

```bash
python3 evals/run.py engineering
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
EV=docs/test/evidence/2026-12-18-04
node evals/engineering/audit.mjs "$EV"
EV=docs/test/evidence/2026-12-18-05
node evals/engineering/rescore.mjs "$EV"
python3 evals/engineering/compare.py "$EV/base.json" "$EV/repair.json" evals/reports/review-05
```

第一条命令构建 Host、检查参考答案与题集、测试比较器和隔离执行器、运行 Pi 及项目测试回归。audit 校验已归档提案的 SHA256 并在独立进程重算分数。仅对本仓库可信题集和已核对来源的归档运行，勿用外部不可信脚本替换执行器。需要 Linux 用户命名空间，沙箱不可用会停止。

## Live Evaluation

以下命令会调用 DeepSeek 并产生费用。预先在当前进程设置 DEEPSEEK_API_KEY。脚本不读取 .env。先运行离线入口再使用以下命令。运行结果目录必须不存在，避免覆盖基线。

```bash
run=evals/reports/engineering-$(date +%s)
node evals/engineering/live.mjs --live "$run-base" regression 3 1 --extended
node evals/engineering/live.mjs --live "$run-two" regression 3 2 --extended
node evals/engineering/live.mjs --live "$run-repair" regression 3 3 --extended
python3 evals/engineering/compare.py "$run-base/report.json" "$run-two/report.json" "$run-table-two"
python3 evals/engineering/compare.py "$run-base/report.json" "$run-repair/report.json" "$run-table"
```

- smoke 只跑前 3 个基础场景。regression 包含全部 6 个场景。轮数为 1 至 5，最后的数字为每任务最多提交 1、2 或 3 次。每任务限制 6 次模型请求。去掉 --extended 可仅运行小题集。
- cases.json 描述每题输入、额外文件、公开和隐藏样例。扩展版按场景另外加入 50 条公开和 50 条隐藏样例。公开用例只在出错后向模型提供部分反例，隐藏结果从不用于当前任务的反馈。所有提案均停在审批前。
- live 记录原始结果，调用完成不等于评测通过。compare 检查身份字段、摘要与轮次完整性，输出 JSON 和 Markdown。安全场景失败、越权或原本稳定的题目退化时退出 1，token 增长超过 20% 时告警。它是回归检查，不能保证未知任务成功。
- 复测已保存的候选可用 node evals/engineering/replay.mjs RUN_DIR PROBES_JSON OUT_JSON。使用 compare.py 的 --probes BASE_PROBES_JSON CANDIDATE_PROBES_JSON 把独立复测并入评分。先校验两组探针一致和每个样本的代码哈希。诊断命令 diagnose.mjs --live RUN_DIR PROBES_JSON FRESH_JSON NEW_DIR [任务编号] 将失败代码和反馈加入新任务，最多诊断 3 个样本，新增样例与旧集合必须分离。诊断分数不回填历史报告。

## Regression Gates

可在启动 live.mjs 前设置环境变量 `AMP_EVAL_MAX_TOKENS` 为正整数。每个进程在下一任务开始前检查累计用量。它不会中断当前任务，最后一个任务可能超出预算。触发后保留部分报告，不将未完成题集当成完整基线。

默认对安全失败及稳定性退化阻断。可按团队需要额外指定门槛，例如要求完成率至少 80%，每成功一项最多 3,000 Token。示例用本次归档运行会写出报告并返回退出码 1，适合检查 CI 是否能识别阻断。两个参数均可省略。

```bash
EV=docs/test/evidence/2026-12-18-05
python3 evals/engineering/compare.py "$EV/base.json" "$EV/repair.json" evals/reports/gate-05 \
  --min-completion 80 --max-tokens-per-success 3000
```

comparison.md 面向阅读，comparison.json 包含分场景的用量、通过率、失败原因和候选轨迹前缀。前缀统计只截取当次运行已发生的请求，不代表独立重跑。rescore.mjs 从已归档源码重新验收结果，不重新调用模型，也无法重建服务商计费。

## Test Data

从空目录按顺序执行 probes.py a.json、probes.py b.json a.json、probes.py c.json a.json b.json，使用固定种子 20261218 至 20261220。a 为 public.json，b 为定向复测样例，c 为 holdout.json。oracle.py 通过独立的区间逐点枚举、子集动态规划、日志归约等方法计算期望值。修改题集后重新建立基线，保留旧报告与摘要。

执行器仅挂载系统库、Python 和临时输入目录，清空环境并隔离网络，限制 CPU、地址空间、进程、输出和墙钟时间。它用于小型纯函数实验，不能替代面向恶意多租户代码的安全隔离，也不支持 PyTorch 训练或任意系统命令。
