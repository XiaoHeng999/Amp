"""Exact edit application shared by repository scorers."""
def materialize(folder, edits, tmp):
    if not isinstance(edits, list) or not 1 <= len(edits) <= 4:
        raise ValueError('invalid_edit_count')
    mounts = {}
    for item in edits:
        if not isinstance(item, dict):
            raise ValueError('invalid_edit')
        path, old, new = (item.get(k) for k in ('path','old_text','new_text'))
        if not all(isinstance(v,str) for v in (path,old,new)) or not old or old==new:
            raise ValueError('invalid_edit')
        parts = path.split('/')
        if (parts[0]!='repo' or len(parts)<2 or not path.endswith('.py') or
                any(not p or p.startswith('.') or p in ('test','tests') for p in parts) or
                parts[-1].startswith('test_') or parts[-1] in ('conftest.py','setup.py')):
            raise ValueError('invalid_path')
        entry = '/'.join(parts[1:])
        original = folder/'clean'/entry
        if entry in mounts or not original.is_file():
            raise ValueError('unknown_or_duplicate_file')
        source = original.read_bytes()
        if (folder/'src0'/entry).read_bytes()!=source:
            raise ValueError('test_file')
        needle = old.encode()
        start = source.find(needle)
        if start < 0:
            raise ValueError('old_text_missing')
        if source.find(needle,start+1)>=0:
            raise ValueError('old_text_ambiguous')
        file = tmp/str(len(mounts))
        file.write_bytes(source.replace(needle,new.encode(),1))
        mounts[entry] = file
    return list(mounts.items())
