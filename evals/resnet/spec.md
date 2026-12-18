请实现一个可独立运行的 Python 单文件小型 ResNet 项目 train.py，使用 PyTorch，numpy 及标准库，不用 torchvision。要求：
- 若本目录缺少 mnist.npz，从 https://storage.googleapis.com/tensorflow/tf-keras-datasets/mnist.npz 下载，使用临时文件，SHA256 必须等于 731c5ac602752760c8e48fbffcf8c3b850d9dc2a2aedcf2cc48468fc17b673d1。每次读取前校验，不匹配报错退出，禁止忽略 TLS 错误。np.load 禁止 pickle。
- 自行实现 BasicBlock，两个 3x3 卷积与 BN、残差相加、下采样时 1x1 捷径。无参类 TinyResNet，三个阶段各一个残差块，通道 16/32/64、步幅 1/2/2。适配单通道 28x28 图片，最后全局平均池化和十分类 logits。可被导入，不自动执行训练。
- 固定随机种子 42，像素只除以255；仅用前12000个训练样本，打乱，batch=128，AdamW lr=0.003。每轮评估测试集前2000个样本，禁止用测试集训练，另留其余8000个样本做独立验收。支持 CUDA 或 CPU。
- 命令行 --epochs 表示累计轮数，默认3。每轮以单行JSON打印 epoch、loss、accuracy (0到1)、seconds，刷新输出。在本目录原子保存 checkpoint.pt 字典，至少包含 model、optimizer、epoch 和 CPU 随机数状态。--resume 从可信本地 checkpoint.pt 恢复并继续，恢复时使用 weights_only=True，避免跨设备问题。
- 不安装依赖，不读取环境变量，不调用外部程序，除了上述地址不要联网。代码清晰可读，不要用省略号或伪代码。
