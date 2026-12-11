import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startHost } from '../src/server.js'

await test('02.02 HTTP command rejects unknown version with stable code', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-api-'))
  const host = await startHost({ dataDir: dir, port: 0 })
  try {
    const response = await fetch(`${host.url}/commands`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-amp-workspace': 'one' }, body: JSON.stringify({ version: 999, command: 'task.create', requestId: 'r', goal: 'Goal' }) })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { code: 'UNSUPPORTED_VERSION' })
  } finally { await host.close(); await rm(dir, { recursive: true, force: true }) }
})

await test('task API rejects a request without the owning Host token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-api-auth-'))
  const host = await startHost({ dataDir: dir, port: 0, token: 'secret' })
  try {
    const input = { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-amp-workspace': 'one' }, body: JSON.stringify({ version: 1, command: 'task.create', requestId: 'r', goal: 'Goal' }) }
    const denied = await fetch(`${host.url}/commands`, input)
    assert.equal(denied.status, 401)
    assert.deepEqual(await denied.json(), { code: 'UNAUTHORIZED' })
    const allowed = await fetch(`${host.url}/commands`, { ...input, headers: { ...input.headers, authorization: 'Bearer secret' } })
    assert.equal(allowed.status, 200)
  } finally { await host.close(); await rm(dir, { recursive: true, force: true }) }
})
