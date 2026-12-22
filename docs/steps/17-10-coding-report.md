# 17.10 Coding 测试报告工具的分步优化记录

2026-12-22，基线 `39bd6bf`。本轮目标是让 Agent 在任务显式启用 Coding 包后读取本任务最近一次测试的失败项。已有审批、文件读写和测试执行流程保持独立。每步随实现提交当时的判断与验证，真实模型对照放在最后。

## 17.10a　从完整报告列表缩小到一份摘要

原来的 `listCodingTestReports` 遍历所有历史记录，读取 stdout、stderr 和快照并生成代码差异。B5 的问题只需要最近一次的退出码与失败项。为此增加 latest-summary 查询模式，先验证任务与工作区，再按时间和插入顺序降序取一份，仅读取 exit_code 和 failures_json。原有三参数接口继续返回完整列表。

- 空历史返回 `{"report":null}`。成功和无退出码分别保留 0 和 null。损坏的最新记录报错，避免误用旧记录。
- 最多 10 项，每项 300 个 Unicode 码点，按序列化后的 UTF-8 字节限制在 4 KiB 内。failureCount 保留原数，truncated 标明截断。
- 失败项本身可能来自测试进程输出，应被当作不可信数据。摘要不会附上命令、完整日志或代码差异。

验证使用 Host 编译、ESLint 和 coding-tools、coding-change-sets、domain-packages、cross-domain、extension-flow 五组测试，12/12 通过。覆盖跨任务干扰、同时间排序、无报告、损坏数据和转义后字节上限。
