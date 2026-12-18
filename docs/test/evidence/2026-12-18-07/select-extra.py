"""Select 15+15 after excluding the original seed 42 sample."""
import ast
import gzip
import hashlib
import json
import random
import sys
from pathlib import Path
from urllib.request import urlopen

root = Path(sys.argv[1])
root.mkdir(parents=True,exist_ok=True)
cases = []
for name,url,sha in [
    ('human.gz','https://raw.githubusercontent.com/openai/human-eval/master/data/HumanEval.jsonl.gz','b796127e635a67f93fb35c04f4cb03cf06f38c8072ee7cee8833d7bee06979ef'),
    ('mbpp.json','https://raw.githubusercontent.com/google-research/google-research/master/mbpp/sanitized-mbpp.json','ca95deaa9a01ef0a6f439f88bcf0dd3db3563d22f22aad6cae04ebb9a8d8c8e9')]:
    path = root/name
    data = path.read_bytes() if path.exists() else urlopen(url,timeout=30).read()
    if hashlib.sha256(data).hexdigest()!=sha:
        raise ValueError('source digest mismatch')
    path.write_bytes(data)
    human = name=='human.gz'
    records = list(map(json.loads,gzip.decompress(data).splitlines())) if human else json.loads(data)
    initial=random.Random(42).sample(records,5)
    for row in random.Random(20261218).sample([r for r in records if r not in initial],15):
        if human:
            entry = row['entry_point']
            ref = row['prompt'] + row['canonical_solution']
            test = row['test']+'\ncheck('+entry+')'
            prompt = row['prompt']
            key = row['task_id'].replace('/','-')
        else:
            ref = row['code']
            called = {n.id for n in ast.walk(ast.parse(row['test_list'][0])) if isinstance(n,ast.Name)}
            fn, = [n for n in ast.parse(ref).body if isinstance(n,ast.FunctionDef) and n.name in called]
            entry = fn.name
            prompt = row['prompt']+'\nSignature: def '+entry+'('+ast.unparse(fn.args)+'):'
            test = '\n'.join(row['test_imports']+row['test_list'])
            key = 'MBPP-'+str(row['task_id'])
        checks = sum(isinstance(a,ast.Assert) and not isinstance(a.test,ast.Constant) for a in ast.walk(ast.parse(test)))
        cases.append(dict(key=key,entry=entry,prompt=prompt,reference=ref,test=test,checks=checks))
(root/'cases.json').write_text(json.dumps(cases))
print([(c['key'],c['entry'],c['checks']) for c in cases])
