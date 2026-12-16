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
}
