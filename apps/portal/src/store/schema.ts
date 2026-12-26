// The organization store's schema (ADR-0010), one list of statements per migration, applied in order and recorded with a
// SHA-256 of their text. The rules that matter most are the database's own, as ADR-0005 has them for PostgreSQL, so code
// that forgets one is still refused:
//
// | Code  | Rule |
// |-------|------|
// | OMN01 | An approved record is never changed, and approving changes nothing but its state and who approved it. |
// | OMN03 | Every save raises a record's version by exactly one, and the version saved is the record's head. |
// | OMN04 | A saved version and the audit trail are append-only: never changed, never deleted. |
// | OMN05 | A record is never deleted. |
// | OMN06 | Every write names its actor; an approval also its role and its rationale (FIN-002). |
// | OMN07 | A new record starts as a draft at version 1, with no approval. |
// | OMN08 | A record keeps its subject, the person it is about (migration 2). |
// | OMN09 | A customer's details are never in a version or the audit trail: they are blanked for good (migration 3). |
// | OMN10 | The crew plan is the organization's one, kept only as it stands; its trail says who and when, never what (migration 4). |
// | OMN11 | A workbook is erased whole or not at all, by a named person with a reason, and nothing is put in it again (migration 5). |
// | OMN12 | An offer's number is the organization's next of its year, given to a calculation once: never changed, never given again (migration 6). |
// | OMN13 | A document's file, name and link are never changed. It is erased whole, by a named person with a reason, and nothing is put in it again (migration 7). |
//
// The audit trail is the database's job, as in ADR-0005: triggers write it, in the same transaction as the change, from what
// the change itself says (who, when, which version), so no write is left out of it.
//
// Each statement stands alone (a trigger's body holds semicolons of its own), so they are never split from one string.

export const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE record (
      kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 40 AND kind NOT GLOB '*[^a-z-]*'),
      id TEXT NOT NULL CHECK (length(id) = 36),
      project TEXT CHECK (project IS NULL OR length(project) BETWEEN 1 AND 40),
      title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
      version INTEGER NOT NULL CHECK (version >= 1),
      state TEXT NOT NULL CHECK (state IN ('draft', 'approved')),
      created_at TEXT NOT NULL CHECK (length(created_at) > 0),
      created_by TEXT NOT NULL CHECK (length(created_by) > 0),
      updated_at TEXT NOT NULL CHECK (length(updated_at) > 0),
      updated_by TEXT NOT NULL CHECK (length(updated_by) > 0),
      approved_at TEXT,
      approved_by TEXT,
      approved_by_name TEXT,
      approved_role TEXT,
      approved_note TEXT CHECK (approved_note IS NULL OR length(approved_note) <= 500),
      -- ifnull: a CHECK that comes out NULL passes, so a missing field must count as empty, not as unknown.
      CHECK (state = 'draft' OR (ifnull(length(approved_at), 0) > 0 AND ifnull(length(approved_by), 0) > 0
        AND ifnull(length(approved_by_name), 0) > 0 AND ifnull(length(approved_role), 0) > 0
        AND ifnull(length(approved_note), 0) > 0)),
      CHECK (state = 'approved' OR (approved_at IS NULL AND approved_by IS NULL AND approved_by_name IS NULL
        AND approved_role IS NULL AND approved_note IS NULL)),
      PRIMARY KEY (kind, id)
    ) WITHOUT ROWID`,
    `CREATE INDEX record_by_project ON record (kind, project)`,
    `CREATE TABLE record_version (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      version INTEGER NOT NULL,
      body TEXT NOT NULL CHECK (json_valid(body) AND json_type(body) = 'object'),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
      at TEXT NOT NULL CHECK (length(at) > 0),
      by TEXT NOT NULL CHECK (length(by) > 0),
      by_name TEXT NOT NULL CHECK (length(by_name) > 0),
      note TEXT CHECK (note IS NULL OR length(note) <= 500),
      PRIMARY KEY (kind, id, version),
      FOREIGN KEY (kind, id) REFERENCES record (kind, id)
    ) WITHOUT ROWID`,
    `CREATE TABLE audit_event (
      seq INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('create', 'save', 'approve')),
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      version INTEGER NOT NULL,
      role TEXT,
      note TEXT
    )`,
    `CREATE TRIGGER record_starts_as_draft BEFORE INSERT ON record
     BEGIN
       SELECT RAISE(ABORT, 'OMN07: a new record starts as a draft at version 1, with no approval')
         WHERE NEW.version IS NOT 1 OR NEW.state IS NOT 'draft' OR NEW.approved_at IS NOT NULL
            OR NEW.created_at IS NOT NEW.updated_at OR NEW.created_by IS NOT NEW.updated_by;
     END`,
    `CREATE TRIGGER record_never_deleted BEFORE DELETE ON record
     BEGIN SELECT RAISE(ABORT, 'OMN05: a record is never deleted'); END`,
    `CREATE TRIGGER record_changes BEFORE UPDATE ON record
     BEGIN
       SELECT RAISE(ABORT, 'OMN01: an approved record is never changed') WHERE OLD.state = 'approved';
       SELECT RAISE(ABORT, 'OMN01: a record keeps its kind, its id and who made it, and when')
         WHERE NEW.kind IS NOT OLD.kind OR NEW.id IS NOT OLD.id OR NEW.created_at IS NOT OLD.created_at
            OR NEW.created_by IS NOT OLD.created_by;
       SELECT RAISE(ABORT, 'OMN01: approving changes nothing but the state and who approved it')
         WHERE NEW.state = 'approved'
           AND (NEW.version IS NOT OLD.version OR NEW.title IS NOT OLD.title OR NEW.project IS NOT OLD.project
             OR NEW.updated_at IS NOT OLD.updated_at OR NEW.updated_by IS NOT OLD.updated_by);
       SELECT RAISE(ABORT, 'OMN03: every save raises the version by exactly one')
         WHERE NEW.state = 'draft' AND NEW.version IS NOT OLD.version + 1;
     END`,
    `CREATE TRIGGER record_version_is_head BEFORE INSERT ON record_version
     BEGIN
       SELECT RAISE(ABORT, 'OMN01: an approved record takes no new version')
         WHERE (SELECT state FROM record WHERE kind = NEW.kind AND id = NEW.id) = 'approved';
       SELECT RAISE(ABORT, 'OMN03: the version saved is the record''s head')
         WHERE NEW.version IS NOT (SELECT version FROM record WHERE kind = NEW.kind AND id = NEW.id);
     END`,
    `CREATE TRIGGER audit_version AFTER INSERT ON record_version
     BEGIN
       INSERT INTO audit_event (at, actor, actor_name, action, kind, id, version, note)
       VALUES (NEW.at, NEW.by, NEW.by_name, CASE WHEN NEW.version = 1 THEN 'create' ELSE 'save' END, NEW.kind, NEW.id,
               NEW.version, NEW.note);
     END`,
    `CREATE TRIGGER audit_approval AFTER UPDATE OF state ON record WHEN OLD.state = 'draft' AND NEW.state = 'approved'
     BEGIN
       INSERT INTO audit_event (at, actor, actor_name, action, kind, id, version, role, note)
       VALUES (NEW.approved_at, NEW.approved_by, NEW.approved_by_name, 'approve', NEW.kind, NEW.id, NEW.version,
               NEW.approved_role, NEW.approved_note);
     END`,
    `CREATE TRIGGER record_version_never_changed BEFORE UPDATE ON record_version
     BEGIN SELECT RAISE(ABORT, 'OMN04: a saved version is never changed'); END`,
    `CREATE TRIGGER record_version_never_deleted BEFORE DELETE ON record_version
     BEGIN SELECT RAISE(ABORT, 'OMN04: a saved version is never deleted'); END`,
    `CREATE TRIGGER audit_never_changed BEFORE UPDATE ON audit_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
    `CREATE TRIGGER audit_never_deleted BEFORE DELETE ON audit_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
  ],
  // 2. A record's subject (module 7, docs/plans/m7-hours.md): the person it is about, a portal user ID, as a person's
  // timesheet is theirs. A role that reaches only its own records of a kind is given those whose subject it is. Null for
  // a record about no one person; set when the record is made, and never changed.
  [
    `ALTER TABLE record ADD COLUMN subject TEXT CHECK (subject IS NULL OR (length(subject) BETWEEN 1 AND 64
      AND subject NOT GLOB '*[^A-Za-z0-9_-]*'))`,
    `CREATE INDEX record_by_subject ON record (kind, subject)`,
    `CREATE TRIGGER record_keeps_subject BEFORE UPDATE ON record WHEN NEW.subject IS NOT OLD.subject
     BEGIN SELECT RAISE(ABORT, 'OMN08: a record keeps its subject'); END`,
  ],
  // 3. A customer's name and address, beside the record they are for (ADR-0010 amendment 2): a record is never deleted, so
  // they can't be in one. Written over, the text before is gone; blanked, all of it is, for good. What stays, in a trail of
  // its own, is that they were kept or blanked, by whom and when: never what they were.
  [
    `CREATE TABLE customer (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      text TEXT CHECK (text IS NULL OR length(text) BETWEEN 1 AND 800),
      revision INTEGER NOT NULL CHECK (revision >= 1),
      at TEXT NOT NULL CHECK (length(at) > 0),
      by TEXT NOT NULL CHECK (length(by) > 0),
      by_name TEXT NOT NULL CHECK (length(by_name) > 0),
      PRIMARY KEY (kind, id),
      FOREIGN KEY (kind, id) REFERENCES record (kind, id)
    ) WITHOUT ROWID`,
    `CREATE TABLE customer_event (
      seq INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('kept', 'blanked')),
      kind TEXT NOT NULL,
      id TEXT NOT NULL
    )`,
    `CREATE TRIGGER customer_starts BEFORE INSERT ON customer
     BEGIN SELECT RAISE(ABORT, 'OMN03: every save raises the revision by exactly one') WHERE NEW.revision IS NOT 1; END`,
    `CREATE TRIGGER customer_changes BEFORE UPDATE ON customer
     BEGIN
       SELECT RAISE(ABORT, 'OMN03: every save raises the revision by exactly one') WHERE NEW.revision IS NOT OLD.revision + 1;
       SELECT RAISE(ABORT, 'OMN01: a customer stays with their record') WHERE NEW.kind IS NOT OLD.kind OR NEW.id IS NOT OLD.id;
     END`,
    `CREATE TRIGGER customer_never_deleted BEFORE DELETE ON customer
     BEGIN SELECT RAISE(ABORT, 'OMN09: a customer is blanked, so who did it and when is kept'); END`,
    `CREATE TRIGGER customer_kept AFTER INSERT ON customer
     BEGIN
       INSERT INTO customer_event (at, actor, actor_name, action, kind, id)
       VALUES (NEW.at, NEW.by, NEW.by_name, CASE WHEN NEW.text IS NULL THEN 'blanked' ELSE 'kept' END, NEW.kind, NEW.id);
     END`,
    `CREATE TRIGGER customer_kept_again AFTER UPDATE ON customer
     BEGIN
       INSERT INTO customer_event (at, actor, actor_name, action, kind, id)
       VALUES (NEW.at, NEW.by, NEW.by_name, CASE WHEN NEW.text IS NULL THEN 'blanked' ELSE 'kept' END, NEW.kind, NEW.id);
     END`,
    `CREATE TRIGGER customer_event_never_changed BEFORE UPDATE ON customer_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
    `CREATE TRIGGER customer_event_never_deleted BEFORE DELETE ON customer_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
  ],
  // 4. The organization's one crew plan (ADR-0010 amendment 4): who works where in which weeks, and who is away. Kept as it
  // stands, never as versions: where people were, and when they were away, is gone once it is taken out. What stays is who
  // saved it and when, never what they changed.
  [
    `CREATE TABLE crew_plan (
      only_one INTEGER PRIMARY KEY CHECK (only_one = 1),
      body TEXT NOT NULL CHECK (json_valid(body) AND length(CAST(body AS BLOB)) <= 1500000),
      revision INTEGER NOT NULL CHECK (revision >= 1),
      at TEXT NOT NULL CHECK (length(at) > 0),
      by TEXT NOT NULL CHECK (length(by) > 0),
      by_name TEXT NOT NULL CHECK (length(by_name) > 0)
    )`,
    `CREATE TABLE crew_plan_event (
      seq INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      revision INTEGER NOT NULL
    )`,
    `CREATE TRIGGER crew_plan_starts BEFORE INSERT ON crew_plan
     BEGIN SELECT RAISE(ABORT, 'OMN03: every save raises the revision by exactly one') WHERE NEW.revision IS NOT 1; END`,
    `CREATE TRIGGER crew_plan_changes BEFORE UPDATE ON crew_plan
     BEGIN SELECT RAISE(ABORT, 'OMN03: every save raises the revision by exactly one') WHERE NEW.revision IS NOT OLD.revision + 1; END`,
    `CREATE TRIGGER crew_plan_never_deleted BEFORE DELETE ON crew_plan
     BEGIN SELECT RAISE(ABORT, 'OMN10: the crew plan is emptied, so who did it and when is kept'); END`,
    `CREATE TRIGGER crew_plan_kept AFTER INSERT ON crew_plan
     BEGIN INSERT INTO crew_plan_event (at, actor, actor_name, revision) VALUES (NEW.at, NEW.by, NEW.by_name, NEW.revision); END`,
    `CREATE TRIGGER crew_plan_kept_again AFTER UPDATE ON crew_plan
     BEGIN INSERT INTO crew_plan_event (at, actor, actor_name, revision) VALUES (NEW.at, NEW.by, NEW.by_name, NEW.revision); END`,
    `CREATE TRIGGER crew_plan_event_never_changed BEFORE UPDATE ON crew_plan_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
    `CREATE TRIGGER crew_plan_event_never_deleted BEFORE DELETE ON crew_plan_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
  ],
  // 5. Workbooks (ADR-0012 step 3): the customer's own Excel file, byte for byte, in pieces a row can hold, and beside it a
  // version for every save: the cells changed since the file. A save that gives the workbook another shape has a file of its
  // own. Unlike a record a workbook can be erased, as it holds people's names and addresses: the database itself then takes
  // the file and every version, and the name with them. What stays is that it was there, who erased it, when and why.
  [
    `CREATE TABLE workbook (
      id TEXT PRIMARY KEY CHECK (length(id) = 36),
      name TEXT CHECK (name IS NULL OR length(name) BETWEEN 1 AND 200),
      project TEXT CHECK (project IS NULL OR length(project) BETWEEN 1 AND 40),
      version INTEGER NOT NULL CHECK (version >= 1),
      sheets INTEGER NOT NULL,
      formulas INTEGER NOT NULL,
      same INTEGER NOT NULL,
      created_at TEXT NOT NULL CHECK (length(created_at) > 0),
      created_by TEXT NOT NULL CHECK (length(created_by) > 0),
      created_by_name TEXT NOT NULL CHECK (length(created_by_name) > 0),
      updated_at TEXT NOT NULL CHECK (length(updated_at) > 0),
      updated_by TEXT NOT NULL CHECK (length(updated_by) > 0),
      updated_by_name TEXT NOT NULL CHECK (length(updated_by_name) > 0),
      erased_at TEXT,
      erased_by TEXT,
      erased_by_name TEXT,
      erased_note TEXT CHECK (erased_note IS NULL OR length(erased_note) <= 500),
      CHECK (erased_at IS NOT NULL OR (name IS NOT NULL AND erased_by IS NULL AND erased_by_name IS NULL AND erased_note IS NULL)),
      -- ifnull: as in record, a missing field must count as empty.
      CHECK (erased_at IS NULL OR (name IS NULL AND length(erased_at) > 0 AND ifnull(length(erased_by), 0) > 0
        AND ifnull(length(erased_by_name), 0) > 0 AND ifnull(length(trim(erased_note)), 0) > 0))
    ) WITHOUT ROWID`,
    `CREATE TABLE workbook_file (
      workbook TEXT NOT NULL REFERENCES workbook (id),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
      size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 20971520),
      PRIMARY KEY (workbook, sha256)
    ) WITHOUT ROWID`,
    `CREATE TABLE workbook_piece (
      workbook TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      n INTEGER NOT NULL CHECK (n >= 0),
      bytes BLOB NOT NULL CHECK (typeof(bytes) = 'blob' AND length(bytes) BETWEEN 1 AND 1000000),
      PRIMARY KEY (workbook, sha256, n),
      FOREIGN KEY (workbook, sha256) REFERENCES workbook_file (workbook, sha256)
    )`,
    `CREATE TABLE workbook_version (
      workbook TEXT NOT NULL,
      version INTEGER NOT NULL,
      file TEXT NOT NULL,
      changes TEXT NOT NULL CHECK (json_valid(changes) AND length(CAST(changes AS BLOB)) <= 1500000),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
      at TEXT NOT NULL CHECK (length(at) > 0),
      by TEXT NOT NULL CHECK (length(by) > 0),
      by_name TEXT NOT NULL CHECK (length(by_name) > 0),
      note TEXT CHECK (note IS NULL OR length(note) <= 500),
      PRIMARY KEY (workbook, version),
      FOREIGN KEY (workbook, file) REFERENCES workbook_file (workbook, sha256)
    ) WITHOUT ROWID`,
    // A save's note isn't in the trail: it can name a customer, and the trail outlives the workbook.
    `CREATE TABLE workbook_event (
      seq INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('create', 'save', 'erase')),
      workbook TEXT NOT NULL,
      version INTEGER NOT NULL,
      note TEXT
    )`,
    `CREATE TRIGGER workbook_starts BEFORE INSERT ON workbook
     BEGIN
       SELECT RAISE(ABORT, 'OMN07: a new workbook starts at version 1, not erased')
         WHERE NEW.version IS NOT 1 OR NEW.erased_at IS NOT NULL
            OR NEW.created_at IS NOT NEW.updated_at OR NEW.created_by IS NOT NEW.updated_by;
     END`,
    `CREATE TRIGGER workbook_never_deleted BEFORE DELETE ON workbook
     BEGIN SELECT RAISE(ABORT, 'OMN11: a workbook is erased, so who did it, when and why is kept'); END`,
    `CREATE TRIGGER workbook_changes BEFORE UPDATE ON workbook
     BEGIN
       SELECT RAISE(ABORT, 'OMN11: an erased workbook is never changed') WHERE OLD.erased_at IS NOT NULL;
       SELECT RAISE(ABORT, 'OMN01: a workbook keeps its id and who made it, and when')
         WHERE NEW.id IS NOT OLD.id OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
            OR NEW.created_by_name IS NOT OLD.created_by_name;
       SELECT RAISE(ABORT, 'OMN11: erasing changes nothing but that it is erased, and its name')
         WHERE NEW.erased_at IS NOT NULL
           AND (NEW.version IS NOT OLD.version OR NEW.project IS NOT OLD.project OR NEW.updated_at IS NOT OLD.updated_at
             OR NEW.updated_by IS NOT OLD.updated_by OR NEW.updated_by_name IS NOT OLD.updated_by_name);
       SELECT RAISE(ABORT, 'OMN03: every save raises the version by exactly one')
         WHERE NEW.erased_at IS NULL AND NEW.version IS NOT OLD.version + 1;
     END`,
    `CREATE TRIGGER workbook_erased AFTER UPDATE OF erased_at ON workbook WHEN NEW.erased_at IS NOT NULL
     BEGIN
       DELETE FROM workbook_version WHERE workbook = NEW.id;
       DELETE FROM workbook_piece WHERE workbook = NEW.id;
       DELETE FROM workbook_file WHERE workbook = NEW.id;
       INSERT INTO workbook_event (at, actor, actor_name, action, workbook, version, note)
       VALUES (NEW.erased_at, NEW.erased_by, NEW.erased_by_name, 'erase', NEW.id, NEW.version, NEW.erased_note);
     END`,
    ...["file", "piece", "version"].flatMap((part) => [
      `CREATE TRIGGER workbook_${part}_not_in_erased BEFORE INSERT ON workbook_${part}
     BEGIN
       SELECT RAISE(ABORT, 'OMN11: nothing is put in an erased workbook')
         WHERE (SELECT erased_at FROM workbook WHERE id = NEW.workbook) IS NOT NULL;
     END`,
      `CREATE TRIGGER workbook_${part}_never_changed BEFORE UPDATE ON workbook_${part}
     BEGIN SELECT RAISE(ABORT, 'OMN04: what is kept of a workbook is never changed'); END`,
      `CREATE TRIGGER workbook_${part}_goes_whole BEFORE DELETE ON workbook_${part}
     BEGIN
       SELECT RAISE(ABORT, 'OMN11: a workbook is erased whole or not at all')
         WHERE (SELECT erased_at FROM workbook WHERE id = OLD.workbook) IS NULL;
     END`,
    ]),
    `CREATE TRIGGER workbook_version_is_head BEFORE INSERT ON workbook_version
     BEGIN
       SELECT RAISE(ABORT, 'OMN03: the version saved is the workbook''s newest')
         WHERE NEW.version IS NOT (SELECT version FROM workbook WHERE id = NEW.workbook);
     END`,
    `CREATE TRIGGER workbook_version_kept AFTER INSERT ON workbook_version
     BEGIN
       INSERT INTO workbook_event (at, actor, actor_name, action, workbook, version)
       VALUES (NEW.at, NEW.by, NEW.by_name, CASE WHEN NEW.version = 1 THEN 'create' ELSE 'save' END, NEW.workbook, NEW.version);
     END`,
    `CREATE TRIGGER workbook_event_never_changed BEFORE UPDATE ON workbook_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
    `CREATE TRIGGER workbook_event_never_deleted BEFORE DELETE ON workbook_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
  ],
  // 6. An offer's number (ADR-0010 amendment 5): 2026-014, the organization's own series, begun again each year. Given to a
  // calculation when its first offer is made, and its for good, so two offers never share one and a number never points at
  // another job. Who had it given and when is its own row, which nothing changes.
  [
    `CREATE TABLE offer_number (
      calculation TEXT NOT NULL PRIMARY KEY CHECK (length(calculation) = 36),
      year INTEGER NOT NULL CHECK (typeof(year) = 'integer' AND year BETWEEN 2000 AND 9999),
      n INTEGER NOT NULL CHECK (typeof(n) = 'integer' AND n >= 1),
      at TEXT NOT NULL CHECK (length(at) > 0),
      by TEXT NOT NULL CHECK (length(by) > 0),
      by_name TEXT NOT NULL CHECK (length(by_name) > 0),
      UNIQUE (year, n)
    ) WITHOUT ROWID`,
    `CREATE TRIGGER offer_number_given BEFORE INSERT ON offer_number
     BEGIN
       SELECT RAISE(ABORT, 'OMN12: an offer number is a calculation''s')
         WHERE NOT EXISTS (SELECT 1 FROM record WHERE kind = 'calculation' AND id = NEW.calculation);
       SELECT RAISE(ABORT, 'OMN12: a calculation keeps the offer number it has')
         WHERE EXISTS (SELECT 1 FROM offer_number WHERE calculation = NEW.calculation);
       SELECT RAISE(ABORT, 'OMN12: an offer number is the next of its year')
         WHERE NEW.n IS NOT (SELECT ifnull(max(n), 0) + 1 FROM offer_number WHERE year = NEW.year);
     END`,
    `CREATE TRIGGER offer_number_never_changed BEFORE UPDATE ON offer_number
     BEGIN SELECT RAISE(ABORT, 'OMN12: an offer number is never changed'); END`,
    `CREATE TRIGGER offer_number_never_deleted BEFORE DELETE ON offer_number
     BEGIN SELECT RAISE(ABORT, 'OMN12: an offer number is never given again'); END`,
  ],
  // 7. A project's documents (ADR-0013): a file as it came, byte for byte, or a link to where it is. Like a workbook a document
  // can be erased, as it holds people's names: the database then takes the file, and what stays is that it was there, on
  // which project, who erased it, when and why. The trail never has its name.
  [
    `CREATE TABLE document (
      id TEXT PRIMARY KEY CHECK (length(id) = 36),
      name TEXT CHECK (name IS NULL OR length(name) BETWEEN 1 AND 200),
      project TEXT NOT NULL CHECK (length(project) BETWEEN 1 AND 40),
      kind TEXT NOT NULL CHECK (kind IN ('contract', 'drawing', 'photo', 'other')),
      crew INTEGER NOT NULL CHECK (crew IN (0, 1)),
      link TEXT CHECK (link IS NULL OR (link LIKE 'https://%' AND length(link) <= 2000)),
      type TEXT CHECK (type IS NULL OR type IN ('pdf', 'png', 'jpg', 'webp', 'heic', 'dwg', 'docx', 'xlsx')),
      size INTEGER CHECK (size IS NULL OR size BETWEEN 1 AND 20971520),
      sha256 TEXT CHECK (sha256 IS NULL OR length(sha256) = 64),
      created_at TEXT NOT NULL CHECK (length(created_at) > 0),
      created_by TEXT NOT NULL CHECK (length(created_by) > 0),
      created_by_name TEXT NOT NULL CHECK (length(created_by_name) > 0),
      erased_at TEXT,
      erased_by TEXT,
      erased_by_name TEXT,
      erased_note TEXT CHECK (erased_note IS NULL OR length(erased_note) <= 500),
      -- A file or a link, never both and never neither; an erased one has none of them.
      CHECK ((type IS NULL) = (size IS NULL) AND (type IS NULL) = (sha256 IS NULL)),
      CHECK (erased_at IS NOT NULL OR (name IS NOT NULL AND (link IS NULL) <> (type IS NULL) AND erased_by IS NULL
        AND erased_by_name IS NULL AND erased_note IS NULL)),
      CHECK (erased_at IS NULL OR (name IS NULL AND link IS NULL AND type IS NULL AND length(erased_at) > 0
        AND ifnull(length(erased_by), 0) > 0 AND ifnull(length(erased_by_name), 0) > 0 AND ifnull(length(trim(erased_note)), 0) > 0))
    ) WITHOUT ROWID`,
    `CREATE INDEX document_by_project ON document (project)`,
    `CREATE TABLE document_piece (
      document TEXT NOT NULL REFERENCES document (id),
      n INTEGER NOT NULL CHECK (n >= 0),
      bytes BLOB NOT NULL CHECK (typeof(bytes) = 'blob' AND length(bytes) BETWEEN 1 AND 1000000),
      PRIMARY KEY (document, n)
    )`,
    `CREATE TABLE document_event (
      seq INTEGER PRIMARY KEY,
      at TEXT NOT NULL CHECK (length(at) > 0),
      actor TEXT NOT NULL CHECK (length(actor) > 0),
      actor_name TEXT NOT NULL CHECK (length(actor_name) > 0),
      action TEXT NOT NULL CHECK (action IN ('create', 'share', 'unshare', 'erase')),
      document TEXT NOT NULL,
      note TEXT
    )`,
    `CREATE TRIGGER document_starts BEFORE INSERT ON document
     BEGIN
       SELECT RAISE(ABORT, 'OMN13: a new document isn''t erased') WHERE NEW.erased_at IS NOT NULL;
       SELECT RAISE(ABORT, 'OMN13: a document is never put over another') WHERE EXISTS (SELECT 1 FROM document WHERE id = NEW.id);
     END`,
    `CREATE TRIGGER document_kept AFTER INSERT ON document
     BEGIN
       INSERT INTO document_event (at, actor, actor_name, action, document)
       VALUES (NEW.created_at, NEW.created_by, NEW.created_by_name, 'create', NEW.id);
     END`,
    `CREATE TRIGGER document_never_deleted BEFORE DELETE ON document
     BEGIN SELECT RAISE(ABORT, 'OMN13: a document is erased, so who did it, when and why is kept'); END`,
    `CREATE TRIGGER document_changes BEFORE UPDATE ON document
     BEGIN
       SELECT RAISE(ABORT, 'OMN13: an erased document is never changed') WHERE OLD.erased_at IS NOT NULL;
       SELECT RAISE(ABORT, 'OMN13: a document keeps its project, its kind, who put it there and when')
         WHERE NEW.id IS NOT OLD.id OR NEW.project IS NOT OLD.project OR NEW.kind IS NOT OLD.kind
            OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
            OR NEW.created_by_name IS NOT OLD.created_by_name;
       SELECT RAISE(ABORT, 'OMN13: another file, name or link is another document')
         WHERE NEW.erased_at IS NULL AND (NEW.name IS NOT OLD.name OR NEW.link IS NOT OLD.link OR NEW.type IS NOT OLD.type
            OR NEW.size IS NOT OLD.size OR NEW.sha256 IS NOT OLD.sha256);
     END`,
    `CREATE TRIGGER document_erased AFTER UPDATE OF erased_at ON document WHEN NEW.erased_at IS NOT NULL
     BEGIN
       DELETE FROM document_piece WHERE document = NEW.id;
       INSERT INTO document_event (at, actor, actor_name, action, document, note)
       VALUES (NEW.erased_at, NEW.erased_by, NEW.erased_by_name, 'erase', NEW.id, NEW.erased_note);
     END`,
    `CREATE TRIGGER document_piece_not_in_erased BEFORE INSERT ON document_piece
     BEGIN
       SELECT RAISE(ABORT, 'OMN13: nothing is put in an erased document, nor in a link')
         WHERE (SELECT sha256 FROM document WHERE id = NEW.document) IS NULL;
       SELECT RAISE(ABORT, 'OMN13: a piece is never put over another')
         WHERE EXISTS (SELECT 1 FROM document_piece WHERE document = NEW.document AND n = NEW.n);
     END`,
    `CREATE TRIGGER document_piece_never_changed BEFORE UPDATE ON document_piece
     BEGIN SELECT RAISE(ABORT, 'OMN13: a document''s file is never changed'); END`,
    `CREATE TRIGGER document_piece_goes_whole BEFORE DELETE ON document_piece
     BEGIN
       SELECT RAISE(ABORT, 'OMN13: a document is erased whole or not at all')
         WHERE (SELECT erased_at FROM document WHERE id = OLD.document) IS NULL;
     END`,
    `CREATE TRIGGER document_event_never_changed BEFORE UPDATE ON document_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
    `CREATE TRIGGER document_event_never_deleted BEFORE DELETE ON document_event
     BEGIN SELECT RAISE(ABORT, 'OMN04: the audit trail is append-only'); END`,
  ],
];
