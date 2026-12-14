-- Camada 2: factos. Só tem o que o utilizador confirmou.

create table factos.doctor (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  specialty text,
  language text
);

alter table arquivo.note
  add constraint note_doctor_id_fkey foreign key (doctor_id) references factos.doctor (id);

create table factos.profile (
  id smallint primary key check (id = 1),
  created_at timestamptz not null default now(),
  birth_date date,
  sex text,
  height_cm numeric,
  weight_kg numeric,
  history text,
  goals text,
  origin text not null,
  updated_at timestamptz not null default now()
);

create table factos.medication (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  dose text,
  schedule text,
  started_on date,
  stopped_on date,
  origin text not null
);

create table factos.metric_source_config (
  metric text primary key,
  created_at timestamptz not null default now(),
  source text not null check (source in ('whoop', 'oura', 'average')),
  updated_at timestamptz not null default now()
);

create table factos.daily_metric (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  day date not null,
  metric text not null,
  value numeric,
  unit text not null,
  source_used text check (source_used in ('whoop', 'oura', 'average')),
  source_values jsonb not null,
  divergent boolean not null default false,
  origin text not null check (origin in ('whoop', 'oura', 'average')),
  raw_sync_ids bigint[] not null default '{}',
  unique (day, metric)
);

create table factos.workout (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null check (source in ('whoop')),
  external_id text not null unique,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  sport text,
  strain numeric,
  avg_hr int,
  max_hr int,
  kcal numeric,
  raw_sync_id bigint
);

create table factos.document_status (
  document_id uuid primary key references arquivo.document (id),
  created_at timestamptz not null default now(),
  status text not null check (status in ('unread', 'pending', 'confirmed', 'rejected', 'read_error')),
  doc_type text,
  doc_date date,
  lab text,
  specialty text,
  doctor_id uuid references factos.doctor (id),
  confirmed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table factos.lab_marker (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  document_id uuid not null references arquivo.document (id),
  marker text not null,
  value numeric,
  value_text text,
  unit_original text,
  value_converted numeric,
  unit_converted text,
  ref_low numeric,
  ref_high numeric,
  ref_text text,
  collected_on date not null,
  origin text not null default 'documento',
  confirmed_at timestamptz not null,
  superseded_by uuid references factos.lab_marker (id)
);

create index lab_marker_marker_idx on factos.lab_marker (marker, collected_on);

create table factos.measurement (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  type text not null check (type in ('blood_pressure', 'weight', 'glucose', 'body_temperature', 'heart_rate')),
  values jsonb not null,
  measured_at timestamptz not null,
  note text,
  origin text not null check (origin in ('voz', 'atalho', 'setup')),
  superseded_by uuid references factos.measurement (id)
);

create table factos.supplement_block (
  key text primary key,
  created_at timestamptz not null default now(),
  label_pt text not null,
  time time not null,
  sort smallint not null
);

insert into factos.supplement_block (key, label_pt, time, sort) values
  ('manha', 'Manhã', '09:00', 1),
  ('almoco', 'Almoço', '13:00', 2),
  ('jantar', 'Jantar', '20:00', 3),
  ('noite', 'Noite', '22:30', 4);

create table factos.supplement (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  reason text,
  started_on date not null,
  stopped_on date,
  origin text not null
);

create table factos.supplement_version (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  supplement_id uuid not null references factos.supplement (id),
  valid_from date not null,
  valid_to date,
  dose text not null,
  form text,
  block text not null references factos.supplement_block (key),
  with_food boolean,
  reminder_delay_min int not null default 60,
  check (valid_to is null or valid_to > valid_from)
);

-- No máximo uma versão aberta por suplemento.
create unique index supplement_version_one_open_idx
  on factos.supplement_version (supplement_id) where valid_to is null;

create table factos.supplement_change (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  supplement_id uuid not null references factos.supplement (id),
  change_type text not null check (change_type in ('start', 'dose', 'time', 'form', 'stop', 'resume')),
  field text,
  before jsonb,
  after jsonb,
  effective_date date not null,
  recorded_at timestamptz not null default now(),
  origin text not null
);

create table factos.intake (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  supplement_id uuid not null references factos.supplement (id),
  day date not null,
  block text not null references factos.supplement_block (key),
  status text not null check (status in ('taken', 'not_taken', 'no_answer')),
  answered_at timestamptz,
  unique (supplement_id, day, block)
);
