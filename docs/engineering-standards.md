# Amp 目录与编码规范

适用于逐步实施手册中的全部工单。下面以单文件审批为例说明代码归属。具体目录随第一项使用它的功能建立。

## 目录职责

| 路径 | 状态 | 应放的代码以及边界 |
|---|---|---|
| `desktop/src/` | 已有 | React 任务页、审批卡片、视图状态。通过窄接口提交命令、读取快照、订阅事件。界面展示 Host 返回的批准结果。 |
| `desktop/electron/` | 已有 | 主进程负责窗口、Host 子进程和应用退出；preload 按业务操作暴露 IPC，例如查询某个审批。保留上下文隔离和窗口沙箱。 |
| `backend/app/` | 已有 | Python 服务入口、配置和当前健康检查。新增 Blender、PCB 等 Python 适配器时按领域建子包；将领域计算、文件读写与 HTTP 路由分开。 |
| `contracts/` | 已有 | 现有 `examples/` 存放协议样例。接入 Python 适配器时应在两端验证同一组样例。 |
| `host/src/task-api.ts`、`host/src/api/` | 已有 | 入口校验令牌和工作区请求头，再由 commands 处理命令、queries 处理查询。http 存放共享的 HTTP 解析与响应逻辑。 |
| `host/src/domains/` | 已有 | coding、browser、cua、blender、pcb 各自维护领域操作和结果。领域注册和共享预览作业位于该目录顶层。 |
| `host/src/tasks/` | 已有 | Task、Step、Run 的状态转换和恢复。由 Host 对完成条件作判断。 |
| `host/src/tools/` | 已有 | 工具注册、目标解析、权限、审批及执行记录。每次真实执行都进入此处。 |
| `host/src/adapters/` | 已有 | IM、MCP 等协议转换。Pi 入口在 `host/src/pi-runner.ts`。平台事件映射成 Amp 命令，网络和 SDK 特有类型在此收束。 |
| `host/src/storage/` | 已有 | SQLite 迁移、事务与快照存取。历史迁移一经发布，结构变化通过新迁移表达。 |
| `host/src/storage/artifacts.ts` | 已有 | 成果版本、实际内容摘要和预览引用。按动作、Run、Step 关联文件版本。 |
| `docs/steps/` | 已有 | 功能点、复现入口和验收证据。运行日志、模型凭据、用户文件放入本机运行数据目录。 |

依赖方向为客户端 → Amp 协议 → Host 用例。Host 用例通过明确的工具或存储接口调用外部实现。Electron 和 Python 进程通过经过校验的协议协作，进程之间不导入对方的内部实现。运行时生成的数据库、快照、缓存和构建产物与源文件分开。

例如实现 04.08 时，快照读取放在 Host 存储，按动作生成 diff 的逻辑放在工具审批模块，输出结构放在协议目录，卡片渲染放在 Desktop。以后 IM 展示同一 diff 时，复用审批查询。新增文件先找所属功能；只有第二个具体调用方出现且语义相同，才提取共用代码。避免把无关功能堆进 `utils` 或 `common`。

## TypeScript

- 所有手写 TS/TSX（含测试与构建配置）禁止显式 `any`，编译器开启 `strict` 以检查隐式参数类型。ESLint 同时检查从依赖或解析函数传播进来的不安全赋值、调用、传参、成员访问和返回值。
- 将 IPC、JSON、模型输出、MCP 参数和未知异常视为 `unknown`。先校验字段与取值，再构造内部对象。类型断言不提供运行时校验；禁止用双重断言或非空断言绕过检查。
- 共享配置启用索引访问检查与精确可选字段。读取数组、Map 或 DOM 节点后处理缺失值。区分字段未提供、显式为空、空文件等不同业务含义。
- 对外接口声明参数与返回类型，模块内部保留可读的局部推导。用可辨识联合表达互斥状态，例如待审批含动作 ID，已完成含成果引用。按功能导出，上层只依赖模块公开入口。
- 每个 Promise 都要有负责处理失败的位置。需要结果时使用 `await`，事件入口用有错误处理的异步链；后台任务应记录失败。禁止用空 catch 或单独添加 `void` 消除报错。
- React 组件使用 PascalCase，函数和变量使用 camelCase。订阅由创建它的组件或服务取消。渲染进程不得直接调用 Node 文件系统、SQL 或任意 IPC 通道。
- 禁止 `@ts-ignore`、`@ts-nocheck` 和文件级关闭规则。仅在验证预期类型错误的测试中使用带解释的 `@ts-expect-error`。当前 Desktop 的检查覆盖 renderer、Electron 与 Vite 配置；新增 TS 包时继承根 `tsconfig.base.json` 并接入同等的类型感知 ESLint 检查。

边界示例（仅校验所示字段）：

```ts
function readTaskId(input: unknown): string {
  if (typeof input !== 'object' || input === null || !('taskId' in input)) {
    throw new Error('Missing taskId')
  }
  if (typeof input.taskId !== 'string' || input.taskId.length === 0) {
    throw new Error('Invalid taskId')
  }
  return input.taskId
}
```

## Python 3.12

- 函数、方法和测试辅助函数声明参数与返回类型；无返回值写 `-> None`。容器写完整元素类型，例如 `dict[str, int]`。禁止显式 `typing.Any` 或以别名规避检查。未知输入用 `object`，校验后再使用。
- HTTP、配置和工具协议边界使用有类型的模型或显式解析函数。对于 JSON 解析器返回的动态值，直接交给验证器。不得把未经验证的数据标成内部模型。使用 `TypedDict` 描述已验证字典，用 dataclass 表示需要明确字段的内部记录。
- 模块、函数与变量用 snake_case，类用 PascalCase，常量用大写下划线。路径操作使用 `pathlib.Path`；文本显式给出编码，快照与摘要使用原始字节。
- 捕获能够处理的具体异常，用 `raise ... from exc` 保留原因。禁止裸 `except`、忽略错误的 `pass` 和可变默认参数。文件、数据库、子进程等资源由创建者负责释放。
- 异步路由中的阻塞 I/O 或长时间渲染交给受控工作线程或子进程。适配器显式处理超时、取消与退出码。导入模块时避免启动进程、建立网络连接或修改用户文件。
- 禁止全局关闭类型检查或忽略缺失依赖的类型。第三方声明确有缺陷时，优先在适配器中补窄接口；局部抑制必须标明精确错误码、原因和撤销条件。禁止借此引入 Any。

```python
def read_task_id(value: object) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError("Invalid task ID")
    return value
```

## 两种语言共用的审查项

1. 协议字段、时间单位、版本和错误码须与共享样例一致。新增可选字段要能读取旧数据；更改已有字段含义需要迁移方案。
2. 产生副作用的功能标明动作 ID、授权范围和重复请求语义。状态、事件和回执按任务要求同事务提交；外部写入通过执行意图和恢复核对协调。
3. 日志按 Task、Run、动作 ID 排查问题，过滤凭据、原始附件和用户文件内容。配置读取集中在进程入口，测试使用临时工作区和独立数据库。
4. 按风险选择验证。状态迁移、重复提交和崩溃窗口使用可复现的回归样例；界面展示按工单的可观察条件验收。提交前检查本次涉及的包。跨语言协议变更要在两端跑同一份样例。

## 本地检查

Desktop 使用 Node 22.19 或更高的 22.x。首次在 `desktop/` 执行 `npm ci`，随后运行：

```sh
npm run check
npm test
npm run build
npm run syntax
```

Python 使用 3.12，以下命令在 `backend/` 执行：

```sh
uv sync --locked --dev
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked mypy app
```

新增 Python 测试包后，将它加入 mypy 的检查目标。ESLint、TypeScript、Ruff 和 mypy 执行静态检查；目录归属、运行时校验、恢复语义和日志内容在代码审查与功能验收中检查。

Host 同样继承根 TypeScript 严格配置，使用 Node 内置测试运行器。在 `host/` 执行 `npm ci && npm run check`，一次覆盖类型、lint、单元/集成测试与生成 JS 语法。打包验收见[Host 验收记录](steps/01-host-validation.md)。
