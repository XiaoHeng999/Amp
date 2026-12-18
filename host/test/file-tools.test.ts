import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readWorkspaceFile, resolveWorkspaceTarget, writeWorkspaceFile } from '../src/tools/file-tools.js'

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


await test('overwrite truncates old bytes and never recreates a missing target', t => {
  const root = mkdtempSync(join(tmpdir(), 'amp-overwrite-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const target = '中文 文档.txt'
  writeWorkspaceFile(root, target, Buffer.from('original contents'), true)
  writeWorkspaceFile(root, target, Buffer.from('短'), false)
  assert.equal(readWorkspaceFile(root, target).toString(), '短')
  assert.throws(() => writeWorkspaceFile(root, target, Buffer.alloc(0), true), { code: 'EEXIST' })
  writeWorkspaceFile(root, target, Buffer.alloc(0), false)
  assert.equal(readWorkspaceFile(root, target).length, 0)
  rmSync(join(root, target))
  assert.throws(() => writeWorkspaceFile(root, target, Buffer.from('x'), false), { code: 'ENOENT' })
  assert.throws(() => readWorkspaceFile(root, target), { code: 'ENOENT' })
})
