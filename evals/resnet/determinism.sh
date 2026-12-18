#!/usr/bin/env bash
# Single-factor diagnostic, restricted to the reviewed checks submission.
set -euo pipefail
src=$(realpath "$1")
dst=$(realpath -m "$2")
python=$3
mkdir "$dst"
for mode in resume full; do
  mkdir "$dst/$mode"
  cp "$src/full/"{train.py,mnist.npz} "$dst/$mode/"
  (
    cd "$dst/$mode"
    echo "d148d051271f6b69a34b589c4b9ed34efb87c60ecbaa6342753704ce19e71c47  train.py" | sha256sum -c -
    train() {
      env -i HOME="$PWD" TMPDIR="$PWD" PATH=/usr/bin:/bin OMP_NUM_THREADS=2 CUDA_VISIBLE_DEVICES="${CUDA_VISIBLE_DEVICES:-0}" "$python" -I -c 'import runpy,torch; torch.backends.cudnn.deterministic=True; runpy.run_path("train.py",run_name="__main__")' "$@"
    }
    if [[ "$mode" == resume ]]; then
      train --epochs 1
      train --resume --epochs 3
    else
      train --epochs 3
    fi
  )
done
cd "$dst"
"$python" -I - <<'PY'
import torch
a, b = (torch.load(f'{mode}/checkpoint.pt', weights_only=True, map_location="cpu")['model'] for mode in ['full', 'resume'])
error = max((v-b[k]).abs().max().item() for k,v in a.items())
print('max_abs_delta_resume_vs_full', error)
assert error == 0
PY
