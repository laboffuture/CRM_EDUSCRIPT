-- Change log for background refresh: GET /bootstrap?since=<cursor> sends only the records written since the last load.
-- Triggers fill it, so no write can be missed, whichever code (or SQL) made it.
--   op 'I' = new record, 'U' = updated record
--   type '*' = what somebody may see could have changed (branch moves, deletions, settings, staff …):
--              every screen loads everything again. This keeps the access rules in one place (src/sync/bootstrap.ts).
-- The scheduler removes entries after two days; a screen with an older cursor loads everything again.
CREATE TABLE IF NOT EXISTS doc_changes (
  seq   INTEGER PRIMARY KEY AUTOINCREMENT,
  type  TEXT NOT NULL,
  id    TEXT NOT NULL,
  op    TEXT NOT NULL,
  at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_doc_changes_at ON doc_changes(at);

CREATE TRIGGER IF NOT EXISTS trg_changes_insert AFTER INSERT ON docs WHEN NEW.type <> 'pw_reset'
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES (NEW.type, NEW.id, 'I');
END;
CREATE TRIGGER IF NOT EXISTS trg_changes_update AFTER UPDATE ON docs WHEN NEW.type <> 'pw_reset'
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES (NEW.type, NEW.id, 'U');
END;

-- Deleted records
CREATE TRIGGER IF NOT EXISTS trg_changes_delete AFTER DELETE ON docs WHEN OLD.type <> 'pw_reset'
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('*', OLD.type, 'D');
END;
-- Master data decides branch access and defaults
CREATE TRIGGER IF NOT EXISTS trg_changes_master_insert AFTER INSERT ON docs
WHEN NEW.type IN ('branch','program','fee','discount','staff')
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('*', NEW.type, 'U');
END;
CREATE TRIGGER IF NOT EXISTS trg_changes_master_update AFTER UPDATE ON docs
WHEN NEW.type IN ('branch','program','fee','discount','staff')
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('*', NEW.type, 'U');
END;
-- An enrolment at another branch opens the student, with earlier enrolments and payments, to that branch
CREATE TRIGGER IF NOT EXISTS trg_changes_cross_branch AFTER INSERT ON docs
WHEN NEW.type = 'enrollment' AND NEW.branch IS NOT (SELECT branch FROM docs WHERE type = 'student' AND id = NEW.ref1)
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('*', NEW.type, 'U');
END;
-- A record moved to another branch, owner or parent record (tasks, calls, payments … follow their parent's branch)
CREATE TRIGGER IF NOT EXISTS trg_changes_access AFTER UPDATE ON docs
WHEN NEW.type <> 'pw_reset' AND (
  OLD.id IS NOT NEW.id OR OLD.type IS NOT NEW.type OR OLD.is_test IS NOT NEW.is_test
  OR (OLD.branch IS NOT NEW.branch AND NEW.type NOT IN ('task','call','comm','moodle_sync','refund','payment'))
  OR (OLD.ref1 IS NOT NEW.ref1 AND NEW.type IN ('task','call','comm','enrollment','moodle_sync','refund','payment'))
  OR (OLD.ref2 IS NOT NEW.ref2 AND NEW.type = 'payment')
  OR (NEW.type = 'approval' AND (OLD.owner IS NOT NEW.owner
      OR json_extract(OLD.data,'$.payload.to') IS NOT json_extract(NEW.data,'$.payload.to'))))
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('*', NEW.type, 'U');
END;

-- Settings the screens hold (not internal counters such as rr_last)
CREATE TRIGGER IF NOT EXISTS trg_changes_setting_insert AFTER INSERT ON settings
WHEN NEW.key IN ('cfg','perms','scope','fx','hist')
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('*', 'settings', 'U');
END;
CREATE TRIGGER IF NOT EXISTS trg_changes_setting_update AFTER UPDATE ON settings
WHEN NEW.key IN ('cfg','perms','scope','fx','hist') AND OLD.data IS NOT NEW.data
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('*', 'settings', 'U');
END;
-- Sandbox receipts are shown once their payment link is settled
CREATE TRIGGER IF NOT EXISTS trg_changes_payment_link AFTER UPDATE ON payment_links
WHEN OLD.status IS NOT NEW.status OR OLD.payment_id IS NOT NEW.payment_id
BEGIN
  INSERT INTO doc_changes (type,id,op) VALUES ('payment_link', NEW.id, 'U');
END;
