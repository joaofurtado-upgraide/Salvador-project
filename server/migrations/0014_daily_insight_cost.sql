-- Frase do dia (D5): versão do prompt, uso de tokens, custo em USD (QR12) e o que faltava nos
-- dados da noite quando a frase foi gerada. Colunas anuláveis: as frases anteriores não as têm.
alter table derivados.daily_insight
  add column prompt_version text,
  add column usage jsonb,
  add column cost_usd numeric(12, 6),
  add column missing jsonb not null default '[]';

-- Uma frase por dia: duas execuções em simultâneo não gravam duas.
create unique index daily_insight_day_uniq on derivados.daily_insight (day);

-- Tokens e custo das tentativas falhadas (sem texto), para o custo por dia incluir o que falhou.
alter table sistema.job_run add column details jsonb;
