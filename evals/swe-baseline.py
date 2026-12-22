"""Check every pinned revision before evaluating model drafts."""
from pathlib import Path
import json
import sys
from swe_pytest import score

cache, root, output = map(Path, sys.argv[1:])
rows = []
for key in json.loads((root/'ids.json').read_text()):
    folder = root/key
    record = json.loads((folder/'record.json').read_text())
    result = score(cache, folder, record)
    valid = result['targetFailed']==len(record['f2p']) and not result['p2pMissing']
    rows.append(dict(key=key, commit=record['commit'], valid=valid, **result))
    print(key, valid, result['targetFailed'], result['p2p'], result['p2pTotal'], flush=True)
with output.open('x') as stream:
    json.dump(rows, stream, indent=2)
    stream.write('\n')
if not all(r['valid'] for r in rows):
    raise SystemExit('Incomplete baseline')
