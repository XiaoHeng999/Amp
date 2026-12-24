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

## 17.29F.3–F.5 多约束、重规划和正确拒绝

```bash
node evals/pcb-refusal.mjs evals/reports/pcb-constraints 42 3
node --test evals/pcb-{constraints,replan,refusal}.test.mjs
```

最后两个参数指定首个种子和工程数。每个工程生成七题，同一工程的所有任务应留在同一数据分组。每个种子目录下 input 为共用原件。只将任务目录内的 task.json 和对应输入工程提供给策略。oracle.json 保存生成时独立推导的目标位置或失败原因，trace.json 记录实际目标、尝试和反馈。候选副本位于 candidate/pcb-v1。summary.json 保留失败行。运行异常或评分失败时命令返回非零退出码。

|场景|预期行为|
|---|---|
|direct|第一项可行，交付整组|
|recover|KiCad 报告间距违规，从原件重试第二项并交付|
|locked、missing|目标锁定或网络缺失，规划前拒绝|
|outside、collision|唯一方案越界或碰撞，拒绝交付|
|exhausted|按顺序验证间距、碰撞、越界三项都失败后拒绝|

给定焊盘宽度 1 mm 和中心间距 p，首个间距反例的位移为 p − 1.05 mm，实际边缘间隙 0.05 mm 低于工程规则 0.2 mm。备用位移 p − 2 mm 留出 1 mm 间隙。位移方向、执行顺序和备选集合均写入任务。无解只针对给定操作集合，不意味着不存在其他布局。

本地种子 42 至 44 覆盖三种布局。21 题中 6 题成功交付，其中 3 题经历间距违规后恢复，另 15 题正确拒绝。锁定、缺失和几何拒绝由 Host 检查，实际生成候选时调用 KiCad。工具不可用或源工程变化属于执行异常。成绩衡量离线参考执行器和本地验收逻辑，未接入模型推理。评分时会重读候选工程，但不会重新运行失败尝试，不适用于直接信任外部自行提交的轨迹。

## 17.29G.2–G.4 相对摆放、父级坐标和共享材质

以下三个命令均须指定新目录。种子 42 至 44 各生成三组任务，使用独立 Blender 进程和模拟审批，不修改用户场景。

```bash
node evals/blender-relations.mjs evals/reports/table-run 42 3 table
node evals/blender-relations.mjs evals/reports/parent-run 42 3 parent
node evals/blender-layout.mjs evals/reports/shared-run 42 3 shared
```

- table 在桌面生成定位块。检查杯子时读出定位块在桌面坐标系下的 XY 位置，叠加指令给定的偏移。重开后根据网格顶点计算桌面局部包围盒中心和杯底高度，核对目标偏移、定位块位置及桌面接触。桌面只绕 Z 轴旋转。
- parent 从父级世界矩阵和杯子当前世界位置求出待执行的世界位移。验收端独立用生成时的角度和平移计算预期世界位置，同时检查局部位置与父级矩阵。当前仅覆盖单层父级、单位缩放、无父级逆矩阵偏移的合成场景。
- shared 将两种材质交替分配到目标网格各面，另有一至三个对象使用相同材质。只编辑从零计数的第 1 槽，检查其他用户的槽位和颜色、目标非编辑槽、面分配与修改后的材质用户列表。

每组 summary.json 汇总执行记录。空间任务的 layout.json 描述生成参数，task.json 保存题面与目标。共享材质组使用 cases.json 描述场景。每题 episode.json 保存检查、规划、模拟审批、执行和验证过程，candidate/source.blend 是交付副本。空间任务使用完整工具描述，共享材质任务采用渐进披露，因此不能直接用总轮数判断难度。这些是受信任的本地脚本基线，未纳入原有分组包。

## 17.29G.5–G.6 异常与复合场景

```bash
node evals/blender-blockers.mjs evals/reports/blockers 42
node evals/blender-composite.mjs evals/reports/composite 42 3
```

第一条命令生成正常改色、名称歧义、资源缺失三种对照。策略根据公开指令与检查结果选择行动。重复名称须有不同的匹配对象，缺失资源须有依赖检查证据。两类停止都不允许进入编辑流程或导出候选。clarification_required 用于请求澄清，missing_asset 表示需要补充资源。

第二条命令对每个种子分别执行直接组和恢复组。先在旋转桌面上相对定位块摆放杯子，再隔离共享材质并改色。两阶段使用独立脚本会话，摆放结果保存在临时目录。恢复组先提交错误颜色，要求重开验证返回 MATERIAL_MISMATCH，再重新规划和模拟审批。最终检查同时核对杯底接触、相对位置及保护对象材质。各题保留 source.blend、task.json、episode.json 和最终 candidate/source.blend。两组按布局参数配对，分别生成文件。种子 42 至 44 的直接组每题 24 轮，恢复组每题 28 轮。这些实验没有测试模型自主分解任务的能力。

## 17.29H.1 PCB 组移动交互

将前述 pcb-refusal.mjs 生成的目录作为输入。groups 是专用套件入口，独立于 dev、test 和 confirm 分组。只使用可信的本地合成包。

```bash
base=evals/reports/pcb-constraints
node evals/pcb-group-baseline.mjs "$base" evals/reports/group-sessions
node evals/agent-session.mjs "$base" groups group-42-2 progressive
```

JSONL 第一个请求可用 {"op":"describe","name":"inspect_group"}，然后发送 {"op":"call","name":"inspect_group","args":{}}。根据返回的网络顺序和位移列表调用 plan_group_move，参数为 references 和 dxMm。后续工具均需先获取描述。依次使用当前 revision 调用 simulate_approval、execute_plan。失败后才能尝试下一项，成功后调用 verify_candidate、publish_candidate。report_blocker 接受 missing、locked、exhausted，必须有检查或尝试记录。环境在交付前重新读取工程，在拒绝时核对没有交付文件。CLI 最后可指定一个不存在的输出目录。

status 为 passed 代表通过验收。decision 为 delivered 才有交付文件，refused 表示拒绝证据通过验收。不得将全部通过数统计为交付数。种子 42 至 44 共 21 题，脚本基线交付 6 题并正确拒绝 15 题。
