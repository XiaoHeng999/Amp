# 17.23 Blender 空间布局与多步事务

在本机可信、自包含的合成工程上验证固定执行策略。脚本直接调用 Host 函数，模拟审批。没有连接模型、工作台或自动交付。每个种子生成同一模板的一个桌面工程，包含带父级的杯子、矩形桌面、相机和灯光。桌面位置及角度随种子变化。

## 复现

在仓库根目录使用 Node 22.19+ 的 22.x 和已安装的 Host 依赖。给每次评测指定一个新目录。

```sh
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export AMP_BLENDER_BIN="$HOME/.cache/blender-video/blender-4.5.3-linux-x64/blender"
export AMP_TEST_BLENDER="$AMP_BLENDER_BIN"
(cd host && npm run build && node --test dist/test/spatial.test.js)
mkdir -p evals/reports
node evals/blender-spatial.mjs evals/reports/spatial-run 42 3
```

[场景生成器](../../scripts/blender/spatial_scene.py)产生原件和设计参数。[运行器](../../evals/blender-spatial.mjs)的末两个参数是起始种子与工程数。每个工程生成 11 个 task.json，成功的候选另存为 S01.blend 等，并产出 receipt.json。S02 额外输出同机位快速预览。results.jsonl 记录各题预期、实际结果、耗时和位置误差。summary.json 分开统计编辑和拒绝。生成环境错误会中止批次，不能当作通过。

## Host 接口

[planSpatialEdit](../../host/src/domains/blender/spatial-plan.ts) 校验参数，绑定输入路径、输出路径、原件摘要、对象、操作顺序和最终约束。可信调用方负责工作区授权及保存批准记录。指纹只能检查参数和原件的一致性。禁止把已批准指纹交给模型控制。下面为 S02 请求示例。

```json
{
  "source": "/project/source.blend",
  "destination": "/project/S02.blend",
  "object": "杯子",
  "steps": [
    {"op":"place","reference":"桌面"},
    {"op":"move","frame":"reference","reference":"桌面","meters":[0.1,0,0]}
  ],
  "checks": [
    {"kind":"contact","reference":"桌面"},
    {"kind":"planar","reference":"桌面","meters":0.1},
    {"kind":"visible","camera":"主相机"}
  ],
  "toleranceMeters": 0.00001
}
```

[createSpatialCandidate](../../host/src/domains/blender/spatial-transaction.ts) 在临时副本中按序操作，第二个 Blender 进程重开候选，复核位姿、指定约束和受保护字段。使用同目录硬链接创建新文件，不覆盖旧文件。失败清理本次临时目录，不撤销之前的候选。原件上限 64 MiB，单进程超时 30 秒。受保护字段覆盖当前场景对象名称、父级、网格坐标及面、材质绑定名称和非目标对象变换，无法覆盖所有 Blender 属性。无操作系统级沙箱。

- 世界、目标局部或指定参考系必须显式选择。位移用米，角度用度，旋转和正比例缩放以目标原点为中心。存在歧义时调用方应先询问，工具拒绝未知轴和坐标系。父级导致无法表达的剪切变换会拒绝。
- 对齐和距离以参考轴下求值网格的包围中心定义。planar 取 XY 平面，distance 取三维距离，offset 保留符号。放置只支持无倒角矩形实体的局部 +Z 表面。支撑范围不完整时返回无法判定。该实现没有通用碰撞检测、动态物理或复杂曲面求解。
- visible 要求全部网格顶点位于透视或正交相机画幅和裁剪范围内，并从最多 128 个面中选择朝向相机的面心做遮挡抽样。零有效样本拒绝。抽样可能漏掉局部遮挡，透明度与最终渲染可见性没有逐像素验证。

## 验收数据

Linux、Blender 4.5.3 LTS、Node 22.24.0。种子 42–44，各工程共享 11 个任务。33/33 通过，15 次编辑、18 次正确拒绝。Host 全量检查 317 通过、0 失败、2 跳过（外部模型、Windows）。本次分数只说明受控工具和验收行为。

| 任务 | 核验内容 | 结果 |
|---|---|---|
| S01 | 桌面居中和接触 | 3/3 |
| S02 | 先居中，再沿桌面 X 移动 10 cm，保持可见 | 3/3 |
| S03 | 绕世界 Z 旋转 90 度后重新居中 | 3/3 |
| S04 | 高度加倍，核验三维中心距 | 3/3 |
| S05 | Y 对齐，保留 X 偏移 15 cm | 3/3 |
| S06–S08 | 悬空、穿透、超出支撑范围 | 9/9 |
| S09–S11 | 出框、距离不符、第二步参考对象缺失 | 9/9 |

种子 42 的 S02 桌面旋转 30 度。第二步世界位移约为 (8.6603, 5, 0) cm，底面间隙约为 −3.73×10⁻⁹ m。69 条有效采样射线中无阻挡。首轮评分器忽略桌面旋转导致 5 个正例误拒，修复后按桌面轴对杯口与杯把分别计算投影，保留原 10⁻⁵ m 位置容差。专项测试另覆盖世界和局部轴、单位转换、相机前景遮挡、旧批准、已有候选保护与失败后清理。
