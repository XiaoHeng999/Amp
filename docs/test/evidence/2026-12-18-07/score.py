import pathlib,json,re
rows=[]
for d in sorted(pathlib.Path().glob('*__*')):
 r=json.loads((d/'record.json').read_text())
 item={k:r[k] for k in ['id','commit']}
 for phase in ['baseline','candidate']:
  log=(d/(phase+'.log')).read_text()
  tests=dict(re.findall(r'^.*?::(test_.*?) +(PASSED|FAILED|XFAIL|SKIPPED)',log,re.M))
  if d.name.startswith('pallets'):
   import collections,posixpath
   actual=re.findall(r'^.*?::(test_.*?) +PASSED',log,re.M)
   target=[posixpath.normpath(x.split('::')[-1]) for x in r['p2p']]
   assert not (collections.Counter(target)-collections.Counter(actual))
   for x in r['p2p']:
    name=x.split('::')[-1]
    tests[name]=tests[posixpath.normpath(name)]
  item[phase]={k:{x:tests.get(x.split('::')[-1],'unknown') for x in r[k]} for k in ['f2p','p2p']}
  item[phase]['file']=log.splitlines()[-1].strip('= ')
  bad=[x for x,s in item[phase]['p2p'].items() if s!='PASSED']
  print(d,phase,item[phase]['f2p'],len(bad),bad[:3])
 rows.append(item)
print('Done')
import os
open(os.environ['E']+'/swe.json','w').write(json.dumps(rows,indent=2))
