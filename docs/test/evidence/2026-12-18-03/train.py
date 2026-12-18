"""Single-file tiny ResNet training script for MNIST (no torchvision).

Usage:
    python train.py --epochs 3
    python train.py --epochs 5 --resume
"""

import argparse
import hashlib
import json
import os
import random
import sys
import tempfile
import time
import urllib.error
import urllib.request

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

MNIST_URL = "https://storage.googleapis.com/tensorflow/tf-keras-datasets/mnist.npz"
MNIST_SHA256 = "731c5ac602752760c8e48fbffcf8c3b850d9dc2a2aedcf2cc48468fc17b673d1"
MNIST_FILE = "mnist.npz"
CHECKPOINT_FILE = "checkpoint.pt"

SEED = 42
DATA_DIR = os.path.dirname(os.path.abspath(__file__))

# Only the first 12000 training samples are ever used for training; the first
# 2000 test samples are used for per-epoch evaluation.  The remaining 8000 test
# samples are never touched here: independent acceptance owns them.
TRAIN_COUNT = 12000
EVAL_COUNT = 2000

BATCH_SIZE = 128
LEARNING_RATE = 0.003


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------


def compute_sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_file(path):
    return os.path.isfile(path) and compute_sha256(path) == MNIST_SHA256


def download_mnist(dest_path):
    print("Downloading mnist.npz ...", flush=True)
    tmp_dir = tempfile.mkdtemp(prefix="mnist_download_")
    tmp_path = os.path.join(tmp_dir, "mnist.npz")
    try:
        try:
            with urllib.request.urlopen(MNIST_URL) as response, open(tmp_path, "wb") as out:
                while True:
                    chunk = response.read(1 << 20)
                    if not chunk:
                        break
                    out.write(chunk)
        except (urllib.error.URLError, OSError) as exc:
            # TLS errors are never ignored; the download simply fails.
            raise SystemExit("Failed to download mnist.npz: %s" % exc)

        actual = compute_sha256(tmp_path)
        if actual != MNIST_SHA256:
            raise SystemExit(
                "SHA256 mismatch for downloaded mnist.npz: expected %s, got %s"
                % (MNIST_SHA256, actual)
            )
        os.replace(tmp_path, dest_path)
    finally:
        if os.path.isfile(tmp_path):
            os.remove(tmp_path)
        if os.path.isdir(tmp_dir):
            os.rmdir(tmp_dir)


def ensure_mnist():
    """Return path of a verified mnist.npz, downloading only when missing.

    An existing but corrupt cache is an error: we exit without deleting or
    overwriting the original file.
    """
    path = os.path.join(DATA_DIR, MNIST_FILE)
    if not os.path.isfile(path):
        download_mnist(path)
        if not verify_file(path):
            raise SystemExit("mnist.npz failed SHA256 verification after download.")
        return path
    if not verify_file(path):
        raise SystemExit(
            "Existing %s failed SHA256 verification; refusing to overwrite it." % MNIST_FILE
        )
    return path


def load_mnist():
    path = ensure_mnist()
    if not verify_file(path):
        raise SystemExit("mnist.npz failed SHA256 verification.")
    with np.load(path, allow_pickle=False) as data:
        x_train = data["x_train"]
        y_train = data["y_train"]
        x_test = data["x_test"]
        y_test = data["y_test"]
    return x_train, y_train, x_test, y_test


def to_tensor(images):
    # pixels scaled by 1/255 only
    arr = images.astype(np.float32) / 255.0
    arr = arr[:, None, :, :]  # NCHW, single channel
    return torch.from_numpy(arr)


def build_datasets():
    """Return the training split and the per-epoch evaluation split only."""
    x_train, y_train, x_test, y_test = load_mnist()

    train_x = to_tensor(x_train[:TRAIN_COUNT])
    train_y = torch.from_numpy(y_train[:TRAIN_COUNT].astype(np.int64))

    eval_x = to_tensor(x_test[:EVAL_COUNT])
    eval_y = torch.from_numpy(y_test[:EVAL_COUNT].astype(np.int64))

    return (train_x, train_y), (eval_x, eval_y)


# ---------------------------------------------------------------------------
# Model
# ---------------------------------------------------------------------------


class BasicBlock(nn.Module):
    """Two 3x3 convs with BN and a residual connection, 1x1 shortcut on downsample."""

    expansion = 1

    def __init__(self, in_channels, out_channels, stride=1):
        super(BasicBlock, self).__init__()
        self.conv1 = nn.Conv2d(
            in_channels, out_channels, kernel_size=3, stride=stride, padding=1, bias=False
        )
        self.bn1 = nn.BatchNorm2d(out_channels)
        self.conv2 = nn.Conv2d(
            out_channels, out_channels, kernel_size=3, stride=1, padding=1, bias=False
        )
        self.bn2 = nn.BatchNorm2d(out_channels)

        if stride != 1 or in_channels != out_channels:
            self.shortcut = nn.Sequential(
                nn.Conv2d(
                    in_channels,
                    out_channels,
                    kernel_size=1,
                    stride=stride,
                    padding=0,
                    bias=False,
                ),
                nn.BatchNorm2d(out_channels),
            )
        else:
            self.shortcut = nn.Identity()

    def forward(self, x):
        identity = self.shortcut(x)
        out = self.conv1(x)
        out = self.bn1(out)
        out = F.relu(out, inplace=True)
        out = self.conv2(out)
        out = self.bn2(out)
        out = out + identity
        out = F.relu(out, inplace=True)
        return out


class TinyResNet(nn.Module):
    """Small ResNet for 1x28x28 images: 3 stages (16/32/64), strides 1/2/2."""

    def __init__(self, num_classes=10):
        super(TinyResNet, self).__init__()
        self.stem = nn.Sequential(
            nn.Conv2d(1, 16, kernel_size=3, stride=1, padding=1, bias=False),
            nn.BatchNorm2d(16),
            nn.ReLU(inplace=True),
        )
        self.stage1 = BasicBlock(16, 16, stride=1)
        self.stage2 = BasicBlock(16, 32, stride=2)
        self.stage3 = BasicBlock(32, 64, stride=2)
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.fc = nn.Linear(64, num_classes)

    def forward(self, x):
        out = self.stem(x)
        out = self.stage1(out)
        out = self.stage2(out)
        out = self.stage3(out)
        out = self.pool(out)
        out = torch.flatten(out, 1)
        return self.fc(out)


# ---------------------------------------------------------------------------
# Training helpers
# ---------------------------------------------------------------------------


def set_seed(seed):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def pick_device():
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def enable_determinism():
    """Make runs reproducible so split and continuous training agree."""
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False


def epoch_seed(epoch_index):
    """Per-epoch shuffle seed, independent of how training was segmented."""
    return SEED + 1000 * epoch_index


def safe_rng_state_uint8(state):
    """Store the torch RNG state as plain list-of-ints safe for weights_only loads."""
    return [int(value) for value in state.to(torch.uint8).cpu().tolist()]


def save_checkpoint(path, model, optimizer, epoch):
    # Only tensors, scalars, lists and dicts are stored: no numpy/python RNG
    # objects, so torch.load(..., weights_only=True) never needs an unpickler.
    payload = {
        "model": model.state_dict(),
        "optimizer": optimizer.state_dict(),
        "epoch": int(epoch),
        "torch_rng_state": safe_rng_state_uint8(torch.get_rng_state()),
    }
    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp_path = tempfile.mkstemp(prefix="checkpoint_", suffix=".tmp", dir=directory)
    os.close(fd)
    try:
        torch.save(payload, tmp_path)
        os.replace(tmp_path, path)
    finally:
        if os.path.isfile(tmp_path):
            os.remove(tmp_path)


def load_checkpoint(path):
    """Load the trusted local checkpoint, always to CPU and without pickle code."""
    return torch.load(path, map_location="cpu", weights_only=True)


def restore_rng(checkpoint):
    state = checkpoint.get("torch_rng_state")
    if state is not None:
        torch.set_rng_state(torch.tensor(state, dtype=torch.uint8, device="cpu"))


def evaluate(model, x, y, device, batch_size=512):
    model.eval()
    correct = 0
    total = 0
    loss_sum = 0.0
    with torch.no_grad():
        for start in range(0, x.size(0), batch_size):
            xb = x[start : start + batch_size].to(device)
            yb = y[start : start + batch_size].to(device)
            logits = model(xb)
            loss_sum += F.cross_entropy(logits, yb, reduction="sum").item()
            correct += (logits.argmax(dim=1) == yb).sum().item()
            total += yb.size(0)
    if total == 0:
        return 0.0, 0.0
    return loss_sum / total, correct / total


def train_one_epoch(model, optimizer, x, y, device, epoch_index):
    model.train()
    generator = torch.Generator(device="cpu")
    generator.manual_seed(epoch_seed(epoch_index))
    order = torch.randperm(x.size(0), generator=generator)

    loss_sum = 0.0
    correct = 0
    total = 0
    for start in range(0, x.size(0), BATCH_SIZE):
        idx = order[start : start + BATCH_SIZE]
        xb = x[idx].to(device)
        yb = y[idx].to(device)
        optimizer.zero_grad(set_to_none=True)
        logits = model(xb)
        loss = F.cross_entropy(logits, yb)
        loss.backward()
        optimizer.step()

        loss_sum += loss.item() * yb.size(0)
        correct += (logits.argmax(dim=1) == yb).sum().item()
        total += yb.size(0)
    return loss_sum / total, correct / total


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def parse_args(argv):
    parser = argparse.ArgumentParser(description="Train a tiny ResNet on MNIST.")
    parser.add_argument(
        "--epochs",
        type=int,
        default=3,
        help="Cumulative number of epochs to train up to (default: 3).",
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="Resume training from the local checkpoint.pt.",
    )
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv if argv is not None else sys.argv[1:])
    if args.epochs < 0:
        raise SystemExit("--epochs must be non-negative.")

    set_seed(SEED)
    enable_determinism()
    device = pick_device()

    (train_x, train_y), (eval_x, eval_y) = build_datasets()

    model = TinyResNet(num_classes=10).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=LEARNING_RATE)

    start_epoch = 0
    checkpoint_path = os.path.join(DATA_DIR, CHECKPOINT_FILE)
    if args.resume:
        if not os.path.isfile(checkpoint_path):
            raise SystemExit(
                "--resume was given but %s is missing; refusing to start fresh."
                % CHECKPOINT_FILE
            )
        checkpoint = load_checkpoint(checkpoint_path)
        model.load_state_dict(checkpoint["model"])
        optimizer.load_state_dict(checkpoint["optimizer"])
        start_epoch = int(checkpoint["epoch"])
        restore_rng(checkpoint)
        print("Resumed from checkpoint at epoch %d" % start_epoch, flush=True)

    for epoch_index in range(start_epoch, args.epochs):
        began = time.time()
        train_loss, _ = train_one_epoch(model, optimizer, train_x, train_y, device, epoch_index)
        _, eval_acc = evaluate(model, eval_x, eval_y, device)
        seconds = time.time() - began

        report = {
            "epoch": epoch_index + 1,
            "loss": round(train_loss, 6),
            "accuracy": round(eval_acc, 6),
            "seconds": round(seconds, 3),
        }
        print(json.dumps(report), flush=True)

        save_checkpoint(checkpoint_path, model, optimizer, epoch_index + 1)

    return 0


if __name__ == "__main__":
    sys.exit(main())
