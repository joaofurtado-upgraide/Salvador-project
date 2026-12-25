-- Iteração 2 (D4): leitura de documentos pelo LLM, verificação e confirmação por documento.

-- Marcadores confirmados: comparador impresso (<, >), flags com que foram aceites e a referência
-- convertida com o mesmo fator do valor. O valor e a unidade originais ficam onde já estavam.
alter table factos.lab_marker
  add column comparator text check (comparator in ('<', '>')),
  add column flags text[] not null default '{}',
  add column printed_name text,
  add column ref_low_converted numeric,
  add column ref_high_converted numeric;

-- Motivo opcional de uma rejeição.
alter table factos.document_status
  add column reject_reason text;

-- Lease de leitura: acaba quando a tentativa termina (com sucesso ou erro).
alter table sistema.document_read
  add column finished_at timestamptz,
  -- Quem tem o lease: só essa tentativa pode gravar o resultado.
  add column lease_token uuid;
