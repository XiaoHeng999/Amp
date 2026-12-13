# 02 Electron 工作台端到端测试

[目录](README.md) · [下一层](03-agent.md)

## 已有脚本

从根目录执行，需要 Xvfb、xauth、Linux Electron 依赖及可用的构建缓存或下载环境。使用一次性测试用户环境，脚本在家目录下建立临时工作区。Linux 脚本使用 --no-sandbox，只加载受控本地内容。打包会刷新构建目录。领域脚本必须带 `--core-only`，统一入口已自动添加。

```bash
set -euo pipefail
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
out=$(mktemp -d)
echo "$out"
npm --prefix desktop run pack:linux 2>&1 | tee "$out/build.log"
exe="$PWD/desktop/release/linux-unpacked/amp-desktop"
test -x "$exe"
sha256sum "$exe" > "$out/executable.sha256"
for suite in package task workbench workbench:cases; do
  xvfb-run -a npm --prefix desktop run "smoke:$suite" -- "$exe" "$out/$suite.json"
done
xvfb-run -a npm --prefix desktop run smoke:workbench -- "$exe" "$out/fault.json" --fault
```

逐份确认报告存在、进程退出码为 0 且 passed 为 true。保留失败现场对应的终端输出。最后一项同时计入第四层的覆盖范围，汇总时只统计一次。

| ID | 脚本 | 操作与验收 |
|---|---|---|
| UI01 | package | 启动、健康探测、关闭，检查 Host PID 消失 |
| UI02 | task | 创建后重开，任务 ID 相同，数据库只创建一次 |
| UI03 | workbench | 等待审批时关闭，写入尚未发生。重开批准后字节为 approved，成果版本为 1 |
| UI04 | workbench:cases | 拒绝后保留原文，外部修改后批准仍保留人工版本。再次运行后两版都可选 |
| UI05 | workbench --fault | 写入后中断，重开核对成果归属和 attempt_count 为 1 |

## 待建场景

| ID | 操作 | 必须观察到 |
|---|---|---|
| UI06 | 两任务交替切换，旧任务晚到一条事件 | 当前任务内容不被覆盖，切回可见历史 |
| UI07 | 在长任务中取消，再次点击取消 | 最终状态明确，无后续工具调用 |
| UI08 | 中断 Host 再恢复连接 | 断开有提示，重连补齐事件，无重复行 |
| UI09 | 中文空格目录输入一万字目标和长文件名 | 内容可查看，关键按钮可点击，校验失败时有反馈 |
| UI10 | 注入千条历史任务后定位最近任务 | ID、最新状态和详情一致，记录加载耗时 |
| UI11 | 点击代码变更集并查看失败报告 | 报告 ID、差异、退出码与 Host 一致 |
| UI12 | Blender 先选版本 2 再选版本 1 | 两张预览可解码，导出的工程摘要与版本对应 |
| UI13 | 断开后关闭应用，再打开同一 profile | 任务未重复创建，待审批可继续处理 |

UI11、UI12 已通过统一入口的 --core-only 模式接入。审批脚本使用 fixture 输入，不能作为自主推理成绩。

## 视觉回归方案（待建）

依次使用 1280×720、1366×768、1920×1080、2560×1440。同步设置 Xvfb 屏幕与 Electron 窗口，记录实际内容区大小。固定字体、缩放、语言和动画。截取连接、等待审批、失败、成果详情四个状态。

检查控件边界、遮挡、横向溢出、滚动和弹窗关闭。屏蔽时间与随机 ID 后比较基准图。差异先人工复核，禁止自动覆盖基准。失败保存截图、控制台、最后事件和 Playwright Trace，录像按需开启。现有 JSON 脚本未自动提供全部附件。
