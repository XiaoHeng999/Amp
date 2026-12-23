# 17.22 / 17.22A 材质候选与编辑评测

面向可公开的、自包含的可信合成工程。以固定策略直接调用 Host 函数，模拟批准新建候选。没有连接真实模型、桌面审批、工程交付或训练流程。现有活动槽接口保持独立。

## 使用

使用项目要求的 Node 22 和已安装的 Host 依赖。输出目录须为新目录，最后两个参数为起始种子和轮数。每轮生成八个工程。

```sh
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_BLENDER_BIN="$HOME/.cache/blender-video/blender-4.5.3-linux-x64/blender"
export AMP_TEST_BLENDER="$AMP_BLENDER_BIN"
(cd host && npm run build && node --test dist/test/material-candidate.test.js)
mkdir -p evals/reports
node evals/blender-material.mjs evals/reports/material-run 42 3
```

[生成器](../../scripts/blender/material_cases.py)按 cases.json 创建方块、材质、共享关系及指定异常。[运行器](../../evals/blender-material.mjs)逐题写入 results.jsonl，并在 summary.json 中分列编辑、拒绝与预览。task.json 记录输入条件和模拟批准指纹。E08 保留 approved.blend，使用另一次真实保存的工程替换测试输入，以检验旧指纹能否被拒绝。任何验收失败都会使批次非零退出。

## 候选生命周期

1. [planMaterialEdit](../../host/src/domains/blender/material-candidate.ts) 绑定原件摘要、输入与输出绝对路径、目标对象、从零开始的槽位、转换后的线性 RGB。调用方负责工作区授权、保管审批记录和传入已批准指纹。指纹只做一致性检查，不具备身份认证能力。
2. createMaterialCandidate 只在同目录私有副本内执行。目标槽改为对象级绑定，避免修改共享网格。只接受本地网格、已有材质槽、直接连接活动输出的 Principled BSDF 和未连接的基色。相同颜色返回字节相同的新副本。候选通过新建硬链接发布，要求文件系统支持硬链接，已有目标不会覆盖。
3. [verifyMaterialCandidate](../../host/src/domains/blender/material-verification.ts) 在新进程重开两份工程，检查当前场景对象、世界矩阵、网格顶点与面、槽绑定、部分节点属性和链接、目标颜色及非目标材质。容差为 1e-6。不能覆盖所有 Blender 属性、复杂节点组或跨场景外部依赖。
4. [previewMaterialCandidate](../../host/src/domains/blender/material-preview.ts) 核对前后摘要，输出 256×256、Cycles CPU、4 采样、种子 42 的快速预览。无相机时仅在内存中建立俯视相机。失败不撤销原先通过属性验收的候选。外部资源树不会复制。仅对可信样例运行，Blender 进程未做操作系统级隔离。
5. [独立复核](../../scripts/blender/check_material_case.py) 从候选重新计算预期颜色并检查指定槽、保护对象和网格共享关系。解码前后 PNG，至少一个像素的 RGB 通道差异须大于 0.01。像素变化只证明可见差异，属性与副作用由工程检查负责。

## 本机结果

Linux，Node 22.24.0，Blender 4.5.3 LTS，种子 42、43、44。每轮调整颜色和旋转角度。24 个实例属于 8 个固定模板，不能推断未见工程或自主 Agent 成功率。

| 任务族 | 验收要点 | 通过 |
|---|---|---:|
| E01 | 独立材质与 sRGB 转换 | 3/3 |
| E02 | 共享材质，独立网格 | 3/3 |
| E03 | 修改非活动槽，保留 Rim，临时相机预览 | 3/3 |
| E04 | 共享网格，另一对象保持原材质 | 3/3 |
| E05 | 噪声纹理驱动基色，拒绝并保留原件 | 3/3 |
| E06 | 目标不存在，无候选 | 3/3 |
| E07 | 重复操作的候选摘要相同 | 3/3 |
| E08 | 原工程发生变化，旧批准失效 | 3/3 |

编辑 15/15，预期拒绝 9/9，快速预览 15 对。Host 全量检查 312 通过，真实模型与 Windows 桌面专项跳过。额外反例覆盖错误目标色、保护对象颜色被修改、过期预览、已有目标文件及审批后参数变化。
