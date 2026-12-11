# 01 Host 实施与验收记录

2026-12-11，Linux x64，开发 Node 22.19.0。Pi Agent Core 锁定 `@earendil-works/pi-agent-core@1.9.1`，Electron 锁定 45.7.0。旧 Pi npm 命名空间已弃用，新版本需要 Node >=22.19；打包运行时使用 Electron 自带 Node（本次实测 24.23.0）。

## 开发态 A

从仓库根目录安装后执行：

```sh
npm --prefix host ci
npm --prefix desktop ci
npm --prefix host run check
npm --prefix desktop run check
npm --prefix desktop test
npm --prefix desktop run build
npm --prefix desktop run syntax
npm --prefix desktop run electron:dev
```

独立 Host：`cd host && npm run build && npm start -- --data-dir <绝对或相对目录> --port 0`。首行日志给出 PID、dataDir、url、piVersion。健康地址为该 URL 加 `/health`。不需要模型凭据。

自动化结果：Host 3 项测试、Desktop 10 项测试全部通过；类型检查、ESLint、编译和所有生成 JS 的 `node --check` 通过。Host 测试含真实 HTTP 和子进程，因此除单元测试外也覆盖集成行为。

各小点均先添加失败测试，再实现。覆盖：重复目录和非法参数、健康版本/PID、端口冲突、独立实例、延迟启动、提前退出、超时、伪造 PID/非回环 URL、重复退出、无响应强杀、其他实例存活、打包资源与寻址。测试曾发现 SIGTERM 后 IPC 未关闭导致退出悬挂，已修复并回归。

## 打包资源与 Linux 端到端

```sh
cd desktop
npm run dist:win
npm run pack:linux
xvfb-run -a npm run smoke:package -- "$PWD/release/linux-unpacked/amp-desktop" "$PWD/../docs/evidence/01-host-linux.json"
```

Windows x64 ZIP 已交叉构建；`afterPack` 检查 Host 入口和实际 Pi 版本与清单精确匹配。资源在 `resources/host`，生产依赖由 Host 锁文件安装，不包含 Host 测试或开发依赖。构建中曾发现默认复制遗漏嵌套 node_modules，已增加显式资源规则，并从产物真实导入 Pi 验证。

Linux 打包应用的完整验收已通过，见[机器生成记录](../evidence/01-host-linux.json)：从仓库之外的临时目录启动，`isPackaged=true`；页面显示“Host 已连接”，真实健康响应匹配 Host PID；数据目录为临时 profile；退出后 PID 不存在且健康接口不可达，无 renderer 错误。临时目录在测试后删除，记录中的 PID/端口是当次证据，不是当前服务地址。Linux 自动化在 Xvfb 下带 `--no-sandbox` 运行，正常产品配置仍保留 renderer sandbox。

## Windows 实机 B：待执行

当前没有可用的 Windows 实机，因此 **01.09 的 Windows 运行验收与 01.10 仍未勾选**。Linux 交叉构建、资源检查和 Linux GUI 验收不能替代 Windows 运行结果。ZIP 未签名，不包含安装器；此阶段验证解压后的应用目录。

在 Windows PowerShell 从仓库根目录执行（Node 22.19+ 的 22.x）：

```powershell
npm --prefix host ci
npm --prefix desktop ci
npm --prefix desktop run pack:win
$ampExe = (Resolve-Path desktop\release\win-unpacked\Amp.exe).Path
$ampReport = Join-Path $PWD 'docs\evidence\01-host-windows.json'
npm --prefix desktop run smoke:package -- $ampExe $ampReport
```

脚本会自动从临时目录启动产物，并将构建命令、Windows 内核版本、Electron/Node 版本、数据目录、健康响应、页面状态和退出后 PID 检查写入同份 JSON。非零退出码代表未通过；需核对 `passed=true`、`hostAbsentAfterQuit=true` 后再勾选 01.09/01.10。可手工解压 ZIP 到仓库以外路径，打开 `Amp.exe`，确认已连接并关闭窗口，作为补充交互验收。

## Host / Python 分工

开发态及 Linux 打包结果支持由 Node Host 承担 Pi 加载、健康服务与桌面进程生命周期；Python 健康服务不再是 Desktop 启动前置。Python 保留用于后续领域适配器。本单没有实现模型调用、任务状态、数据库或领域工具。Windows 打包交付结论须等 B 实测完成。
