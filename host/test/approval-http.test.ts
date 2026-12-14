import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../src/storage/database.js'
import { startHost } from '../src/server.js'

async function startChild(dir: string): Promise<{ child: ChildProcess; url: string; exited: Promise<unknown[]> }> {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/main.js', import.meta.url)), '--data-dir', dir, '--workspace-root', dir], {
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
    const resumed = await startHost({ dataDir: dir, port: 0, workspaceRoot: dir })
    try {
      const response = await fetch(`${resumed.url}/actions/${actionId}`, { headers: { 'x-amp-workspace': dir } })
      assert.equal(response.status, 200)
      const recovered: unknown = await response.json()
      assert.equal(field(recovered, 'status'), 'completed')
      const verifyDb = openDatabase(dir)
      assert.equal(verifyDb.prepare('SELECT attempt_count FROM actions WHERE id = ?').get(actionId)?.attempt_count, 1)
      assert.equal(verifyDb.prepare("SELECT COUNT(*) AS count FROM task_events WHERE kind = 'action.completed'").get()?.count, 1)
      verifyDb.close()
    } finally { await resumed.close() }
  } finally { child?.kill(); rmSync(dir, { recursive: true, force: true }) }
})

await test('B: HTTP approval reports conflict and preserves a manual edit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-http-conflict-'))
  const host = await startHost({ dataDir: dir, port: 0, workspaceRoot: dir })
  try {
    writeFileSync(join(dir, 'source.txt'), 'old')
    const goal = `fixture:write:source.txt:${Buffer.from('approved').toString('base64')}`
    const created = await command(host.url, dir, { command: 'task.create', goal })
    const started = await command(host.url, dir, { command: 'task.start', taskId: field(created, 'taskId') })
    const actionId = field(started, 'actionId')
    writeFileSync(join(dir, 'source.txt'), 'manual')
    const response = await fetch(`${host.url}/commands`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-amp-workspace': dir, 'x-amp-user': 'alice' },
      body: JSON.stringify({ version: 1, requestId: randomUUID(), command: 'action.approve', actionId }),
    })
    assert.equal(response.status, 409)
    assert.deepEqual(await response.json(), { code: 'ACTION_CONFLICT' })
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'manual')
  } finally { await host.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('04.20 pending approvals survive restart for missing, empty and existing targets', async () => {
  for (const initial of [null, '', 'original\n']) {
    const dir = mkdtempSync(join(tmpdir(), 'amp-pending-restart-'))
    let host = await startHost({ dataDir: dir, port: 0, workspaceRoot: dir })
    try {
      if (initial !== null) writeFileSync(join(dir, 'source.txt'), initial)
      const expected = Buffer.from('approved\n')
      const goal = `fixture:write:source.txt:${expected.toString('base64')}`
      const created = await command(host.url, dir, { command: 'task.create', goal })
      const started = await command(host.url, dir, { command: 'task.start', taskId: field(created, 'taskId') })
      const actionId = field(started, 'actionId')
      const query = async (path: string): Promise<unknown> => {
        const response = await fetch(`${host.url}${path}`, { headers: { 'x-amp-workspace': dir } })
        assert.equal(response.status, 200)
        return response.json() as Promise<unknown>
      }
      const before = await query(`/actions/${actionId}`)
      const preview = await query(`/actions/${actionId}/preview`)
      assert.equal(field(before, 'actionId'), actionId)
      assert.equal(field(before, 'status'), 'pending')
      if (initial === null) assert.equal(existsSync(join(dir, 'source.txt')), false)
      else assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), initial)
      await host.close()
      host = await startHost({ dataDir: dir, port: 0, workspaceRoot: dir })
      assert.deepEqual(await query(`/actions/${actionId}`), before)
      assert.deepEqual(await query(`/actions/${actionId}/preview`), preview)
      const approved = await command(host.url, dir, { command: 'action.approve', actionId })
      assert.equal(field(approved, 'status'), 'completed')
      assert.deepEqual(readFileSync(join(dir, 'source.txt')), expected)
    } finally { await host.close(); rmSync(dir, { recursive: true, force: true }) }
  }
})

await test('pending references follow workspace, task version and cancellation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pending-'))
  const host = await startHost({ dataDir: dir, workspaceRoot: dir, port: 0 })
  try {
    const taskId = field(await command(host.url, dir, { command: 'task.create', goal: 'fixture:write:a.txt:YQ==' }), 'taskId')
    const actionId = field(await command(host.url, dir, { command: 'task.start', taskId }), 'actionId')
    const load = (workspace: string) => fetch(host.url + '/tasks/' + taskId + '/pending', { headers: { 'x-amp-workspace': workspace } })
    assert.equal((await load(dir + '-other')).status, 404)
    const expected = { taskId, taskVersion: 3, latestActionId: actionId, actionIds: [actionId], questionIds: [] }
    assert.deepEqual(await (await load(dir)).json(), expected)
    await command(host.url, dir, { command: 'task.cancel', taskId })
    assert.deepEqual(await (await load(dir)).json(), { ...expected, taskVersion: 4, actionIds: [] })
  } finally { await host.close(); rmSync(dir, { recursive: true, force: true }) }
})
