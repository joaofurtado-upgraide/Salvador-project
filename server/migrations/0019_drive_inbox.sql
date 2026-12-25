-- Iteração 4 (INF-8): pasta `Entrada` do Drive partilhado.
-- `drive_inbox_state` guarda o token de página do `changes.list` (uma só linha). `drive_inbox_file` é a
-- fila dos ficheiros da `Entrada`: o id do Drive (nunca o nome, que é dado de saúde), o estado e as
-- tentativas. hh_app herda select, insert e update dos privilégios por omissão de `sistema`; sem delete.
create table sistema.drive_inbox_state (
  id text primary key check (id = 'changes'),
  page_token text not null,
  updated_at timestamptz not null default now()
);

create table sistema.drive_inbox_file (
  drive_file_id text primary key,
  -- Ficheiros da Entrada: pending, done, duplicate, gone. Originais a repor (id do original): restore, restored.
  state text not null default 'pending'
    check (state in ('pending', 'done', 'duplicate', 'gone', 'restore', 'restored')),
  -- SHA-256 (ou revisão) vista na última alteração: só um conteúdo novo devolve as tentativas.
  fingerprint text,
  attempts int not null default 0 check (attempts >= 0),
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
