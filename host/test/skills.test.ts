import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { discoverSkill, getSkill } from '../src/tasks/skills.js'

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
