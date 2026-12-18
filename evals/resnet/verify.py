"""Independent acceptance checks for the reviewed TinyResNet fixture."""
import hashlib
import importlib.util
import json
from pathlib import Path
import sys

import numpy as np
import torch

root = Path(sys.argv[1]).resolve()
spec = importlib.util.spec_from_file_location("candidate", root / "full/train.py")
candidate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(candidate)
data = root / "cold/mnist.npz"
digest = hashlib.sha256(data.read_bytes()).hexdigest()
assert digest == "731c5ac602752760c8e48fbffcf8c3b850d9dc2a2aedcf2cc48468fc17b673d1"
with np.load(data, allow_pickle=False) as raw:
    x = torch.from_numpy(raw["x_test"][2000:]).float().unsqueeze(1) / 255
    y = torch.from_numpy(raw["y_test"][2000:]).long()
assert x.shape == (8000, 1, 28, 28)
torch.manual_seed(42)
model = candidate.TinyResNet().eval()
blocks = [b for b in model.modules() if isinstance(b, candidate.BasicBlock)]
assert [(b.conv1.out_channels, b.conv1.stride[0]) for b in blocks] == [(16,1),(32,2),(64,2)]
for b in blocks:
    assert b.conv1.kernel_size == b.conv2.kernel_size == (3,3)
    assert isinstance(b.bn1, torch.nn.BatchNorm2d) and isinstance(b.bn2, torch.nn.BatchNorm2d)
for b in blocks[1:]:
    assert b.shortcut[0].kernel_size == (1,1) and b.shortcut[0].stride == (2,2)
with torch.no_grad():
    identity = candidate.BasicBlock(16,16).eval()
    identity.conv2.weight.zero_()
    probe = torch.rand(2,16,28,28)
    assert torch.equal(identity(probe),probe)

@torch.inference_mode()
def score():
    logits = torch.cat([model(batch) for batch in x.split(128)])
    assert logits.shape == (8000,10) and torch.isfinite(logits).all()
    hits = logits.argmax(1) == y
    return dict(correct=int(hits.sum()), accuracy=int(hits.sum())/len(y),
                by_digit=[round(float(hits[y == i].float().mean()),5) for i in range(10)])

report = dict(torch=torch.__version__, dataset_sha256=digest, samples=len(y), random=score(),
              parameters=sum(p.numel() for p in model.parameters()))
states = {}
for name, epochs in [('cold',1),('resume',3),('full',3),('cpu',3)]:
    ck = torch.load(root/name/'checkpoint.pt', map_location='cpu', weights_only=True)
    assert ck['epoch'] == epochs and {int(s['step']) for s in ck['optimizer']['state'].values()} == {94*epochs}
    states[name] = ck['model']
    model.load_state_dict(ck['model'], strict=True)
    report[name] = dict(**score(), steps=94*epochs)
    if epochs == 3:
        assert report[name]['accuracy'] >= max(.90, report['random']['accuracy'] + .70)
delta = max((v-states['resume'][k]).abs().max().item() for k,v in states['full'].items())
report['max_abs_delta_resume_vs_full'] = delta
print(json.dumps(report, indent=2))
assert delta == 0
