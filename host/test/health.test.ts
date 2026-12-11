import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startHost } from '../src/server.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

await test('loopback health exposes loaded Pi and actual process identity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-health-'))
  const host = await startHost({ dataDir: dir, port: 0 })
  try {
    const response = await fetch(`${host.url}/health`)
    assert.equal(response.status, 200)
    const body: unknown = await response.json()
    assert.deepEqual(body, { service: 'amp-host', version: '0.1.0', piVersion: '1.9.1', pid: process.pid })
    assert.equal((await fetch(`${host.url}/missing`)).status, 404)
    assert.equal((await fetch(`${host.url}/health`, { method: 'POST' })).status, 405)
    await assert.rejects(startHost({ dataDir: dir, port: Number(new URL(host.url).port) }))
  } finally { await host.close(); await rm(dir, { recursive: true, force: true }) }
})
