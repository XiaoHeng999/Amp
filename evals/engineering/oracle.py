"""Offline fixture audit. Never mounted in candidate namespaces."""
import itertools
import json
from pathlib import Path


def ranges(rows):
    points = sorted({n for a, b in rows for n in range(min(a,b), max(a,b)+1)})
    result = []
    for _, group in itertools.groupby(enumerate(points), lambda item: item[1]-item[0]):
        values = [v for _, v in group]
        result.append([values[0], values[-1]])
    return result


def resume(rows):
    epoch = step = 0
    while True:
        best = max([s for e,s,ok in rows if ok and e == epoch+1] or [0])
        if best <= step:
            return [epoch, step]
        epoch, step = epoch+1, best


def packing(values):
    # Subset DP minimizing (number of bins, load of last bin).
    dp = [(0,10)]
    for mask in range(1,1 << len(values)):
        options = []
        for i, v in enumerate(values):
            if mask & (1 << i):
                count, load = dp[mask ^ (1 << i)]
                options.append((count,load+v) if load+v <= 10 else (count+1,v))
        dp.append(min(options))
    return dp[-1][0]


def queue(rows):
    latest = {key:(priority,i) for i,(key,priority) in enumerate(rows)}
    return sorted(latest, key=latest.get, reverse=True)


def ledger(values):
    value = 0
    for v in values:
        value = min(max(0,value+v),99)
    return value


def notes(lines):
    return list(dict.fromkeys(line[5:].strip() for line in lines if line.startswith("TODO:") and line[5:].strip()))


cases = json.loads(Path(__file__).with_name("cases.json").read_text())
refs = {fn.__name__:fn for fn in [ranges,resume,packing,queue,ledger,notes]}
assert sorted(refs) == sorted(case['id'] for case in cases)
if __name__ == '__main__':
    for case in cases:
        assert case["public"] and case["hidden"]
        for data, expected in case["public"] + case["hidden"]:
            assert refs[case['id']](data) == expected, (case['id'], data)
    print(len(cases), "cases checked", sum(len(c['public'])+len(c['hidden']) for c in cases), "examples")

    for case in cases:
        name = case['id']
        seen = [x for x,_ in case['public']+case['hidden']]
        for file in ['public.json','holdout.json']:
            examples = json.loads(Path(__file__).with_name(file).read_text())[name]
            assert len(examples)==50
            for x,y in examples:
                assert x not in seen and refs[name](x)==y, (file,name,x)
                seen.append(x)
    print('600 additional examples checked for correctness and separation')
