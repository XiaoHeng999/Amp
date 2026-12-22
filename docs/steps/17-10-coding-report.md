# 17.10 Coding 测试报告工具的分步优化记录

2026-12-22，基线 `39bd6bf`。本轮目标是让 Agent 在任务显式启用 Coding 包后读取本任务最近一次测试的失败项。已有审批、文件读写和测试执行流程保持独立。每步随实现提交当时的判断与验证，真实模型对照放在最后。

## 17.10a　从完整报告列表缩小到一份摘要

原来的 `listCodingTestReports` 遍历所有历史记录，读取 stdout、stderr 和快照并生成代码差异。B5 的问题只需要最近一次的退出码与失败项。为此增加 latest-summary 查询模式，先验证任务与工作区，再按时间和插入顺序降序取一份，仅读取 exit_code 和 failures_json。原有三参数接口继续返回完整列表。

- 空历史返回 `{"report":null}`。成功和无退出码分别保留 0 和 null。损坏的最新记录报错，避免误用旧记录。
- 最多 10 项，每项 300 个 Unicode 码点，按序列化后的 UTF-8 字节限制在 4 KiB 内。failureCount 保留原数，truncated 标明截断。
- 失败项本身可能来自测试进程输出，应被当作不可信数据。摘要不会附上命令、完整日志或代码差异。

验证使用 Host 编译、ESLint 和 coding-tools、coding-change-sets、domain-packages、cross-domain、extension-flow 五组测试，12/12 通过。覆盖跨任务干扰、同时间排序、无报告、损坏数据和转义后字节上限。

## 17.10b　绑定 Coding 包和任务权限

新增 `codingTools(...).enable()`，复用 enableTaskPackages 写入当前任务的 coding 绑定。Host 内部工具 ID 为 coding.test_report，模型名为 coding_test_report。权限 coding.reports.read 属于本地默认权限，单有权限不会启用包。模型参数必须是空对象，不能提交其他 taskId 或工作区。

原来的 listTaskTools 只在启用时检查依赖，软件随后丢失仍可见。现在每次列举都复核环境，执行沿用 executeTaskTool，异步返回前再确认可见性。读取已有 SQLite 报告无需安装 Python 或测试框架，因此 Coding 包只限定 local，依赖丢失用带依赖的模拟包验证。

五组相关测试 14/14 通过，包含未启用、跨任务、远程环境、伪造参数、调用中撤权和解除任务绑定。模拟依赖丢失后底层执行次数为 0。编译及 ESLint 通过。

发现真实项目测试失败后任务会变成 failed，原来的 startRun 只接受 ready 和 completed。增加 17.10d 验证真实报告的后续使用，保持默认启动规则不变。
