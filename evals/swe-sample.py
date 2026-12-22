"""Pin a disjoint, reproducible Verified sample before any model calls."""
from hashlib import sha256
from pathlib import Path
import json
import sys

import duckdb

cache, work, manifest = map(Path, sys.argv[1:])
data=cache/'swe.parquet'
if sha256(data.read_bytes()).hexdigest()!='030cfd7f2a704c4c0226e7f104c725a3b41230b1d3517f9c915ad7ea5be3fa25':
    raise ValueError('unexpected data')
old={r['key'] for r in json.loads((manifest.parent.parent/'2026-12-22-1718/originals.json').read_text())}
rows=duckdb.read_parquet(str(data)).query('t','select instance_id,repo,version,base_commit,problem_statement,test_patch,FAIL_TO_PASS,PASS_TO_PASS,patch from t').fetchall()
chosen=[]
for name in ['django/django','sympy/sympy']:
    eligible=[r for r in rows if r[0] not in old and r[1]==name and
              (name.startswith('sympy') or r[2].startswith(('4.','5.')))]
    for rank,r in enumerate(sorted(eligible,key=lambda x:sha256(('amp19/'+x[0]).encode()).hexdigest())[:50]):
        key,repo,version,commit,issue,tests,f2p,p2p,patch=r
        meta=dict(key=key,repo=repo,version=version,commit=commit,rank=rank+1,
                  group='dev' if rank<10 else 'confirm' if rank<20 else 'reserve')
        chosen.append(meta)
        folder=work/key
        folder.mkdir(parents=True,exist_ok=True)
        (folder/'issue.txt').write_text(issue)
        (folder/'record.json').write_text(json.dumps(dict(**meta,f2p=f2p,p2p=p2p)))
        (folder/'tests.patch').write_text(tests)
        (folder/'reference.patch').write_text(patch)
chosen.sort(key=lambda r:r['rank'])
if len(chosen)!=100:
    raise ValueError('sample size')
manifest.write_text(json.dumps(chosen,indent=2)+'\n')
