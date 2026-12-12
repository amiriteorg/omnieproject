import type { Migration } from "../migrate.ts";

// One organization's own data (plan §5.4, ADR-0002: no source accounting data is stored here).
// The database enforces the rules itself, underneath the code (FIN-001, FIN-002, FIN-008, FIN-013, FIN-015):
//   OMN01  an approved or decided record can't change; a record can't move to another project;
//          a project's currency can't change
//   OMN02  a change order can't move to that status
//   OMN03  an update must raise the row version by exactly one (optimistic concurrency)
//   OMN04  audit events are append-only
//   OMN05  tables of financial history can't be truncated
//   OMN06  every write must name its actor (set_config('omnie.actor', …, true))
//   OMN07  a new record starts as a draft, at version 1, with no approval or decision
// Every write to these tables is audited by trigger, in the same transaction, with the actor and the
// request ID from the session. Approvals and decisions are stamped with that actor and the database's
// clock, so neither can be backdated or attributed to someone else.
// A database superuser can still disable triggers or set any actor name; this protects against the
// application and its users, not against the infrastructure (plan §5.4).
export const TENANT_MIGRATIONS: readonly Migration[] = [
  {
    id: "0001_projects_budgets_changes_forecasts_audit",
    sql: `
-- An amount: 18 integer and 12 fraction digits, the finance engine's bounds (ADR-0004). Never NaN.
create domain amount as numeric(30, 12) check (value <> 'NaN');
create domain currency_code as text check (value in ('DKK', 'EUR', 'SEK', 'NOK'));
create domain vat_basis as text check (value in ('excl', 'incl'));

create function forbid_truncate() returns trigger language plpgsql as $$
begin
  raise exception '% keeps financial history and cannot be truncated', tg_table_name using errcode = 'OMN05';
end $$;

-- The acting user, from the transaction's settings. Writes without one are refused.
create function current_actor() returns text language plpgsql stable as $$
declare
  actor text := current_setting('omnie.actor', true);
begin
  if actor is null or actor = '' then
    raise exception 'writes must name an actor' using errcode = 'OMN06';
  end if;
  return actor;
end $$;

create table project (
  id uuid primary key default gen_random_uuid(),
  number text not null unique check (length(number) between 1 and 50),
  name text not null check (length(name) between 1 and 200),
  currency currency_code not null default 'DKK',
  created_by text not null,
  created_at timestamptz not null default now(),
  version integer not null default 1
);

create function project_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.version <> 1 then
      raise exception 'a new project starts at version 1' using errcode = 'OMN07';
    end if;
    new.created_by := current_actor();
    return new;
  end if;
  if new.version <> old.version + 1 then
    raise exception 'project % must be updated with version %', old.id, old.version + 1 using errcode = 'OMN03';
  end if;
  -- Every stored amount takes its currency from the project, so it is fixed once set (FIN-006).
  if new.currency <> old.currency or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'project % keeps its currency and creation record', old.id using errcode = 'OMN01';
  end if;
  return new;
end $$;

create trigger project_guard before insert or update on project
  for each row execute function project_guard();
create trigger project_no_truncate before truncate on project
  for each statement execute function forbid_truncate();

-- Budget versions: the accepted quotation (sold), the handover budget (original) and revisions.
create table budget_version (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references project (id),
  seq integer not null check (seq > 0),
  kind text not null check (kind in ('sold', 'original', 'revision')),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  revenue amount not null,
  cost amount not null,
  vat vat_basis not null default 'excl',
  note text check (length(note) <= 2000),
  created_by text not null,
  created_at timestamptz not null default now(),
  approved_by text,
  approved_at timestamptz,
  approval_rationale text check (length(approval_rationale) between 1 and 2000),
  version integer not null default 1,
  unique (project_id, seq),
  constraint budget_version_approval check (
    (status = 'approved') = (approved_by is not null and approved_at is not null and approval_rationale is not null)
  )
);

-- One accepted quotation per project.
create unique index budget_version_one_sold on budget_version (project_id) where kind = 'sold';

create function budget_version_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.version <> 1
       or new.approved_by is not null or new.approved_at is not null or new.approval_rationale is not null then
      raise exception 'a new budget version starts as a draft at version 1' using errcode = 'OMN07';
    end if;
    new.created_by := current_actor();
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'approved' then
      raise exception 'budget version % is approved and cannot be deleted', old.id using errcode = 'OMN01';
    end if;
    return old;
  end if;
  if old.status = 'approved' then
    raise exception 'budget version % is approved and cannot be changed', old.id using errcode = 'OMN01';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'budget version % must be updated with version %', old.id, old.version + 1 using errcode = 'OMN03';
  end if;
  if (new.project_id, new.seq, new.kind, new.created_by, new.created_at)
     is distinct from (old.project_id, old.seq, old.kind, old.created_by, old.created_at) then
    raise exception 'budget version % keeps its project, number, kind and creation record', old.id using errcode = 'OMN01';
  end if;
  if new.status = 'approved' then
    if (new.revenue, new.cost, new.vat) is distinct from (old.revenue, old.cost, old.vat) then
      raise exception 'approving budget version % cannot change its figures', old.id using errcode = 'OMN01';
    end if;
    new.approved_by := current_actor();
    new.approved_at := now();
  else
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end $$;

create trigger budget_version_guard before insert or update or delete on budget_version
  for each row execute function budget_version_guard();
create trigger budget_version_no_truncate before truncate on budget_version
  for each statement execute function forbid_truncate();

-- Change orders: tillæg, tilvalg and aftalesedler. Only approved ones reach contract value (FIN-007).
create table change_order (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references project (id),
  number text not null check (length(number) between 1 and 50),
  kind text not null check (kind in ('tillaeg', 'tilvalg', 'aftaleseddel')),
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'approved', 'rejected', 'disputed', 'withdrawn')),
  description text not null check (length(description) between 1 and 2000),
  revenue amount not null,
  cost amount not null,
  vat vat_basis not null default 'excl',
  created_by text not null,
  created_at timestamptz not null default now(),
  decided_by text,
  decided_at timestamptz,
  decision_rationale text check (length(decision_rationale) between 1 and 2000),
  version integer not null default 1,
  unique (project_id, number),
  constraint change_order_decision check (
    (status in ('approved', 'rejected')) = (decided_by is not null and decided_at is not null and decision_rationale is not null)
  )
);

-- The same transitions as CHANGE_ORDER_TRANSITIONS in @omnie/domain; a test checks they agree.
create function change_order_guard() returns trigger language plpgsql as $$
declare
  allowed text[];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.version <> 1
       or new.decided_by is not null or new.decided_at is not null or new.decision_rationale is not null then
      raise exception 'a new change order starts as a draft at version 1' using errcode = 'OMN07';
    end if;
    new.created_by := current_actor();
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'change order % is % and cannot be deleted', old.id, old.status using errcode = 'OMN01';
    end if;
    return old;
  end if;
  if new.version <> old.version + 1 then
    raise exception 'change order % must be updated with version %', old.id, old.version + 1 using errcode = 'OMN03';
  end if;
  if (new.project_id, new.created_by, new.created_at) is distinct from (old.project_id, old.created_by, old.created_at) then
    raise exception 'change order % keeps its project and creation record', old.id using errcode = 'OMN01';
  end if;
  if new.status <> old.status then
    allowed := case old.status
      when 'draft' then array['submitted', 'withdrawn']
      when 'submitted' then array['approved', 'rejected', 'disputed', 'withdrawn']
      when 'disputed' then array['approved', 'rejected', 'withdrawn']
      else array[]::text[]
    end;
    if not (new.status = any (allowed)) then
      raise exception 'change order % cannot move from % to %', old.id, old.status, new.status using errcode = 'OMN02';
    end if;
  elsif old.status <> 'draft' then
    raise exception 'change order % is % and only its status can change', old.id, old.status using errcode = 'OMN01';
  end if;
  if old.status <> 'draft'
     and (new.number, new.kind, new.description, new.revenue, new.cost, new.vat)
         is distinct from (old.number, old.kind, old.description, old.revenue, old.cost, old.vat) then
    raise exception 'change order % can only change its figures as a draft', old.id using errcode = 'OMN01';
  end if;
  if new.status in ('approved', 'rejected') then
    new.decided_by := current_actor();
    new.decided_at := now();
  else
    new.decided_by := null;
    new.decided_at := null;
  end if;
  return new;
end $$;

create trigger change_order_guard before insert or update or delete on change_order
  for each row execute function change_order_guard();
create trigger change_order_no_truncate before truncate on change_order
  for each statement execute function forbid_truncate();

-- Forecast versions. A missing input is null ("not entered yet"), never zero (FIN-011); an approved
-- forecast has all three.
create table forecast_version (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references project (id),
  seq integer not null check (seq > 0),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  incurred_unbooked amount,
  open_commitments amount,
  uncommitted_remaining amount,
  vat vat_basis not null default 'excl',
  note text check (length(note) <= 2000),
  created_by text not null,
  created_at timestamptz not null default now(),
  approved_by text,
  approved_at timestamptz,
  approval_rationale text check (length(approval_rationale) between 1 and 2000),
  version integer not null default 1,
  unique (project_id, seq),
  constraint forecast_version_approval check (
    (status = 'approved') = (approved_by is not null and approved_at is not null and approval_rationale is not null)
  ),
  constraint forecast_version_complete check (
    status <> 'approved' or (incurred_unbooked is not null and open_commitments is not null and uncommitted_remaining is not null)
  )
);

create function forecast_version_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.version <> 1
       or new.approved_by is not null or new.approved_at is not null or new.approval_rationale is not null then
      raise exception 'a new forecast version starts as a draft at version 1' using errcode = 'OMN07';
    end if;
    new.created_by := current_actor();
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'approved' then
      raise exception 'forecast version % is approved and cannot be deleted', old.id using errcode = 'OMN01';
    end if;
    return old;
  end if;
  if old.status = 'approved' then
    raise exception 'forecast version % is approved and cannot be changed', old.id using errcode = 'OMN01';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'forecast version % must be updated with version %', old.id, old.version + 1 using errcode = 'OMN03';
  end if;
  if (new.project_id, new.seq, new.created_by, new.created_at) is distinct from (old.project_id, old.seq, old.created_by, old.created_at) then
    raise exception 'forecast version % keeps its project, number and creation record', old.id using errcode = 'OMN01';
  end if;
  if new.status = 'approved' then
    if (new.incurred_unbooked, new.open_commitments, new.uncommitted_remaining, new.vat)
       is distinct from (old.incurred_unbooked, old.open_commitments, old.uncommitted_remaining, old.vat) then
      raise exception 'approving forecast version % cannot change its figures', old.id using errcode = 'OMN01';
    end if;
    new.approved_by := current_actor();
    new.approved_at := now();
  else
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end $$;

create trigger forecast_version_guard before insert or update or delete on forecast_version
  for each row execute function forecast_version_guard();
create trigger forecast_version_no_truncate before truncate on forecast_version
  for each statement execute function forbid_truncate();

-- Who did what, when and why (FIN-002). Append-only, and written only by the trigger below.
create table audit_event (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor text not null check (length(actor) between 1 and 200),
  action text not null check (length(action) between 1 and 100),
  entity text not null,
  entity_id uuid not null,
  project_id uuid not null,
  request_id text,
  details jsonb not null default '{}'::jsonb
);
create index audit_event_project on audit_event (project_id, id);

create function audit_event_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit events are append-only' using errcode = 'OMN04';
end $$;

create trigger audit_event_append_only before update or delete on audit_event
  for each row execute function audit_event_append_only();
create trigger audit_event_no_truncate before truncate on audit_event
  for each statement execute function audit_event_append_only();

-- One audit event for every insert, update and delete, in the same transaction as the change.
create function audit_write() returns trigger language plpgsql as $$
declare
  row_now jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  row_before jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  subject jsonb := coalesce(row_now, row_before);
  action text;
  details jsonb := jsonb_build_object('version', subject -> 'version');
begin
  if tg_op = 'INSERT' then
    action := tg_table_name || '.created';
  elsif tg_op = 'DELETE' then
    action := tg_table_name || '.deleted';
  elsif (row_now ->> 'status') is distinct from (row_before ->> 'status') then
    action := tg_table_name || '.' || (row_now ->> 'status');
    details := details || jsonb_build_object('from', row_before -> 'status', 'to', row_now -> 'status');
  else
    action := tg_table_name || '.updated';
  end if;
  insert into audit_event (actor, action, entity, entity_id, project_id, request_id, details)
  values (
    current_actor(),
    action,
    tg_table_name,
    (subject ->> 'id')::uuid,
    coalesce(subject ->> 'project_id', subject ->> 'id')::uuid,
    nullif(current_setting('omnie.request_id', true), ''),
    details
  );
  return null;
end $$;

create trigger project_audit after insert or update or delete on project
  for each row execute function audit_write();
create trigger budget_version_audit after insert or update or delete on budget_version
  for each row execute function audit_write();
create trigger change_order_audit after insert or update or delete on change_order
  for each row execute function audit_write();
create trigger forecast_version_audit after insert or update or delete on forecast_version
  for each row execute function audit_write();
`,
  },
  {
    id: "0002_source_links",
    sql: `
-- The audit trigger, now also for tables keyed by project (source_link has no id of its own), and with
-- what changed: the whole row when one is created or deleted, and each changed column's old and new
-- value on an update.
create or replace function audit_write() returns trigger language plpgsql as $$
declare
  row_now jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  row_before jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  subject jsonb := coalesce(row_now, row_before);
  action text;
  changed jsonb;
  details jsonb := jsonb_build_object('version', subject -> 'version');
begin
  if tg_op = 'INSERT' then
    action := tg_table_name || '.created';
    details := details || jsonb_build_object('row', row_now);
  elsif tg_op = 'DELETE' then
    action := tg_table_name || '.deleted';
    details := details || jsonb_build_object('row', row_before);
  else
    select coalesce(jsonb_object_agg(key, jsonb_build_object('from', row_before -> key, 'to', value)), '{}'::jsonb)
      into changed
      from jsonb_each(row_now)
      where key <> 'version' and (row_before -> key) is distinct from value;
    details := details || jsonb_build_object('changed', changed);
    if (row_now ->> 'status') is distinct from (row_before ->> 'status') then
      action := tg_table_name || '.' || (row_now ->> 'status');
      details := details || jsonb_build_object('from', row_before -> 'status', 'to', row_now -> 'status');
    else
      action := tg_table_name || '.updated';
    end if;
  end if;
  insert into audit_event (actor, action, entity, entity_id, project_id, request_id, details)
  values (
    current_actor(),
    action,
    tg_table_name,
    coalesce(subject ->> 'id', subject ->> 'project_id')::uuid,
    coalesce(subject ->> 'project_id', subject ->> 'id')::uuid,
    nullif(current_setting('omnie.request_id', true), ''),
    details
  );
  return null;
end $$;

-- Which source project an Omnie project reads its figures from, through Omnie Connect (ADR-0001). Only
-- identifiers: the figures themselves are read live and never stored (ADR-0002). One Omnie project per
-- source project, so actuals are never counted twice.
create table source_link (
  project_id uuid primary key references project (id),
  connection_id text not null check (connection_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  source_project_id text not null check (source_project_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  created_by text not null,
  created_at timestamptz not null default now(),
  version integer not null default 1,
  unique (connection_id, source_project_id)
);

-- A link is changed, never removed: removing it would restart its version and lose the history of which
-- source fed the project's actuals.
create function source_link_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'source link for % can be changed but not deleted', old.project_id using errcode = 'OMN01';
  end if;
  if tg_op = 'INSERT' then
    if new.version <> 1 then
      raise exception 'a new source link starts at version 1' using errcode = 'OMN07';
    end if;
    new.created_by := current_actor();
    return new;
  end if;
  if new.version <> old.version + 1 then
    raise exception 'source link for % must be updated with version %', old.project_id, old.version + 1 using errcode = 'OMN03';
  end if;
  if (new.project_id, new.created_by, new.created_at) is distinct from (old.project_id, old.created_by, old.created_at) then
    raise exception 'source link for % keeps its project and creation record', old.project_id using errcode = 'OMN01';
  end if;
  return new;
end $$;

create trigger source_link_guard before insert or update or delete on source_link
  for each row execute function source_link_guard();
create trigger source_link_no_truncate before truncate on source_link
  for each statement execute function forbid_truncate();
create trigger source_link_audit after insert or update or delete on source_link
  for each row execute function audit_write();
`,
  },
];
