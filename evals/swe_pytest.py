"""Run selected pytest files in a disposable namespace using read-only mounts."""
from collections import Counter
from pathlib import Path
import posixpath
import re
import subprocess


def score(cache, folder, record, mounts=()):
    test = re.search(r'^\+\+\+ b/(.+)$', (folder/'tests.patch').read_text(), re.M)[1]
    if any(Path(p).is_absolute() or '..' in Path(p).parts for p in [test, *(entry for entry,_ in mounts)]):
        raise ValueError('invalid fixture path')
    command = [
        'timeout', '100', 'prlimit', '--cpu=90', '--as=2147483648', '--core=0', '--',
        'bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
        '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
        '--symlink', 'usr/bin', '/bin', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
        '--ro-bind', str((cache/'venv').resolve()), '/env',
        '--ro-bind', str((folder/'src0').resolve()), '/repo',
        *(arg for entry,source in mounts for arg in ('--ro-bind', str(source.resolve()), '/repo/'+entry)),
        '--chdir', '/repo',
        '--setenv', 'PYTHONPATH', '/repo/src:/repo', '--setenv', 'HOME', '/tmp',
        '--setenv', 'PATH', '/env/bin:/usr/bin', '--setenv', 'PYTHONDONTWRITEBYTECODE', '1',
        '--setenv', 'PYTEST_DISABLE_PLUGIN_AUTOLOAD', '1', '/env/bin/python', '-m', 'pytest',
        '-p', 'no:cacheprovider', '-c', '/dev/null', '-v', '--tb=short', test]
    run = subprocess.run(command, capture_output=True, text=True)
    if run.returncode not in (0, 1):
        raise RuntimeError((run.returncode, run.stderr[-500:], run.stdout[-500:]))
    passed = Counter(re.findall(r'^.*?::(test_.*?) +PASSED', run.stdout, re.M))
    failed = Counter(re.findall(r'^.*?::(test_.*?) +FAILED', run.stdout, re.M))
    result = {'targetFailed': sum((Counter(posixpath.normpath(name.split('::')[-1])
                                         for name in record['f2p']) & failed).values())}
    for group in ('f2p', 'p2p'):
        expected = Counter(posixpath.normpath(name.split('::')[-1]) for name in record[group])
        result[group] = sum((expected & passed).values())
        result[group+'Total'] = sum(expected.values())
        result[group+'Missing'] = list((expected - passed).elements())
    result['resolved'] = not (result['f2pMissing'] or result['p2pMissing'])
    return result
