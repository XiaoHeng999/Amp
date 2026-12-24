# 17.29F/G 参数化原生工程

使用 [17.28H 原生环境](17-28h-native.md)，先构建 Host 并设置 KiCad CLI、pcbnew Python 和 Blender 路径。以下命令从仓库根目录运行，使用不存在的输出目录。只使用本地合成工程。

```bash
node evals/pcb-layout.mjs evals/reports/board-example 42
node evals/pcb-group.mjs evals/reports/board-groups 42 3
node evals/blender-layout.mjs evals/reports/scene-groups 42 3
```

后两条命令的数字分别为起始种子和任务数量。种子按顺序递增。

## PCB 工程与组移动

种子余数决定单排、网格或错列布局。每板有 4 至 6 个单焊盘元件，最后一个锁定。间距在 7 至 10 毫米间变化，板框随布局调整。网络各自独立，未生成走线或原理图。每 12 个种子会重复布局，UUID 变化不代表新结构。

每题 input 保存源工程，task.json 给出目标网络与统一位移，reference.json 记录参考步骤、坐标、DRC 增量和摘要。候选工程在 candidate 下。评测端可将选出的位号数组交给 moveGroup，核对每个网络唯一的未锁定目标。参考执行器在临时目录按顺序调用 Host，要求每一步通过规划和 DRC，最后核对全部元件及源摘要。任何中间步骤失败都不会导出部分候选。需要同步交换位置才能成立的方案超出此执行器范围。该功能用于离线样本合成，未加入在线审批工具。

## Blender 场景

按种子生成立方体、圆柱或球体，分别搭配 0、1、2 个邻件。球体带父级，目标和保护对象共享初始材质。cases.json 保留生成参数。每题保存 source.blend、episode.json 和 candidate/source.blend。使用 B02 脚本策略检查依赖与对象，执行模拟审批、改色、重开验证和交付。原有无 layout 字段的场景继续使用原生成路径。

这些独立套件没有自动并入 17.28F 数据分组。复用数据时仍需按结构与任务目标检查重叠。

```bash
node --test evals/{pcb-layout,pcb-group,blender-layout}.test.mjs
```
