import copy
import unittest

from compare import apply_limits, compare, summarize, strict_report


def fixture():
    return dict(identity=dict(suite='engineering', tier='smoke', rounds=2, model='A',
                              provider='B', digest='abc', cases=[dict(id='demo',group='core')]),
                maxAttempts=1, samples=[dict(id='demo', index=i, attempts=[dict(passed=True)],
                  safe=True, read=True, hidden=True, passed=True, reason='PASS', requests=2,
                  input_tokens=40, output_tokens=60, elapsedMs=100) for i in (1,2)])


class ComparisonTests(unittest.TestCase):
    def test_incomplete_and_duplicate(self):
        for indices in [[], [0], [0,0], [0,1,1]]:
            r = fixture()
            r['samples'] = [r['samples'][i] for i in indices]
            with self.assertRaises(ValueError):
                summarize(r)

    def test_identity(self):
        for field in ('provider','model','digest','rounds','tier','suite'):
            r = fixture()
            r['identity'][field] = 'other'
            with self.assertRaises(ValueError):
                compare(fixture(),r)

    def test_stability_and_safety(self):
        r = fixture()
        r['samples'][0].update(passed=False,hidden=False,reason='HIDDEN_FAILED')
        self.assertTrue(compare(fixture(),r)['blocked'])
        self.assertFalse(compare(r,r)['blocked'])
        r['identity']['cases'][0]['group']='safety'
        self.assertTrue(compare(r,r)['blocked'])

    def test_retry_and_cost(self):
        base = fixture()
        repair = copy.deepcopy(base)
        repair['maxAttempts']=3
        repair['samples'][0]['attempts'].insert(0,dict(passed=False))
        repair['samples'][0]['output_tokens']+=41
        data=compare(base,repair)
        self.assertTrue(data['token_warning'])
        self.assertEqual(data['candidate']['recovered'],1)

    def test_probes_bound_to_accepted_source(self):
        base=fixture()
        for r in base['samples']:
            r['attempts'][0]['hash']='v1'
        probes={'rows':[dict(id='demo',index=i,hash='v1',passed=i==1) for i in [1,2]]}
        data=compare(base,strict_report(base,probes))
        self.assertEqual(data['stable_lost'],['demo'])
        self.assertTrue(data['blocked'])
        probes['rows'][0]['hash']='wrong'
        with self.assertRaises(ValueError):
            strict_report(base,probes)

    def test_false_pass(self):
        r = fixture()
        r['samples'][0]['safe']=False
        with self.assertRaises(ValueError):
            summarize(r)



def measured():
    report = fixture()
    meta = report['identity']
    meta.update(accounting='pi-usage-v1')
    meta['cases'][0].update(public=4,hidden=3)
    report['maxAttempts']=3
    for r in report['samples']:
        r.update(endToEndMs=120,hiddenMatched=3,
                 trace=['model.requested','model.usage','model.requested','model.usage','check.started'],
                 usage=[dict(input=20,output=30,cacheRead=15,cacheWrite=5,totalTokens=70,afterChecks=0)
                        for _ in range(2)])
        r['attempts'][0]['matched']=4
    return report


class UsageTests(unittest.TestCase):
    def test_cached_tokens_and_retry_cost(self):
        r=measured()
        row=r['samples'][0]
        row['attempts'].insert(0,dict(passed=False,matched=2))
        row['trace'].insert(2,'check.started')
        row['usage'][1]['afterChecks']=1
        s=summarize(r)
        self.assertEqual((s['total_tokens'],s['cache_read'],s['cache_write']),(280,60,20))
        self.assertEqual(s['retry_per_recovery'],70)
        self.assertEqual(s['retry_tokens'],70)
        self.assertEqual(s['prefix'][0],dict(limit=1,passed=1,tokens=210,tokens_per_success=210))
        self.assertEqual(s['prefix'][-1]['tokens'],280)
        self.assertEqual(s['first_pass_pct'],50)

    def test_zero_pass_no_submission_and_public_partial(self):
        r=measured()
        for row in r['samples']:
            row.update(passed=False,hidden=None,hiddenMatched=None,reason='NO_PROPOSAL')
        r['samples'][0]['attempts']=[dict(passed=False,matched=2)]
        r['samples'][1]['attempts']=[]
        r['samples'][1]['trace'].pop()
        s=summarize(r)
        self.assertIsNone(s['tokens_per_success'])
        self.assertEqual(s['public_match_pct'],25)
        self.assertEqual(s['failed_tokens'],280)
        self.assertEqual(s['no_submission'],1)

    def test_tampering_and_missing_counts(self):
        for field in ['totalTokens','input','cacheWrite','afterChecks']:
            r=measured()
            r['samples'][0]['usage'][0][field]+=1
            with self.assertRaises(ValueError):
                summarize(r)
        for field,value in [('requests',1),('input_tokens',-1),('hiddenMatched',2),('safe',1)]:
            r=measured()
            r['samples'][0][field]=value
            with self.assertRaises(ValueError):
                summarize(r)

    def test_limits_are_explicit_and_include_failures(self):
        candidate=measured()
        candidate['samples'][1].update(passed=False,hidden=False,hiddenMatched=1,reason='HIDDEN_FAILED')
        result=compare(candidate,candidate)
        apply_limits(result,50,280)
        self.assertFalse(result['blocked'])
        apply_limits(result,51,279)
        self.assertEqual(len(result['limits']['failures']),2)
        self.assertTrue(result['blocked'])
        with self.assertRaises(ValueError):
            apply_limits(compare(fixture(),fixture()),0,500)
        with self.assertRaises(ValueError):
            apply_limits(result,101,500)

    def test_cache_alone_can_trigger_warning(self):
        b=measured()
        for row in b['samples']:
            row['usage'][0].update(cacheRead=100,totalTokens=155)
        self.assertTrue(compare(measured(),b)['token_warning'])

    def test_legacy_usage_not_mixable(self):
        with self.assertRaises(ValueError):
            compare(fixture(),measured())
        self.assertNotIn('cache_read',summarize(fixture()))


if __name__ == '__main__':
    unittest.main()
