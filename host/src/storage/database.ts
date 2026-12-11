import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

export function openDatabase(dataDir: string): DatabaseSync {
  const db = new DatabaseSync(join(dataDir, 'amp.sqlite'))
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)')
  db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (1)')
  return db
}
