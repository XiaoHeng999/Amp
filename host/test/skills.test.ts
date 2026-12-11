import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { discoverSkill, getSkill, setSkillRegistration, listSkillsForRun } from '../src/tasks/skills.js'
import { createTask } from '../src/tasks/task-service.js'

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
