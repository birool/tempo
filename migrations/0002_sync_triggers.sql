
-- Automatically record changes for synchronization.

CREATE TRIGGER entries_sync_insert
AFTER INSERT ON entries
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'entry',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER entries_sync_update
AFTER UPDATE ON entries
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'entry',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER categories_sync_insert
AFTER INSERT ON categories
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'category',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER categories_sync_update
AFTER UPDATE ON categories
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'category',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER goals_sync_insert
AFTER INSERT ON goals
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'goal',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER goals_sync_update
AFTER UPDATE ON goals
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'goal',
    NEW.id,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER reflections_sync_insert
AFTER INSERT ON reflections
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'reflection',
    NEW.week,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER reflections_sync_update
AFTER UPDATE ON reflections
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'reflection',
    NEW.week,
    NEW.version,
    CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
    NEW.updated_at
  );
END;

CREATE TRIGGER preferences_sync_insert
AFTER INSERT ON preferences
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'preferences',
    'preferences',
    NEW.version,
    'upsert',
    NEW.updated_at
  );
END;

CREATE TRIGGER preferences_sync_update
AFTER UPDATE ON preferences
BEGIN
  INSERT INTO sync_changes (
    user_id, entity_type, entity_id, version, operation, created_at
  )
  VALUES (
    NEW.user_id,
    'preferences',
    'preferences',
    NEW.version,
    'upsert',
    NEW.updated_at
  );
END;
