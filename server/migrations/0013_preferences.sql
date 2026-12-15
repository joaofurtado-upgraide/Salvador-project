-- Preferências do ecrã (por exemplo, as 4 métricas do ecrã Hoje). Uma linha por chave.
-- hh_app herda select, insert e update dos privilégios por omissão de `sistema`; sem delete.
create table sistema.preference (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
