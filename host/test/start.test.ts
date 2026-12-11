import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

await test('standalone entry health PID matches child and shutdown releases it', { timeout: 10000 }, async () => {
  const data = await mkdtemp(join(tmpdir(), 'amp-start-'))
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/main.js', import.meta.url)), '--data-dir', data], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const exited = once(child, 'exit')
  if (!child.stdout) throw new Error('Missing stdout')
  const lines = createInterface({ input: child.stdout })
  try {
    const lineArgs: unknown[] = await once(lines, 'line')
    const line = lineArgs[0]
    assert.equal(typeof line, 'string')
    if (typeof line !== 'string') throw new Error('Missing output')
    const record: unknown = JSON.parse(line)
    assert.ok(typeof record === 'object' && record !== null && 'pid' in record && 'url' in record && 'dataDir' in record)
    assert.equal(record.pid, child.pid)
    assert.equal(record.dataDir, data)
    assert.equal(typeof record.url, 'string')
    if (typeof record.url !== 'string') throw new Error('Missing URL')
    const health: unknown = await (await fetch(`${record.url}/health`)).json()
    assert.deepEqual(health, { service: 'amp-host', version: '0.1.0', pid: child.pid, piVersion: '1.9.1' })
    child.send('shutdown')
    const exitArgs: unknown[] = await exited
    const code = exitArgs[0]
    assert.equal(code, 0)
    await assert.rejects(fetch(`${record.url}/health`))
  } finally {
    child.kill()
    lines.close()
    await exited
    await rm(data, { recursive: true, force: true })
  }
})
