-- Iteração 3 (RAG-1): pedaços do arquivo com embedding.
-- Fica em derivados: é uma interpretação e pode ser regenerada a qualquer momento a partir de
-- arquivo.archive_text. `embedding` não tem dimensão fixa para cada modelo poder ter a sua
-- (a coluna guarda o modelo ao lado). Sem índice aproximado: a pesquisa é exata (ADR 0005).
create table derivados.archive_chunk (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  document_id uuid references arquivo.document (id),
  note_id uuid references arquivo.note (id),
  -- A versão do texto de que o pedaço foi tirado.
  archive_text_id uuid not null references arquivo.archive_text (id),
  ordinal int not null check (ordinal >= 0),
  -- Texto do pedaço, já com o cabeçalho de contexto.
  content text not null,
  model text not null,
  embedding vector not null,
  check ((document_id is not null)::int + (note_id is not null)::int = 1),
  unique (archive_text_id, model, ordinal)
);

create index archive_chunk_document_idx on derivados.archive_chunk (document_id)
  where document_id is not null;
create index archive_chunk_note_idx on derivados.archive_chunk (note_id)
  where note_id is not null;

-- Reindexar apaga os pedaços de uma versão antiga; um pedaço nunca é editado.
revoke update on derivados.archive_chunk from hh_app;
grant select, insert, delete on derivados.archive_chunk to hh_app;

-- Textos que não se conseguem indexar (embedder a falhar, texto vazio): ficam registados para não
-- bloquearem a fila. Depois de 3 tentativas deixam de ser tentados (só códigos, nunca texto).
create table derivados.archive_chunk_failure (
  archive_text_id uuid not null references arquivo.archive_text (id),
  model text not null,
  error_code text not null,
  attempts int not null default 1 check (attempts > 0),
  last_at timestamptz not null default now(),
  primary key (archive_text_id, model)
);
