"""Materialize unmodified model inputs separately from the patched test tree."""
from hashlib import sha256
from pathlib import Path
import json
import re
import shutil
import subprocess
import sys
import tarfile

import duckdb

cache, out = map(Path, sys.argv[1:])
out.mkdir(exist_ok=True)
data = cache/'swe.parquet'
if sha256(data.read_bytes()).hexdigest() != '030cfd7f2a704c4c0226e7f104c725a3b41230b1d3517f9c915ad7ea5be3fa25':
    raise ValueError('unexpected dataset revision')
ids = ['pallets__flask-5014', 'sympy__sympy-19637', 'sympy__sympy-23262', 'sympy__sympy-24562',
       'sympy__sympy-24661', 'sympy__sympy-24539', 'sympy__sympy-24443', 'sympy__sympy-24213']
rows = duckdb.read_parquet(str(data)).query('t', 'select instance_id,repo,base_commit,problem_statement,'
    'test_patch,FAIL_TO_PASS,PASS_TO_PASS,patch from t').fetchall()
for key in ids:
    _, repo, commit, issue, tests, f2p, p2p, solution = next(r for r in rows if r[0]==key)
    archive = cache/key/'repo.tgz'
    if not archive.exists():
        archive = out/(key+'.tgz')
        if not archive.exists():
            subprocess.run(['curl','-fsSL','--retry','2','--max-time','100',
                            f'https://codeload.github.com/{repo}/tar.gz/{commit}','-o',str(archive)],check=True)
    folder = out/key
    folder.mkdir()
    with tarfile.open(archive) as tar:
        for member in tar:
            if not member.isfile():
                continue
            prefix, name = member.name.split('/',1)
            if not prefix.endswith(commit) or Path(name).is_absolute() or '..' in Path(name).parts:
                raise ValueError(member.name)
            target = folder/'clean'/name
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, target.open('xb') as dest:
                shutil.copyfileobj(src,dest)
    shutil.copytree(folder/'clean',folder/'src0')
    subprocess.run(['patch','--batch','--fuzz=0','-p1'],input=tests.encode(),cwd=folder/'src0',check=True)
    (folder/'tests.patch').write_text(tests)
    (folder/'issue.txt').write_text(issue)
    # Gold paths stay in the scorer only. Do not persist the solution.
    (folder/'record.json').write_text(json.dumps(dict(commit=commit,f2p=f2p,p2p=p2p,
        files=re.findall(r'^\+\+\+ b/(.+)$',solution,re.M))))
    print(key,len(f2p),len(p2p),flush=True)
(out/'ids.json').write_text(json.dumps(ids))
