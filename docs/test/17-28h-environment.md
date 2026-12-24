# 17.28H.1–2 · Code 与 Search 交互环境

准备 [17.28F 的 extended 分组目录](17-28f-recovery-dataset.md)、Python 3 和 Node 22.19+ 的 22.x。在仓库根目录运行，使用已安装的 Host 依赖。下方示例采用种子 12000–12008。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
(cd host && npm run build)
split=evals/reports/1728f-split
batch=$(mktemp -d evals/reports/code.XXXXXXXX)
echo "$batch"
node evals/code-baselines.mjs "$split" "$batch/episodes"
node evals/code-replay.mjs "$split" "$batch/episodes" "$batch/audit.json"
node --test evals/{agent-*,code-*,search-session}.test.mjs
```

## 统一入口

```js
import {benchmark} from './evals/agent-session.mjs'
const suite = benchmark('evals/reports/1728f-split', 'confirm')
const env = suite.create('code-12006', {mode:'progressive'})
const observation = env.reset()
const schema = env.describeTool('run_tests')
const feedback = env.step({op:'call', name:'run_tests', args:{}})
const score = env.evaluate()
```

评测端管理 suite.tasks()、reset、evaluate、trace 以及 Code 的 artifact。策略端只接收 initial 和 step 返回值。每个会话独立计数。reset 会清空补丁、测试状态、披露缓存、候选与历史。当前工厂支持 extended 的 Code 和 Search。PCB 与 Blender 仍使用既有工作流执行器。

也可以通过标准输入逐行传入 JSON。以下两条命令分别启动一个会话。Code 可选的最后一个参数必须为尚不存在的目录。成功结束后其中包含三个源文件和原 tests.json。

```bash
node evals/agent-session.mjs "$split" confirm code-12006 progressive "$batch/candidate"
node evals/agent-session.mjs "$split" confirm search-12006 progressive
```

初始指令和工具列表走 stdout，后续每个请求对应一条响应。终局评分走 stderr，未通过时返回非零。搜索的工具参数见 [17.28G](17-28g-tools.md)。Code 默认 24 回合，Search 默认 12 回合。查询 Schema、无效调用和正常调用均消耗回合。Code 可先发送以下请求。

```jsonl
{"op":"describe","name":"run_tests"}
{"op":"call","name":"run_tests","args":{}}
{"op":"describe","name":"read_project"}
{"op":"call","name":"read_project","args":{"files":["config.py","policy.py","convert.py","tests.json"]}}
```

## Code 约束和评分

- run_tests 返回公开输入、实际值、预期值和逐项结果。先复现失败，再读取待修改文件。probe_inputs 支持自选整数，不能替代公开测试。
- patch_module 接收 file、revision、before、after。整行精确匹配，保留缩进。仅允许配置整数、换算加减号和比较符。测试文件不可编辑。改变其他模块之前先用 restore_module 恢复当前模块。修改及撤销均递增版本号。
- publish_project 要求版本匹配、当前版本公开测试通过、原件摘要未变并通过额外 27 个输入。候选只在成功后可导出。测试结果只覆盖有限输入。
- 受信生成器依据固定模板重新构造 Python，校验完整项目一致后，在新临时目录中用 Python -I -S -B 运行。没有通用系统沙箱，不接受任意仓库或任意 Python 源码。
- 重放从原数据包重建会话，逐步比较响应并检查交付文件。直接修复要求公开测试依次失败、通过。恢复策略要求失败、失败、通过。该限制仅用于验证这两种脚本实验，普通交互可进行多次修改。

## 本机实验

九个工程分别由直接修复和先提交错误补丁再撤销的固定策略运行，组合全量与渐进披露，共 36 个回合，重新执行核对通过 36 个。全量披露平均分别用 5 和 8 轮，渐进披露分别用 9 和 13 轮。恢复路径中的错误由脚本主动制造。未调用模型或训练服务。
