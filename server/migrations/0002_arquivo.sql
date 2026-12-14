-- Camada 1: arquivo. Só acrescenta (tudo tal e qual). Imposto por permissões e por triggers.

create function arquivo.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception 'arquivo é só de acrescentar';
end
$$;

create table arquivo.raw_sync (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  source text not null check (source in ('whoop', 'oura')),
  endpoint text not null,
  range_from timestamptz,
  range_to timestamptz,
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);

create table arquivo.document (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  sha256 text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_driver text not null check (storage_driver in ('drive', 's3', 'seed')),
  storage_key text,
  drive_file_id text,
  drive_revision_id text,
  filename text,
  mime_type text,
  size_bytes bigint,
  origin text not null check (origin in ('atalho', 'artefacto', 'drive', 'conversa', 'seed')),
  batch_id uuid,
  received_at timestamptz not null default now()
);

create table arquivo.document_extraction (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  document_id uuid not null references arquivo.document (id),
  model text not null,
  prompt_version text not null,
  raw jsonb not null
);

-- doctor_id ganha a chave estrangeira para factos.doctor na migração 0003.
create table arquivo.note (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  text text not null,
  topic text,
  doctor_id uuid,
  sources jsonb not null default '[]'
);

create table arquivo.archive_text (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  document_id uuid references arquivo.document (id),
  note_id uuid references arquivo.note (id),
  language text not null default 'pt',
  title text,
  summary_pt text,
  tags text[] not null default '{}',
  body text not null,
  tsv tsvector generated always as (
    to_tsvector('portuguese', coalesce(title, '') || ' ' || coalesce(summary_pt, '') || ' ' || body)
  ) stored,
  check ((document_id is not null)::int + (note_id is not null)::int = 1)
);

create index archive_text_tsv_idx on arquivo.archive_text using gin (tsv);

-- Defesa extra: mesmo o dono não consegue alterar nem apagar o arquivo.
do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'arquivo' loop
    execute format(
      'create trigger %I before update or delete on arquivo.%I
         for each row execute function arquivo.forbid_change()',
      t || '_forbid_row', t);
    execute format(
      'create trigger %I before truncate on arquivo.%I
         for each statement execute function arquivo.forbid_change()',
      t || '_forbid_truncate', t);
  end loop;
end
$$;
