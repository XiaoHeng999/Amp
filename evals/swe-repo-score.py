"""Score all pinned rows, including timeouts and invalid proposals in the denominator."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from swe_pytest import score
from swe_edits import materialize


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
