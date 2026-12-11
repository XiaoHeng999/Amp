import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { probeBlender } from '../src/tasks/blender-workflow.js'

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
