-- Médicos: email e clínica, e deduplicação por nome normalizado + especialidade (C6).
-- name_key e specialty_key guardam o nome e a especialidade sem acentos, em minúsculas e com os
-- espaços colapsados (a mesma regra de `normalizarNome` no código). Linhas escritas fora da
-- aplicação ficam com name_key nulo e não entram na unicidade.

alter table factos.doctor
  add column email text,
  add column clinic text,
  add column name_key text,
  add column specialty_key text;

update factos.doctor
   set name_key = lower(btrim(regexp_replace(public.unaccent(name), '\s+', ' ', 'g'))),
       specialty_key = case when specialty is null then null
                            else lower(btrim(regexp_replace(public.unaccent(specialty), '\s+', ' ', 'g'))) end;

-- Linhas que já repetem o par: a mais antiga fica com a chave limpa; as outras ficam com o id
-- na chave. Não se apagam nem se juntam, porque notas do arquivo (só de acrescentar) podem
-- apontar para elas.
update factos.doctor d
   set name_key = d.name_key || '#' || d.id::text
  from (
    select id, row_number() over (
             partition by name_key, coalesce(specialty_key, '') order by created_at, id
           ) as rn
      from factos.doctor
     where name_key is not null
  ) x
 where x.id = d.id and x.rn > 1;

create unique index doctor_identity_idx
  on factos.doctor (name_key, (coalesce(specialty_key, '')));

-- Línguas já guardadas fora do conjunto: "pt-PT" e "EN" passam a "pt" e "en"; o resto ("Inglês")
-- fica nulo, para o check não falhar a migração.
update factos.doctor
   set language = case when lower(btrim(language)) ~ '^(pt|en|es|fr)([-_].*)?$'
                       then substr(lower(btrim(language)), 1, 2) end
 where language is not null;

alter table factos.doctor
  add constraint doctor_language_check check (language is null or language in ('pt', 'en', 'es', 'fr'));
