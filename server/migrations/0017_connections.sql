-- Iteração 4 (D1): ligações OAuth da Whoop e da Oura.
-- Substitui sistema.oauth_token, que nunca foi escrita por código. Os tokens ficam encriptados
-- (AES-256-GCM, chave TOKEN_ENCRYPTION_KEY); a base de dados nunca os vê em claro.
-- hh_app herda select, insert e update dos privilégios por omissão de `sistema`; sem delete.
drop table sistema.oauth_token;

create table sistema.connection (
  brand text primary key check (brand in ('whoop', 'oura')),
  status text not null check (status in ('connected', 'needs_relogin', 'disconnected')),
  scopes text[] not null default '{}',
  access_token_enc bytea,
  refresh_token_enc bytea,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A CLI de operador (oauth:connect) também audita as suas escritas.
alter table sistema.audit_log drop constraint audit_log_channel_check;
alter table sistema.audit_log
  add constraint audit_log_channel_check
  check (channel in ('mcp', 'rest', 'job', 'seed', 'operator'));
