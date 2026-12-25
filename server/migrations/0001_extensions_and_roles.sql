-- Extensões, schemas e papel da aplicação (hh_app).
-- O papel hh_app nasce sem início de sessão; o comando db:app-role dá-lhe palavra-passe.

create extension if not exists vector;
create extension if not exists unaccent;

create schema if not exists arquivo;
create schema if not exists factos;
create schema if not exists derivados;
create schema if not exists sistema;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hh_app') then
    create role hh_app nologin;
  end if;
end
$$;

revoke all on schema public from hh_app;
grant usage on schema arquivo, factos, derivados, sistema to hh_app;

-- Regras por omissão para tabelas e sequências futuras do dono (QR4).
-- arquivo: só acrescenta.
alter default privileges in schema arquivo grant select, insert on tables to hh_app;
alter default privileges in schema arquivo grant usage on sequences to hh_app;
-- factos e derivados: sem DELETE nem TRUNCATE.
alter default privileges in schema factos grant select, insert, update on tables to hh_app;
alter default privileges in schema factos grant usage on sequences to hh_app;
alter default privileges in schema derivados grant select, insert, update on tables to hh_app;
alter default privileges in schema derivados grant usage on sequences to hh_app;
-- sistema: idem; audit_log e schema_migration têm regras próprias (0004).
alter default privileges in schema sistema grant select, insert, update on tables to hh_app;
alter default privileges in schema sistema grant usage on sequences to hh_app;

-- schema_migration é criada pelo runner antes desta migração: só leitura para a aplicação.
revoke all on sistema.schema_migration from hh_app;
grant select on sistema.schema_migration to hh_app;
