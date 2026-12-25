-- Iteração 2 (ARQ-1): pesquisa no arquivo.
-- unaccent vive em public, a que o hh_app não tem acesso, e é STABLE (não serve numa coluna
-- gerada). O invólucro é IMMUTABLE e SECURITY DEFINER: corre com os direitos do dono, que
-- vê public, e assim não depende de o hh_app ter USAGE em public (hoje tem, via PUBLIC; se
-- esse acesso for revogado, a coluna gerada continua a funcionar no INSERT do hh_app).
-- search_path fixo e dicionário qualificado impedem que um schema do chamador o desvie.
create function arquivo.f_unaccent(text) returns text
language sql immutable parallel safe strict security definer
set search_path = pg_catalog
as $$ select public.unaccent('public.unaccent'::regdictionary, $1) $$;

revoke all on function arquivo.f_unaccent(text) from public;
grant execute on function arquivo.f_unaccent(text) to hh_app;

-- O tsv existente (português) passa a ignorar acentos e a incluir resumo PT e etiquetas.
-- Uma coluna gerada não muda de expressão: recria-se (DROP COLUMN não é UPDATE de linha).
drop index arquivo.archive_text_tsv_idx;
alter table arquivo.archive_text drop column tsv;

-- array_to_string é STABLE para text[]: invólucro imutável (só junta texto).
create function arquivo.f_tags_text(text[]) returns text
language sql immutable parallel safe strict
set search_path = pg_catalog
as $$ select coalesce(array_to_string($1, ' '), '') $$;

alter table arquivo.archive_text
  add column tsv tsvector generated always as (
    to_tsvector(
      'portuguese',
      arquivo.f_unaccent(
        coalesce(title, '') || ' ' || coalesce(summary_pt, '') || ' ' ||
        arquivo.f_tags_text(tags) || ' ' || body
      )
    )
  ) stored,
  -- Sem stemming nem stop words: siglas e nomes de marcadores (hs-CRP, LDL, TSH).
  add column tsv_simple tsvector generated always as (
    to_tsvector(
      'simple',
      arquivo.f_unaccent(
        coalesce(title, '') || ' ' || coalesce(summary_pt, '') || ' ' ||
        arquivo.f_tags_text(tags) || ' ' || body
      )
    )
  ) stored;

create index archive_text_tsv_idx on arquivo.archive_text using gin (tsv);
create index archive_text_tsv_simple_idx on arquivo.archive_text using gin (tsv_simple);

-- Pesquisas sem resultado: ficam numa tabela (texto e filtros), nunca em logs.
create table sistema.search_miss (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  query text not null,
  filters jsonb not null default '{}'
);
-- Só escrita: nada na aplicação lê esta tabela (consulta-se como dono).
revoke all on sistema.search_miss from hh_app;
grant insert on sistema.search_miss to hh_app;
grant usage on sequence sistema.search_miss_id_seq to hh_app;
