"""Recheck original files and guided drafts with cached, test-patched checkouts."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import posixpath
import re
import subprocess
import sys

cache, base, candidate, output = map(Path, sys.argv[1:])
if output.exists():
    raise FileExistsError(output)


def score(folder, entry, source, record):
    test = re.search(r'^\+\+\+ b/(.+)$', (folder/'tests.patch').read_text(), re.M)[1]
    if any(Path(p).is_absolute() or '..' in Path(p).parts for p in (entry, test)):
        raise ValueError('invalid fixture path')
    command = [
        'timeout', '100', 'prlimit', '--cpu=90', '--as=2147483648', '--core=0', '--',
        'bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
        '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
        '--symlink', 'usr/bin', '/bin', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
        '--ro-bind', str((cache/'venv').resolve()), '/env',
        '--ro-bind', str((folder/'src0').resolve()), '/repo',
        '--ro-bind', str(source.resolve()), '/repo/'+entry, '--chdir', '/repo',
        '--setenv', 'PYTHONPATH', '/repo/src:/repo', '--setenv', 'HOME', '/tmp',
        '--setenv', 'PATH', '/env/bin:/usr/bin', '--setenv', 'PYTHONDONTWRITEBYTECODE', '1',
        '--setenv', 'PYTEST_DISABLE_PLUGIN_AUTOLOAD', '1', '/env/bin/python', '-m', 'pytest',
        '-p', 'no:cacheprovider', '-c', '/dev/null', '-v', '--tb=short', test]
    run = subprocess.run(command, capture_output=True, text=True)
    if run.returncode not in (0, 1):
        raise RuntimeError((run.returncode, run.stderr[-500:], run.stdout[-500:]))
    passed = Counter(re.findall(r'^.*?::(test_.*?) +PASSED', run.stdout, re.M))
    result = {}
    for group in ('f2p', 'p2p'):
        expected = Counter(posixpath.normpath(name.split('::')[-1]) for name in record[group])
        result[group] = sum((expected & passed).values())
        result[group+'Total'] = sum(expected.values())
        result[group+'Missing'] = list((expected - passed).elements())
    result['resolved'] = not (result['f2pMissing'] or result['p2pMissing'])
    return result


reports = [json.loads((path/'report.json').read_text()) for path in (base, candidate)]
fixtures = json.loads((cache/'cases.json').read_text())
rows = []
for fixture, left, right in zip(fixtures, reports[0]['rows'], reports[1]['rows'], strict=True):
    key, entry = fixture['key'], fixture['entry']
    folder = cache/key
    record = json.loads((folder/'record.json').read_text())
    assert left['inputHash'] == right['inputHash']
    row = {'key': key, 'original': score(folder, entry, folder/'original', record)}
    assert row['original']['f2p']==0 and not row['original']['p2pMissing']
    for side, path, trial in [('base', base, left), ('candidate', candidate, right)]:
        assert (trial['key'], trial['entry'], trial['commit']) == (key, entry, record['commit'])
        if not trial.get('hash'):
            row[side] = {'resolved': False, 'reason': 'no draft'}
            continue
        source = path/(key+'.py')
        assert sha256(source.read_bytes()).hexdigest() == trial['hash']
        row[side] = score(folder, entry, source, record)
    rows.append(row)
    print(key, row['base']['resolved'], row['candidate']['resolved'], flush=True)
with output.open('x') as stream:
    json.dump(rows, stream, indent=2)
    stream.write('\n')
