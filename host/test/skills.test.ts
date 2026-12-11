import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { discoverSkill, getSkill, setSkillRegistration, listSkillsForRun, loadSkillForRun, listSkillReferences, saveSkillDraft, getSkillDraft } from '../src/tasks/skills.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'

await test('07.27 indexes SKILL.md name, source and immutable version', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-skill-'))
  const db = openDatabase(root)
  try {
    const path = join(root, 'SKILL.md')
    writeFileSync(path, '# Report Writer\n\nWrite a report.\n')
    const skill = discoverSkill(db, root, 'project', path)
    assert.equal(skill.name, 'Report Writer')
    assert.equal(skill.source, 'project')
    assert.match(skill.activeVersion, /^[0-9a-f]{64}$/)
    assert.deepEqual(getSkill(db, root, skill.id), skill)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.30 draft keeps active Skill version unchanged', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-skill-draft-'))
  const db = openDatabase(root)
  try {
    const path = join(root, 'SKILL.md')
    writeFileSync(path, '# Writer\n\nOriginal.\n')
    const skill = discoverSkill(db, root, 'project', path)
    const draft = saveSkillDraft(db, root, skill.id, '# Writer\n\nImproved.\n')
    assert.equal(getSkillDraft(db, root, draft.id)?.body, '# Writer\n\nImproved.\n')
    assert.equal(getSkill(db, root, skill.id)?.activeVersion, skill.activeVersion)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.29 new Run sees description until a pinned version is loaded', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-skill-load-'))
  const db = openDatabase(root)
  try {
    const path = join(root, 'SKILL.md')
    writeFileSync(path, '# Writer\n\nWrite concise reports.\n\n## Private instructions\nUse precise citations.\n')
    const skill = discoverSkill(db, root, 'project', path)
    const task = createTask(db, root, 'skill-load', '写报告')
    const run = startRun(db, root, task.taskId, 'skill')
    const visible = listSkillsForRun(db, root, task.taskId)
    assert.equal(visible[0]?.description, 'Write concise reports.')
    assert.doesNotMatch(JSON.stringify(visible), /Use precise citations/)
    const loaded = loadSkillForRun(db, root, run.runId, skill.id)
    assert.match(loaded.body, /Use precise citations/)
    assert.deepEqual(listSkillReferences(db, root, run.runId), [{ skillId: skill.id, version: skill.activeVersion }])
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.28 disabled Skill is absent from new Run and scope is retained', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-skill-scope-'))
  const db = openDatabase(root)
  try {
    const path = join(root, 'SKILL.md')
    writeFileSync(path, '# Writer\n\nWrite text.\n')
    const skill = discoverSkill(db, root, 'project', path)
    const task = createTask(db, root, 'skill-task', '写作')
    setSkillRegistration(db, root, skill.id, false, `task:${task.taskId}`)
    assert.deepEqual(listSkillsForRun(db, root, task.taskId), [])
    setSkillRegistration(db, root, skill.id, true, `task:${task.taskId}`)
    assert.deepEqual(listSkillsForRun(db, root, task.taskId).map(item => item.id), [skill.id])
    assert.deepEqual(listSkillsForRun(db, root, 'different-task'), [])
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})
