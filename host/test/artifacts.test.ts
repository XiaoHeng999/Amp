import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { approveAction, proposeAction } from '../src/tools/actions.js'
import { artifactBytes, listArtifacts } from '../src/storage/artifacts.js'
import { startHost } from '../src/server.js'

await test('06.11 verified artifact links action and immutable actual bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-artifact-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'file.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'file.txt', Buffer.from('approved'), 'alice', new Date(Date.now() + 60000).toISOString())
    approveAction(db, dir, action.id, 'alice')
    const [artifact] = listArtifacts(db, taskId)
    assert.equal(artifact?.actionId, action.id)
    assert.equal(artifact?.stepId, action.stepId)
    assert.equal(artifact?.originalId, action.original.id)
    assert.equal(artifact?.version, 1)
    assert.deepEqual(artifact && artifactBytes(db, artifact), Buffer.from('approved'))
    writeFileSync(join(dir, 'file.txt'), 'manual edit')
    assert.deepEqual(artifact && artifactBytes(db, artifact), Buffer.from('approved'))
    approveAction(db, dir, action.id, 'alice')
    assert.equal(listArtifacts(db, taskId).length, 1)
    const nextRun = startRun(db, dir, taskId, 'revision')
    const nextAction = proposeAction(db, dir, nextRun.runId, 'file.txt', Buffer.from('second version'), 'alice', new Date(Date.now() + 60000).toISOString())
    approveAction(db, dir, nextAction.id, 'alice')
    const versions = listArtifacts(db, taskId)
    assert.deepEqual(versions.map(item => item.version), [2, 1])
    assert.deepEqual(artifact && artifactBytes(db, artifact), Buffer.from('approved'))
    if (!versions[0]) throw new Error('Missing second artifact')
    assert.deepEqual(artifactBytes(db, versions[0]), Buffer.from('second version'))
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('06.13-06.14 artifact HTTP returns saved diff and bytes within its workspace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-artifact-http-'))
  const db = openDatabase(dir)
  let host: Awaited<ReturnType<typeof startHost>> | undefined
  try {
    writeFileSync(join(dir, 'file.txt'), 'before')
    const { taskId } = createTask(db, dir, 'create-http', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'file.txt', Buffer.from('after'), 'alice', new Date(Date.now() + 60000).toISOString())
    approveAction(db, dir, action.id, 'alice')
    const artifact = listArtifacts(db, taskId)[0]
    if (!artifact) throw new Error('Missing artifact')
    db.close()
    writeFileSync(join(dir, 'file.txt'), 'manual')
    host = await startHost({ dataDir: dir, port: 0, workspaceRoot: dir })
    const get = async (endpoint: string, workspace: string): Promise<Response> => fetch(`${host?.url}${endpoint}`, { headers: { 'x-amp-workspace': workspace } })
    const detailResponse = await get(`/artifacts/${artifact.id}`, dir)
    assert.equal(detailResponse.status, 200)
    const detail: unknown = await detailResponse.json()
    assert.equal((detail as { actionId: string }).actionId, action.id)
    assert.match((detail as { diff: string }).diff, /-before[\s\S]*\+after/)
    const fileResponse = await get(`/artifacts/${artifact.id}/file`, dir)
    assert.equal(fileResponse.status, 200)
    const file = await fileResponse.json() as { base64: string }
    assert.equal(Buffer.from(file.base64, 'base64').toString(), 'after')
    assert.equal((await get(`/artifacts/${artifact.id}`, 'other')).status, 404)
  } finally {
    await host?.close()
    if (db.isOpen) db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
