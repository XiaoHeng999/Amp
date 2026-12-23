# 17.24 PCB 只读工具、合成数据与验收

## 复现

从仓库根目录运行，使用 Node 22.19+ 的 22.x、现有 Host 依赖和 Python 3.12。生成和评测输出目录必须尚不存在。

```sh
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
source backend/.venv/bin/activate
(cd host && npm run build && node --test dist/test/pcb-*.test.js)
node --test evals/pcb-tools.test.mjs evals/pcb-suite.test.mjs
python -m unittest scripts.pcb.test_generate scripts.pcb.test_probe
mkdir -p evals/reports
python scripts/pcb/generate.py evals/reports/pcb-data --seed 42 --count 12
node evals/pcb-suite.mjs evals/reports/pcb-data evals/reports/pcb-report
python scripts/pcb/probe.py --output evals/reports/pcb-report/kicad-probe.json
```

最后一步属于 17.25.1。可用 AMP_KICAD_CLI 指向本机可信程序。仅查询版本和命令帮助，未找到程序或探测不完整时退出码为 2。即使探测通过也不计入 DRC/ERC。

## Host 查询与快照

将 AMP_PCB_READ 设为 1 后启动 Host。包含 readRoots 的普通计划步骤可通过 workspace.read 查询授权目录中的工程。强制输入检查和补丁草稿阶段不启用。目录授权要涵盖板文件和同目录依赖。移除环境变量可关闭 Pi 入口。

| 工具 | 参数 | 结果 |
|---|---|---|
| inspect_board | path，例如 src/demo.kicad_pcb | digest、boardDigest、格式版本、层、网络、位号、依赖、板框 |
| inspect_footprint | path、digest、reference | 精确匹配的封装、锁定状态、位置、角度和焊盘网络 |
| inspect_network | path、digest、network | 指定网络上的封装标识与焊盘号 |

位号重复时返回 ambiguous 和候选。摘要绑定文件清单，不仅依赖板文件内容。文件变化后重新调用 inspect_board 取得新 digest。位号和网络摘要各最多展示 100 项，工具返回上限 32 KiB。网络成员关系不能证明走线连通。

[工程读取](../../host/src/domains/pcb/project.ts)要求同名 .kicad_pro 和 .kicad_pcb，记录可选同名原理图、规则、库表和相对模型文件。拒绝链接和不安全路径，不解析外部变量或递归加载子原理图。单文件 32 MiB，合计 128 MiB，模型引用上限 512 个。快照生成后复核散列，避免旧文件与新依赖混合。

[结构化解析](../../host/src/domains/pcb/inspection.ts)主要覆盖带数字网络编号的 KiCad S 表达式子集。版本号按文件声明读取，未认证跨版本兼容性。[板框](../../host/src/domains/pcb/outline.ts)处理板级矩形、线、圆及三点圆弧。端点合并容差为 0.001 mm，曲线按不超过 3° 的弦段近似。极近交点、小特征和复杂轮廓需官方工具复核。未支持图元、封装内板框和超复杂输入保留 unsupported。闭合仅代表此算法的轮廓判定。SVG 按实际坐标生成，背面沿 X 镜像。标记带位号、焊盘、网络和图元提示，暂未接入桌面点击选中。焊盘标记表示中心点，不是铜皮实际外形。

## 合成与评分

[生成器](../../scripts/pcb/generate.py)循环构造矩形、四线、圆角、内槽、开口、负坐标、重复段、自交、不支持的多边形、重复位号、缺失模型及多区域共 12 种变体。全部为解析教学样例，未验证为可打开或可制造的 KiCad 工程。每题组的 task.json 记录输入摘要和 8 条指令，private/answers.json 从生成参数独立构造。只有允许的工程文件进入临时工作区。

[评测器](../../evals/pcb-suite.mjs)用固定 Host 策略分别查询工程概览、轮廓、J1 定位、焊盘网络、GND 成员、缺失位号、依赖清单和检查覆盖状态。逐题结果保存在 results.jsonl，含工具参数、观察、答案及耗时。summary.json 分组统计。另输出正反两面 SVG。输入错误仍保留 8 道失败记录。任何失败或预览异常导致非零退出码。独立的 Pi 注入流测试验证工具可见性、摘要传递和授权流程。没有付费推理或训练。

## 本机记录

Linux、Node 22.24.0、Blender 4.5.3（Host 回归）。KiCad CLI 探测为 unavailable。实际 DRC、ERC、元件移动与工程写回均未执行。

| 种子 | 工程数 | 题数 | 工具调用 | 通过 | SVG |
|---|---:|---:|---:|---:|---:|
| 42–53 | 12 | 96 | 144 | 96 | 24 |
| 200–223 | 24 | 192 | 288 | 192 | 48 |

换种子没有换模板。成绩属于固定执行策略的回归测试，不能推断独立工程或真实模型成功率。故障测试另行篡改项目配置及官方检查预期，24 题中 8 题项目错误、1 题答案错误、15 题通过。Host 全量检查通过 322 项，真实模型和 Windows 桌面专项跳过。另从仅含已提交文件的目录重建，12 项 PCB 单测及 3 项 Node 联调测试通过。Python 生成器与环境探测共 4 项通过。
