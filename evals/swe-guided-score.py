"""Recheck original files and guided drafts with cached, test-patched checkouts."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from swe_pytest import score

cache, base, candidate, output = map(Path, sys.argv[1:])
if output.exists():
    raise FileExistsError(output)


reports = [json.loads((path/'report.json').read_text()) for path in (base, candidate)]
fixtures = json.loads((cache/'cases.json').read_text())
rows = []
for fixture, left, right in zip(fixtures, reports[0]['rows'], reports[1]['rows'], strict=True):
    key, entry = fixture['key'], fixture['entry']
    folder = cache/key
    record = json.loads((folder/'record.json').read_text())
    assert left['inputHash'] == right['inputHash']
    row = {'key': key, 'original': score(cache, folder, record, [(entry, folder/'original')])}
    assert row['original']['f2p']==0 and not row['original']['p2pMissing']
    for side, path, trial in [('base', base, left), ('candidate', candidate, right)]:
        assert (trial['key'], trial['entry'], trial['commit']) == (key, entry, record['commit'])
        if not trial.get('hash'):
            row[side] = {'resolved': False, 'reason': 'no draft'}
            continue
        source = path/(key+'.py')
        assert sha256(source.read_bytes()).hexdigest() == trial['hash']
        row[side] = score(cache, folder, record, [(entry, source)])
    rows.append(row)
    print(key, row['base']['resolved'], row['candidate']['resolved'], flush=True)
with output.open('x') as stream:
    json.dump(rows, stream, indent=2)
    stream.write('\n')
