import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { launchHost } from '../electron/host-process'

const entry = path.resolve(__dirname, '../../../host/dist/src/main.js')

test('Desktop owns distinct Host children', { timeout: 10000 }, async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'amp-desktop-'))
  const first = launchHost({ executable: process.execPath, entry, dataDir })
  const second = launchHost({ executable: process.execPath, entry, dataDir })
  try {
    assert.ok(first.pid)
    assert.ok(second.pid)
    assert.notEqual(first.pid, second.pid)
    assert.equal(first.spawnargs[1], entry)
  } finally {
    const exits = [once(first, 'exit'), once(second, 'exit')]
    first.kill(); second.kill()
    await Promise.all(exits)
    await rm(dataDir, { recursive: true, force: true })
  }
}).catch((error: unknown) => { throw error })
