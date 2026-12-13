# 01 基础功能回归

[目录](README.md) · [下一层](02-electron.md)

## 可直接执行的 Ubuntu 白名单

从仓库根目录在 Bash 中执行。假设当前两端依赖已就绪。全量 Host check/test 会执行排除项，不能代替以下步骤。编译和静态检查覆盖共享工程，运行时只选择列出的测试。真实模型另见第六层。

```bash
set -euo pipefail
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
node -v  # 使用 22.19 或更新的 22.x
out=$(mktemp -d)
echo "$out"
npm --prefix host run typecheck
npm --prefix host run lint
npm --prefix host run build
npm --prefix host run syntax
(
  cd host
  cases=(
    actions approval-http artifacts blender-workflow browser-workflow
    channel-adapter coding-change-sets config create-conflict create-transaction
    cross-domain database-init domain-packages duplicate-create extension-flow
    faults file-tools get-events get-task health mcp memory model-budget
    model-context model-routing pi-runner pi-tools preview-jobs protocol
    release-diagnostics resume run-table scheduler skills snapshots start
    step-table storage task-api task-table tool-catalog
  )
  files=()
  for t in "${cases[@]}"; do files+=("dist/test/$t.test.js"); done
  node --test --test-reporter=tap "${files[@]}"
) 2>&1 | tee "$out/host.tap"
npm --prefix desktop run check
npm --prefix desktop run build
npm --prefix desktop run syntax
(
  cd desktop
  node --test --test-reporter=tap dist-electron/test/{event-feed,host-paths,host-process,package,preview-selection,recent-task,task-client,task-reconnect}.test.js
) 2>&1 | tee "$out/desktop.tap"
grep -E '^# (tests|pass|fail|skipped|cancelled)|# SKIP' "$out"/*.tap
```

核对退出码、失败、取消和跳过数量。当前 Blender 部分用例直接检查 `/home/zjh/.cache/blender-video/blender-4.5.3-linux-x64/blender`，换机仅设置 BLENDER_BIN 可能仍跳过。浏览器需要本机 Chrome。白名单新增文件需评审。混有迁移测试的 release-backup 文件整组省略。

## 已有用例索引

文件名省略 `host/test/` 和 `.test.ts`。按表核对对应输出，缺失的断言另开补测。

| ID | 入口 | 输入与检查 |
|---|---|---|
| R01 | start、health、config | 临时目录启动，核对健康响应、进程信息及配置解析 |
| R02 | create-transaction、duplicate-create、create-conflict | 重复请求、冲突输入和事务失败，核对任务及事件数量 |
| R03 | storage、task-table、run-table、step-table、resume | 写入后重开，核对任务、运行、步骤关联和恢复状态 |
| R04 | approval-http、actions、snapshots、artifacts | 批准、拒绝、外部修改后批准，比较审批快照、最终字节及版本 |
| R05 | model-routing、model-context、model-budget、pi-runner | 图像输入、切换模型、预算耗尽，核对候选能力、工具历史和停止原因 |
| R06 | memory、skills、mcp、tool-catalog | 工作区切换、删除记忆、加载扩展，检查上下文隔离与工具清单 |
| R07 | scheduler、channel-adapter | 过期触发、重复回调和回复竞争，检查跳过原因及单次消费 |
| R08 | coding-change-sets、file-tools | 双文件变更和冲突，检查逐项结果、原文件和失败报告 |
| R09 | browser-workflow | 两任务访问本地站点，检查存储隔离、来源、填入不提交、审批后只提交一次 |
| R10 | blender-workflow、preview-jobs | 修改副本、重开材质、渲染两版，核对源摘要和结果关联 |
| R11 | cross-domain、extension-flow | 从网页到代码成果，沿同一任务回查页面来源 |
| R12 | Desktop 的 event-feed、task-reconnect、preview-selection | 事件重连和旧预览晚到时，检查最新显示和选中版本 |

## 待补的边界样例

- R13 在含中文、空格、组合字符的临时目录读写空文件、CRLF 和大文本，按字节核对，防止误改相邻文件。
- R14 同版本数据备份到空目标并恢复至新目录，逐个比较任务 ID、待审批快照和历史成果摘要。删除副本中的一个快照后应提示核对。
- R15 用本地模拟服务验证 Python 健康入口可独立启动与停止，关闭后 Electron 的独立 Host 仍可连接。

## 首轮执行记录

2026-12-12，Ubuntu，源码提交 da8758e，Node 22.24.0。按本页白名单执行，Host 122 项、Desktop 18 项全部通过，失败、取消和跳过均为 0。静态检查和构建通过。此记录仅覆盖第一层已有用例，后续以当次 TAP 清单为准。
