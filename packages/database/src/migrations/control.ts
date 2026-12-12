import type { Migration } from "../migrate.ts";

// The control plane: which organizations exist and which database holds each one's data (plan §5.4).
// It holds no financial data.
export const CONTROL_MIGRATIONS: readonly Migration[] = [
  {
    id: "0001_organizations",
    sql: `
create table organization (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$'),
  name text not null check (length(name) between 1 and 200),
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now()
);

-- One database per organization. The name is derived from the organization ID and checked here and
-- in code, so it can never come from a request.
create table tenant_database (
  organization_id uuid primary key references organization (id),
  database_name text not null unique
    check (database_name = 'omnie_t_' || replace(organization_id::text, '-', '')),
  status text not null default 'provisioning' check (status in ('provisioning', 'ready')),
  schema_version text,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  check ((status = 'ready') = (ready_at is not null))
);
`,
  },
];
