
-- Tempo initial database schema
-- SQLite / Cloudflare D1
 

CREATE TABLE users (
    id TEXT PRIMARY KEY,
    google_sub TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    name TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX idx_sessions_user
ON sessions(user_id);

CREATE INDEX idx_sessions_expiry
ON sessions(expires_at);

CREATE TABLE entries (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    start_at INTEGER NOT NULL,
    category_id TEXT,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY (user_id, id)
);

CREATE INDEX idx_entries_start
ON entries(user_id, start_at);

CREATE INDEX idx_entries_category
ON entries(user_id, category_id);

CREATE INDEX idx_entries_updated
ON entries(user_id, updated_at);

CREATE TABLE categories (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY (user_id, id)
);

CREATE TABLE goals (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY (user_id, id)
);

CREATE TABLE reflections (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    week TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY (user_id, week)
);

CREATE TABLE preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload))
);

CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT,
    last_seen_at INTEGER NOT NULL,
    last_sync_sequence INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE INDEX idx_devices_user
ON devices(user_id);

CREATE TABLE sync_changes (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    operation TEXT NOT NULL CHECK(operation IN ('upsert', 'delete')),
    created_at INTEGER NOT NULL
);

CREATE INDEX idx_sync_changes_user_sequence
ON sync_changes(user_id, sequence);
