-- Camada 3: derivados (interpretações da AI) e schema sistema (operação).

create table derivados.daily_insight (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  day date not null,
  sentence text not null,
  per_metric jsonb not null default '{}',
  generated_at timestamptz not null default now(),
  model text not null,
  inputs jsonb not null default '{}'
);

create index daily_insight_day_idx on derivados.daily_insight (day);

create table sistema.oauth_token (
  provider text primary key,
  created_at timestamptz not null default now(),
  ciphertext bytea not null,
  updated_at timestamptz not null default now()
);

create table sistema.job_run (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  job text not null,
  day date not null,
  status text not null check (status in ('running', 'ok', 'error', 'skipped')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms int,
  error_code text
);

-- Sem valores: só o que foi feito, a que entidade e que campos.
create table sistema.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  channel text not null check (channel in ('mcp', 'rest', 'job', 'seed')),
  action text not null,
  entity text,
  entity_id text,
  fields text[] not null default '{}',
  result text not null check (result in ('ok', 'error', 'rejected'))
);

create table sistema.backup_run (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null,
  bytes bigint
);

create table sistema.reminder_prompt (
  prompt_id text primary key,
  created_at timestamptz not null default now(),
  day date not null,
  block text not null references factos.supplement_block (key),
  supplement_ids uuid[] not null,
  issued_at timestamptz not null default now(),
  answered_at timestamptz
);

create table sistema.client_heartbeat (
  client text primary key,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null
);

create table sistema.seed_run (
  id uuid primary key default gen_random_uuid(),
  seed text not null,
  anchor_date date not null,
  generator_version text not null,
  created_at timestamptz not null default now(),
  unique (seed, anchor_date, generator_version)
);

-- O registo de auditoria só acrescenta.
revoke update on sistema.audit_log from hh_app;
