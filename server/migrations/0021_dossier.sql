-- Iteração 4 (E6): o PDF do dossiê para o médico, guardado como derivado.
-- Os bytes ficam aqui (e não no OriginalStore, que é só para os originais do utilizador): o PDF é
-- um derivado regenerável a partir dos factos, pequeno (só tabelas) e fica sob a mesma base,
-- o mesmo backup e a mesma encriptação do resto. O limite de 8 MiB protege a base; a aplicação
-- apaga os dossiês com mais de um dia (a ligação assinada vale 15 minutos).
create table derivados.dossier (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  language text not null check (language in ('pt', 'en', 'es', 'fr')),
  from_day date not null,
  to_day date not null,
  sections text[] not null,
  doctor_id uuid references factos.doctor (id),
  bytes int not null check (bytes > 0 and bytes <= 8388608),
  sha256 text not null,
  pdf bytea not null,
  check (from_day <= to_day)
);

create index dossier_created_idx on derivados.dossier (created_at);

-- Um dossiê nunca é editado; só se acrescenta e se limpa o que expirou.
revoke update on derivados.dossier from hh_app;
grant select, insert, delete on derivados.dossier to hh_app;
