"""Independent post-run probes, scored with the offline reference implementations."""
import json
import random
from pathlib import Path
import sys

from oracle import refs, cases

previous = json.loads(Path(sys.argv[2]).read_text()) if len(sys.argv)>2 else {}
if len(sys.argv)>3:
    for name, pairs in json.loads(Path(sys.argv[3]).read_text()).items():
        previous[name].extend(pairs)
rng = random.Random(20261218 + len(sys.argv)-2)


def example(name):
    n = rng.randint(1,14)
    if name == 'packing':
        return [rng.randint(1,10) for _ in range(n)]
    if name == 'ledger':
        return [rng.randint(-140,160) for _ in range(n)]
    if name == 'resume':
        return [[rng.randint(1,5),rng.randint(0,90),rng.choice([True,False])] for _ in range(n)]
    if name == 'notes':
        return [rng.choice(['TODO:', ' TODO:', 'todo:', 'TODO:  ', 'x']) + rng.choice(['','α','A','x ','z:z']) for _ in range(n)]
    if name == 'queue':
        return [[rng.choice('azcf'),rng.randint(-2,3)] for _ in range(n)]
    if name == 'ranges':
        return [[rng.randint(-50,50),rng.randint(-50,50)] for _ in range(n)]
    raise ValueError(name)


out = {}
for case in cases:
    name = case['id']
    seen = [x for x,_ in case['public']+case['hidden']+previous.get(name,[])]
    out[name] = []
    while len(out[name]) < 50:
        x = example(name)
        if x not in seen:
            seen.append(x)
            out[name].append([x,refs[name](x)])
Path(sys.argv[1]).write_text(json.dumps(out,ensure_ascii=False))
