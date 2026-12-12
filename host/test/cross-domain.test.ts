import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { BrowserSessions } from '../src/domains/browser/browser-workflow.js'
import { registerPageRequirement } from '../src/domains/browser/page-requirements.js'
import { approveCodingChangeSet, createCodingChangeSet, executeCodingChangeSet, traceCodingFileSource } from '../src/domains/coding/coding-change-sets.js'
import { DomainCatalog, enableTaskPackages } from '../src/domains/domain-packages.js'
import { ToolCatalog } from '../src/tools/catalog.js'

await test('08.30 final Coding file traces to a Browser page in the same composed Task', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-cross-domain-'))
  const db = openDatabase(dir)
  const server = createServer((_request, response) => { response.end('<html><body><main>Requirement: use blue</main></body></html>') })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
  try {
    const { taskId } = createTask(db, dir, 'cross-domain', 'read then code')
    const tools = new ToolCatalog()
    const domains = new DomainCatalog(tools)
    domains.register({ name: 'browser', tools: [], previewers: [], validators: [], skills: [], requires: [] })
    domains.register({ name: 'coding', tools: [], previewers: [], validators: [], skills: [], requires: [] })
    enableTaskPackages(db, domains, tools, dir, taskId, ['browser', 'coding'], () => new Set(), 'local')
    const sessions = new BrowserSessions(browser)
    await sessions.create(taskId)
    await sessions.navigate(taskId, `http://127.0.0.1:${address.port}/requirements`)
    const source = registerPageRequirement(db, taskId, await sessions.readPage(taskId))
    await sessions.close()
    writeFileSync(join(dir, 'result.txt'), 'old')
    const run = startRun(db, dir, taskId, 'implement requirement')
    const set = createCodingChangeSet(db, dir, run.runId, [{ target: 'result.txt', proposed: Buffer.from('blue') }], source.id)
    approveCodingChangeSet(db, dir, set.id, 'alice')
    executeCodingChangeSet(db, dir, set.id)
    assert.deepEqual(traceCodingFileSource(db, dir, set.id, 'result.txt'), source)
  } finally { await browser.close(); await new Promise<void>(resolve => { server.close(() => resolve()) }); db.close(); rmSync(dir, { recursive: true, force: true }) }
})
