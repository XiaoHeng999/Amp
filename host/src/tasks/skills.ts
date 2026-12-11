import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

export interface SkillInfo { id: string; workspace: string; source: string; name: string; description: string; activeVersion: string; enabled: boolean; scope: string }

export function getSkill(db: DatabaseSync, workspace: string, id: string): SkillInfo | null {
  const row = db.prepare(`SELECT s.*, v.body FROM skills s JOIN skill_versions v ON v.skill_id = s.id AND v.version = s.active_version
    WHERE s.id = ? AND s.workspace = ?`).get(id, workspace)
  const description = row ? String(row.body).split('\n').map(line => line.trim()).find(line => line.length > 0 && !line.startsWith('#')) ?? '' : ''
  return row ? { id, workspace, source: String(row.source), name: String(row.name), description, activeVersion: String(row.active_version), enabled: row.enabled === 1, scope: String(row.scope) } : null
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

export function setSkillRegistration(db: DatabaseSync, workspace: string, id: string, enabled: boolean, scope: string): void {
  if (scope !== 'workspace') {
    if (!scope.startsWith('task:') || !db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(scope.slice(5), workspace)) throw new Error('INVALID_SKILL_SCOPE')
  }
  const result = db.prepare('UPDATE skills SET enabled = ?, scope = ? WHERE id = ? AND workspace = ?').run(enabled ? 1 : 0, scope, id, workspace)
  if (Number(result.changes) !== 1) throw new Error('SKILL_NOT_FOUND')
}

export function listSkillsForRun(db: DatabaseSync, workspace: string, taskId: string): SkillInfo[] {
  const rows = db.prepare("SELECT id FROM skills WHERE workspace = ? AND enabled = 1 AND (scope = 'workspace' OR scope = ?) ORDER BY name").all(workspace, `task:${taskId}`)
  return rows.map(row => getSkill(db, workspace, String(row.id))).filter((skill): skill is SkillInfo => skill !== null)
}

export interface SkillReference { skillId: string; version: string }

export function listSkillReferences(db: DatabaseSync, workspace: string, runId: string): SkillReference[] {
  return db.prepare(`SELECT ref.skill_id, ref.version FROM skill_run_refs ref
    JOIN runs r ON r.id = ref.run_id JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE ref.run_id = ? AND t.workspace = ? ORDER BY ref.skill_id`).all(runId, workspace).map(row => ({ skillId: String(row.skill_id), version: String(row.version) }))
}

export function loadSkillForRun(db: DatabaseSync, workspace: string, runId: string, skillId: string): { version: string; body: string } {
  const run = db.prepare(`SELECT t.id AS task_id FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
  if (!run) throw new Error('RUN_NOT_FOUND')
  const existing = listSkillReferences(db, workspace, runId).find(ref => ref.skillId === skillId)
  const skill = getSkill(db, workspace, skillId)
  if (!existing && (!skill?.enabled || (skill.scope !== 'workspace' && skill.scope !== `task:${String(run.task_id)}`))) throw new Error('SKILL_NOT_AVAILABLE')
  const version = existing?.version ?? skill?.activeVersion
  if (!version) throw new Error('SKILL_NOT_AVAILABLE')
  const row = db.prepare('SELECT body FROM skill_versions WHERE skill_id = ? AND version = ?').get(skillId, version)
  if (!row) throw new Error('SKILL_VERSION_NOT_FOUND')
  db.prepare('INSERT OR IGNORE INTO skill_run_refs (run_id, skill_id, version) VALUES (?, ?, ?)').run(runId, skillId, version)
  return { version, body: String(row.body) }
}

export interface SkillDraft { id: string; skillId: string; version: string; body: string; status: 'draft' | 'reviewed' | 'published' }

export function saveSkillDraft(db: DatabaseSync, workspace: string, skillId: string, body: string): SkillDraft {
  if (!getSkill(db, workspace, skillId)) throw new Error('SKILL_NOT_FOUND')
  if (!/^#\s+.+/m.test(body)) throw new Error('INVALID_SKILL_DOCUMENT')
  const draft: SkillDraft = { id: randomUUID(), skillId, version: createHash('sha256').update(body).digest('hex'), body, status: 'draft' }
  db.prepare("INSERT INTO skill_drafts (id, skill_id, version, body, status) VALUES (?, ?, ?, ?, 'draft')").run(draft.id, skillId, draft.version, body)
  return draft
}

export function getSkillDraft(db: DatabaseSync, workspace: string, id: string): SkillDraft | null {
  const row = db.prepare(`SELECT d.* FROM skill_drafts d JOIN skills s ON s.id = d.skill_id
    WHERE d.id = ? AND s.workspace = ?`).get(id, workspace)
  if (!row) return null
  return { id, skillId: String(row.skill_id), version: String(row.version), body: String(row.body), status: row.status === 'published' ? 'published' : row.status === 'reviewed' ? 'reviewed' : 'draft' }
}

export function reviewSkillDraft(db: DatabaseSync, workspace: string, id: string): void {
  const draft = getSkillDraft(db, workspace, id)
  if (!draft || draft.status !== 'draft') throw new Error('SKILL_DRAFT_NOT_REVIEWABLE')
  db.prepare("UPDATE skill_drafts SET status = 'reviewed' WHERE id = ? AND status = 'draft'").run(id)
}

export function publishSkillDraft(db: DatabaseSync, workspace: string, id: string): SkillInfo {
  db.exec('BEGIN IMMEDIATE')
  try {
    const draft = getSkillDraft(db, workspace, id)
    if (!draft || draft.status !== 'reviewed') throw new Error('SKILL_DRAFT_NOT_REVIEWED')
    db.prepare('INSERT OR IGNORE INTO skill_versions (skill_id, version, body) VALUES (?, ?, ?)').run(draft.skillId, draft.version, draft.body)
    db.prepare('UPDATE skills SET active_version = ? WHERE id = ? AND workspace = ?').run(draft.version, draft.skillId, workspace)
    db.prepare("UPDATE skill_drafts SET status = 'published' WHERE id = ?").run(id)
    const skill = getSkill(db, workspace, draft.skillId)
    if (!skill) throw new Error('SKILL_NOT_FOUND')
    db.exec('COMMIT')
    return skill
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
