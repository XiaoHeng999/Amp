import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveWorkspaceTarget } from '../src/tools/file-tools.js'

await test('04.01 accepts a workspace target and rejects traversal, absolute paths and escaping symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-files-'))
  try {
    mkdirSync(join(root, 'work'))
    mkdirSync(join(root, 'outside'))
    writeFileSync(join(root, 'work', 'source.txt'), 'hello')
    symlinkSync(join(root, 'outside'), join(root, 'work', 'escape'))
    assert.equal(resolveWorkspaceTarget(join(root, 'work'), 'source.txt'), join(root, 'work', 'source.txt'))
    assert.throws(() => resolveWorkspaceTarget(join(root, 'work'), '../outside/file'), /INVALID_TARGET/)
    assert.throws(() => resolveWorkspaceTarget(join(root, 'work'), '/tmp/file'), /INVALID_TARGET/)
    assert.throws(() => resolveWorkspaceTarget(join(root, 'work'), 'escape/file'), /INVALID_TARGET/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

