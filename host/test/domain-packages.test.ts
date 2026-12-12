import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DomainCatalog } from '../src/domains/domain-packages.js'
import { ToolCatalog } from '../src/tools/catalog.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { enableTaskPackages, executeTaskTool, listTaskTools } from '../src/domains/domain-packages.js'

await test('07.32 domain manifest resolves tools, previewer, validator and optional Skill', () => {
  const tools = new ToolCatalog()
  tools.register({ id: 'diagram.render', parameters: {}, execute: () => Promise.resolve('ok') })
  const domains = new DomainCatalog(tools)
  domains.register({ name: 'diagram', tools: ['diagram.render'], previewers: ['svg'], validators: ['syntax'], skills: ['diagram-guide'], requires: ['graphviz'] })
  assert.deepEqual(domains.resolve('diagram'), { name: 'diagram', tools: ['diagram.render'], previewers: ['svg'], validators: ['syntax'], skills: ['diagram-guide'], requires: ['graphviz'] })
  assert.throws(() => domains.register({ name: 'missing', tools: ['not.registered'], previewers: [], validators: [], skills: [], requires: [] }), /DOMAIN_TOOL_NOT_FOUND/)
})

await test('07.34 one Task executes tools from two approved domain packages', async () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-domain-compose-'))
  const db = openDatabase(root)
  try {
    const tools = new ToolCatalog()
    tools.register({ id: 'diagram.draw', parameters: {}, permission: 'draw', environment: 'local', execute: () => Promise.resolve('diagram') })
    tools.register({ id: 'report.write', parameters: {}, permission: 'write', environment: 'local', execute: () => Promise.resolve('report') })
    const domains = new DomainCatalog(tools)
    domains.register({ name: 'diagram', tools: ['diagram.draw'], previewers: [], validators: [], skills: [], requires: [] })
    domains.register({ name: 'report', tools: ['report.write'], previewers: [], validators: [], skills: [], requires: [] })
    const task = createTask(db, root, 'composed', '交付图和报告')
    const permissions = (): ReadonlySet<string> => new Set(['draw', 'write'])
    enableTaskPackages(db, domains, tools, root, task.taskId, ['diagram', 'report'], permissions, 'local')
    assert.deepEqual(listTaskTools(db, domains, tools, root, task.taskId, permissions, 'local').map(tool => tool.id), ['diagram.draw', 'report.write'])
    assert.equal(await executeTaskTool(db, domains, tools, root, task.taskId, 'diagram.draw', {}, permissions, 'local'), 'diagram')
    assert.equal(await executeTaskTool(db, domains, tools, root, task.taskId, 'report.write', {}, permissions, 'local'), 'report')
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.33 environment probe reports exact missing software', () => {
  const domains = new DomainCatalog(new ToolCatalog())
  domains.register({ name: 'render', tools: [], previewers: [], validators: [], skills: [], requires: ['blender', 'ffmpeg'] })
  assert.deepEqual(domains.inspectEnvironment('render', software => software === 'ffmpeg'), { available: false, missing: ['blender'] })
  assert.deepEqual(domains.inspectEnvironment('render', () => true), { available: true, missing: [] })
})
