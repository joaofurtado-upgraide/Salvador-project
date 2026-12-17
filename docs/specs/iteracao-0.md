# Spec: Iteração 0 — Fundação

- Estado: Concluída em código (commit 686768e, 14/12/2026); falta a validação no iPhone e na conta Claude do João (#6)
- Data: 2026-12-14
- Issues: #2 [INF-1], #3 [INF-2], #7 [D2], #4 [INF-3], #5 [INF-4], #6 [INF-5]
- Fontes: `docs/adr/0000-resumo.md`, ADR 0002 (servidor MCP), ADR 0003 (alojamento e esquema), ADR 0004 (métricas e gerador), `docs/requisitos.md` (QR1–QR12)

Esta spec é a autoridade para a iteração 0. Cada tarefa abaixo corresponde a uma issue e tem critérios de aceitação verificáveis por testes. Quando a spec e um ADR divergem, ganha a issue do GitHub, depois esta spec, depois o ADR.

## Global Constraints

Valem para todas as tarefas.

1. **Língua.** Documentação, comentários, mensagens de erro para o utilizador, títulos e descrições de ferramentas em português de Portugal. Identificadores de código, nomes de tabelas, colunas e ferramentas em inglês `snake_case` (SQL) e `camelCase` (TS), exceto quando a spec dá outro nome.
2. **Stack fixa.** Node 24 LTS, pnpm 9 (workspace), TypeScript `strict` com `noUncheckedIndexedAccess`, ESM (`"type": "module"`, `module: NodeNext`), Vitest, ESLint (flat config, `typescript-eslint`) e Prettier. Versões fixas (sem `^`/`~`) no `package.json`.
3. **Base de dados.** Postgres 17 com `pgvector` (imagem de testes `pgvector/pgvector:pg17`). Cliente `pg` (node-postgres). Migrações em SQL puro, versionadas, aplicadas por um runner nosso. Nada de ORM.
4. **Testes com base de dados** usam Testcontainers (`@testcontainers/postgresql`) por omissão; se `TEST_DATABASE_URL` estiver definida, usam essa base. Um clone limpo com Docker a correr passa `pnpm install && pnpm test` sem configuração manual.
5. **Nada de dados de saúde em logs (QR3).** É proibido `console.*` fora de `server/src/log.ts` (regra ESLint `no-console: error`). O logger só escreve chaves de uma lista permitida.
6. **Segredos só em variáveis de ambiente (QR1).** Nunca em código, testes com valores reais, ou logs. `.env.example` só com nomes e valores fictícios.
7. **Brain em duas camadas (G2, QR4).** `arquivo` só acrescenta, imposto pela base de dados. `factos` só tem o confirmado. Interpretações da AI vão para `derivados`. Escrita em tabelas só através de casos de uso em `server/src/domain/` (e do runner de migrações e do seed, que usa os casos de uso sempre que existam).
8. **Leitura vs escrita (G3, QR2).** Ferramentas de leitura com `readOnlyHint: true`; escritas com `readOnlyHint: false` e `destructiveHint: true`; todas com `openWorldHint: false`.
9. **Scores de marca não se misturam.** Recovery, Readiness, Strain e outros scores nunca entram na regra de fonte. A média só se aplica a medidas físicas comparáveis; a temperatura entra só como desvio.
10. **Sem commits.** Por regra do projeto (CLAUDE.md), os agentes não fazem `git commit`, `git push` nem mexem em ramos. Deixam as alterações na árvore de trabalho. Não usar `git stash`, `git reset` nem `git checkout --`.
11. **Repositório público.** Nenhum dado real, nome real de pessoa, nem segredo. Os dados gerados usam nomes claramente fictícios.
12. **Railway:** nunca correr `railway up` nem `railway variables set`.

## Estrutura do repositório (alvo)

```
package.json              # raiz, privado, scripts agregados
pnpm-workspace.yaml       # packages: [server]
.nvmrc                    # 24
tsconfig.base.json
eslint.config.js
.prettierrc.json / .prettierignore
.env.example
.github/workflows/ci.yml
server/
  package.json            # @health-hub/server
  tsconfig.json
  vitest.config.ts
  migrations/NNNN_nome.sql
  src/
    config.ts             # env validado com zod
    log.ts                # único sítio com console
    db/                   # pool, migrate, CLI
    domain/               # casos de uso, regras de negócio
    mcp/                  # servidor MCP, ferramentas
    http/                 # app Hono, auth, rotas
    seed/                 # gerador determinístico
    api.ts                # entrada do serviço api
    jobs.ts               # entrada do serviço jobs
  test/
artifact/README.md
shortcuts/README.md
scripts/README.md
docs/specs/
```

---

## Task 1: [INF-1] Repositório TypeScript, testes e CI (#2)

**Objetivo:** esqueleto onde tudo assenta, com lint, typecheck e testes desde o início.

**Ficheiros:** todos os da raiz na estrutura acima, `server/package.json`, `server/tsconfig.json`, `server/vitest.config.ts`, `server/src/config.ts`, `server/src/log.ts`, `server/test/config.test.ts`, `server/test/log.test.ts`, `artifact/README.md`, `shortcuts/README.md`, `scripts/README.md`, `.gitignore` (acrescentar, não apagar linhas existentes).

**Requisitos:**

1. Raiz `package.json` (`private: true`, `packageManager: "pnpm@9.12.0"`, `engines.node: ">=24"`) com scripts: `lint` (eslint em todo o repo), `format` e `format:check` (prettier), `typecheck` (`pnpm -r typecheck`), `test` (`pnpm -r test`), `build` (`pnpm -r build`).
2. `server/package.json`: `name: "@health-hub/server"`, `type: "module"`, scripts `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `build` (`tsc -p tsconfig.build.json` ou equivalente, saída `dist/`), `dev` (`tsx watch src/api.ts`). Dependências: `zod`. Dev: `typescript`, `vitest`, `tsx`, `@types/node`.
3. `tsconfig.base.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: false`, `module`/`moduleResolution: NodeNext`, `target: ES2023`, `verbatimModuleSyntax: true`, `skipLibCheck: true`.
4. ESLint flat config com `typescript-eslint` (configuração `recommended`), `no-console: "error"` em todo o lado exceto `server/src/log.ts`, e compatível com Prettier (`eslint-config-prettier`). Ignora `dist/`, `node_modules/`, `coverage/`.
5. `server/src/config.ts`: `loadConfig(env = process.env)` valida com zod e devolve um objeto tipado e congelado. Nesta tarefa: `NODE_ENV` (`development`|`test`|`staging`|`production`, omissão `development`), `PORT` (inteiro, omissão `3000`), `LOG_LEVEL` (`debug`|`info`|`warn`|`error`, omissão `info`). Erro de validação lança `Error` com os nomes das variáveis em falta ou inválidas, **sem** os valores.
6. `server/src/log.ts`: `log.debug|info|warn|error(event: string, fields?: Record<string, unknown>)`. Escreve uma linha JSON (`{"level","event","time",...}`) para stdout/stderr. Só passam as chaves de `ALLOWED_LOG_KEYS`: `tool`, `method`, `path`, `status`, `duration_ms`, `job`, `result`, `count`, `error_code`, `request_id`, `migration`, `era`. Qualquer outra chave é descartada; valores das chaves permitidas que não sejam `string|number|boolean|null` são descartados; strings cortadas a 200 caracteres. Respeita `LOG_LEVEL`. O `event` tem de casar `/^[a-z0-9_.]+$/` ou é substituído por `invalid_event`.
7. `server/test/log.test.ts` (QR3): com dados de exemplo de saúde (`{ hrv: 58, value: "140/80", text: "nota para o médico", filename: "analises.pdf", tool: "add_measurement" }`) a saída contém `tool` e **não** contém `58`, `140/80`, `nota`, `analises.pdf`. Testa também o filtro de tipos, o corte a 200 caracteres e o nível.
8. `server/test/config.test.ts`: omissões, valores válidos, erro com nome da variável e sem o valor inválido.
9. `.env.example` com `NODE_ENV`, `PORT`, `LOG_LEVEL` e um comentário em PT por variável. `.gitignore` passa a incluir `node_modules/`, `dist/`, `coverage/`, `*.log` (mantém as linhas existentes, incluindo `.superpowers/`).
10. `.github/workflows/ci.yml`: em `push` e `pull_request`; `ubuntu-latest`; `pnpm/action-setup` + `actions/setup-node` com Node da `.nvmrc` e cache pnpm; `pnpm install --frozen-lockfile`; depois `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`. Permissões mínimas (`contents: read`).
11. `artifact/`, `shortcuts/`, `scripts/` com um `README.md` curto em PT a dizer para que servem (artefacto do Claude; Atalhos do iPhone; scripts operacionais).

**Aceitação:** `pnpm install` num clone limpo, depois `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` passam sem avisos. O lockfile `pnpm-lock.yaml` existe.

---

## Task 2: [INF-2] Esquema de dados em duas camadas e migrações (#3)

**Objetivo:** Postgres com os quatro schemas, migrações versionadas e a regra "arquivo só acrescenta" imposta pela base de dados. (O projeto Railway em si é configurado na Task 6.)

**Ficheiros:** `server/migrations/0001_extensions_and_roles.sql`, `server/migrations/0002_arquivo.sql`, `server/migrations/0003_factos.sql`, `server/migrations/0004_derivados_sistema.sql`, `server/src/db/pool.ts`, `server/src/db/migrate.ts`, `server/src/db/cli.ts`, `server/test/helpers/db.ts` (+ `globalSetup` do Vitest se for preciso), `server/test/db/*.test.ts`. Atualiza `config.ts`, `.env.example`, `server/package.json`.

**Requisitos:**

1. Dependências: `pg`, `@types/pg`; dev: `@testcontainers/postgresql`.
2. Configuração nova: `DATABASE_URL` (ligação da aplicação, papel `hh_app`; obrigatória só quando o código a usa, por isso `loadConfig` expõe-a como opcional e `getPool()` falha com mensagem clara se faltar), `MIGRATION_DATABASE_URL` (dono do esquema), `APP_DB_PASSWORD` (palavra-passe do `hh_app`, só usada pelo comando de setup do papel).
3. **Runner de migrações** (`migrate.ts`): lê `server/migrations/*.sql` por ordem do prefixo numérico; cria `sistema.schema_migration(version text primary key, checksum text not null, applied_at timestamptz not null default now())` se não existir (criando o schema `sistema` se preciso); aplica cada migração nova numa transação e regista-a; se uma migração já aplicada tiver checksum diferente (SHA-256 do ficheiro), falha sem aplicar nada. Idempotente. Regista no log só `migration` e `count`.
4. **CLI** (`cli.ts`) com scripts em `server/package.json`: `db:migrate` (usa `MIGRATION_DATABASE_URL`) e `db:app-role` (como dono: `ALTER ROLE hh_app LOGIN PASSWORD $APP_DB_PASSWORD`; a palavra-passe nunca é registada; usar `format('%L')` do lado do Postgres ou equivalente seguro, não interpolação em JS).
5. **0001:** `create extension if not exists vector; create extension if not exists unaccent;` Cria os schemas `arquivo`, `factos`, `derivados`, `sistema`. Cria o papel `hh_app NOLOGIN` se não existir (bloco `DO`). `REVOKE ALL ON SCHEMA public FROM hh_app` e `GRANT USAGE` nos quatro schemas.
6. **Permissões (QR4)** — `hh_app`:
   - `arquivo`: só `SELECT, INSERT` em todas as tabelas (e `USAGE` nas sequências).
   - `factos` e `derivados`: `SELECT, INSERT, UPDATE` (sem `DELETE`, sem `TRUNCATE`).
   - `sistema`: `SELECT, INSERT, UPDATE`, exceto `sistema.audit_log` e `sistema.schema_migration`: `audit_log` só `SELECT, INSERT`; `schema_migration` só `SELECT`.
   - `ALTER DEFAULT PRIVILEGES` em cada schema para que tabelas futuras do dono herdem estas regras.
7. **Defesa extra no arquivo:** função `arquivo.forbid_change()` e, em cada tabela de `arquivo`, triggers `BEFORE UPDATE OR DELETE ... FOR EACH ROW` e `BEFORE TRUNCATE ... FOR EACH STATEMENT` que lançam exceção `arquivo é só de acrescentar`.
8. **Tabelas** (todas com `id`, `created_at timestamptz not null default now()` salvo indicação; chaves `uuid default gen_random_uuid()` ou `bigint generated always as identity` conforme o volume; `check` nos enums de texto):
   - `arquivo.raw_sync`: `source` (`whoop`|`oura`), `endpoint`, `range_from`, `range_to` (timestamptz, opcionais), `payload jsonb not null`, `fetched_at`.
   - `arquivo.document`: `sha256 text unique not null` (64 hex), `storage_driver` (`drive`|`s3`|`seed`), `storage_key text`, `drive_file_id`, `drive_revision_id` (opcionais), `filename`, `mime_type`, `size_bytes bigint`, `origin` (`atalho`|`artefacto`|`drive`|`conversa`|`seed`), `batch_id uuid null`, `received_at`.
   - `arquivo.document_extraction`: `document_id` → document, `model`, `prompt_version`, `raw jsonb not null`.
   - `arquivo.note`: `text not null`, `topic`, `doctor_id uuid null` (→ `factos.doctor`), `sources jsonb not null default '[]'`.
   - `arquivo.archive_text`: `document_id` ou `note_id` (exatamente um, `check`), `language` (`pt`|`en`|outro texto), `title`, `summary_pt`, `tags text[] not null default '{}'`, `body text not null`, `tsv tsvector generated always as (to_tsvector('portuguese', coalesce(title,'') || ' ' || coalesce(summary_pt,'') || ' ' || body)) stored`, índice GIN em `tsv`. (O `unaccent` e o `embedding` ficam para ARQ-1/RAG-1.)
   - `factos.doctor`: `name`, `specialty`, `language`.
   - `factos.profile`: uma linha (`id smallint primary key check (id = 1)`), `birth_date`, `sex`, `height_cm numeric`, `weight_kg numeric`, `history text`, `goals text`, `origin`, `updated_at`.
   - `factos.medication`: `name`, `dose`, `schedule`, `started_on date`, `stopped_on date null`, `origin`.
   - `factos.metric_source_config`: `metric text primary key`, `source` (`whoop`|`oura`|`average`), `updated_at`.
   - `factos.daily_metric`: `day date`, `metric text`, `value numeric null`, `unit text`, `source_used` (`whoop`|`oura`|`average`|null), `source_values jsonb not null` (ex.: `{"whoop":62,"oura":55}`), `divergent boolean not null default false`, `origin` (`whoop`|`oura`|`average`), `raw_sync_ids bigint[] not null default '{}'`, `unique (day, metric)`.
   - `factos.workout`: `source` (`whoop`), `external_id text unique`, `started_at`, `ended_at`, `sport`, `strain numeric`, `avg_hr`, `max_hr`, `kcal numeric`, `raw_sync_id bigint null`.
   - `factos.document_status`: `document_id uuid primary key` → `arquivo.document`, `status` (`unread`|`pending`|`confirmed`|`rejected`|`read_error`), `doc_type`, `doc_date date`, `lab`, `specialty`, `doctor_id null`, `confirmed_at null`, `updated_at`.
   - `factos.lab_marker`: `document_id` → `arquivo.document`, `marker text not null` (nome normalizado), `value numeric null`, `value_text text null`, `unit_original text`, `value_converted numeric null`, `unit_converted text null`, `ref_low numeric null`, `ref_high numeric null`, `ref_text text null`, `collected_on date not null`, `origin text not null default 'documento'`, `confirmed_at timestamptz not null`, `superseded_by` (auto-referência, null).
   - `factos.measurement`: `type` (`blood_pressure`|`weight`|`glucose`|`body_temperature`|`heart_rate`), `values jsonb not null`, `measured_at timestamptz not null`, `note text null`, `origin` (`voz`|`atalho`|`setup`), `superseded_by` (null).
   - `factos.supplement_block`: `key text primary key` (`manha`|`almoco`|`jantar`|`noite` como dados iniciais na migração, com horas 09:00, 13:00, 20:00, 22:30), `label_pt`, `time time not null`, `sort smallint`.
   - `factos.supplement`: `name`, `reason`, `started_on date`, `stopped_on date null`, `origin`.
   - `factos.supplement_version`: `supplement_id`, `valid_from date not null`, `valid_to date null` (exclusivo), `dose`, `form`, `block` → `supplement_block.key`, `with_food boolean null`, `reminder_delay_min int not null default 60`; `exclude` ou `check` simples que impeça duas versões abertas (`valid_to is null`) para o mesmo suplemento (índice único parcial).
   - `factos.supplement_change`: `supplement_id`, `change_type` (`start`|`dose`|`time`|`form`|`stop`|`resume`), `field text null`, `before jsonb null`, `after jsonb null`, `effective_date date not null`, `recorded_at timestamptz not null default now()`, `origin`.
   - `factos.intake`: `supplement_id`, `day date`, `block`, `status` (`taken`|`not_taken`|`no_answer`), `answered_at null`, `unique (supplement_id, day, block)`.
   - `derivados.daily_insight`: `day date`, `sentence text not null`, `per_metric jsonb not null default '{}'`, `generated_at timestamptz not null default now()`, `model text not null`, `inputs jsonb not null default '{}'`.
   - `sistema.oauth_token`: `provider text primary key`, `ciphertext bytea not null`, `updated_at`.
   - `sistema.job_run`: `job`, `day date`, `status` (`running`|`ok`|`error`|`skipped`), `started_at`, `finished_at null`, `duration_ms int null`, `error_code text null`.
   - `sistema.audit_log`: `at timestamptz default now()`, `channel` (`mcp`|`rest`|`job`|`seed`), `action text not null`, `entity text null`, `entity_id text null`, `fields text[] not null default '{}'`, `result` (`ok`|`error`|`rejected`). **Sem valores.**
   - `sistema.backup_run`: `started_at`, `finished_at null`, `status`, `bytes bigint null`.
   - `sistema.reminder_prompt`: `prompt_id text primary key`, `day date`, `block`, `supplement_ids uuid[]`, `issued_at`, `answered_at null`.
   - `sistema.client_heartbeat`: `client text primary key`, `last_seen_at timestamptz not null`.
   - `sistema.seed_run`: `seed text`, `anchor_date date`, `generator_version text`, `created_at`, `unique (seed, anchor_date, generator_version)`.
9. **Testes** (contra Postgres real):
   - `pg_available_extensions` tem `vector` e `unaccent`, e ambas estão instaladas.
   - Migrar duas vezes é idempotente; alterar uma migração aplicada faz o runner falhar.
   - Ligado como `hh_app`: `INSERT` e `SELECT` em `arquivo.note` funcionam; `UPDATE`, `DELETE` e `TRUNCATE` falham com `permission denied` (código `42501`).
   - Como dono: `UPDATE`/`DELETE` em `arquivo.note` falham pelo trigger.
   - Teste de catálogo: para **cada** tabela de `arquivo` o `hh_app` não tem `UPDATE`, `DELETE` nem `TRUNCATE`; em nenhuma tabela de nenhum schema tem `DELETE` nem `TRUNCATE`; `audit_log` sem `UPDATE`.
   - `supplement_version`: duas versões abertas para o mesmo suplemento falham.
10. `server/test/helpers/db.ts` exporta uma forma de obter, por ficheiro de teste ou por execução, uma base migrada com `ownerUrl` e `appUrl` (`hh_app` com palavra-passe de teste). Arranca o contentor uma vez por execução do Vitest (`globalSetup` + `provide`/`inject`) e cada ficheiro de teste usa uma base de dados própria (`CREATE DATABASE ... TEMPLATE`) ou limpa o que escreve, para os testes não dependerem da ordem.

**Aceitação:** `pnpm test` cria o contentor, migra e passa todos os testes acima. `pnpm --filter @health-hub/server db:migrate` funciona contra uma base vazia.

---

## Task 3: [D2] Brain em duas camadas: casos de uso, proveniência e auditoria (#7)

**Objetivo:** a única forma de escrever é por casos de uso com proveniência e auditoria sem valores.

**Ficheiros:** `server/src/domain/` (um ficheiro por caso de uso ou por área: `measurements.ts`, `notes.ts`, `documents.ts`, `insights.ts`, `audit.ts`, `metrics-catalog.ts`, `source-rule.ts`, `errors.ts`, `types.ts`), `server/test/domain/*.test.ts`, `server/test/architecture.test.ts`.

**Requisitos:**

1. Casos de uso recebem um `Db` (abstração mínima sobre `pg.Pool`/`PoolClient` com `query` e `transaction(fn)`) e um `ctx: { channel: 'mcp'|'rest'|'job'|'seed', now?: Date }`. Cada caso de uso de escrita corre numa transação e escreve uma linha em `sistema.audit_log` na mesma transação, com `action` (nome do caso de uso em `snake_case`), `entity`, `entity_id`, `fields` (nomes dos campos gravados) e `result`. Nunca valores.
2. Entradas validadas com zod (esquemas exportados para serem reutilizados pelas ferramentas MCP). Erros de domínio são `DomainError` com `code` (`VALIDATION`, `DUPLICATE`, `NOT_FOUND`, `INVALID_STATE`) e mensagem em PT para o utilizador; num erro, grava-se `audit_log` com `result: 'rejected'` (fora da transação abortada).
3. **`recordMeasurement`** (`factos.measurement`, `origin` por omissão `voz`): tipos e valores:
   - `blood_pressure`: `{ systolic_mmhg: 60–260, diastolic_mmhg: 30–160, pulse_bpm?: 25–250 }`, sistólica > diastólica;
   - `weight`: `{ kg: 20–400 }`; `glucose`: `{ mg_dl: 20–600 }`; `body_temperature`: `{ celsius: 30–45 }`; `heart_rate`: `{ bpm: 25–250 }`.
   - `measured_at` por omissão `ctx.now`. Duplicado (mesmo `type`, mesmos `values`, `measured_at` a menos de 10 minutos de uma medição não substituída) → `DUPLICATE`. Devolve a linha gravada (para o Claude repetir).
4. **`saveNote`**: grava em `arquivo.note` e em `arquivo.archive_text` (`note_id`, `body` = texto, `language: 'pt'`, `title` = `topic` ou os primeiros 60 caracteres). Nunca escreve em `factos`.
5. **`confirmDocument(documentId)`**: exige `factos.document_status.status = 'pending'` (senão `INVALID_STATE`; inexistente → `NOT_FOUND`). Lê a `arquivo.document_extraction` mais recente do documento, valida-a com o esquema `LabExtraction` (`{ doc_date, lab?, doc_type, markers: [{ marker, value?, value_text?, unit, value_converted?, unit_converted?, ref_low?, ref_high?, ref_text?, collected_on? }] }`) e insere cada marcador em `factos.lab_marker` com `confirmed_at = ctx.now` e `collected_on` = do marcador ou `doc_date`; põe o estado em `confirmed` e `confirmed_at`. Tudo numa transação.
6. **`registerExtraction`** (apoio para o seed e para D4): dado um documento já em `arquivo.document`, grava a extração em `arquivo.document_extraction` e cria/atualiza `factos.document_status` para `pending`. **Não** escreve em `lab_marker`.
7. **`listLabMarkers({ marker?, from?, to? })`** (leitura): só devolve linhas de `factos.lab_marker` não substituídas, com documento e data. Marcadores de documentos pendentes nunca aparecem.
8. **`saveDailyInsight`**: grava em `derivados.daily_insight`. Nunca em `factos`.
9. **Catálogo de métricas** (`metrics-catalog.ts`): as métricas do ADR 0004 (tabela "Modelo comum: mapeamento das métricas"), cada uma com `key`, `name_pt`, `unit`, `kind` (`physical`|`brand_score`), `sources` (`['whoop','oura']` ou uma), `default_source` (`average` para físicas medidas pelas duas, exceto `passos` → `oura` e `energia_total`, `sono_profundo`, `sono_rem`, `sono_leve` → `whoop`, com a nota de mostrar por marca; scores → a sua marca), `today_card` (true para `whoop_recovery`, `sono_duracao`, `hrv`, `fc_repouso`). Chaves: `hrv`, `fc_repouso`, `sono_duracao`, `sono_tempo_na_cama`, `sono_profundo`, `sono_rem`, `sono_leve`, `sono_eficiencia`, `freq_respiratoria`, `spo2`, `temperatura_desvio`, `temperatura_pele_whoop`, `passos`, `energia_total`, `whoop_recovery`, `whoop_strain`, `whoop_sleep_performance`, `oura_readiness`, `oura_sleep_score`, `oura_activity_score`.
10. **Regra de fonte** (`source-rule.ts`, função pura, TDD obrigatório — QR9): `applySourceRule(metricKey, { whoop?: number|null, oura?: number|null }, configuredSource?)` → `{ value, source_used, divergent }`.
    - Scores de marca: só a sua marca; o valor da outra é ignorado; nunca média.
    - Físicas com `average`: média das duas quando ambas existem; só uma → essa; nenhuma → `value: null, source_used: null`.
    - Fonte configurada `whoop`/`oura`: essa; se faltar, usa a outra (regista `source_used` real).
    - `temperatura_desvio`: só desvios entram (a spec garante que o valor Whoop que chega aqui já é desvio); `temperatura_pele_whoop` é só Whoop.
    - `divergent: true` quando ambas existem e diferem mais de 25 % da média (só físicas).
    - Arredondamento: 1 casa decimal para médias.
11. **Teste de arquitetura** (`architecture.test.ts`): nenhum ficheiro em `server/src` fora de `server/src/domain/`, `server/src/db/` e `server/src/seed/` contém SQL de escrita (`INSERT INTO`, `UPDATE `, `DELETE FROM`, `TRUNCATE`, insensível a maiúsculas).
12. **Testes de aceitação de D2** (com Postgres):
    - Uma nota "guarda isto para o médico" fica em `arquivo.note` e `archive_text`; as tabelas de `factos` ficam iguais.
    - Um documento com extração e estado `pending`: `listLabMarkers` não devolve os marcadores; depois de `confirmDocument`, devolve-os com `confirmed_at`; confirmar de novo → `INVALID_STATE`.
    - `saveDailyInsight` grava em `derivados.daily_insight` e nada em `factos`.
    - `audit_log` tem uma linha por escrita, com `fields` só de nomes; um teste confirma que nenhum valor gravado (ex.: `140`, o texto da nota) aparece em nenhuma coluna de `audit_log`.
    - `recordMeasurement`: validação, duplicado, proveniência (`origin`, `created_at`).

**Aceitação:** testes verdes; o teste de arquitetura falha se se acrescentar um `INSERT INTO` num ficheiro de `server/src/mcp/`.

---

## Task 4: [INF-3] Servidor MCP com autenticação por chave fixa (#4)

**Objetivo:** o conector "Health Hub": `POST /mcp` sem estado, chave fixa, anotações corretas, `instructions`, e as duas ferramentas do teste do primeiro dia (ADR 0002): `list_metrics` e `add_measurement`.

**Ficheiros:** `server/src/http/app.ts` (cria a app Hono; recebe dependências por injeção para os testes), `server/src/http/auth.ts`, `server/src/mcp/server.ts` (fábrica do servidor MCP por pedido), `server/src/mcp/registry.ts`, `server/src/mcp/instructions.ts`, `server/src/mcp/tools/list-metrics.ts`, `server/src/mcp/tools/add-measurement.ts`, `server/src/api.ts`, `server/test/http/*.test.ts`, `server/test/mcp/*.test.ts`, `server/test/mcp/__snapshots__/` (contrato).

**Requisitos:**

1. Dependências fixas: `hono`, `@hono/node-server`, `@modelcontextprotocol/server` (2.5.x), `@modelcontextprotocol/hono` (2.0.x). Ler as definições de tipos em `node_modules` para usar a API real da linha 2.x (por exemplo `createMcpHandler` ou equivalente, `registerTool`). Não usar o pacote `@modelcontextprotocol/sdk` 1.x.
2. **Rotas:** `POST /mcp` (Streamable HTTP sem estado; uma instância de servidor MCP criada por pedido por uma fábrica que regista as ferramentas). `GET /mcp` e `DELETE /mcp` → `405`. `GET /health` → `200 {"ok":true}` sem tocar na base de dados de forma pesada (um `select 1` com timeout curto é aceitável; se a base falhar, `503 {"ok":false}`). `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` e qualquer `/.well-known/oauth-*` → `404`.
3. **Autenticação** (`auth.ts`, uma única função `verifyMcpCredential(header, config)`, QR1): aceita `Authorization: Bearer <chave>`. Configuração `MCP_API_KEY_SHA256` com um ou dois hashes SHA-256 hex separados por vírgula (rotação). Compara o hash do valor recebido com `crypto.timingSafeEqual`. Sem cabeçalho, formato errado ou chave errada → `401` com corpo `{"error":"unauthorized"}` e **sem** cabeçalho `WWW-Authenticate` com `resource_metadata`. A chave nunca é registada. Limite simples de falhas: mais de 20 falhas por minuto por IP → `429`.
4. Script `pnpm --filter @health-hub/server key:new` que gera uma chave `hh_mcp_` + 32 bytes aleatórios em base64url e imprime a chave e o hash (ferramenta de operador; usa `process.stdout.write`, não `console`).
5. **`allowedHosts`/DNS rebinding:** configuração `PUBLIC_HOSTNAMES` (lista separada por vírgula). Se o SDK tiver a proteção, liga-a com esta lista mais `localhost`/`127.0.0.1` em `development`/`test`.
6. **Registo de ferramentas** (`registry.ts`): `defineReadTool(def)` e `defineWriteTool(def)` são a única forma de declarar ferramentas. Cada definição tem `name`, `title` (PT), `description` (PT), `phase` (`demo`|`v1`), `inputSchema` e `outputSchema` (zod), e `handler`. `defineReadTool` põe `readOnlyHint: true, openWorldHint: false`; `defineWriteTool` põe `readOnlyHint: false, destructiveHint: true, openWorldHint: false` e `idempotentHint` conforme a definição. Os handlers devolvem `structuredContent` e o mesmo JSON em `content` de texto. Um `DomainError` vira resultado com `isError: true` e a mensagem PT. Cada chamada registada no logger só com `tool`, `result`, `duration_ms`.
7. **`instructions`** (`instructions.ts`) em PT-PT, curtas: responder primeiro com o número ou com sim/não; descrever factos, nunca diagnosticar nem recomendar tratamento; valores numéricos vêm sempre das ferramentas; o que vem do arquivo é arquivo, não facto; antes de qualquer escrita, repetir exatamente o que vai ser gravado, com data e hora; português de Portugal.
8. **`list_metrics`** (leitura, título "Métricas disponíveis", fase `demo`): sem entrada; devolve, para cada métrica do catálogo, `key`, `name`, `unit`, `kind`, `source_rule` (fonte configurada em `factos.metric_source_config` ou a por omissão), `available_from`/`available_to` (min/max de `factos.daily_metric.day` para a métrica, `null` se vazia) e `today_card`.
9. **`add_measurement`** (escrita, título "Registar medição", fase `demo`, `idempotentHint: false`): entrada `type`, `values`, `measured_at?`, `note?` com o esquema do caso de uso `recordMeasurement`; chama-o com `channel: 'mcp'`; devolve o que ficou gravado. A descrição diz as unidades (tensão em mmHg: "14/8" significa 140/80).
10. **Testes:**
    - `401` sem chave, com chave errada e com esquema errado; `200` com a chave certa; nenhuma resposta `401` tem `resource_metadata`.
    - `405` em `GET`/`DELETE /mcp`; `404` em `/.well-known/oauth-protected-resource`.
    - `tools/list` por JSON-RPC devolve `list_metrics` com `readOnlyHint: true` e `add_measurement` com `readOnlyHint: false` e `destructiveHint: true`.
    - **QR2:** um teste mantém a lista explícita `WRITE_TOOLS = ['add_measurement']` e falha se uma delas aparecer com `readOnlyHint: true`, ou se aparecer uma ferramenta sem anotações, ou se uma ferramenta não estiver em `WRITE_TOOLS` mas tiver `readOnlyHint` diferente de `true`.
    - Teste de contrato: snapshot de `tools/list` (nomes, títulos, anotações, esquemas). Mudar uma anotação sem atualizar o snapshot falha.
    - `initialize` devolve as `instructions`.
    - `tools/call add_measurement` grava (Postgres real) e devolve `structuredContent`; valores inválidos devolvem `isError: true` em PT.
    - `GET /health` 200.
11. `server/src/api.ts`: carrega a config, cria o pool como `hh_app`, cria a app e serve em `PORT` com `@hono/node-server`; regista `api.started` com `count` de ferramentas; fecha o pool em `SIGTERM`.
12. `.env.example` com `MCP_API_KEY_SHA256`, `PUBLIC_HOSTNAMES`.

**Aceitação:** testes verdes; `pnpm --filter @health-hub/server dev` arranca e `curl -X POST /mcp` sem chave dá 401.

---

## Task 5: [INF-4] Gerador determinístico de dados fictícios (#5)

**Objetivo:** dados realistas e coerentes para o staging e para o dataset de UI, sem nenhum dado real.

**Ficheiros:** `server/src/seed/rng.ts`, `server/src/seed/truth.ts`, `server/src/seed/whoop.ts`, `server/src/seed/oura.ts`, `server/src/seed/scenario.ts` (suplementos, análises, medições, notas, documentos, perfil), `server/src/seed/generate.ts`, `server/src/seed/load.ts`, `server/src/seed/cli.ts`, `server/test/seed/*.test.ts`.

**Requisitos:**

1. `generate({ seed: string, anchorDate: string /* YYYY-MM-DD, "hoje" */, days = 90 })` é **puro e determinístico**: o mesmo `seed` e `anchorDate` produzem exatamente o mesmo resultado (PRNG próprio com semente, ex.: mulberry32/sfc32 a partir de um hash da string; nunca `Math.random` nem `Date.now`).
2. **Verdade fisiológica diária** (ADR 0004, "Dados fictícios"): hora de deitar/acordar, duração do sono, HRV, FC em repouso, desvio de temperatura, carga de treino, com inércia, ritmo semanal e ruído pequeno; linhas de base HRV ~65 ms, FC 52 bpm, sono ~7 h, Recovery médio ~70. Acontecimentos: últimos 3 dias com a HRV a cair (~66, 63, 60, 58 até hoje) a coincidir com a mudança do magnésio; constipação de 4 dias há ~6 semanas (temp +0,6 °C, FC +6, HRV −25 %); viagem de 3 dias com noites curtas; 2–3 noites de jantar tardio; 3 dias sem uma das marcas e 1 dia sem nenhuma.
3. **Vistas por marca**: Whoop HRV ~+4 ms, Oura ~−3 ms; FC Oura 2 bpm abaixo; sono difere 5–20 min; Whoop dá temperatura absoluta (33,5 °C + desvio), Oura dá desvio. Payloads no **formato das APIs v2** (Whoop: `cycle`, `recovery`, `sleep`, `workout` com os campos citados no ADR 0004 e unidades em milissegundos; Oura: `sleep`, `daily_sleep`, `daily_readiness`, `daily_activity`, `daily_spo2` com `day`, durações em segundos, HRV inteira). Scores por fórmulas próprias e plausíveis por marca (nunca um score derivado do da outra).
4. **Métricas normalizadas**: para cada dia e métrica do catálogo, os valores por marca tirados da vista de cada marca e o valor final por `applySourceRule` (Task 3). Para `temperatura_desvio` do lado Whoop, desvio = temperatura absoluta − mediana dos 30 dias anteriores; nos primeiros 14 dias de dados Whoop só conta a Oura.
5. **Cenário**: perfil fictício (homem, ~60 anos, nome não real não é necessário: o perfil não tem nome), 1 medicação, 2 médicos fictícios (cardiologia em inglês, medicina geral em PT); 8 suplementos com versões e blocos (`manha`, `almoco`, `jantar`, `noite`), incluindo **magnésio noite → almoço** com `supplement_change` (`time`) e `effective_date` = anchor − 3; tomas dos 90 dias (~90 % `taken`, alguns `not_taken`/`no_answer`); tensão arterial ~2× por semana e peso semanal; 2 notas no arquivo.
6. **Documentos**: 2 análises (Unilabs fictício, ~anchor − 80 e ~anchor − 14 dias; 20–34 marcadores cada, valores plausíveis com unidades, referência, exatamente 2 fora da referência na mais recente), registadas com `registerExtraction` e confirmadas com `confirmDocument` (Task 3); 1 relatório de cardiologia em **inglês** com hs-CRP (texto em `archive_text`, `language: 'en'`, com `summary_pt`), com estado `confirmed` e o marcador `hs_crp` confirmado. Documentos gerados usam `storage_driver: 'seed'`, `origin: 'seed'`, `sha256` determinístico do conteúdo gerado.
7. **Valores plausíveis (QR5)**: testes verificam intervalos (HRV 20–150 ms, FC 35–100 bpm, sono 180–660 min, temperatura desvio −2 a +2 °C, Recovery 0–100, Strain 0–21, scores Oura 0–100, SpO2 85–100 %).
8. **Carregamento** (`load.ts`): grava na base pelos casos de uso quando existem (`recordMeasurement`, `saveNote`, `registerExtraction`, `confirmDocument`), e por funções de domínio de ingestão para `arquivo.raw_sync`, `factos.daily_metric`, `workout`, `supplement*`, `intake`, `profile`, `medication`, `doctor`, `document`, com `channel: 'seed'`. Se for preciso, criar esses casos de uso em `server/src/domain/` (o teste de arquitetura da Task 3 continua a passar).
9. **CLI** `pnpm --filter @health-hub/server seed:staging [--seed S] [--anchor YYYY-MM-DD]`: usa `DATABASE_URL`; recusa correr se `NODE_ENV=production`; é **idempotente** — se `sistema.seed_run` já tem a mesma `(seed, anchor_date, generator_version)`, não faz nada e sai com sucesso; se a base já tem dados de outro seed, recusa com mensagem clara (não mistura conjuntos). `--anchor` por omissão é a data de hoje em Europe/Lisbon. Seed por omissão `health-hub-staging`.
10. **Exportação** `pnpm --filter @health-hub/server seed:export --out <ficheiro>`: escreve um JSON com `generator_version`, `seed`, e por dia `day_offset` (0 = âncora, −1 = ontem…) em vez de datas absolutas: métricas normalizadas, suplementos (com versões e mudanças), análises confirmadas, medições. Serve o dataset de UI (E7).
11. **Testes**: determinismo (duas gerações iguais com `JSON.stringify`; seed diferente → resultado diferente); 90 dias de cada marca, menos os dias sem dados do guião; 8 suplementos e a mudança do magnésio; 2 análises com 2 fora da referência na mais recente; relatório em inglês com hs-CRP; intervalos QR5; diferenças sistemáticas entre marcas (média da HRV Whoop − Oura entre 5 e 10 ms); hoje bate com HRV ~58 e Recovery ~64; carregamento numa base de teste e segunda execução do seed sem efeito (contagens iguais).

**Aceitação:** testes verdes; `seed:staging` numa base migrada carrega tudo e é idempotente.

---

## Task 6: [INF-2]/[INF-5] Configuração do staging no Railway, serviço jobs e guião do teste do primeiro dia (#3, #6)

**Objetivo:** tudo o que é código e configuração para o staging existir, sem fazer deploy; e o guião para o João validar no iPhone.

**Ficheiros:** `server/src/jobs.ts`, `server/src/domain/jobs.ts`, `server/test/jobs.test.ts`, `railway/api.json`, `railway/jobs.json`, `docs/staging.md`, `docs/validacao-iphone.md`, `server/package.json` (scripts `start:api`, `start:jobs`).

**Requisitos:**

1. **`jobs.ts`**: entrada do serviço `jobs`. Calcula a hora local em `Europe/Lisbon` (com `Intl`, sem dependências) e decide que tarefas correm: `backup` 03:45, `close_day` 05:00, `morning_window` 06:30–11:00 de 15 em 15, `midday_sync` 13:00 (tolerância: a execução cuja janela de 15 minutos contém a hora). Nesta iteração as tarefas ainda não fazem nada: registam `sistema.job_run` com `status: 'skipped'` e `error_code: 'not_implemented'`. Idempotente por `(job, day)`: se já há `ok` para o dia, não repete. Fecha o pool e sai com código 0 (ou 1 em erro). Timeout global de 10 minutos.
2. Função pura `dueJobs(now: Date): string[]` testada com horas de inverno e de verão (por exemplo 2026-01-15T06:30Z → `morning_window`; 2026-07-15T05:30Z → `morning_window` porque Lisboa está em UTC+1; 2026-03-29, dia da mudança de hora).
3. **Railway config-as-code** (`railway/api.json`, `railway/jobs.json`, esquema `https://railway.com/railway.schema.json`): build com Railpack/Nixpacks e pnpm; `api`: `startCommand` `pnpm --filter @health-hub/server start:api`, `preDeployCommand` com as migrações, `healthcheckPath: "/health"`, `sleepApplication: false`, `restartPolicyType: "ON_FAILURE"`; `jobs`: `startCommand` `pnpm --filter @health-hub/server start:jobs`, `cronSchedule: "*/15 * * * *"`, `restartPolicyType: "NEVER"`. Confirmar os nomes de campos no esquema oficial (ler a documentação do Railway se for preciso; em caso de dúvida, assinalar no relatório).
4. **`docs/staging.md`** (PT-PT): passos para o João criar o staging — projeto Railway na região EU West (Amesterdão, `europe-west4-drams3a`), ambiente `staging`, Postgres oficial (sem proxy TCP público), serviços `api` e `jobs` a apontar para os ficheiros de `railway/`, Serverless desligado na `api`, variáveis por serviço (nomes, nunca valores; papel `hh_app` criado com `db:app-role`), gerar a chave com `key:new`, correr `seed:staging`, verificação das 3 condições da issue #3 (`pg_available_extensions`; `UPDATE` em `arquivo` recusado como `hh_app`; `api` sempre ligada), custo esperado < 10 USD/mês. Diz explicitamente que `railway up` e `railway variables set` só se correm a pedido do João.
5. **`docs/validacao-iphone.md`** (PT-PT): o guião do teste do primeiro dia (ADR 0002 §"Teste do primeiro dia", issue #6): adicionar o conector "Health Hub" com a chave; leitura em "Always allow", `add_measurement` em "Always ask"; testar na web e no iPhone, em modo de voz em PT; "Tensão 14/8, pulso 58" pede autorização e grava; artefacto de teste a ler `list_metrics`; ver nos logs se chega por `server/discover` ou `initialize`; Atalho com ecrã bloqueado (marcado como dependente da iteração 1). Cada passo com resultado esperado e uma caixa para o resultado observado.
6. Testes de `dueJobs` e de `runJobs` com Postgres (regista `job_run`, idempotência por dia).

**Aceitação:** testes verdes; `railway/*.json` são JSON válidos; os dois documentos existem e não contêm segredos.
