import json,pathlib
cases=[]
for key,file,a,b in [('pallets__flask-5014','src/flask/blueprints.py',170,226),('sympy__sympy-19637','sympy/core/sympify.py',442,530),('sympy__sympy-23262','sympy/utilities/lambdify.py',940,973),('sympy__sympy-24562','sympy/core/numbers.py',1587,1675)]:
 d=pathlib.Path(key)
 issue=json.loads((d/'record.json').read_text())['issue']
 snippet=''.join((d/'src0'/file).read_text().splitlines(True)[a-1:b])
 cases.append(dict(key=key,entry=file,prompt=issue+'\n\n'+file+'\n'+snippet,snippet=snippet))
pathlib.Path('cases.json').write_text(json.dumps(cases))
