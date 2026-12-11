import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

export function openDatabase(dataDir: string): DatabaseSync {
  const db = new DatabaseSync(join(dataDir, 'amp.sqlite'))
  db.exec('PRAGMA busy_timeout = 5000')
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
  db.exec(`CREATE TABLE IF NOT EXISTS steps (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    goal TEXT NOT NULL
  )`)
  db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (3)')
  db.exec(`CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    step_id TEXT NOT NULL REFERENCES steps(id),
    reason TEXT NOT NULL
  )`)
  db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (4)')
  db.exec(`CREATE TABLE IF NOT EXISTS task_events (
    task_id TEXT NOT NULL REFERENCES tasks(id),
    seq INTEGER NOT NULL CHECK (seq > 0),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (task_id, seq)
  )`)
  db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (5)')
  db.exec(`CREATE TABLE IF NOT EXISTS command_receipts (
    workspace TEXT NOT NULL,
    request_id TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    goal TEXT NOT NULL,
    PRIMARY KEY (workspace, request_id)
  )`)
  db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (6)')
  return db
}
