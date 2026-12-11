# 03 · 用固定执行器推进和恢复任务

对应[实施路线](../implementation_plan.md) 2.2–2.4。

**前置依赖**　02 能创建任务、重启并查询事件。

**交付行为**　一次等待结束旧 Run，用户回复后在同一 Task 下开始新的 Run。

## 基本功能点

### 开始与等待

- [x] **03.01 启动 Run**（Host 编排）。为就绪步骤创建执行记录。
  - 前置　02.06、02.08
  - 验收　启动后查到触发原因和进行中的 Run。
- [x] **03.02 唯一执行权**（Host 存储）。并发启动时只允许一个执行者。
  - 前置　03.01
  - 验收　同时启动同一步骤，只有一个活跃 Run。
- [x] **03.03 固定问题**（固定执行器）。让样例步骤提出可预测的问题。
  - 前置　03.01
  - 验收　两次独立运行产生相同问题文本。
- [x] **03.04 进入等待**（Host 编排）。事务内保存问题、检查点并结束本次 Run。
  - 前置　03.03
  - 验收　等待状态含问题 ID、步骤和转换原因。
- [x] **03.05 重启找回问题**（Host 恢复）。启动时重新加载等待记录。
  - 前置　03.04
  - 验收　停启后问题 ID 不变，未新增 Run。

### 继续与结束

- [x] **03.06 消费回复**（Host 命令处理）。在同一事务消费有效问题并开始后续 Run。
  - 前置　03.02、03.04
  - 验收　回复一次，两条 Run 属于同一 Task。
- [x] **03.07 重复回复**（Host 命令回执）。返回同一请求已提交的结果。
  - 前置　03.06
  - 验收　将同一回复连发两次，后续 Run 只有一个。
- [x] **03.08 迟到回复**（Host 状态校验）。拒绝新的请求再次消费旧问题。
  - 前置　03.06
  - 验收　换请求 ID 回复已消费的问题，任务版本不变。
- [x] **03.09 步骤验收**（Host 验收）。符合样例条件时提交完成事件。
  - 前置　03.06
  - 验收　缺少规定输出时步骤仍待完成，提供输出后可完成。
- [x] **03.10 取消任务**（Host 编排）。持久化取消状态并收回执行权。
  - 前置　03.01
  - 验收　取消后到达的旧 Run 结果不能完成任务。
- [x] **03.11 记录失败**（Host 编排）。把执行错误写入失败事件。
  - 前置　03.01
  - 验收　样例执行器报错后可查询 Run 和原因。
- [x] **03.12 中断检查点**（Host 恢复）。在执行中断后读取最后确认的步骤。
  - 前置　03.04、03.09
  - 验收　重启后从已保存位置继续，已完成步骤的记录仍为一份。

## 可观察的通过条件

一个 Task 共有两个 Run。重发相同请求返回原结果，迟到的另一条回复可解释，事件可还原等待、继续和完成。

## 下单接手所需记录

交接固定执行器入口、回复样例和查询结果。04 用同一方式保存等待审批。

## 实施记录（2026-12-11）

- 固定执行器位于 `host/src/tasks/fixed-executor.ts`。目标为 `Write report` 时问题固定为 `任务“Write report”：请回复以“交付内容：”开头的报告正文。`；有效回复样例为 `交付内容：正文`。目标 `fixture:fail` 用于复现失败事件。
- 独立 Host 用 `npm --prefix host run build` 后执行 `node host/dist/src/main.js --data-dir /tmp/amp-03-data --port 0` 启动；Node 需为 22.19+。读取启动首行 JSON 中的 URL，下文用 `$URL` 表示。所有请求带 `x-amp-workspace: one`。
- 创建：`curl -H 'x-amp-workspace: one' -H 'content-type: application/json' -d '{"version":1,"command":"task.create","requestId":"create-1","goal":"Write report"}' "$URL/commands"`。记下返回的 `taskId` 为 `$TASK_ID`。启动：`curl -H 'x-amp-workspace: one' -H 'content-type: application/json' -d "{\"version\":1,\"command\":\"task.start\",\"requestId\":\"start-1\",\"taskId\":\"$TASK_ID\"}" "$URL/commands"`。记下 `questionId` 为 `$QUESTION_ID`。
- 关闭并用同一数据目录重启 Host。查询 `curl -H 'x-amp-workspace: one' "$URL/tasks/$TASK_ID/questions"` 可见同一问题 ID；`/tasks/$TASK_ID/runs` 此时只有一条 `waiting` Run。回复：`curl -H 'x-amp-workspace: one' -H 'content-type: application/json' -d "{\"version\":1,\"command\":\"task.reply\",\"requestId\":\"reply-1\",\"questionId\":\"$QUESTION_ID\",\"answer\":\"交付内容：正文\"}" "$URL/commands"`。原请求重发返回同一回执；改用 `reply-2` 会得到 HTTP 409 `QUESTION_NOT_OPEN`。
- 查询 `/tasks/$TASK_ID` 得到 `status: completed`；`/tasks/$TASK_ID/runs` 恰有两条 Run，原因分别为 `user_start` 和 `reply:$QUESTION_ID`；`/tasks/$TASK_ID/events?after=0` 依次包含创建、启动、等待、继续、完成五条事件。`host/test/resume.test.ts` 的 HTTP 测试复现了重启及上述查询。取消命令为 `task.cancel` 加 `taskId`，失败样例通过 `fixture:fail` 目标启动。
- 检查：Host 类型检查、ESLint、全量单测和生成 JS 语法检查均通过（31 个测试）。03 的状态机为固定单步骤样例；04 将沿用问题、回执、Run 与检查点结构保存审批。
