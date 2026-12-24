# 17.29A/B 原生任务合成与配对轨迹

沿用 [17.28H 环境配置](17-28h-native.md)。先准备可信的 17.28F 三分组包、Host 构建和 KiCad、Blender。下列命令在仓库根目录执行，输出路径必须尚未创建。

```bash
set -e
base=evals/reports/1728f-split
a=evals/reports/1729a-native
b=evals/reports/1729b-chain
node evals/native-synthesis.mjs "$base" "$a" 42 2
node evals/native-faults.mjs "$base" "$b" 42 2 chain
node evals/native-pairs.mjs "$a" "$b" evals/reports/1729-pairs.jsonl
node evals/episode-report.mjs "$a"
node evals/episode-report.mjs "$b"
```

## 参数与范围

种子为非负安全整数，每份输入生成 1 到 16 个变体。参数索引按 (seed + 7 × index) mod 16 选取。PCB 使用 X、Y 各四档位移，Blender B02 使用 16 种 sRGB。每份源文件复用同一网格，种子相差 16 会重复。源任务所属分组保持不变。增加参数数量不能证明对新板型和场景的泛化。

最后一个参数可以选择单项 target、stale、approval、publish，或按顺序组合为 chain。对应错误为 WRONG_TARGET、STALE_REVISION、APPROVAL_REQUIRED、VERIFICATION_REQUIRED。过期审批通过生成两个计划后请求批准旧版本触发。每个错误都必须被环境实际拒绝且允许继续。遇到意外接受、错误码不符或未成功交付时，保留失败记录并返回非零退出码。

## 验收与数据

在种子 42、每源 2 个变体的实验中，PCB 与 Blender 各 18 题。直接组共 576 轮，连续注入组共 756 轮，均通过 36 题。每题额外 5 轮包含 4 个拒绝和一次重新规划。使用脚本策略和模拟审批。

配对器要求两组任务一一对应，检查来源、参数、初始消息、错误顺序、最终验收与发布版本，并比较重开后的验证观察值。渐进披露允许验收与发布之间查询工具描述。任一对不合格则不生成新文件。每行包含 provenance、initial、direct、recovery、errors 和 extraTurns。文件用于离线分析，原始候选文件保留在两组运行目录中。配对器依赖已记录的验收结果，不会再次启动原生工具。
