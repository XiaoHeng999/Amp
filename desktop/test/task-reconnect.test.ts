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

import { Workspaces } from '../electron/workspaces'
import { realpath } from 'node:fs/promises'
import { sendRemoteCommand } from '../electron/task-client'

test('14 desktop grants support long Unicode paths and expire on Host restart', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(),'amp-profile-'))
  const dir = await mkdtemp(path.join(tmpdir(),'amp-项目 空格-'))
  const project = path.join(dir,...Array<string>(9).fill('project-0123456789012'))
  const token = 'test-token'
  const options = { executable:process.execPath, entry:path.resolve(__dirname,'../../../host/dist/src/main.js'), dataDir, token, desktopWorkspaces:true }
  let child = launchHost(options)
  try {
    await mkdir(project,{recursive:true})
    const first = await waitForHost(child)
    const registry = new Workspaces(child,dataDir)
    assert.throws(() => registry.id(project))
    await assert.rejects(listRemoteTasks(first.url,'unauthorized',token),/WORKSPACE_NOT_ALLOWED/)
    const root = await registry.select(project)
    assert.equal(root,await realpath(project))
    assert.ok(root.length>200)
    const id = registry.id(root)
    const {taskId} = await createRemoteTask(first.url,id,token,'fixture:write:示例.txt:YQ==','one')
    await sendRemoteCommand(first.url,id,token,'task.start',{taskId})
    assert.equal((await getRemoteTask(first.url,id,token,taskId))?.status,'waiting')
    await stopHost(child)
    child = launchHost(options)
    const second = await waitForHost(child)
    await assert.rejects(listRemoteTasks(second.url,id,token),/WORKSPACE_NOT_ALLOWED/)
    const restored = new Workspaces(child,dataDir)
    await restored.restore()
    assert.equal((await getRemoteTask(second.url,restored.id(root),token,taskId))?.workspace,root)
  } finally {
    await stopHost(child)
    for (const folder of [dir,dataDir]) await rm(folder,{recursive:true,force:true})
  }
}).catch((error: unknown) => { throw error })
