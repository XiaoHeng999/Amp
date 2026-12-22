"""Check original, reference and agent in separate offline namespaces."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import tempfile

from swe_edits import materialize


def patch(tree, path):
    subprocess.run(['patch','--batch','--fuzz=0','-p1','--no-backup-if-mismatch'],
                   cwd=tree,input=path.read_bytes(),stdout=subprocess.PIPE,stderr=subprocess.STDOUT,check=True)


def tests(folder, tree, record, stage, mounts=()):
    paths=re.findall(r'^\+\+\+ b/(.+)$',(folder/'tests.patch').read_text(),re.M)
    django=record['repo']=='django/django'
    legacy=not django and tuple(map(int,record['version'].split('.'))) <= (1,6)
    env=(folder.parent/('legacy' if legacy else 'env')).resolve()
    extra=[]
    if legacy:
        home=(env/'bin/python').readlink().parent.parent
        extra=['--ro-bind',str(home.resolve()),str(home)]
    if django:
        labels=sorted({p[6:-3].replace('/','.') for p in paths if p.startswith('tests/') and p.endswith('.py')})
        args=['tests/runtests.py','--verbosity=2','--parallel=1','--noinput',*labels]
    else:
        labels=[p for p in paths if '/tests/test_' in p]
        args=['-m','pytest','-p','no:cacheprovider','-c','/dev/null','-v','--tb=short',*labels]
    if not labels:
        raise ValueError('missing test labels')
    cmd=['timeout','125','prlimit','--cpu=100','--as=3221225472','--core=0','--fsize=16777216','--',
         'bwrap','--unshare-all','--new-session','--die-with-parent','--clearenv',
         '--ro-bind','/usr','/usr','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
         '--symlink','usr/bin','/bin','--dev','/dev','--proc','/proc','--tmpfs','/tmp',
         '--ro-bind',str(env),'/env',*extra,'--ro-bind',str(tree),'/repo',
         *(a for p,src in mounts for a in ('--ro-bind',str(src),'/repo/'+p)),
         '--chdir','/repo','--setenv','PYTHONPATH','/repo','--setenv','PATH','/env/bin:/usr/bin:/bin',
         '--setenv','HOME','/tmp','--setenv','LANG','C.UTF-8','--setenv','OPENBLAS_NUM_THREADS','1',
         '--setenv','PYTHONHASHSEED','0','--setenv','PYTHONDONTWRITEBYTECODE','1',
         '--setenv','PYTEST_DISABLE_PLUGIN_AUTOLOAD','1','/env/bin/python',*args]
    log=folder/(stage+'.log')
    with log.open('wb') as stream:
        code=subprocess.run(cmd,stdout=stream,stderr=subprocess.STDOUT).returncode
    text=log.read_text(errors='replace')
    if django:
        pairs=re.findall(r'^([^\n]+?) \.\.\. (ok|FAIL|ERROR|skipped|expected failure)',text,re.M)
        passed=Counter(k for k,v in pairs if v=='ok')
        failed=Counter(k for k,v in pairs if v in ('FAIL','ERROR'))
    else:
        pairs=re.findall(r'^.*?::(test_.*?) +(PASSED|FAILED|ERROR|XFAIL|SKIPPED)',text,re.M)
        passed=Counter(k for k,v in pairs if v=='PASSED')
        failed=Counter(k for k,v in pairs if v=='FAILED')
    def normalize(name):
        return re.sub(r'^(test_\w+) \((.+)\.\1\)$',r'\1 (\2)',name) if django else name
    f,p=(Counter(normalize(name) for name in record[group]) for group in ('f2p','p2p'))
    return dict(exit=code,observed=len(pairs),failed=sum((f&failed).values()),
                fixed=sum((f&passed).values()),preserved=sum((p&passed).values()),
                missing=list((p-passed).elements())[:3])


def validate(folder, case, mode, extract):
    out=folder/(mode+'.json')
    if out.exists():
        return 'cached'
    record=json.loads((folder/'record.json').read_text())
    n,m=len(record['f2p']),len(record['p2p'])
    def save(result):
        out.write_text(json.dumps(result,indent=2)+'\n')
        return result['reason']
    def passed(r):
        return r['exit'] in (0,1) and r['fixed']==n and r['preserved']==m
    if mode!='verify':
        run=folder/mode.removeprefix('grade-')
        row=json.loads((run/'report.json').read_text())['rows'][0]
        if row['key']!=case['key'] or row['issueHash']!=sha256((folder/'issue.txt').read_bytes()).hexdigest():
            raise ValueError('input mismatch')
        if not row.get('hash'):
            return save(dict(reason=row['status']))
        raw=(run/(case['key']+'.json')).read_bytes()
        if row['hash']!=sha256(raw).hexdigest():
            raise ValueError('mismatched draft')
    with tempfile.TemporaryDirectory(prefix='amp-grade-') as tmp:
        root=Path(tmp)
        tree=root/'src0'
        extract(folder,case,tree)
        if mode!='verify':
            import shutil
            shutil.copytree(tree,root/'clean')
        patch(tree,folder/'tests.patch')
        if mode=='verify':
            before=tests(folder,tree,record,'original')
            patch(tree,folder/'reference.patch')
            after=tests(folder,tree,record,'reference')
            valid=before['exit']==1 and before['failed']==n and before['preserved']==m and passed(after)
            return save(dict(reason='verified' if valid else 'environment',original=before,reference=after,f2p=n,p2p=m))
        try:
            edits=json.loads(raw)
            mounts=materialize(root,edits,root)
        except (ValueError,OSError) as exc:
            return save(dict(reason='invalid_edit',detail=str(exc)[:100]))
        result=tests(folder,tree,record,mode,mounts)
        reason='resolved' if passed(result) else 'regression' if result['preserved']!=m else 'target_failed'
        return save(dict(reason=reason,score=result,paths=[name for name,_ in mounts]))
