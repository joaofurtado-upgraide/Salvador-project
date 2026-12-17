# Spec: Iteração 1 — MVP: conversa e suplementos

- Estado: Concluída em código (commit ecf48a8, 14/12/2026); validação no iPhone com os Atalhos por fazer
- Data: 2026-12-14
- Issues: #8 [C1], #9 [C3], #10 [S1], #11 [S2], #12 [C4], #13 [S3], #14 [S4], #15 [C2], #16 [C5]
- Fontes: ADR 0002 (ferramentas), ADR 0003 (suplementos com versões), ADR 0006 (contrato REST dos Atalhos), `docs/requisitos.md` (QR1–QR12), `docs/specs/iteracao-0.md` (o que já existe)

Autoridade para a iteração 1. Ordem de prevalência: issue do GitHub, esta spec, ADR.

## Global Constraints

Todas as regras globais da iteração 0 (`docs/specs/iteracao-0.md`, secção "Global Constraints", pontos 1 a 12) continuam a valer. Em resumo: PT-PT nos textos, identificadores em inglês; versões fixas; nada de `console.*` nem de dados de saúde em logs (só códigos estáveis em `error_code`); segredos só em variáveis de ambiente; escrita só por casos de uso em `server/src/domain/` com `runWrite` e auditoria só com nomes de campos; leitura com `readOnlyHint: true`, escrita com `readOnlyHint: false` e `destructiveHint: true`; scores de marca nunca misturados; **sem commits**; nunca `railway up` nem `railway variables set`.

Mais estas, novas:

13. **Contrato das ferramentas.** Todas as ferramentas novas são declaradas com `defineReadTool`/`defineWriteTool` e entram no teste QR2 (`WRITE_TOOLS`) e no snapshot de contrato. O esquema anunciado deriva sempre do zod (sem JSON escrito à mão); cada campo tem `.describe()` em PT. A raiz do esquema de entrada é sempre `type: "object"`.
14. **Validação das leituras.** As ferramentas de leitura validam a entrada com o utilitário `parseOrDomainError(schema, input)` (Task 1) e devolvem `isError: true` com mensagem PT em entrada inválida.
15. **Respostas (QR5, QR6, QR7).** Números vêm de SQL (agregações com `avg`, `min`, `max`, `count` no Postgres), chegam como `number` (o parser de `numeric` já está no pool) e cada valor traz unidade, data e origem. Nenhuma resposta passa 100 000 caracteres em JSON: há um teste por ferramenta com o máximo de dados do seed. Datas em ISO (`YYYY-MM-DD` para dias, ISO 8601 com fuso para instantes). "Hoje" e "agora" são sempre calculados em `Europe/Lisbon` a partir de `ctx.now` (injetável nos testes).
16. **Testes com dados do gerador.** Os testes das ferramentas de leitura carregam o seed (`loadSeed` com âncora fixa, ex.: `2026-12-14`) numa base de teste e verificam valores contra o que o gerador produziu.
17. **Uma função de domínio por regra.** MCP e REST chamam as mesmas funções de domínio; nenhuma regra de negócio vive numa ferramenta ou numa rota.

---

## Task 1: [C1] Ferramentas de leitura — métricas, frase do dia e medições (#8, parte 1)

**Objetivo:** perguntar sobre os dados e receber números agregados, pequenos e com origem.

**Ficheiros:** `server/src/mcp/validate.ts` (`parseOrDomainError`), `server/src/domain/metrics-read.ts`, `server/src/domain/insights.ts` (leitura), `server/src/domain/measurements.ts` (leitura), `server/src/mcp/tools/get-metrics.ts`, `get-daily-insight.ts`, `get-measurements.ts`, `server/src/domain/time.ts` (se ainda não existir um utilitário de "hoje em Lisboa"; reutilizar o que existir em `seed/dates.ts`/`jobs.ts` movendo-o para `domain/` sem duplicar), testes em `server/test/mcp/` e `server/test/domain/`.

**Requisitos:**

1. `parseOrDomainError(schema, input)` → valor validado ou lança `DomainError('VALIDATION', <mensagem PT com os campos em erro, sem valores>)`.
2. **`get_metrics`** (leitura, "Métricas", fase `demo`). Entrada: `metrics` (1 a 6 chaves do catálogo), `from` e `to` (`YYYY-MM-DD`, `from ≤ to`, máximo 3 anos), `granularity` (`day`|`week`|`month`|`auto`, omissão `auto`: até 62 dias → `day`; até 366 → `week`; acima → `month`). Saída por métrica: `key`, `name`, `unit`, `kind`, `granularity`, `series` (`[{ period_start, value, whoop, oura, source_used, days_with_data }]`, onde em `week`/`month` os valores são médias SQL dos dias e `source_used` é a fonte mais frequente ou `mixed`), `period_avg`, `prev_30d_avg` (média dos 30 dias antes de `from`, para "face ao normal"), `missing_days`, `divergent_days` (só físicas). Mais `events`: mudanças de suplementos (`factos.supplement_change`) com `effective_date` no intervalo, cada uma com `effective_date`, `supplement`, `change_type`, `summary_pt` (ex.: "Magnésio: noite → almoço") — são os marcadores dos gráficos (S2, E2). `truncated: true` e corte se a série total passar 1 000 pontos.
3. Scores de marca: a série é só da marca dona (`whoop`/`oura` nulos na outra); nunca se calcula média entre marcas aqui — usa-se o `value` gravado.
4. **`get_daily_insight`** (leitura, "Frase do dia", fase `demo`). Entrada `date?` (omissão: hoje). Devolve a linha mais recente de `derivados.daily_insight` para esse dia com `status: 'ready'`, `day`, `sentence`, `per_metric`, `generated_at`, `model`. Se não houver para esse dia: `status: 'pending'` e a frase mais recente anterior, com o seu `day` (para o ecrã dizer "de ontem"); se não houver nenhuma: `status: 'none'`. A saída diz sempre `source: 'derivados'` (interpretação da AI, não facto).
5. **`get_measurements`** (leitura, "Medições", fase `demo`). Entrada `type` (os 5 tipos), `from?`, `to?` (omissão: últimos 30 dias). Devolve as medições não substituídas (`measured_at`, `values`, `origin`, `note`) por ordem cronológica, e `period_avg` por campo numérico de `values` (média SQL; ex.: `systolic_mmhg`, `diastolic_mmhg`, `pulse_bpm`), e `count`. Máximo 500 linhas (`truncated`).
6. **Testes** com o seed (âncora `2026-12-14`): HRV do dia âncora ≈ 58; `get_metrics` de `sono_duracao` "esta semana" vs "mês passado" devolve médias coerentes com o seed (calculadas no teste a partir de `generate()`); o pedido de 1 ano de `hrv` com `auto` devolve semanas e < 100 000 caracteres (para 1 ano, gerar o seed com `days: 365` no teste); `events` inclui a mudança do magnésio; scores de marca sem a outra marca; entrada inválida → `isError` PT; `get_daily_insight` nos três estados; `get_measurements` com média.
7. Atualizar `WRITE_TOOLS`/snapshot (não há escritas novas nesta tarefa) e `list_metrics` continua igual.

---

## Task 2: [C1] Ferramentas de leitura — análises, suplementos, tomas, perfil e estado (#8, parte 2)

**Ficheiros:** `server/src/domain/labs-read.ts` (ou estender `documents.ts`), `supplements-read.ts`, `intakes-read.ts`, `profile-read.ts`, `status.ts`; ferramentas `get-labs.ts`, `get-supplements.ts`, `get-intakes.ts`, `get-profile.ts`, `get-status.ts`; testes.

**Requisitos:**

1. **`get_labs`** (leitura, "Análises", `demo`). Entrada `marker?`, `from?`, `to?`, `view` (`latest`|`history`, omissão `latest`). Só marcadores confirmados (reutilizar `listLabMarkers`). `latest`: o valor mais recente de cada marcador. `history`: todos, por marcador e data. Cada linha: `marker`, `value`/`value_text`, `unit` (original), `value_converted`/`unit_converted`, `ref_low`, `ref_high`, `ref_text`, `out_of_range` (`low`|`high`|`null`, calculado no SQL), `collected_on`, `lab`, `document_id`, `origin`. Mais `count` e `out_of_range_count`.
2. **`get_supplements`** (leitura, "Suplementos", `demo`). Entrada `include_stopped?` (omissão `false`), `date?` (omissão hoje). Devolve `blocks` (`key`, `label`, `time`, ordenados por `sort`), cada um com os suplementos cuja versão é válida nessa data (`valid_from ≤ date < valid_to`): `id`, `name`, `dose`, `form`, `with_food`, `reminder_delay_min`, `reason`, `started_on`, `version_valid_from`. Com `include_stopped`, uma lista `stopped` com `stopped_on`.
3. **`get_supplement_changes`** (leitura, "Histórico de suplementos", `demo`). Entrada `from?`, `to?`, `supplement_id?`. Linhas de `factos.supplement_change` com `supplement` (nome), `change_type`, `field`, `before`, `after`, `effective_date`, `recorded_at`, `origin`, e `summary_pt` (mesma função de resumo usada em `get_metrics.events` — uma só implementação em `domain/`).
4. **`get_intakes`** (leitura, "Tomas", `demo`). Entrada `from`, `to` (máximo 92 dias). Devolve por dia e bloco os suplementos com `status` (`taken`|`not_taken`|`no_answer`|`pending` para o que ainda não tem linha mas devia), e `adherence` (percentagem de `taken` sobre o total esperado, SQL), por suplemento e no total.
5. **`get_profile`** (leitura, "Perfil", `demo`). Devolve `profile` (idade calculada a partir de `birth_date` e hoje, `sex`, `height_cm`, `weight_kg`, `history`, `goals`, `updated_at`), `medication` ativa (e `stopped` só com `include_stopped`), `doctors` (`id`, `name`, `specialty`, `language`).
6. **`get_status`** (leitura, "Estado do sistema", fase `v1`). Devolve `whoop` e `oura`: `connection` (`not_connected` se não há linha em `sistema.oauth_token`, senão `connected`), `last_sync_at` (máx. `arquivo.raw_sync.fetched_at` da marca), `last_day_with_data` (máx. `factos.daily_metric.day` com valor da marca); `shortcuts`: `last_seen_at` (`sistema.client_heartbeat` com `client = 'shortcuts'`), `stale` (`true` quando a hora local está entre 07:00 e 23:00 e passaram mais de 3 h desde `last_seen_at`, ou nunca houve pedido); `documents`: contagens por estado (`unread`, `pending`, `read_error`); `jobs`: última execução de cada tarefa (`job`, `status`, `started_at`).
7. **Testes** com o seed: `get_labs latest` com os 2 fora da referência da análise recente e o `hs_crp`; documento pendente nunca aparece; `get_supplements` antes e depois da data da mudança do magnésio (bloco `noite` em anchor−4, `almoco` em anchor−3); `get_supplement_changes` com o `summary_pt`; `get_intakes` com aderência coerente com o seed; `get_profile` sem nomes reais; `get_status` com `stale` em função de `ctx.now` (tabela de casos); tamanho < 100 000 caracteres em todas.

---

## Task 3: [C3] Registar medições por voz (#9)

**Ficheiros:** `server/migrations/0005_measurement_original.sql`, `server/src/domain/measurements.ts`, `server/src/mcp/tools/add-measurement.ts`, testes.

**Requisitos:**

1. Migração: `factos.measurement.original jsonb null` (o que foi dito, antes de conversão).
2. `blood_pressure` aceita `unit` opcional (`mmHg` | `cmHg`, omissão `mmHg`). Com `cmHg` (como "14/8"), o caso de uso converte para mmHg multiplicando por 10 (`14/8` → `140/80`) e guarda em `original` `{ "unit": "cmHg", "systolic": 14, "diastolic": 8 }`. A validação de intervalos e de sistólica > diastólica corre **depois** da conversão; "14/18" é recusado com a mensagem PT "A diastólica não pode ser maior do que a sistólica." (ou equivalente clara). O pulso não é convertido.
3. A resposta de `add_measurement` traz `confirmation_pt` pronta a ler: ex. "Tensão 140/80 mmHg, pulso 58, registada a 14/12/2026 às 09:12 (origem: voz)." (hora em Lisboa).
4. Descrições `.describe()` em PT em todos os campos do esquema (tipo, valores, unidade, data/hora, nota), com o exemplo "14/8" na unidade.
5. `measured_at` futuro (> agora + 5 min) continua recusado.
6. Testes: "14/8, pulso 58" com `cmHg` grava 140/80 e o original; "14/18" recusado; mmHg direto; `original` nulo quando não há conversão; snapshot e concordância de esquemas atualizados; auditoria só com nomes de campos (incluindo `original`).

---

## Task 4: [S1]/[S2]/[C4] Suplementos: lista, versões, mudanças por voz (#10, #11, #12)

**Ficheiros:** `server/migrations/0006_supplement_changes.sql`, `server/src/domain/supplements.ts` (escritas), `server/src/domain/supplement-summary.ts` (se a Task 2 ainda não tiver o resumo partilhado), ferramentas `add-supplement.ts`, `update-supplement.ts`, `stop-supplement.ts`, `set-block-time.ts`, `server/src/mcp/instructions.ts`, testes (TDD obrigatório — QR9).

**Requisitos:**

1. Migração 0006: `supplement_change.change_type` passa a aceitar também `food` e `reminder`; `supplement_version` passa a `check (valid_to is null or valid_to >= valid_from)`.
2. **`addSupplement`** (escrita, `add_supplement`, "Acrescentar suplemento", `demo`, `idempotentHint: false`): `name`, `dose`, `form`, `block` (chave de `supplement_block`), `with_food?`, `reminder_delay_min?` (omissão 60; 15–720), `reason?`, `started_on?` (omissão hoje). Cria `supplement`, a primeira `supplement_version` (`valid_from = started_on`) e uma `supplement_change` `start`, na mesma transação. Nome ativo repetido (sem distinguir maiúsculas nem acentos) → `DUPLICATE`.
3. **`updateSupplement`** (`update_supplement`, "Alterar suplemento", `idempotentHint: true`): `id`, campos a mudar (`dose?`, `form?`, `block?`, `with_food?`, `reminder_delay_min?`), `effective_from?` (omissão hoje). Regras (testes de tabela primeiro):
   - Sem mudanças efetivas face à versão em vigor → não grava nada e devolve `changed: false`.
   - `effective_from` anterior ao `valid_from` da versão aberta → `INVALID_STATE`.
   - `effective_from` igual ao `valid_from` da versão aberta → atualiza essa versão (sem criar versão de duração zero) e grava as `supplement_change`.
   - Caso normal → fecha a versão aberta (`valid_to = effective_from`) e abre outra com os campos novos.
   - Uma `supplement_change` por campo alterado, com `before`/`after` (JSON), `effective_date`, `recorded_at`, `origin` (`voz` por MCP): `dose`→`dose`, `block`→`time`, `form`→`form`, `with_food`→`food`, `reminder_delay_min`→`reminder`.
   - Suplemento parado → `INVALID_STATE`.
   - Devolve a versão em vigor e `summary_pt` ("Magnésio: noite → almoço, a partir de 15/12/2026").
4. **`stopSupplement`** (`stop_supplement`, "Parar suplemento", `idempotentHint: true`): `id`, `stopped_on?` (omissão hoje), `reason?`. Fecha a versão aberta, marca `supplement.stopped_on`, grava `supplement_change` `stop`. Repetir com o suplemento já parado devolve o estado sem gravar.
5. **`setBlockTime`** (`set_block_time`, "Mudar a hora de um bloco", fase `v1`, `idempotentHint: true`): `block`, `time` (`HH:MM`). Atualiza `factos.supplement_block.time`.
6. **C4 — `instructions`**: acrescentar, curto: antes de `update_supplement`/`stop_supplement`/`add_supplement`, dizer exatamente "Nome: antes → depois, a partir de <data>" e só chamar a ferramenta depois do ok; "a partir de amanhã" significa `effective_from` = amanhã.
7. Testes: cada regra do ponto 3 (tabela); a mudança do magnésio noite → almoço a partir de amanhã grava antes, depois, `effective_date` e `recorded_at`; `get_supplements` de amanhã já mostra o magnésio no almoço e o de hoje ainda na noite; histórico nunca é apagado nem alterado (`supplement_change` só cresce); QR2/snapshot/concordância de esquemas.

---

## Task 5: [S3]/[S4] Atalhos: `/v1/ping`, `/v1/due`, `/v1/intake`, `log_intake` e lembretes (#13, #14)

**Ficheiros:** `server/migrations/0007_reminder_source.sql`, `server/src/domain/due.ts` (função pura), `server/src/domain/intakes.ts` (escritas: `logIntake`, `recordPromptIssued`, `closeDayIntakes`, `touchHeartbeat`), `server/src/http/v1.ts` (rotas), `server/src/http/auth.ts` (generalizar), `server/src/mcp/tools/log-intake.ts`, `server/src/jobs.ts`/`domain/jobs.ts` (`close_day`), `server/src/mcp/key-new.ts` (tipo de chave), `shortcuts/suplementos.md`, `shortcuts/README.md`, `.env.example`, `docs/staging.md` (variável nova), testes.

**Requisitos:**

1. Migração 0007: `sistema.reminder_prompt.source text not null default 'auto' check (source in ('auto','manual'))`, `answer text null check (answer in ('taken','not_taken'))`, `issued_hour smallint`.
2. **Autenticação dos Atalhos (QR1):** `SHORTCUTS_TOKEN_SHA256` (1 ou 2 hashes, mesma regra do MCP, falha ao arrancar se malformado; obrigatório em staging/produção). A função única de verificação recebe a lista de hashes; a chave do MCP **não** vale em `/v1/*` e o token dos Atalhos **não** vale em `/mcp` (testes). `key:new --kind shortcuts` gera `hh_sc_…`. Limite: 120 pedidos por hora por token (429 com o formato de erro).
3. **Formato:** sempre JSON com `ok`; sucesso com `message` PT; erro `{"ok": false, "error": {"code", "message"}}` com 400/401/404/415/429. As rotas `/v1/*` não exigem o `Host` do MCP além do que já se aplica.
4. **`GET /v1/ping`** → `{"ok": true, "message": "Health Hub ligado."}`.
5. **`computeDue` (pura, TDD com testes de tabela — QR9)**: entradas `now` (instante), `localDate`, `localMinutes`, `blocks` (chave, label, minutos), `supplements` (versões válidas em `localDate`: id, nome, dose, bloco, `reminder_delay_min`), `intakes` do dia, `prompts` emitidos no dia (com `source`, `issued_at`, `answer`, `supplement_ids`), `source` (`auto`|`manual`). Regras:
   - Um suplemento está pendente se a hora do bloco já passou (`block_minutes ≤ localMinutes`) e não há toma `taken` nesse dia e bloco.
   - `auto`: o suplemento só entra se nunca foi incluído num aviso `auto` hoje, ou se o último aviso `auto` que o incluiu (respondido `not_taken` ou sem resposta) foi emitido há `reminder_delay_min` ou mais. Ex. (critério S4): "Não tomei" às 9h com atraso de 6 h → às 10h–14h nada, às 15h volta. "Tomei" → nunca mais nesse dia.
   - `manual`: todos os pendentes do dia, sem olhar para atrasos.
   - Agrupa por bloco; dentro de um bloco, suplementos com atrasos diferentes que já estavam em avisos separados continuam separados (agrupar por `(bloco, reminder_delay_min)` quando o bloco tem atrasos diferentes).
   - `prompt_id` = `${localDate}.${block}.h${HH}` (HH = hora local do pedido, 2 dígitos), com sufixo `.r${delay}` só quando o bloco se divide; em `manual` o prefixo é `${localDate}.${block}.m${HH}`. Repetir o pedido na mesma hora dá o mesmo `prompt_id`.
   - `message` = `"<label do bloco>: <nomes separados por ', '>"` (ex.: "Manhã: D3+K2, Ómega-3, Creatina, NMN").
6. **`GET /v1/due?source=auto|manual`** (omissão `auto`): calcula o dia e a hora locais (fuso `Europe/Lisbon`; se vier `X-Device-Time` válido, usa o seu desvio para o dia/hora locais), chama `computeDue`, e em `auto` regista cada aviso em `sistema.reminder_prompt` (`on conflict (prompt_id) do nothing`); em `manual` regista com `source = 'manual'` só para o `POST /v1/intake` o resolver (não conta para atrasos). Atualiza sempre `client_heartbeat('shortcuts')`. Resposta como no ADR 0006 (`due`, `prompts[{prompt_id, block, message, items[{supplement_id, name, dose}]}]`).
7. **`logIntake`** (domínio, partilhado por REST e MCP): grava uma linha de `factos.intake` por suplemento (`unique (supplement_id, day, block)`): `taken` substitui `not_taken`/`no_answer`; `not_taken` nunca substitui `taken`; repetir o mesmo pedido não grava de novo e devolve `replayed: true`.
8. **`POST /v1/intake`** `{prompt_id, answer: taken|not_taken, answered_at?}`: `prompt_id` desconhecido ou de outro dia local → `404` com `error.code = "prompt_expired"`. Grava pelo `logIntake` com `origin`/canal `rest`, marca `reminder_prompt.answer`/`answered_at`. Resposta: `message` PT ("Registado: manhã tomada." / "Fica para mais tarde. Volto a lembrar às 15h."), `recorded` (n.º de tomas gravadas), `next_reminder_at` (`not_taken`: `answered_at` + menor atraso dos suplementos; `taken`: `null`), `replayed`.
9. **`log_intake`** (MCP, escrita, "Registar tomas", fase `v1`, `idempotentHint: true`): `answer`, `block?`, `supplement_ids?`, `date?` (omissão hoje). Pelo menos um de `block`/`supplement_ids`; sem `supplement_ids` aplica-se a todos os suplementos do bloco nessa data; com `supplement_ids` sem `block`, o bloco vem da versão válida de cada um. Serve "tomei todos menos o magnésio" (o Claude passa os ids certos).
10. **Sem resposta:** `closeDayIntakes(day)` grava `no_answer` para cada (suplemento, bloco) esperado nesse dia sem linha em `intake`. A tarefa `close_day` (05:00) do `jobs` passa a chamá-la para o dia anterior e regista `ok` (as outras tarefas continuam `skipped`).
11. **`shortcuts/suplementos.md`** (PT-PT): como montar o Atalho "Suplementos" no iPhone — "Obter conteúdo do URL" com `Authorization: Bearer` e `X-Device-Time`, "Mostrar notificação" e depois "Escolher do menu" Tomei/Não tomei (aviso em dois passos), `POST /v1/intake`, as 17 automações de hora a hora (07:00–23:00) com "Executar imediatamente", e "Siri, suplementos" com `source=manual`. Nunca valores de tokens.
12. **Testes:** tabela de `computeDue` (critérios S3 e S4 da issue, incluindo atrasos diferentes no mesmo bloco, manual, mudança de bloco do magnésio a partir de amanhã); rotas com Postgres (ping, due com e sem nada, mesmo `prompt_id` na mesma hora, intake idempotente, `prompt_expired`, token errado 401, token MCP em `/v1` → 401, token dos Atalhos em `/mcp` → 401, 429); `log_intake` com "todos menos um"; `closeDayIntakes`; `get_status.shortcuts` depois de um `/v1/due`.

---

## Task 6: [C2]/[C5] Notas no arquivo, perfil e medicação, e instruções (#15, #16)

**Ficheiros:** `server/src/mcp/tools/add-note.ts`, `update-profile.ts`, `server/src/domain/profile.ts` (escritas), `server/src/domain/notes.ts` (se precisar de `sources`), `server/src/mcp/instructions.ts`, testes.

**Requisitos:**

1. **`add_note`** (escrita, "Guardar nota no arquivo", `demo`, `idempotentHint: false`): `text` (1–5000), `topic?`, `doctor_id?`, `sources?` (`[{ title, url }]`, até 10, `url` https). Usa `saveNote` (arquivo, nunca factos). Devolve o que ficou gravado com `confirmation_pt`.
2. **`update_profile`** (escrita, "Atualizar perfil", fase `v1`, `idempotentHint: true`): `birth_date?`, `sex?`, `height_cm?`, `weight_kg?`, `history?`, `goals?`, `medication_add?` (`[{ name, dose, schedule, started_on? }]`), `medication_stop?` (`[{ id, stopped_on? }]`). Caso de uso `updateProfile` numa transação (perfil com `origin: 'voz'`, medicação acrescentada ou parada, nunca apagada). Sem mudanças → `changed: false`.
3. **`instructions`** (acrescentar, mantendo curto e em PT-PT):
   - Pesquisa na web serve para responder; nunca é gravada como facto. Só se guarda uma nota no arquivo quando ele pede ("guarda isto…"), com `add_note`.
   - Responder primeiro "sim/não" ou o número; descrever e cruzar, nunca diagnosticar nem prescrever.
   - Antes de pedir autorização para `add_supplement` (ou quando ele pergunta por um suplemento), consultar `get_supplements` e `get_profile` (medicação) e mencionar interações conhecidas, com fontes.
4. Testes: `add_note` grava em `arquivo.note` e `archive_text`, `factos` inalterado; `sources` gravadas; `update_profile` (campos, medicação acrescentada e parada, sem mudanças); `instructions` contém as três regras (teste de conteúdo por expressões-chave); QR2/snapshot/concordância de esquemas.
