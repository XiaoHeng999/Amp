"""Score all pinned rows, including timeouts and invalid proposals in the denominator."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from swe_pytest import score


def materialize(folder, edits, tmp):
    if not isinstance(edits, list) or not 1 <= len(edits) <= 4:
        raise ValueError('invalid_edit_count')
    mounts = {}
    for item in edits:
        if not isinstance(item, dict):
            raise ValueError('invalid_edit')
        path, old, new = (item.get(k) for k in ('path','old_text','new_text'))
        if not all(isinstance(v,str) for v in (path,old,new)) or not old or old==new:
            raise ValueError('invalid_edit')
        parts = path.split('/')
        if (parts[0]!='repo' or len(parts)<2 or not path.endswith('.py') or
                any(not p or p.startswith('.') or p in ('test','tests') for p in parts) or
                parts[-1].startswith('test_') or parts[-1] in ('conftest.py','setup.py')):
            raise ValueError('invalid_path')
        entry = '/'.join(parts[1:])
        original = folder/'clean'/entry
        if entry in mounts or not original.is_file():
            raise ValueError('unknown_or_duplicate_file')
        source = original.read_bytes()
        if (folder/'src0'/entry).read_bytes()!=source:
            raise ValueError('test_file')
        needle = old.encode()
        start = source.find(needle)
        if start < 0:
            raise ValueError('old_text_missing')
        if source.find(needle,start+1)>=0:
            raise ValueError('old_text_ambiguous')
        file = tmp/str(len(mounts))
        file.write_bytes(source.replace(needle,new.encode(),1))
        mounts[entry] = file
    return list(mounts.items())


def evaluate(cache, root, run, originals):
    report = json.loads((run/'report.json').read_text())
    ids = json.loads((root/'ids.json').read_text())
    for key, baseline, row in zip(ids, originals, report['rows'], strict=True):
        folder = root/key
        record = json.loads((folder/'record.json').read_text())
        if not (key==row['key']==baseline['key'] and baseline['valid'] and
                baseline['commit']==record['commit'] and
                row['issueHash']==sha256((folder/'issue.txt').read_bytes()).hexdigest()):
            raise ValueError('input mismatch')
        gold = {'repo/'+entry for entry in record['files']}
        result = dict(key=key, located=bool(gold.intersection(row['reads'])),
                      proposed='hash' in row, applied=False, resolved=False)
        if 'hash' not in row:
            yield dict(result, reason=row['status'])
            continue
        proposal = (run/(key+'.json')).read_bytes()
        if sha256(proposal).hexdigest()!=row['hash']:
            raise ValueError('proposal digest mismatch')
        with TemporaryDirectory() as directory:
            try:
                mounts = materialize(folder, json.loads(proposal), Path(directory))
            except (ValueError, OSError) as error:
                yield dict(result, reason=str(error))
                continue
            result.update(applied=True, paths=[name for name,_ in mounts])
            try:
                result.update(score(cache,folder,record,mounts))
                result['reason']='resolved' if result['resolved'] else 'tests_failed'
            except RuntimeError as error:
                result['reason']='test_process_failed'
                result['exitCode']=error.args[0][0]
            yield result


if __name__=='__main__':
    cache,root,run,baseline,out=map(Path,sys.argv[1:])
    results=[]
    for item in evaluate(cache,root,run,json.loads(baseline.read_text())):
        results.append(item)
        print(item['key'],item['located'],item['reason'],flush=True)
    with out.open('x') as stream:
        json.dump(results,stream,indent=2)
        stream.write('\n')
