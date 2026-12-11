import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../src/storage/database.js'

async function startChild(dir: string): Promise<{ child: ChildProcess; url: string; exited: Promise<unknown[]> }> {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/main.js', import.meta.url)), '--data-dir', dir], {
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AMP_ENABLE_TEST_FAULTS: '1' },
  })
  const exited: Promise<unknown[]> = once(child, 'exit')
  if (!child.stdout) throw new Error('Missing stdout')
  const lines = createInterface({ input: child.stdout })
  const lineArgs: unknown[] = await once(lines, 'line')
  const line = lineArgs[0]
  lines.close()
  if (typeof line !== 'string') throw new Error('Missing Host URL')
  const record: unknown = JSON.parse(line)
  if (typeof record !== 'object' || record === null || !('url' in record) || typeof record.url !== 'string') throw new Error('Invalid Host URL')
  return { child, url: record.url, exited }
}

async function command(url: string, workspace: string, body: object): Promise<unknown> {
  const response = await fetch(`${url}/commands`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-amp-workspace': workspace, 'x-amp-user': 'alice' },
    body: JSON.stringify({ version: 1, requestId: randomUUID(), ...body }),
  })
  assert.equal(response.status, 200)
  return response.json() as Promise<unknown>
}

function field(value: unknown, name: string): string {
  if (typeof value !== 'object' || value === null || !(name in value)) throw new Error(`Missing ${name}`)
  const entry: unknown = Reflect.get(value, name)
  if (typeof entry !== 'string') throw new Error(`Invalid ${name}`)
  return entry
}

await test('04.17 fault exits after write and before success commit', { timeout: 10000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-crash-'))
  let child: ChildProcess | undefined
  try {
    const host = await startChild(dir)
    child = host.child
    const goal = `fixture:write:source.txt:${Buffer.from('approved').toString('base64')}`
    const created = await command(host.url, dir, { command: 'task.create', goal })
    const started = await command(host.url, dir, { command: 'task.start', taskId: field(created, 'taskId') })
    const actionId = field(started, 'actionId')
    await command(host.url, dir, { command: 'action.armFault', actionId })
    await assert.rejects(command(host.url, dir, { command: 'action.approve', actionId }))
    assert.equal((await host.exited)[0], 87)
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'approved')
    const db = openDatabase(dir)
    assert.equal(db.prepare('SELECT status FROM actions WHERE id = ?').get(actionId)?.status, 'intent')
    assert.equal(db.prepare('SELECT attempt_count FROM actions WHERE id = ?').get(actionId)?.attempt_count, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE kind = 'action.completed'").get()?.count, 0)
    db.close()
  } finally { child?.kill(); rmSync(dir, { recursive: true, force: true }) }
})
