import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DomainCatalog } from '../src/tasks/domain-packages.js'
import { ToolCatalog } from '../src/tools/catalog.js'

await test('07.32 domain manifest resolves tools, previewer, validator and optional Skill', () => {
  const tools = new ToolCatalog()
  tools.register({ id: 'diagram.render', parameters: {}, execute: () => Promise.resolve('ok') })
  const domains = new DomainCatalog(tools)
  domains.register({ name: 'diagram', tools: ['diagram.render'], previewers: ['svg'], validators: ['syntax'], skills: ['diagram-guide'], requires: ['graphviz'] })
  assert.deepEqual(domains.resolve('diagram'), { name: 'diagram', tools: ['diagram.render'], previewers: ['svg'], validators: ['syntax'], skills: ['diagram-guide'], requires: ['graphviz'] })
  assert.throws(() => domains.register({ name: 'missing', tools: ['not.registered'], previewers: [], validators: [], skills: [], requires: [] }), /DOMAIN_TOOL_NOT_FOUND/)
})

await test('07.33 environment probe reports exact missing software', () => {
  const domains = new DomainCatalog(new ToolCatalog())
  domains.register({ name: 'render', tools: [], previewers: [], validators: [], skills: [], requires: ['blender', 'ffmpeg'] })
  assert.deepEqual(domains.inspectEnvironment('render', software => software === 'ffmpeg'), { available: false, missing: ['blender'] })
  assert.deepEqual(domains.inspectEnvironment('render', () => true), { available: true, missing: [] })
})
