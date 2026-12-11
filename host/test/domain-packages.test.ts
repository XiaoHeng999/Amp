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
