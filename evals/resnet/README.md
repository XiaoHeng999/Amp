# Amp 真实工程评测

在项目根目录使用 Node 22.19+（22.x）构建 Host。Linux 执行器需要 Python、PyTorch、NumPy，实测 Python 3.12、Torch 2.9.1+cu128。请在独立测试目录运行，禁止用生产工作区。以下生成步骤调用真实 DeepSeek 模型，使用已配置的 DEEPSEEK_API_KEY，产生费用。脚本不安装依赖。

```bash
npm --prefix host run build
ROOT="$PWD/evals/reports/resnet-$(date +%s)"
PY="$(command -v python3)"
AMP_TASK_MAX_TOKENS=4096 node evals/resnet/generate.mjs "$ROOT" candidate
```

逐行审核 candidate/proposed.py，检查网络目标、路径和执行副作用。只有确认该版本后再把 SHA256 填入 REVIEWED。生成代码在本机以当前用户运行，独立目录和精简子进程环境不能提供系统级隔离。不要对未知代码自动授权。

```bash
node evals/resnet/approve.mjs "$ROOT/candidate" "$REVIEWED"
CUDA_VISIBLE_DEVICES=0 node evals/resnet/run.mjs "$ROOT/candidate" "$REVIEWED" "$PY"
OMP_NUM_THREADS=2 "$PY" -I evals/resnet/verify.py "$ROOT/candidate"
node evals/resnet/interrupt.mjs "$ROOT/candidate" "$REVIEWED" "$PY"
```

每次使用新目录。run 创建冷启动、续训、连续、缓存损坏、缺检查点和 CPU 六个项目，首个断言失败即停止。verify 按本次交付的模型接口验证，禁止使用 python -O 禁用断言。interrupt 在 Linux 上轮询原子替换后的文件 inode，第八次变化时发出终止信号，然后显式运行新的续训任务。验收时间上限由测试执行器设置，直接执行 train.py 时不生效。

修复实验以同一份失败提交为起点。将审核通过的初版放在 expanded/project/train.py，初版首轮 stdout 与续训 stderr 分别保存到 expanded/run-1.log 和 expanded/run-3.log。仅对本轮已审查的合成样本使用此模式，生成器会向模型传入旧代码及筛选的错误数据。

```bash
AMP_TASK_MAX_TOKENS=4096 node evals/resnet/generate.mjs "$ROOT" blind expanded --logs-only
AMP_TASK_MAX_TOKENS=4096 node evals/resnet/generate.mjs "$ROOT" repaired expanded
```

两次分别只给错误摘要和指标、给具体修复提示。每次均需重新审阅。模型输出会变化，旧版检查点和修复版不兼容。只想训练时可直接到解压后的项目目录运行 python train.py --epochs 3，续训至第 4 轮使用 python train.py --resume --epochs 4。若要保留原始权重，请先复制项目目录。Windows 使用 py -3 并让 TEMP 与项目位于同一盘，以便下载完成后原子移动。

第三条路径从 blind 实测记录自动构造未达标清单，只比较留出集口径、缓存损坏退出码、同设备第 3 轮准确率。执行以下命令需要 blind 的 full.json、resume.json、corrupt.json。准确率一致仍需再次对比所有模型权重。

```bash
AMP_TASK_MAX_TOKENS=4096 node evals/resnet/generate.mjs "$ROOT" checks blind --checks
```
