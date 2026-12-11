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
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 7').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec("ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'ready'")
      db.exec("ALTER TABLE steps ADD COLUMN status TEXT NOT NULL DEFAULT 'ready'")
      db.exec("ALTER TABLE runs ADD COLUMN status TEXT NOT NULL DEFAULT 'running'")
      db.exec('ALTER TABLE runs ADD COLUMN started_at TEXT')
      db.exec('ALTER TABLE runs ADD COLUMN ended_at TEXT')
      db.exec('ALTER TABLE runs ADD COLUMN result TEXT')
      db.exec("CREATE UNIQUE INDEX one_active_run_per_step ON runs(step_id) WHERE status = 'running'")
      db.exec('INSERT INTO schema_migrations (version) VALUES (7)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 8').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE steps ADD COLUMN checkpoint TEXT')
      db.exec(`CREATE TABLE questions (
        id TEXT PRIMARY KEY,
        step_id TEXT NOT NULL REFERENCES steps(id),
        run_id TEXT NOT NULL REFERENCES runs(id),
        text TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'consumed')),
        answer TEXT
      )`)
      db.exec("CREATE UNIQUE INDEX one_open_question_per_step ON questions(step_id) WHERE status = 'open'")
      db.exec('INSERT INTO schema_migrations (version) VALUES (8)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 9').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE reply_receipts (
      workspace TEXT NOT NULL,
      request_id TEXT NOT NULL,
      question_id TEXT NOT NULL REFERENCES questions(id),
      answer TEXT NOT NULL,
      task_id TEXT NOT NULL REFERENCES tasks(id),
      run_id TEXT NOT NULL REFERENCES runs(id),
      version INTEGER NOT NULL,
      PRIMARY KEY (workspace, request_id)
    )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (9)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 10').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE steps ADD COLUMN output TEXT')
      db.exec('INSERT INTO schema_migrations (version) VALUES (10)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 11').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE snapshots (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('bytes', 'missing')),
        content BLOB,
        CHECK ((kind = 'missing' AND content IS NULL) OR (kind = 'bytes' AND content IS NOT NULL))
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (11)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 12').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE actions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        step_id TEXT NOT NULL REFERENCES steps(id),
        run_id TEXT NOT NULL REFERENCES runs(id),
        target TEXT NOT NULL,
        original_id TEXT NOT NULL REFERENCES snapshots(id),
        proposed_id TEXT NOT NULL REFERENCES snapshots(id),
        approver TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'rejected', 'expired', 'conflict', 'intent', 'completed', 'verify')),
        attempt_count INTEGER NOT NULL DEFAULT 0,
        result TEXT,
        CHECK (attempt_count >= 0)
      )`)
      db.exec('CREATE INDEX actions_by_task ON actions(task_id)')
      db.exec('INSERT INTO schema_migrations (version) VALUES (12)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 13').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE actions ADD COLUMN resolved_path TEXT')
      db.exec(`CREATE TABLE target_locks (
        resolved_path TEXT PRIMARY KEY,
        action_id TEXT NOT NULL UNIQUE REFERENCES actions(id)
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (13)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 14').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE actions ADD COLUMN task_version INTEGER')
      db.exec('INSERT INTO schema_migrations (version) VALUES (14)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 15').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE actions ADD COLUMN execution_run_id TEXT REFERENCES runs(id)')
      db.exec('INSERT INTO schema_migrations (version) VALUES (15)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 16').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE fault_actions (
        action_id TEXT PRIMARY KEY REFERENCES actions(id),
        fired INTEGER NOT NULL DEFAULT 0 CHECK (fired IN (0, 1))
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (16)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 17').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE runs ADD COLUMN model_provider TEXT')
      db.exec('ALTER TABLE runs ADD COLUMN model_id TEXT')
      db.exec('ALTER TABLE runs ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0')
      db.exec('ALTER TABLE runs ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0')
      db.exec('ALTER TABLE runs ADD COLUMN stop_reason TEXT')
      db.exec('INSERT INTO schema_migrations (version) VALUES (17)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 18').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE artifacts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        step_id TEXT NOT NULL REFERENCES steps(id),
        run_id TEXT NOT NULL REFERENCES runs(id),
        action_id TEXT NOT NULL UNIQUE REFERENCES actions(id),
        target TEXT NOT NULL,
        original_id TEXT NOT NULL REFERENCES snapshots(id),
        actual_id TEXT NOT NULL REFERENCES snapshots(id),
        version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (task_id, version)
      )`)
      db.exec('CREATE INDEX artifacts_by_task ON artifacts(task_id, version)')
      db.exec('INSERT INTO schema_migrations (version) VALUES (18)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 19').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE channel_files (
        task_id TEXT NOT NULL REFERENCES tasks(id),
        platform_file_id TEXT NOT NULL,
        name TEXT NOT NULL,
        snapshot_id TEXT NOT NULL REFERENCES snapshots(id),
        PRIMARY KEY (task_id, platform_file_id)
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (19)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 20').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE channel_routes (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id),
        platform TEXT NOT NULL,
        account_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        message_id TEXT NOT NULL
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (20)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 21').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE channel_notifications (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        conversation_id TEXT NOT NULL,
        text TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'delivered')),
        attempts INTEGER NOT NULL DEFAULT 0
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (21)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 22').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE channel_accounts (
        platform TEXT NOT NULL,
        account_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace TEXT NOT NULL,
        PRIMARY KEY (platform, account_id)
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (22)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 23').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE schedule_triggers (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        timezone TEXT NOT NULL,
        trigger_at TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'fired', 'skipped')),
        outcome TEXT
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (23)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 24').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE schedule_triggers ADD COLUMN question_id TEXT REFERENCES questions(id)')
      db.exec('INSERT INTO schema_migrations (version) VALUES (24)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 25').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE memories (
        id TEXT PRIMARY KEY,
        workspace TEXT NOT NULL,
        source_task_id TEXT NOT NULL REFERENCES tasks(id),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT
      )`)
      db.exec('CREATE INDEX memories_by_workspace ON memories(workspace, deleted_at)')
      db.exec('INSERT INTO schema_migrations (version) VALUES (25)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 26').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE mcp_actions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        run_id TEXT NOT NULL REFERENCES runs(id),
        tool_id TEXT NOT NULL,
        input_json TEXT NOT NULL,
        schema_json TEXT NOT NULL,
        approver TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'intent', 'completed', 'verify')),
        result_json TEXT
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (26)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 27').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE skills (
        id TEXT PRIMARY KEY,
        workspace TEXT NOT NULL,
        source TEXT NOT NULL,
        name TEXT NOT NULL,
        active_version TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        scope TEXT NOT NULL DEFAULT 'workspace',
        UNIQUE (workspace, source, name)
      )`)
      db.exec(`CREATE TABLE skill_versions (
        skill_id TEXT NOT NULL REFERENCES skills(id),
        version TEXT NOT NULL,
        body TEXT NOT NULL,
        PRIMARY KEY (skill_id, version)
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (27)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 28').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE skill_run_refs (
        run_id TEXT NOT NULL REFERENCES runs(id),
        skill_id TEXT NOT NULL REFERENCES skills(id),
        version TEXT NOT NULL,
        PRIMARY KEY (run_id, skill_id),
        FOREIGN KEY (skill_id, version) REFERENCES skill_versions(skill_id, version)
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (28)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 29').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE skill_drafts (
        id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL REFERENCES skills(id),
        version TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('draft', 'reviewed', 'published'))
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (29)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 30').get()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE task_domains (
        task_id TEXT NOT NULL REFERENCES tasks(id),
        domain_name TEXT NOT NULL,
        PRIMARY KEY (task_id, domain_name)
      )`)
      db.exec('INSERT INTO schema_migrations (version) VALUES (30)')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 31').get()) {
    db.exec(`CREATE TABLE preview_jobs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id),
      input_id TEXT NOT NULL REFERENCES snapshots(id),
      project_version INTEGER NOT NULL CHECK (project_version > 0),
      parameters TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed')),
      result_id TEXT REFERENCES snapshots(id),
      error TEXT,
      created_at TEXT NOT NULL
    )`)
    db.exec('INSERT INTO schema_migrations (version) VALUES (31)')
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 32').get()) {
    db.exec(`CREATE TABLE coding_change_sets (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id),
      run_id TEXT NOT NULL REFERENCES runs(id),
      status TEXT NOT NULL CHECK (status IN ('proposed', 'approved', 'completed', 'conflict')),
      created_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE coding_change_files (
      change_set_id TEXT NOT NULL REFERENCES coding_change_sets(id),
      ordinal INTEGER NOT NULL,
      target TEXT NOT NULL,
      original_id TEXT NOT NULL REFERENCES snapshots(id),
      proposed_id TEXT NOT NULL REFERENCES snapshots(id),
      status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'conflict')),
      actual_id TEXT REFERENCES snapshots(id),
      PRIMARY KEY (change_set_id, ordinal),
      UNIQUE (change_set_id, target)
    )`)
    db.exec('INSERT INTO schema_migrations (version) VALUES (32)')
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 33').get()) {
    db.exec('ALTER TABLE coding_change_sets ADD COLUMN approved_by TEXT')
    db.exec('INSERT INTO schema_migrations (version) VALUES (33)')
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 34').get()) {
    db.exec(`CREATE TABLE coding_test_runs (
      id TEXT PRIMARY KEY,
      change_set_id TEXT NOT NULL REFERENCES coding_change_sets(id),
      command TEXT NOT NULL,
      args_json TEXT NOT NULL,
      exit_code INTEGER,
      stdout TEXT NOT NULL,
      stderr TEXT NOT NULL,
      failures_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`)
    db.exec('INSERT INTO schema_migrations (version) VALUES (34)')
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 35').get()) {
    db.exec(`CREATE TABLE browser_results (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id),
      source_url TEXT NOT NULL,
      result_url TEXT NOT NULL,
      screenshot_id TEXT NOT NULL REFERENCES snapshots(id),
      created_at TEXT NOT NULL
    )`)
    db.exec('INSERT INTO schema_migrations (version) VALUES (35)')
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 36').get()) {
    db.exec(`CREATE TABLE cua_observations (
      run_id TEXT PRIMARY KEY REFERENCES runs(id),
      window_id TEXT NOT NULL,
      window_title TEXT NOT NULL,
      before_id TEXT NOT NULL REFERENCES snapshots(id),
      after_id TEXT REFERENCES snapshots(id)
    )`)
    db.exec('INSERT INTO schema_migrations (version) VALUES (36)')
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 37').get()) {
    db.exec(`CREATE TABLE pcb_deliveries (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id),
      version INTEGER NOT NULL,
      preview_id TEXT NOT NULL REFERENCES snapshots(id),
      report_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (task_id, version)
    )`)
    db.exec(`CREATE TABLE pcb_delivery_files (
      delivery_id TEXT NOT NULL REFERENCES pcb_deliveries(id),
      name TEXT NOT NULL,
      snapshot_id TEXT NOT NULL REFERENCES snapshots(id),
      PRIMARY KEY (delivery_id, name)
    )`)
    db.exec('INSERT INTO schema_migrations (version) VALUES (37)')
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 38').get()) {
    db.exec(`CREATE TABLE page_requirements (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id),
      source_url TEXT NOT NULL,
      text_id TEXT NOT NULL REFERENCES snapshots(id)
    )`)
    db.exec(`CREATE TABLE coding_change_sources (
      change_set_id TEXT PRIMARY KEY REFERENCES coding_change_sets(id),
      page_id TEXT NOT NULL REFERENCES page_requirements(id)
    )`)
    db.exec('INSERT INTO schema_migrations (version) VALUES (38)')
  }
  return db
}
