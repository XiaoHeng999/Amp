# 02 · 从 Desktop 创建并找回任务

对应[实施路线](../implementation_plan.md) 1.2–1.4、2.1、2.5。

**前置依赖**　01 的 A 通过，有可重启的 Host 和稳定数据目录。

**交付行为**　用户创建任务后，重启应用仍能看到同一 Task ID 和最后事件。

## 基本功能点

### 协议和存储

- [x] **02.01 创建命令**（contracts/）。定义创建请求与返回样例。
  - 前置　01.04
  - 验收　给出目标和请求 ID，可解析出返回的 Task ID。
- [x] **02.02 协议版本**（Host 命令入口）。拒绝未知命令版本。
  - 前置　02.01
  - 验收　发送未知版本得到稳定错误码。
- [x] **02.03 初始化数据库**（Host 存储）。在数据目录应用首版 SQLite 迁移。
  - 前置　01.03
  - 验收　同一目录连续启动两次，已有数据可读。
- [x] **02.04 任务表**（Host 迁移）。保存目标、工作区及任务版本。
  - 前置　02.03
  - 验收　插入样例后按主键读回原字段。
- [x] **02.05 步骤表**（Host 迁移）。以外键关联步骤与任务。
  - 前置　02.04
  - 验收　为不存在的任务添加步骤得到约束错误。
- [x] **02.06 运行表**（Host 迁移）。保存一次 Run 的触发原因和所属步骤。
  - 前置　02.05
  - 验收　从样例 Run 可定位到对应 Step 和 Task。
- [x] **02.07 任务事件**（Host 事件存储）。分配任务内唯一递增序号。
  - 前置　02.04
  - 验收　同一 Task 的两条记录依次读出，重复序号被拒绝。

### 命令与查询

- [x] **02.08 事务创建**（Host 命令处理）。一起提交 Task、创建事件与命令回执。
  - 前置　02.01、02.04、02.07
  - 验收　在提交前模拟失败，三者均未提交。
- [x] **02.09 重复创建**（Host 请求回执）。按照工作区与请求 ID 返回原创建结果。
  - 前置　02.08
  - 验收　同一请求发两次得到同一 ID，数据库只有一条创建事件。
- [x] **02.10 载荷冲突**（Host 请求回执）。同一键收到不同目标时返回冲突。
  - 前置　02.09
  - 验收　修改目标并复用请求 ID，原任务内容保持原值。
- [x] **02.11 按 ID 查询**（Host 查询接口）。按连接所属工作区读取任务快照。
  - 前置　02.08
  - 验收　当前工作区可读，另一工作区无法读取该 ID。
- [x] **02.12 按游标读事件**（Host 查询接口）。读取指定序号之后的事件。
  - 前置　02.07、02.11
  - 验收　输入第一条序号，仅返回后续事件。

### 桌面入口

- [x] **02.13 界面创建**（Electron 桥接与 React 表单）。从目标输入框提交创建命令。
  - 前置　02.08、01.06
  - 验收　提交一次，页面出现 Host 返回的 Task ID。
- [x] **02.14 显示最新事件**（Desktop 任务页）。读取最新事件并显示序号和内容。
  - 前置　02.12、02.13
  - 验收　页面与 Host 对该 ID 的最后一条记录一致。
- [x] **02.15 保存最近任务**（Desktop 本地状态）。持久化最近打开的 Task ID。
  - 前置　02.13
  - 验收　重开程序可读取退出前的 ID。
- [x] **02.16 重新连接**（Desktop 连接处理）。连接恢复后按最近 ID 重新查询。
  - 前置　02.11、02.14、02.15
  - 验收　停启 Host 和 Desktop，界面显示同一 ID 和事件。

## 可观察的通过条件

页面恢复相同 ID、seq、文本；查询只返回一个 Task 和一条创建事件；未知版本有明确错误。

## 下单接手所需记录

交接协议样例、数据目录、重启方式及只读查询步骤。03 沿用创建命令和同一事件序号规则。

## 实施记录（2026-12-11）

- 入口：`host/src/task-api.ts` 提供 `POST /commands`、`GET /tasks/:id`、`GET /tasks/:id/events?after=N`；`host/src/tasks/task-service.ts` 处理事务与查询；`host/src/storage/database.ts` 在数据目录创建 `amp.sqlite`。Desktop 的主进程通过 `desktop/electron/task-client.ts` 调用 Host，preload 只暴露创建、任务查询和事件查询，页面在 `desktop/src/main.tsx`。创建协议样例位于 `contracts/examples/`。
- 数据目录：独立 Host 使用 `--data-dir` 指定目录；Desktop 使用 Electron `app.getPath('userData')`。最近 Task ID 存在页面的 `localStorage` 键 `amp.recentTaskId`，任务和事件存在同目录的 `amp.sqlite`。协议版本为 `1`，未知版本返回 HTTP 400 `{"code":"UNSUPPORTED_VERSION"}`；重复 `requestId` 与目标不同返回 HTTP 409 `{"code":"REQUEST_CONFLICT"}`。Desktop 当前工作区为 `default`。
- 重启复现：用 Node 22.19+ 执行 `npm --prefix host run build`、`npm --prefix desktop run electron:dev`，页面输入目标并创建，记录 Task ID、事件序号和文本；关闭后以相同数据目录重开 Desktop，页面会按最近 ID 查询任务和事件。也可运行 `npm --prefix desktop run pack:linux`，再执行 `xvfb-run -a npm --prefix desktop run smoke:task -- "$PWD/desktop/release/linux-unpacked/amp-desktop" /tmp/amp-02-task-smoke.json`。
- 只读查询：独立启动 Host（不设置 `AMP_HOST_TOKEN`）后，从首行 JSON 取得 URL，执行 `curl -H 'x-amp-workspace: default' "$URL/tasks/$TASK_ID"` 和 `curl -H 'x-amp-workspace: default' "$URL/tasks/$TASK_ID/events?after=0"`。后者只返回序号大于游标的事件。Desktop 启动 Host 时会生成一次性令牌并通过 `Authorization: Bearer` 提交任务请求；直接向该 Host 查询会得到 `UNAUTHORIZED`，且令牌不暴露给渲染页面。
- 检查结果：`npm --prefix host run check` 全通过（17 个测试）；`npm --prefix desktop run check`、`npm --prefix desktop test`（14 个测试）、`npm --prefix desktop run build`、`npm --prefix desktop run syntax` 全通过。Linux 打包冒烟 `smoke:package` 通过；`smoke:task` 在真实打包页面创建并重开后恢复同一 ID 与事件，数据库中只有一条任务和一条创建事件。样例报告为 `/tmp/amp-02-task-smoke.json`，其 Task ID 为 `6be9c58e-d1de-4484-acd7-89d0875a231a`，最后事件为 `#1 任务已创建：打包重启恢复验收`。Windows 实机页面验收仍待目标环境执行。
