# 17.28H 四领域多轮评测

使用 Node 22.18+、已生成的 17.28F 三分组包和本地 Host 构建。AMP_KICAD_CLI、AMP_PCB_PYTHON、AMP_BLENDER_BIN 分别指向 KiCad CLI、可导入 pcbnew 的 Python 和 Blender。仅运行可信合成任务。输出目录必须尚未创建。

```bash
base=evals/reports/1728f-split
for variant in direct recover; do
  out=evals/reports/1728h-four-$variant
  node evals/interactive-benchmark.mjs "$base" "$out" progressive "$variant"
  node evals/episode-report.mjs "$out"
done
```

打开各目录 index.html，按任务 ID、分组、错误码或“恢复后通过”筛选。summary.json 保留策略异常，逐题 episode.json 保存初始消息、工具交互和评分。报告包含完整轨迹，分享前检查内容。恢复标签表示出现工具错误或补丁后测试失败且最终通过，不能据此推断模型理解了错误。Code 初始测试失败不计为补丁失败。

|领域|直接执行轮数|恢复组轮数|恢复组行为|
|---|---:|---:|---|
|Code|81|117|错误补丁后运行测试、回退并修复|
|Search|54|54|相同检索策略作为对照|
|PCB|144|180|触发 KiCad clearance 后重新规划|
|Blender|144|180|错误颜色在重新打开候选文件时被检出，再修改|

本地 progressive 每领域 9 题，两个脚本各通过 36/36。轮数含工具描述请求。脚本依赖已知模板，故意注入错误，仅用于验证环境。主包 Blender 只覆盖 B02 材质，其他场景可通过 blender-session.mjs 的 openBlenderFixture 单独测试。

## 接入策略

从 evals/interactive-benchmark.mjs 导入 runInteractive，传入第三个参数 {mode, policy}。异步 policy({initial, step}) 逐轮 await step(request)，根据返回的 done 停止。回调与评测器在同一进程，仅适用于可信代码。独立客户端可用下列 JSONL 入口，每行一个请求。

```bash
node evals/agent-session.mjs evals/reports/1728f-split confirm pcb-12006 progressive
```

先用 {"op":"describe","name":"inspect_board"} 查询参数，再用 {"op":"call","name":"inspect_board","args":{"stem":"demo"}} 检查板子。PCB 和 Blender 每个计划版本均需模拟审批，一次执行消耗一次审批。验证通过才可发布候选副本。直接调用会话 API 时在 finally 中执行 env.close() 释放临时目录。模拟审批只用于评测环境。
