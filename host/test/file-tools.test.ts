import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readWorkspaceFile, resolveWorkspaceTarget } from '../src/tools/file-tools.js'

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

await test('04.02 reads approved source bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-read-'))
  try {
    const bytes = Buffer.from([0, 10, 255])
    writeFileSync(join(root, 'source.txt'), bytes)
    assert.deepEqual(readWorkspaceFile(root, 'source.txt'), bytes)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

