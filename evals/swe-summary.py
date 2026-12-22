"""Summarize without reading prompts, credentials or model-generated source."""
from pathlib import Path
from collections import Counter
import json
import re
import sys

manifest, work, output = map(Path, sys.argv[1:])
load=lambda path:json.loads(path.read_text())
rows=[]
for case in load(manifest):
    key=case['key']
    folder=work/key
    check=load(folder/'verify.json') if (folder/'verify.json').exists() else dict(reason='pending')
    verified=check['reason']=='verified'
    row=dict(key=key,group=case['group'],verified=verified,checks=check)
    file=folder/'base/report.json'
    if not file.exists():
        row.update(status='unstarted')
    else:
        report=load(file)['rows'][0]
        if report['key']!=key:
            raise ValueError(key)
        targets={'repo/'+p for p in re.findall(r'^\+\+\+ b/(.+)$',(folder/'reference.patch').read_text(),re.M)}
        grade=load(folder/'grade-base.json') if (folder/'grade-base.json').exists() else dict(reason='pending')
        calls=[(call['name'],call['hash']) for t in report['trace'] for call in t['calls']
               if call['name'] in ('read_file','search_files','search_text','list_directory')]
        row.update(status=grade['reason'],grade=grade,requests=report['requests'],tokens=report['tokens'],
                   located=bool(targets.intersection(report['reads'])),proposed='hash' in report,
                   lookupCalls=len(calls),repeated=len(calls)-len(set(calls)),toolErrors=len(report['errors']))
    rows.append(row)
done=[r for r in rows if r['status'] not in ('MODEL_ERROR','unstarted')]
def stats(group):
    return dict(n=len(group),status=dict(Counter(r['status'] for r in group)),
                **{key:sum(r.get(key,0) for r in group) for key in
                   ['verified','located','proposed','requests','tokens','lookupCalls','repeated','toolErrors']})
summary=dict(all=stats(rows),completed=stats(done),validated=stats([r for r in done if r['verified']]),
             django=stats([r for r in done if r['key'].startswith('django')]),
             sympy=stats([r for r in done if r['key'].startswith('sympy')]))
print(json.dumps(summary,ensure_ascii=False))
output.write_text(json.dumps(dict(summary=summary,rows=rows),indent=2)+'\n')
