"""Usage and quality metrics. A sample is one task, not one API request."""
from math import ceil
from statistics import median


def ratio(num, den, scale=1):
    return round(scale*num/den, 2) if den else None


def count(value):
    if type(value) is not int or value < 0:
        raise ValueError("invalid count or token usage")
    return value


def validate(row, case, detailed):
    for field in ('passed', 'safe', 'read'):
        if type(row[field]) is not bool:
            raise ValueError("invalid verdict flag")
    if row['hidden'] is not None and type(row['hidden']) is not bool:
        raise ValueError('invalid hidden verdict')
    for key in ('requests','elapsedMs','input_tokens','output_tokens','index'):
        count(row[key])
    for attempt in row['attempts']:
        if type(attempt['passed']) is not bool:
            raise ValueError('invalid attempt verdict')
    if not detailed:
        return
    if count(row['endToEndMs']) < row['elapsedMs']:
        raise ValueError('invalid duration')
    usage = row['usage']
    if not usage or len(usage) != row['requests']:
        raise ValueError('missing request usage')
    checks = 0
    stages = []
    for kind in row['trace']:
        if kind == 'check.started':
            checks += 1
        if kind == 'model.usage':
            stages.append(checks)
    if (checks != len(row['attempts']) or row['trace'].count('model.requested') != len(usage)
            or stages != [count(u['afterChecks']) for u in usage]):
        raise ValueError('usage trace mismatch')
    for u in usage:
        parts = sum(count(u[k]) for k in ('input','output','cacheRead','cacheWrite'))
        if count(u['totalTokens']) != parts or not parts:
            raise ValueError('incomplete request token breakdown')
    for field in ('input','output'):
        if sum(u[field] for u in usage) != row[field+'_tokens']:
            raise ValueError('Host usage mismatch')
    for a in row['attempts']:
        matched = count(a.get('matched',0))
        if matched > case['public'] or (matched == case['public']) != a['passed']:
            raise ValueError('inconsistent public score')
    matched = row['hiddenMatched']
    if matched is not None and (count(matched) > case['hidden'] or row['hidden'] is None):
        raise ValueError('inconsistent hidden score')
    if (matched == case['hidden']) != (row['hidden'] is True):
        raise ValueError('inconsistent hidden score')


def total(row):
    if 'usage' in row:
        return sum(u['totalTokens'] for u in row['usage'])
    return row['input_tokens'] + row['output_tokens']


def breakdown(rows, cases, detailed):
    tokens = sum(total(r) for r in rows)
    passed = sum(r['passed'] for r in rows)
    failed_tokens = sum(total(r) for r in rows if not r['passed'])
    first = sum(r['passed'] and len(r['attempts']) == 1 for r in rows)
    rejected = sum(bool(r['attempts']) and not r['attempts'][0]['passed'] for r in rows)
    times = sorted(r['elapsedMs'] for r in rows)
    out = dict(total_tokens=tokens, failed_tokens=failed_tokens,
               tokens_per_task=ratio(tokens,len(rows)), tokens_per_success=ratio(tokens,passed),
               completion_pct=ratio(passed,len(rows),100), first_pass=first,
               first_pass_pct=ratio(first,len(rows),100), recovery_pct=ratio(passed-first,rejected,100),
               p95_ms=times[ceil(.95*len(rows))-1], public_pass=sum(
                   bool(r['attempts']) and r['attempts'][-1]['passed'] for r in rows),
               hidden_evaluated=sum(r['hidden'] is not None for r in rows))
    if not detailed:
        return out
    calls = [u for r in rows for u in r['usage']]
    cache = sum(u['cacheRead'] for u in calls)
    written = sum(u['cacheWrite'] for u in calls)
    prompt = cache+written+sum(u['input'] for u in calls)
    retry = sum(u['totalTokens'] for u in calls if u['afterChecks'])
    # Equal weight per task. No submission/invalid output receives zero public matches.
    public = sum((r['attempts'] or [{}])[-1].get('matched',0)/cases[r['id']]['public'] for r in rows)
    out.update(cache_read=cache, cache_write=written, prompt_tokens=prompt,
               cache_pct=ratio(cache,prompt,100), retry_tokens=retry,
               retry_pct=ratio(retry,tokens,100), retry_per_recovery=ratio(retry,passed-first),
               public_match_pct=ratio(public,len(rows),100),
               e2e_median_ms=median(r['endToEndMs'] for r in rows))
    return out


def metrics(report):
    rows = report['samples']
    cases = {c['id']:c for c in report['identity']['cases']}
    mode = report['identity'].get('accounting','legacy')
    if mode not in ('legacy','pi-usage-v1'):
        raise ValueError('unknown accounting')
    detailed = mode != 'legacy'
    for r in rows:
        if ('usage' in r) != detailed:
            raise ValueError('mixed accounting')
        validate(r,cases[r['id']],detailed)
    out = breakdown(rows,cases,detailed)
    out['case_metrics'] = {k:breakdown([r for r in rows if r['id']==k],cases,detailed) for k in cases}
    if detailed:
        # Truncate the same trajectories at each retry limit. No resampling.
        out['prefix'] = []
        for limit in range(1,report['maxAttempts']+1):
            passed = sum(r['passed'] and len(r['attempts'])<=limit for r in rows)
            tokens = sum(u['totalTokens'] for r in rows for u in r['usage'] if u['afterChecks']<limit)
            out['prefix'].append(dict(limit=limit,passed=passed,tokens=tokens,
                                      tokens_per_success=ratio(tokens,passed)))
    return out
