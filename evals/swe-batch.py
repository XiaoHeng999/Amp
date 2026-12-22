"""Run a pinned sample with bounded concurrency, temporary trees and per-task receipts."""
from concurrent.futures import ThreadPoolExecutor
import json
from threading import Event
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import shutil
import time


def extract(folder, case, dest):
    archive=folder/'repo.tgz'
    if not archive.exists():
        tmp=folder/'partial.tgz'
        subprocess.run(['curl','-fsSL','--retry','2','--max-time','90',
                        'https://codeload.github.com/'+case['repo']+'/tar.gz/'+case['commit'],'-o',tmp],check=True)
        tmp.rename(archive)
    with tarfile.open(archive) as tar:
        for member in tar:
            if not member.isfile():
                continue
            prefix, name=member.name.split('/',1)
            if not prefix.endswith(case['commit']) or Path(name).is_absolute() or '..' in Path(name).parts:
                raise ValueError(member.name)
            path=dest/name
            path.parent.mkdir(parents=True,exist_ok=True)
            with tar.extractfile(member) as content, path.open('xb') as target:
                shutil.copyfileobj(content,target)


def infer(folder,case,out,stop):
    if (out/'report.json').exists():
        prev=json.loads((out/'report.json').read_text())['rows'][0]
        if prev['status']!='MODEL_ERROR' or '--retry-errors' not in sys.argv:
            return 'cached'
    key=case['key']
    with tempfile.TemporaryDirectory(prefix='amp-swe-') as temp:
        root=Path(temp)
        extract(folder,case,root/key/'clean')
        shutil.copyfile(folder/'issue.txt',root/key/'issue.txt')
        (root/'ids.json').write_text(json.dumps([key]))
        if stop.is_set():
            return 'deferred'
        subprocess.run(['node','--env-file=.env','evals/swe-repo.mjs','--live',root,root/'run'],
                       check=True,timeout=600,stdout=subprocess.DEVNULL)
        if out.exists():
            out.rename(folder/(out.name+'-interrupted-'+str(time.time_ns())))
            (folder/('grade-'+out.name+'.json')).unlink(missing_ok=True)
        shutil.move(root/'run',out)
    return json.loads((out/'report.json').read_text())['rows'][0]['status']


def main():
    manifest,work,mode,groups,workers=sys.argv[1:6]
    stop=Event()
    assert mode in ('base','next','verify','grade-base','grade-next')
    cases=[c for c in json.loads(Path(manifest).read_text()) if c['group'] in groups.split(',')]
    if not cases:
        raise ValueError('empty group')
    def trial(case):
        start=time.monotonic()
        folder=Path(work)/case['key']
        try:
            if mode in ('base','next'):
                if stop.is_set():
                    return False
                status=infer(folder,case,folder/mode,stop)
                if status=='MODEL_ERROR':
                    stop.set()
                    print('Provider failure, pausing new requests',flush=True)
                    return False
            else:
                from swe_validate import validate
                status=validate(folder,case,mode,extract)
            print(case['key'],status,round(time.monotonic()-start),flush=True)
            return True
        except Exception as e:
            print(case['key'],'ERROR',str(e)[:300],flush=True)
            return False
    with ThreadPoolExecutor(int(workers)) as pool:
        outcomes=list(pool.map(trial,cases))
    return int(not all(outcomes))


if __name__=='__main__':
    sys.exit(main())
