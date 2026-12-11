import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { launchHost, waitForHost, stopHost } from '../electron/host-process'
import { createRemoteTask, getRemoteTask, getRemoteEvents, listRemoteTasks } from '../electron/task-client'

test('02.16 recent task and last event survive Host restart', { timeout: 15000 }, async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'amp-reconnect-'))
  const entry = path.resolve(__dirname, '../../../host/dist/src/main.js')
  const token = 'test-token'
  let child = launchHost({ executable: process.execPath, entry, dataDir, token })
  try {
    const first = await waitForHost(child)
    const created = await createRemoteTask(first.url, 'default', token, 'Restore this goal', 'request-1')
    const firstEvent = (await getRemoteEvents(first.url, 'default', token, created.taskId, 0)).at(-1)
    assert.equal(firstEvent?.seq, 1)
    await stopHost(child)
    child = launchHost({ executable: process.execPath, entry, dataDir, token })
    const second = await waitForHost(child)
    assert.equal((await getRemoteTask(second.url, 'default', token, created.taskId))?.id, created.taskId)
    assert.deepEqual((await getRemoteEvents(second.url, 'default', token, created.taskId, 0)).at(-1), firstEvent)
    assert.equal(await getRemoteTask(second.url, 'other', token, created.taskId), null)
  } finally { await stopHost(child); await rm(dataDir, { recursive: true, force: true }) }
}).catch((error: unknown) => { throw error })

test('06.01 task creation binds each selected directory', { timeout: 15000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'amp-workspaces-'))
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  await Promise.all([mkdir(a), mkdir(b)])
  const child = launchHost({ executable: process.execPath, entry: path.resolve(__dirname, '../../../host/dist/src/main.js'), dataDir: dir, token: 'test-token', workspaceRoot: dir })
  try {
    const host = await waitForHost(child)
    const first = await createRemoteTask(host.url, a, 'test-token', 'First', 'request-a')
    const second = await createRemoteTask(host.url, b, 'test-token', 'Second', 'request-b')
    assert.equal((await getRemoteTask(host.url, a, 'test-token', first.taskId))?.workspace, a)
    assert.equal((await getRemoteTask(host.url, b, 'test-token', second.taskId))?.workspace, b)
    assert.equal(await getRemoteTask(host.url, b, 'test-token', first.taskId), null)
    assert.deepEqual((await listRemoteTasks(host.url, a, 'test-token')).map(task => task.id), [first.taskId])
    assert.deepEqual((await listRemoteTasks(host.url, b, 'test-token')).map(task => task.id), [second.taskId])
  } finally { await stopHost(child); await rm(dir, { recursive: true, force: true }) }
}).catch((error: unknown) => { throw error })
