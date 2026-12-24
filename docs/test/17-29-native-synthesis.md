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

## 17.29C 交互复杂度对照

以下命令按同一批输入运行四档脚本，要求每档全部通过并且与直接组的验收结果相同。若有失败，请查对应目录的 summary.json，不能将失败样本剔除后比较。

```bash
set -e
root=evals/reports/native-levels
node evals/native-difficulty.mjs run evals/reports/1728f-split "$root" 42 2
for profile in direct target stale chain; do
  node evals/native-audit.mjs "$root/$profile" "$root/$profile-audit.json"
done
```

已有四组输出时可用 compare 复用原生执行记录。

```bash
cd evals/reports
node ../native-difficulty.mjs compare 1729a-native 1729c-target 1729c-stale 1729b-chain difficulty.json
```

|档位|注入场景|每题拒绝次数|额外成功规划次数|平均交互轮数|
|---|---|---:|---:|---:|
|0|直接执行|0|0|16|
|1|错误目标|1|0|17|
|2|过期审批|1|1|18|
|3|连续错误|4|1|21|

本次复用直接组和连续错误组，补跑中间两档。每档 36 题。轮数包含工具描述请求，calls 只统计工具调用。档位描述脚本规定的恢复步骤，模型实际难度仍需独立推理实验。

## 17.29D 单条轨迹验收

审计器保留原始轨迹为正例，对每条记录分别替换审批调用、改写审批决定、修改执行请求版本、修改执行返回版本、交换审批与执行、提前结束、修改发布版本、改写评分和篡改验收坐标或颜色。每次只施加一种变更。报告记录样本 ID、变更、判定和拒绝原因，出现误判时退出码非零。

连续错误组旧版单条检查误收 216/324 个变体。旧版配对比较还能额外发现两侧结果不一致，因此这一数字仅适用于单条检查。新版按调用顺序核对版本与审批，并从检查记录和生成参数计算目标位置或线性颜色。四组共 144 条原始轨迹全部通过，1296 条变体全部拒绝。测试范围限于指定的九类变更和 native-v1 脚本，未覆盖所有异常，也无法证明外部提交的记录真实可信。

## 17.29E 轨迹去重、来源检查与分组隔离

输入为已通过配对器验收的本地 native-v1 JSONL。质量检查负责来源与覆盖度，不替代执行验收。输出目录必须尚未创建。

```bash
base=evals/reports/1728f-split
pairs=evals/reports/1729-pairs.jsonl
node evals/native-quality.mjs "$base" "$pairs" evals/reports/quality
node evals/native-quality.mjs "$base" "$pairs" evals/reports/strict-quality --strict
```

- 精确去重递归排序 JSON 对象键，保留数组顺序和完整轨迹。仅保留完全相同记录的首行，在 removed 中记录行号。相同任务 ID 和恢复策略下内容冲突会阻止导出。
- 血缘检查读取三个原始包，校验其清单和工程文件，按分组、源任务、种子与索引重新生成变体，核对任务编号、参数、源摘要与指令。跨分组复用源编号、工程摘要或主文件摘要均阻止导出。
- 结构近似按直接轨迹中可见的检查结果和目标参数分组。PCB 忽略元件 UUID，保留目标位置、焊盘和网络信息。Blender 统一目标对象名，比较对象列表、材质、位置与依赖。该规则看不到未检查的几何细节，位置变化也可能掩盖其他相似性。结构近似只作提示，不自动删除。
- quality.json 的 domains 包含分组统计，distinctGoals 表示不同的结构与参数组合数。--strict 额外阻止跨分组的同结构同参数任务。拒绝时返回退出码 1，仅写报告。通过时额外导出 deduplicated.jsonl。

原 36 对样本中，PCB 和 Blender 各有 9 个源工程。Blender 只有 1 种观测结构和 2 个颜色目标，两组目标均跨分组重复，因此上面第二条命令预期返回 1。

### 生成目标参数隔离的对照集

```bash
node evals/native-isolated.mjs evals/reports/1728f-split evals/reports/isolated 42 1
```

每个领域按分组名称排序并划分 16 个参数槽，三组各占 5 个槽。组内按源 ID 排序分配，每个工程支持 1 至 5 个变体，组内槽位不足时循环使用。config.json 记录全局种子与数量，provenance.seed 记录各源的起始槽位。直接执行与连续注错均重新运行，配对并通过严格检查后导出 pairs.jsonl。不同运行的种子与源清单会影响分配，合并数据后应重新检查。各组仍可使用相同场景结构，评估新场景泛化需要额外的工程模板。

本次种子 42、每源 1 题的对照运行生成 18 对轨迹，严格检查通过。该批次与原 36 对样本规模不同。
