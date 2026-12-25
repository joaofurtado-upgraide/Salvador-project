-- Avisos dos Atalhos: de onde vieram (automático da hora a hora, ou manual "Siri, suplementos"),
-- o que o utilizador respondeu e a hora local a que foram emitidos. Os avisos manuais só existem
-- para o POST /v1/intake os resolver: nunca contam para os atrasos dos lembretes.
alter table sistema.reminder_prompt
  add column source text not null default 'auto' check (source in ('auto', 'manual')),
  add column answer text check (answer in ('taken', 'not_taken')),
  add column issued_hour smallint check (issued_hour between 0 and 23);

create index reminder_prompt_day_idx on sistema.reminder_prompt (day);
