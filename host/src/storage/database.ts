import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

export function openDatabase(dataDir: string): DatabaseSync {
  const db = new DatabaseSync(join(dataDir, 'amp.sqlite'))
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)')
  db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (1)')
  db.exec(`CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    workspace TEXT NOT NULL,
    goal TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0)
  )`)
  db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (2)')
  return db
}
