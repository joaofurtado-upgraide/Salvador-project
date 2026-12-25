-- Iteração 2: upload de originais (D3) e leitura de documentos (D4).

-- O driver `memory` só existe em desenvolvimento e testes, mas tem de caber na tabela.
alter table arquivo.document drop constraint document_storage_driver_check;
alter table arquivo.document
  add constraint document_storage_driver_check
  check (storage_driver in ('drive', 's3', 'memory', 'seed'));

-- Lote de fotografias: as páginas seguintes ligam-se à principal (a primeira recebida).
-- Tem de ser definido no INSERT: arquivo é só de acrescentar (triggers bloqueiam UPDATE).
alter table arquivo.document
  add column batch_primary_id uuid references arquivo.document (id);
create index document_batch_idx on arquivo.document (batch_id) where batch_id is not null;

alter table factos.document_status
  add column read_error_code text,
  add column page_count int check (page_count is null or page_count > 0),
  add column flags jsonb not null default '{}';

-- Lease de leitura: um documento só é lido por um job de cada vez.
create table sistema.document_read (
  document_id uuid primary key references arquivo.document (id),
  started_at timestamptz not null default now(),
  attempts int not null default 1 check (attempts > 0),
  last_error_code text
);
