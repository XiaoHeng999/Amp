import type { DatabaseSync } from 'node:sqlite'

export function migrateConversations(db: DatabaseSync): void {
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=39').get()) {
    db.exec(`
      CREATE TABLE conversations (
        id TEXT PRIMARY KEY NOT NULL,
        workspace TEXT NOT NULL,
        title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
        last_activity INTEGER NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        archived_at INTEGER,
        UNIQUE (workspace,id)
      );
      CREATE INDEX conversation_list ON conversations(workspace,archived_at,pinned DESC,last_activity DESC);
      CREATE TABLE branches (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        label TEXT NOT NULL,
        head_message_id TEXT,
        revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
        UNIQUE(conversation_id,id),
        UNIQUE(conversation_id,label),
        FOREIGN KEY(conversation_id,head_message_id) REFERENCES messages(conversation_id,id)
      );
      CREATE TABLE turns (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        intent TEXT NOT NULL CHECK(intent IN ('chat','analyze','plan','execute','review','restore')),
        status TEXT NOT NULL,
        outcome TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE(conversation_id,request_id),
        UNIQUE(conversation_id,id),
        FOREIGN KEY(conversation_id,branch_id) REFERENCES branches(conversation_id,id)
      );
      CREATE INDEX turn_status ON turns(status,created_at);
      CREATE TABLE messages (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        parent_id TEXT,
        seq INTEGER NOT NULL CHECK(seq>0),
        role TEXT NOT NULL CHECK(role IN ('user','assistant','tool','system')),
        UNIQUE(conversation_id,id),
        UNIQUE(conversation_id,seq),
        FOREIGN KEY(conversation_id,turn_id) REFERENCES turns(conversation_id,id),
        FOREIGN KEY(conversation_id,parent_id) REFERENCES messages(conversation_id,id)
      );
      CREATE INDEX message_parent ON messages(conversation_id,parent_id);
      CREATE TABLE message_parts (
        message_id TEXT NOT NULL REFERENCES messages(id),
        position INTEGER NOT NULL CHECK(position>=0),
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY(message_id,position)
      );
      INSERT INTO schema_migrations(version) VALUES(39);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=40').get()) {
    db.exec(`
      CREATE UNIQUE INDEX task_workspace_id ON tasks(workspace,id);
      CREATE TABLE turn_tasks (
        workspace TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        relation TEXT NOT NULL CHECK(relation IN ('created','continued','referenced')),
        PRIMARY KEY(turn_id,task_id),
        FOREIGN KEY(workspace,conversation_id) REFERENCES conversations(workspace,id),
        FOREIGN KEY(conversation_id,turn_id) REFERENCES turns(conversation_id,id),
        FOREIGN KEY(workspace,task_id) REFERENCES tasks(workspace,id)
      );
      CREATE INDEX turn_task_lookup ON turn_tasks(task_id);
      CREATE TABLE model_calls (
        id TEXT PRIMARY KEY NOT NULL,
        turn_id TEXT NOT NULL REFERENCES turns(id),
        attempt INTEGER NOT NULL CHECK(attempt>0),
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        run_id TEXT REFERENCES runs(id),
        input_tokens INTEGER CHECK(input_tokens>=0),
        output_tokens INTEGER CHECK(output_tokens>=0),
        stop_reason TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        UNIQUE(turn_id,attempt)
      );
      CREATE TABLE conversation_sources (
        workspace TEXT NOT NULL,
        conversation_id TEXT NOT NULL UNIQUE,
        task_id TEXT NOT NULL,
        PRIMARY KEY(workspace,task_id),
        FOREIGN KEY(workspace,conversation_id) REFERENCES conversations(workspace,id),
        FOREIGN KEY(workspace,task_id) REFERENCES tasks(workspace,id)
      );
      INSERT INTO schema_migrations(version) VALUES(40);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=41').get()) {
    db.exec(`
      CREATE TABLE conversation_events (
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        seq INTEGER NOT NULL CHECK(seq>0),
        kind TEXT NOT NULL,
        turn_id TEXT,
        message_id TEXT,
        source_key TEXT NOT NULL,
        PRIMARY KEY(conversation_id,seq),
        UNIQUE(conversation_id,source_key),
        FOREIGN KEY(conversation_id,turn_id) REFERENCES turns(conversation_id,id),
        FOREIGN KEY(conversation_id,message_id) REFERENCES messages(conversation_id,id)
      );
      INSERT INTO schema_migrations(version) VALUES(41);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=42').get()) {
    db.exec(`
      CREATE TABLE conversation_receipts (
        workspace TEXT NOT NULL,
        request_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        head_message_id TEXT,
        title TEXT,
        turn_id TEXT,
        cursor INTEGER,
        PRIMARY KEY(workspace,request_id),
        FOREIGN KEY(workspace,conversation_id) REFERENCES conversations(workspace,id),
        FOREIGN KEY(conversation_id,branch_id) REFERENCES branches(conversation_id,id),
        FOREIGN KEY(conversation_id,turn_id) REFERENCES turns(conversation_id,id)
      );
      INSERT INTO schema_migrations(version) VALUES(42);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=43').get()) {
    db.exec(`
      ALTER TABLE messages ADD COLUMN state TEXT NOT NULL DEFAULT 'final';
      ALTER TABLE messages ADD COLUMN call_id TEXT REFERENCES model_calls(id);
      ALTER TABLE conversation_events ADD COLUMN call_id TEXT REFERENCES model_calls(id);
      ALTER TABLE conversation_events ADD COLUMN chunk_offset INTEGER;
      ALTER TABLE conversation_events ADD COLUMN body TEXT;
      CREATE UNIQUE INDEX one_answer ON messages(turn_id) WHERE role='assistant';
      CREATE INDEX chat_turns ON turns(conversation_id,status,created_at);
      INSERT INTO schema_migrations(version) VALUES(43);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=44').get()) {
    db.exec(`
      CREATE TABLE chat_choices (
        turn_id TEXT NOT NULL REFERENCES turns(id),
        artifact_id TEXT NOT NULL REFERENCES artifacts(id),
        PRIMARY KEY(turn_id,artifact_id)
      );
      CREATE TABLE chat_selections (
        turn_id TEXT PRIMARY KEY REFERENCES turns(id),
        artifact_id TEXT NOT NULL REFERENCES artifacts(id),
        question_id TEXT UNIQUE REFERENCES turns(id)
      );
      INSERT INTO schema_migrations(version) VALUES(44);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=45').get()) {
    db.exec(`
      CREATE TABLE turn_inputs (
        turn_id TEXT NOT NULL REFERENCES turns(id),
        path TEXT NOT NULL, digest TEXT, bytes INTEGER, elapsed_ms INTEGER,
        PRIMARY KEY(turn_id,path)
      );
      INSERT INTO schema_migrations(version) VALUES(45);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=46').get()) {
    db.exec(`
      CREATE TABLE workspace_plans(
        turn_id TEXT PRIMARY KEY REFERENCES turns(id),
        branch_id TEXT NOT NULL REFERENCES branches(id),
        version INTEGER NOT NULL, steps TEXT NOT NULL,
        UNIQUE(branch_id,version)
      );
      CREATE TABLE plan_work(
        plan_id TEXT NOT NULL REFERENCES workspace_plans(turn_id),
        position INTEGER NOT NULL, task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id),
        PRIMARY KEY(plan_id,position)
      );
      INSERT INTO schema_migrations(version) VALUES(46);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=47').get()) {
    db.exec(`
      CREATE TABLE turn_queue(
        turn_id TEXT PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
        predecessor TEXT REFERENCES turns(id), movable INTEGER NOT NULL,
        hold TEXT, owner TEXT, claimed_at INTEGER
      );
      CREATE INDEX turn_queue_previous ON turn_queue(predecessor);
      CREATE TRIGGER release_turn AFTER UPDATE OF status ON turns WHEN OLD.status='running' AND NEW.status!='running'
        BEGIN UPDATE turn_queue SET owner=NULL WHERE turn_id=NEW.id; END;
      INSERT INTO schema_migrations(version) VALUES(47);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=48').get()) {
    db.exec(`
      CREATE TRIGGER pause_followup AFTER UPDATE OF status ON turns
      WHEN NEW.status IN ('cancelled','failed','interrupted') AND NEW.outcome IS NOT 'WITHDRAWN'
      BEGIN UPDATE turn_queue SET hold='dependency' WHERE predecessor=NEW.id; END;
      CREATE TRIGGER pause_old_branch AFTER UPDATE OF label ON branches WHEN OLD.label<>NEW.label
      BEGIN UPDATE turn_queue SET hold='branch' WHERE turn_id IN
        (SELECT id FROM turns WHERE status='queued' AND branch_id=NEW.id); END;
      CREATE TRIGGER pause_rejected AFTER UPDATE OF status ON actions
      WHEN NEW.status IN ('rejected','expired','conflict','verify')
      BEGIN UPDATE turn_queue SET hold='proposal' WHERE turn_id IN
        (SELECT id FROM turns WHERE status='queued' AND conversation_id IN
          (SELECT conversation_id FROM turn_tasks WHERE task_id=NEW.task_id
           UNION SELECT conversation_id FROM conversation_sources WHERE task_id=NEW.task_id)); END;
      INSERT INTO schema_migrations(version) VALUES(48);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=49').get()) {
    db.exec(`
      CREATE TABLE work_guidance(
        task_id TEXT PRIMARY KEY REFERENCES tasks(id),
        body TEXT NOT NULL, applied_run TEXT REFERENCES runs(id), missed INTEGER NOT NULL DEFAULT 0
      );
      CREATE TRIGGER missed_guidance AFTER UPDATE OF status ON tasks WHEN NEW.status NOT IN ('ready','running')
      BEGIN UPDATE work_guidance SET missed=1 WHERE task_id=NEW.id AND applied_run IS NULL; END;
      INSERT INTO schema_migrations(version) VALUES(49);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=50').get()) {
    db.exec(`
      CREATE TABLE work_schedule(task_id TEXT PRIMARY KEY REFERENCES tasks(id),
        prerequisite TEXT NOT NULL REFERENCES tasks(id),actor TEXT NOT NULL);
      CREATE TRIGGER disarm_task AFTER UPDATE OF status ON tasks WHEN NEW.status<>'ready'
      BEGIN
        DELETE FROM work_schedule WHERE task_id=NEW.id OR
          (prerequisite=NEW.id AND NEW.status IN ('failed','cancelled'));
      END;
      CREATE TRIGGER disarm_plan AFTER INSERT ON workspace_plans
      BEGIN DELETE FROM work_schedule WHERE task_id IN (SELECT w.task_id FROM plan_work w
        JOIN workspace_plans p ON w.plan_id=p.turn_id WHERE p.branch_id=NEW.branch_id); END;
      CREATE TRIGGER disarm_archive AFTER UPDATE OF archived_at ON conversations WHEN NEW.archived_at IS NOT NULL
      BEGIN DELETE FROM work_schedule WHERE task_id IN (SELECT task_id FROM turn_tasks WHERE conversation_id=NEW.id); END;
      INSERT INTO schema_migrations(version) VALUES(50);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=51').get()) {
    db.exec(`
      DROP TRIGGER missed_guidance;
      ALTER TABLE work_guidance RENAME TO last_guidance;
      CREATE TABLE work_guidance(
        request_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
        body TEXT NOT NULL, applied_run TEXT REFERENCES runs(id), missed INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO work_guidance SELECT 'old-'||task_id,task_id,body,applied_run,missed FROM last_guidance;
      DROP TABLE last_guidance;
      CREATE UNIQUE INDEX pending_guidance ON work_guidance(task_id) WHERE applied_run IS NULL AND missed=0;
      CREATE INDEX guidance_history ON work_guidance(task_id);
      CREATE TRIGGER missed_guidance AFTER UPDATE OF status ON tasks WHEN NEW.status NOT IN ('ready','running')
      BEGIN UPDATE work_guidance SET missed=1 WHERE task_id=NEW.id AND applied_run IS NULL; END;
      INSERT INTO schema_migrations(version) VALUES(51);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=52').get()) {
    db.exec(`
      CREATE TRIGGER pause_archive AFTER UPDATE OF archived_at ON conversations
      WHEN NEW.archived_at IS NOT NULL
      BEGIN
        UPDATE turn_queue SET hold='archive' WHERE hold IS NULL AND turn_id IN
          (SELECT id FROM turns WHERE conversation_id=NEW.id AND status='queued');
        UPDATE branches SET revision=revision+1 WHERE conversation_id=NEW.id;
      END;
      CREATE INDEX active_turn_owner ON turn_queue(owner) WHERE owner IS NOT NULL;
      INSERT INTO schema_migrations(version) VALUES(52);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=53').get()) {
    db.exec(`
      CREATE TABLE branch_origins(
        branch_id TEXT PRIMARY KEY REFERENCES branches(id),
        parent_branch TEXT NOT NULL REFERENCES branches(id),
        origin_id TEXT NOT NULL REFERENCES messages(id),
        operation TEXT NOT NULL
      );
      CREATE TABLE message_origins(
        message_id TEXT PRIMARY KEY REFERENCES messages(id),
        origin_id TEXT NOT NULL REFERENCES messages(id), operation TEXT NOT NULL
      );
      CREATE TRIGGER valid_message_parent BEFORE INSERT ON messages
        WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM messages
          WHERE id=NEW.parent_id AND conversation_id=NEW.conversation_id AND seq<NEW.seq)
        BEGIN SELECT RAISE(ABORT,'INVALID_PARENT'); END;
      CREATE TRIGGER valid_reparent BEFORE UPDATE OF parent_id,seq ON messages
        WHEN NEW.parent_id IS NOT NULL AND (NEW.parent_id=NEW.id OR NOT EXISTS(SELECT 1 FROM messages
          WHERE id=NEW.parent_id AND conversation_id=NEW.conversation_id AND seq<NEW.seq))
        BEGIN SELECT RAISE(ABORT,'INVALID_PARENT'); END;
      INSERT INTO schema_migrations(version) VALUES(53);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=54').get()) {
    db.exec(`
      CREATE VIEW branch_tasks AS
        SELECT t.branch_id,l.task_id FROM turn_tasks l JOIN turns t ON l.turn_id=t.id
        UNION SELECT b.id,s.task_id FROM conversation_sources s JOIN branches b ON b.conversation_id=s.conversation_id
          WHERE NOT EXISTS(SELECT 1 FROM branch_origins o WHERE o.branch_id=b.id);
      DROP TRIGGER pause_rejected;
      CREATE TRIGGER pause_rejected AFTER UPDATE OF status ON actions
      WHEN NEW.status IN ('rejected','expired','conflict','verify')
      BEGIN UPDATE turn_queue SET hold='proposal' WHERE turn_id IN
        (SELECT id FROM turns WHERE status='queued' AND branch_id IN
          (SELECT branch_id FROM branch_tasks WHERE task_id=NEW.task_id)); END;
      INSERT INTO schema_migrations(version) VALUES(54);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=55').get()) {
    db.exec(`
      CREATE TABLE branch_baselines(branch_id TEXT PRIMARY KEY REFERENCES branches(id),artifact_cursor INTEGER NOT NULL);
      CREATE INDEX artifact_target ON artifacts(target);
      CREATE TRIGGER disarm_old_branch AFTER UPDATE OF label ON branches WHEN NEW.label<>'main'
        BEGIN DELETE FROM work_schedule WHERE task_id IN (SELECT task_id FROM branch_tasks WHERE branch_id=NEW.id); END;
      INSERT INTO schema_migrations(version) VALUES(55);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=56').get()) {
    db.exec(`
      CREATE TRIGGER preserve_child_order BEFORE UPDATE OF seq ON messages
        WHEN EXISTS(SELECT 1 FROM messages WHERE parent_id=OLD.id AND seq<=NEW.seq)
        BEGIN SELECT RAISE(ABORT,'INVALID_PARENT'); END;
      INSERT INTO schema_migrations(version) VALUES(56);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=57').get()) {
    db.exec(`
      CREATE TABLE file_checkpoints(
        seq INTEGER PRIMARY KEY, action_id TEXT UNIQUE NOT NULL REFERENCES actions(id),
        artifact_id TEXT UNIQUE REFERENCES artifacts(id), source_turn TEXT REFERENCES turns(id),
        identity TEXT, parent_identity TEXT, restored_from TEXT REFERENCES file_checkpoints(action_id)
      );
      INSERT INTO file_checkpoints(action_id,artifact_id,source_turn)
        SELECT a.action_id,a.id,(SELECT turn_id FROM turn_tasks l WHERE l.task_id=a.task_id ORDER BY l.rowid DESC LIMIT 1)
        FROM artifacts a JOIN actions x ON a.action_id=x.id WHERE x.status='completed' ORDER BY a.rowid;
      CREATE INDEX checkpoint_turn ON file_checkpoints(source_turn);
      INSERT INTO schema_migrations(version) VALUES(57);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=58').get()) {
    db.exec(`
      CREATE TABLE restore_batches(
        id TEXT PRIMARY KEY, workspace TEXT NOT NULL, actor TEXT NOT NULL,
        selection TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TABLE restore_items(
        batch TEXT NOT NULL REFERENCES restore_batches(id), source TEXT NOT NULL REFERENCES file_checkpoints(action_id),
        action_id TEXT UNIQUE REFERENCES actions(id), status TEXT NOT NULL,
        PRIMARY KEY(batch,source)
      );
      INSERT INTO schema_migrations(version) VALUES(58);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=59').get()) {
    db.exec(`
      ALTER TABLE branch_baselines ADD COLUMN checkpoint_cursor INTEGER NOT NULL DEFAULT 0;
      UPDATE branch_baselines SET checkpoint_cursor=coalesce((
        SELECT max(p.seq) FROM file_checkpoints p JOIN artifacts f ON f.id=p.artifact_id
        WHERE f.rowid<=branch_baselines.artifact_cursor),0);
      INSERT INTO schema_migrations(version) VALUES(59);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=60').get()) {
    db.exec(`
      ALTER TABLE model_calls ADD COLUMN cache_read_tokens INTEGER CHECK(cache_read_tokens>=0);
      ALTER TABLE model_calls ADD COLUMN cache_write_tokens INTEGER CHECK(cache_write_tokens>=0);
      INSERT INTO schema_migrations(version) VALUES(60);
    `)
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=61').get()) {
    db.exec(`
      ALTER TABLE model_calls ADD COLUMN context_window INTEGER CHECK(context_window>0);
      ALTER TABLE model_calls ADD COLUMN output_reserve INTEGER CHECK(output_reserve>=0);
      INSERT INTO schema_migrations(version) VALUES(61);
    `)
  }
}
