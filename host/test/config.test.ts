import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareConfig } from '../src/config.js'

await test('data directory is absolute, persistent and repeatable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'amp-config-'))
  try {
    const first = await prepareConfig(['--data-dir', 'data'], root)
    const second = await prepareConfig(['--data-dir', 'data'], root)
    assert.equal(first.dataDir, join(root, 'data'))
    assert.deepEqual(first, second)
    assert.ok((await stat(first.dataDir)).isDirectory())
    await assert.rejects(prepareConfig(['--data-dir'], root))
    await assert.rejects(prepareConfig(['--unknown'], root))
    await assert.rejects(prepareConfig(['--port', '65536'], root))
  } finally { await rm(root, { recursive: true, force: true }) }
})
