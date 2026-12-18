"""Place next to the reviewed train.py and checkpoint.pt. No updates to the model."""
import hashlib
import importlib.util
from pathlib import Path
import tempfile

import numpy as np
import torch

folder = Path(__file__).resolve().parent
script = folder / 'train.py'
if hashlib.sha256(script.read_bytes()).hexdigest() != 'e446e4230520a31fd8fb0c161ac3422753d2a6153137276491466cd64bb08b80':
    raise SystemExit("Expected the reviewed train.py from the Amp 03 archive")
spec = importlib.util.spec_from_file_location("candidate", script)
candidate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(candidate)
tempfile.tempdir = str(folder)
torch.set_num_threads(2)
model = candidate.TinyResNet()
checkpoint = torch.load(folder / 'checkpoint.pt', map_location='cpu', weights_only=True)
model.load_state_dict(checkpoint['model'])
model.eval()
with np.load(candidate.ensure_mnist(), allow_pickle=False) as data:
    x = torch.from_numpy(data['x_test'][2000:]).float().unsqueeze(1) / 255
    y = torch.from_numpy(data['y_test'][2000:]).long()
with torch.inference_mode():
    predictions = torch.cat([model(batch).argmax(1) for batch in x.split(128)])
    correct = int((predictions == y).sum())
print(f"Epoch {checkpoint['epoch']} | {correct}/{len(y)} | accuracy {correct/len(y):.3%}")
