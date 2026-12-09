-- Tempo planning: projects
-- SQLite / Cloudflare D1

CREATE TABLE projects (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY (user_id, id)
);

CREATE INDEX idx_projects_updated
ON projects(user_id, updated_at);

CREATE TRIGGER projects_sync_insert
AFTER INSERT ON projects
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'project',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER projects_sync_update
AFTER UPDATE ON projects
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'project',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;
