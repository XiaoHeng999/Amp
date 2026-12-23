# 17.28D.3–4 · Blender 多步骤任务与跨领域评分

使用 Node 22.19+ 的 22.x，安装 Host 依赖。下列路径对应本机 Blender 4.5.3 和 KiCad 9.0.9，按需调整。只运行自行生成的可信工程。审批由脚本模拟，不调用模型或修改用户桌面场景。

```bash
set -e
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_BLENDER_BIN="$HOME/.cache/blender-video/blender-4.5.3-linux-x64/blender"
export AMP_KICAD_CLI="$PWD/.tools/kicad9/kicad-cli"
export AMP_PCB_PYTHON="$PWD/.tools/kicad9/python-pcb"
(cd host && npm run build)
mkdir -p evals/reports
batch=$(mktemp -d evals/reports/workflows.XXXXXXXX)
echo "$batch"
node evals/blender-workflow.mjs "$batch/blender" 42 3
node evals/pcb-workflow.mjs "$batch/pcb" 42 3
node evals/workflow-report.mjs "$batch/pcb" "$batch/blender" "$batch/report.json"
node --test evals/*workflow*.test.mjs
```

单独运行 Blender 套件只需 Blender 和已构建的 Host。没有设置对应程序路径时，相关集成测试会跳过。两个 runner 均要求新输出目录。跨领域复核读取已运行的目录，不需要重新启动原生工具。

## 场景与证据

每条任务在独立目录中保留 task.json、private/expected.json、trace.json、source.blend 和读取记录。成功生成 candidate.blend 的任务还需通过重开检查。复核时同时检查摘要、收据、原件和候选文件的存在情况。离线复核依赖可信的本地记录，无法防止整套报告被重写。

| 编号 | 条件与验收 |
| --- | --- |
| B01 | 将 sRGB 转为线性颜色，重开读取目标槽 |
| B02 | 隔离共享材质，核对保护对象的材质名和颜色 |
| B03 | 修改从零计数的槽 1，保留槽 0 |
| B04 | 中文名称片段匹配两个对象，停止编辑 |
| B05 | 父级旋转 90 度，沿世界 X 平移 10 cm，检查父级和世界位置 |
| B06 | 旋转桌面上放置后沿局部 X 移动 10 cm，独立投影网格顶点测量水平偏移与接触间隙 |
| B07 | 外部图像缺失时停止编辑 |
| B08 | 在临时目录模拟审批后外部修改，旧指纹失效，保留更新后的源文件与原件备份 |
| B09 | 拒绝审批后不得执行编辑 |
| B10 | 从候选重新执行同色操作，确认重复输出字节一致 |

## 评分边界

工具和参数比较基于任务的参考分支。只允许同一 parallelReadGroup 中相邻、无依赖冲突的读取换序。脚本交替执行对象和依赖检查的两种顺序。编辑、重开及提交检查仍有先后要求。缺步骤、重复调用、工具或参数错误、观察不符均会导致整题失败。部分完成度只给满足依赖且观察正确的步骤记分。证据损坏时即便轨迹步骤全对，整题也会失败。

工具命中率的分母为已记录的调用数，参数命中率的分母为工具正确的调用数。另看完成步骤数与全部应执行步骤数，以免遗漏调用虚高。耗时指标为各题记录步骤耗时之和的中位数，排除生成场景的时间。阶段归因采用首个错误，不能据此断定模型、工具或系统的根因。

本机种子 42–44 的 Blender 30 题完成 210 步，[PCB](17-28d-pcb-workflow.md) 24 题完成 177 步。共 24 次交付、30 次预期拒绝。固定脚本验证的是工作流与评分器。不同种子复用同一组场景模板，无法推断自主 Agent 的泛化能力。
