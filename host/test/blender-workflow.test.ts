import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSceneCopy, probeBlender } from '../src/tasks/blender-workflow.js'
import { readFileSync } from 'node:fs'

await test('08.20 Blender probe reports version or missing environment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-blender-'))
  try {
    const executable = join(dir, 'blender')
    writeFileSync(executable, '#!/bin/sh\necho "Blender 4.5.3"\n')
    chmodSync(executable, 0o700)
    assert.deepEqual(probeBlender(executable), { available: true, version: '4.5.3' })
    assert.deepEqual(probeBlender(join(dir, 'missing')), { available: false, reason: 'not_found' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('08.21 modifying a versioned scene copy preserves the source digest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-blender-'))
  try {
    const source = join(dir, 'source.blend')
    writeFileSync(source, 'original scene')
    const copy = createSceneCopy(source, dir, 1)
    writeFileSync(copy.path, 'modified scene')
    assert.equal(copy.version, 1)
    assert.equal(readFileSync(source, 'utf8'), 'original scene')
    assert.notEqual(readFileSync(copy.path, 'utf8'), 'original scene')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
