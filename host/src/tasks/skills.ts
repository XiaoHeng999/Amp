import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

export interface SkillInfo { id: string; workspace: string; source: string; name: string; activeVersion: string; enabled: boolean; scope: string }

export function getSkill(db: DatabaseSync, workspace: string, id: string): SkillInfo | null {
  const row = db.prepare('SELECT * FROM skills WHERE id = ? AND workspace = ?').get(id, workspace)
  return row ? { id, workspace, source: String(row.source), name: String(row.name), activeVersion: String(row.active_version), enabled: row.enabled === 1, scope: String(row.scope) } : null
}

export function discoverSkill(db: DatabaseSync, workspace: string, source: string, path: string): SkillInfo {
  if (basename(path) !== 'SKILL.md' || !source.trim()) throw new Error('INVALID_SKILL_SOURCE')
  const body = readFileSync(path, 'utf8')
  const name = /^#\s+(.+)$/m.exec(body)?.[1]?.trim()
  if (!name) throw new Error('INVALID_SKILL_DOCUMENT')
  const version = createHash('sha256').update(body).digest('hex')
  const existing = db.prepare('SELECT id FROM skills WHERE workspace = ? AND source = ? AND name = ?').get(workspace, source, name)
  const id = existing ? String(existing.id) : randomUUID()
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('INSERT OR IGNORE INTO skills (id, workspace, source, name, active_version) VALUES (?, ?, ?, ?, ?)').run(id, workspace, source, name, version)
    db.prepare('INSERT OR IGNORE INTO skill_versions (skill_id, version, body) VALUES (?, ?, ?)').run(id, version, body)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  const skill = getSkill(db, workspace, id)
  if (!skill) throw new Error('SKILL_NOT_FOUND')
  return skill
}
