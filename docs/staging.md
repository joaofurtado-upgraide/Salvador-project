# Staging no Railway

Guia para o João criar o staging. O repositório traz o código e a configuração (`railway/api.json`, `railway/jobs.json`); o deploy e as variáveis fazem-se à mão, a pedido do João.

> **`railway up` e `railway variables set` só se correm a pedido explícito do João.** Os agentes nunca os correm. Tudo o que está aqui é feito pelo João na interface do Railway (ou com a CLI, por ele).

Regras do staging: **só dados gerados** (nunca dados reais), região UE, sem proxy TCP público na base de dados. Custo esperado: **menos de 10 USD/mês** (QR12): dois serviços pequenos e um Postgres. Confirmar no separador "Usage" ao fim de uma semana.

## 1. Criar o projeto

1. Criar um projeto Railway na região **EU West (Amesterdão, `europe-west4-drams3a`)**. Nome sugerido: `health-hub`.
2. Criar o ambiente `staging` (o `production` fica por criar até ao setup com o utilizador final).
3. Adicionar o **Postgres oficial** do Railway (não o template "Deploy pgvector"; ver ADR 0003). **Não ativar o proxy TCP público**: os serviços ligam-se pela rede privada.

## 2. Serviços

Criar dois serviços a partir deste repositório (ramo a decidir pelo João), ambos no ambiente `staging`:

| Serviço | Ficheiro de configuração | O que faz |
|---|---|---|
| `api` | `/railway/api.json` | HTTP: `POST /mcp`, `/health`. Corre as migrações antes de cada deploy. |
| `jobs` | `/railway/jobs.json` | Cron `*/15 * * * *` (UTC). Decide pela hora de Lisboa o que corre. |

Em cada serviço: Settings, "Config as code", indicar o caminho do ficheiro (o Railway não o procura sozinho fora da raiz).

Na `api`, confirmar que o **Serverless ("App Sleeping") está desligado** (`sleepApplication: false` já vem no ficheiro).

### Como arrancam

- Build (Railpack, pnpm): `pnpm --filter @health-hub/server build` compila para `server/dist` (o Railpack já instala as dependências).
- `start:api` e `start:jobs` correm `node dist/...` (JavaScript compilado, sem `tsx` em produção).
- `preDeployCommand` da `api`: `db:migrate:built`, o equivalente a `db:migrate` mas sobre o `dist` (o `tsx` é só de desenvolvimento e pode não estar na imagem final). Usa `MIGRATION_DATABASE_URL`.
- Localmente os scripts leem `.env` da raiz (`--env-file-if-exists=../.env`); no Railway esse ficheiro não existe e as variáveis vêm do serviço.

## 3. Variáveis (nomes; nunca valores neste repositório)

Definidas por serviço, na interface do Railway. Usar referências (`${{Postgres.…}}`) para os URLs da base de dados.

| Variável | `api` | `jobs` | Notas |
|---|---|---|---|
| `NODE_ENV` | `staging` | `staging` | **Tem de ser definida explicitamente nos dois serviços.** O valor por omissão é `development`, que desliga a verificação de `Host` e aceita `localhost`. |
| `LOG_LEVEL` | opcional | opcional | `info` por omissão. |
| `DATABASE_URL` | sim | sim | Ligação como **`hh_app`** (sem permissões de dono), pela rede privada. |
| `MIGRATION_DATABASE_URL` | sim | não | Ligação do dono do esquema. Só a `api` (migrações no `preDeployCommand`). |
| `APP_DB_PASSWORD` | só ao correr `db:app-role` | não | Palavra-passe do papel `hh_app`. Pode ficar só no serviço de onde se corre o comando, ou ser retirada depois. |
| `MCP_API_KEY_SHA256` | sim | não | Hash da chave do conector (passo 5). Um segundo hash, separado por vírgula, serve para a rotação. |
| `SHORTCUTS_TOKEN_SHA256` | sim | não | Hash do token dos Atalhos do iPhone (passo 5). Um segundo hash, separado por vírgula, serve para a rotação. Sem ele a `api` recusa arrancar em `staging`. |
| `PUBLIC_HOSTNAMES` | sim | não | **O domínio Railway da `api`** (só o nome, sem `https://`), p. ex. o que aparece em Settings, Networking. Sem isto o servidor recusa arrancar em `staging`. |
| `ORIGINAL_STORE` | sim | **sim** | `s3` no staging enquanto não houver Drive; `drive` em produção. Sem isto (ou com `memory`) a `api` e o `jobs` recusam arrancar em `staging`. O `jobs` precisa do armazenamento para ler os documentos. |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | com `s3` | **com `s3`** | Referências às variáveis do bucket do Railway (ver abaixo), nos dois serviços. |
| `GOOGLE_SERVICE_ACCOUNT_JSON`, `DRIVE_SHARED_DRIVE_ID` | com `drive` | **com `drive`** | JSON da conta de serviço (em claro ou em base64) e id do Drive partilhado (ver abaixo), nos dois serviços. |
| `DRIVE_IMPERSONATE` | opcional | opcional | Utilizador a representar, só com delegação ao nível do domínio (produção). |
| `ANTHROPIC_API_KEY` | sim | sim | Chave da API da Anthropic. No `jobs` serve a leitura de documentos e a frase do dia; na `api` serve a leitura imediata depois de um upload. Sem ela a leitura fica por configurar (`skipped` / `not_configured`) e não há frase do dia. |
| `LLM_MODEL_READ` | opcional | opcional | Modelo que lê os documentos (por omissão `claude-opus-5-5`). |
| `LLM_MODEL_INSIGHT` | não | opcional | Modelo da frase do dia (por omissão `claude-opus-5-5`). Só o `jobs` a gera. |
| `LLM_PRICE_INPUT_USD_PER_MTOK`, `LLM_PRICE_OUTPUT_USD_PER_MTOK` | não | opcional | Preço por milhão de tokens (USD), só para um modelo que não esteja na tabela de preços do código. |
| `RAG_ENABLED` | sim | sim | `true` liga o RAG: o `jobs` corre `index_archive` (indexa o arquivo) e a `api` usa os embeddings na pesquisa. Por omissão `false` (só pesquisa de texto). Só se liga depois da avaliação (ADR 0005). |
| `EMBEDDINGS_DRIVER` | com RAG | com RAG | `local` (omissão: modelo aberto no próprio processo, nenhum texto sai do servidor), `voyage` (API da Voyage, só se o Salvador aceitar um segundo fornecedor) ou `fake` (só testes). Um valor desconhecido, ou `voyage` sem chave, impede o arranque. |
| `EMBEDDINGS_MODEL` | opcional | opcional | Modelo do driver (`local`: `Xenova/multilingual-e5-small`; `voyage`: `voyage-4`). Mudar de modelo reindexa tudo. |
| `EMBEDDINGS_CACHE_DIR` | com RAG local | com RAG local | Pasta dos pesos do modelo `local` (cerca de 120 MB). **Tem de estar num volume persistente do Railway, montado nessa pasta na `api` e no `jobs`**: o modelo (revisão fixada `761b726dd34f` do `Xenova/multilingual-e5-small`) descarrega-se do Hugging Face em tempo de execução, na primeira utilização, e sem volume repete-se a cada deploy e a cada execução do `jobs` (o `jobs` arranca de novo de 15 em 15 minutos). Com RAG ligado a `api` carrega o modelo em segundo plano no arranque (não bloqueia o arranque nem o `/health`). Com o driver `local` e RAG ligado, o `jobs` precisa de pelo menos 1 GB de memória (o modelo corre no próprio processo). |
| `EMBEDDINGS_QUERY_TIMEOUT_MS` | opcional | não usa | Tempo máximo (omissão 2000 ms) do embedding da pergunta em `search_archive`; ao fim disto a pesquisa responde só por texto (`retrieval: "text"`). |
| `EMBEDDINGS_MAX_DISTANCE` | opcional | não usa | Distância de cosseno máxima de um documento que só o ramo vetorial trouxe. Sem valor, usa a calibrada para o modelo (0,23 no `local`, ADR 0005) ou nenhuma. |
| `VOYAGE_API_KEY` | com `voyage` | com `voyage` | Chave da API da Voyage AI. |
| `PORT` | o Railway define | n/a | Não definir à mão. |

### Originais: bucket do Railway (driver `s3`)

1. No projeto, **New, Bucket** (região UE). O Railway cria as variáveis do bucket (endpoint, nome, região, chave de acesso e chave secreta).
2. Na `api` e no `jobs`, definir `ORIGINAL_STORE=s3` e `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` como **referências** às variáveis do bucket (`${{Bucket.…}}`), nunca copiando valores.
3. Os ficheiros ficam em `originais/AAAA/<sha256>`. O acesso é por endereço de caminho (`forcePathStyle`); os links são URLs pré-assinados de 15 minutos.

### Originais: Drive partilhado de teste (driver `drive`)

1. No Google Cloud, criar um projeto, ativar a **Google Drive API** e criar uma **conta de serviço**; gerar uma chave JSON (vai só para a variável `GOOGLE_SERVICE_ACCOUNT_JSON`, em claro ou em base64; nunca para o repositório).
2. No Drive (Workspace), criar um **Drive partilhado** de teste e adicionar o e-mail da conta de serviço como **Gestor de conteúdo**. O id do Drive partilhado (o último segmento do URL) vai para `DRIVE_SHARED_DRIVE_ID`.
3. Definir `ORIGINAL_STORE=drive`. O servidor cria `Originais/AAAA/` sozinho. Os ficheiros têm como nome o SHA-256 (o nome original não vai para o Drive).
4. Em produção, com delegação ao nível do domínio (DWD) autorizada no Admin Console para o âmbito `https://www.googleapis.com/auth/drive`, definir também `DRIVE_IMPERSONATE`.

## 4. Papel `hh_app` e migrações

1. A `api` corre as migrações no primeiro deploy, mas o papel `hh_app` precisa de palavra-passe antes de a aplicação ligar. Ordem: definir `MIGRATION_DATABASE_URL` e `APP_DB_PASSWORD`; fazer um deploy da `api` (as migrações correm; a aplicação pode falhar o arranque por falta de `DATABASE_URL` válido); depois definir a palavra-passe do papel:
   `pnpm --filter @health-hub/server db:app-role:built`, **dentro do contentor da `api`** (ver a nota abaixo).
2. Compor `DATABASE_URL` com o utilizador `hh_app` e essa palavra-passe, e fazer novo deploy.

> **Onde correr os comandos de operador.** `railway run` executa **localmente** com as variáveis do serviço, por isso não chega a `*.railway.internal` (a base de dados não tem proxy TCP público, de propósito). Os comandos têm de correr **dentro do contentor** da `api`, p. ex. com `railway ssh` (a pedido do João) e, lá dentro, os scripts `:built` (`node dist/...`), porque o `tsx` pode não estar na imagem. Scripts disponíveis: `db:migrate:built`, `db:app-role:built`, `seed:staging:built` e `seed:export:built`. O mesmo vale para quem preferir o terminal do serviço na interface do Railway.

## 5. Chave do conector

1. `pnpm --filter @health-hub/server key:new` imprime a chave e o hash. A chave vai para o cofre do João e para o conector; **não fica em lado nenhum do repositório nem dos logs**.
2. O hash vai para `MCP_API_KEY_SHA256` na `api`.
3. O token dos Atalhos é outro: `pnpm --filter @health-hub/server key:new --kind shortcuts` imprime o token (`hh_sc_…`) e o hash. O hash vai para `SHORTCUTS_TOKEN_SHA256` na `api`; o token vai para o cofre e para o Atalho (ver `shortcuts/README.md`). A chave do conector não vale em `/v1` e o token dos Atalhos não vale em `/mcp`.

## 6. Dados gerados

Com `NODE_ENV=staging` e `DATABASE_URL` do `hh_app`:

`pnpm --filter @health-hub/server seed:staging:built` (dentro do contentor da `api`, ver a nota do passo 4)

O comando recusa correr em `production`, é idempotente (repetir não faz nada), recusa misturar com outro conjunto e recusa uma base com dados que não vêm do gerador. Se a carga for interrompida a meio, a mensagem seguinte diz "carga anterior incompleta": **recriar a base de staging** (o arquivo só acrescenta, não se limpa). Duas cargas em simultâneo são recusadas por um trancador na base.

## 7. Verificação (issue #3)

As consultas SQL abaixo (e as do guia do iPhone, passo 7) correm no separador **Data / Query** do Postgres, na interface do Railway (não há proxy TCP público para ligar um cliente de fora). As verificações de permissões do ponto 2 exigem ligar como `hh_app`; se a interface só ligar como dono, correr esse ponto de dentro do contentor da `api` com um pequeno `node` que use o `DATABASE_URL`.

1. **Extensões.** Como dono, `SELECT name, default_version FROM pg_available_extensions WHERE name IN ('vector', 'unaccent');` devolve as duas linhas.
2. **`arquivo` só acrescenta.** Ligado como `hh_app`: `UPDATE arquivo.note SET text = text;` e `DELETE FROM arquivo.note;` falham com "permission denied".
3. **`api` sempre ligada.** Sem tráfego durante 30 minutos, `GET https://<PUBLIC_HOSTNAMES>/health` responde de imediato (não há arranque a frio) e o serviço não aparece como "Sleeping".
4. **`jobs`.** Há linhas em `sistema.job_run` (ver `SELECT job, day, status, error_code FROM sistema.job_run ORDER BY created_at DESC LIMIT 10;`), nas horas certas de Lisboa. `close_day` (05:00), `daily_insight` (06:30 a 11:00) e `read_documents` (todas as janelas, só deixa linha quando há documentos) e `index_archive` (todas as janelas, depois do `read_documents`; só com `RAG_ENABLED=true`, só deixa linha quando indexou algo, ou `error` / `index_text_failed` se algum texto falhou; sem embedder utilizável, ou com o embedder a falhar na sonda do início da execução (modelo que não descarrega, chave errada, rede), fica `skipped` / `not_configured`, uma linha por dia, e não se grava nenhuma falha por texto: volta a tentar na janela seguinte; o código do erro fica só no log, `job.finished`) correm a sério; `backup` (03:45) e `midday_sync` (13:00) ainda só se registam como `skipped` / `not_implemented`. Sem `ANTHROPIC_API_KEY`, `daily_insight` e `read_documents` ficam `skipped` / `not_configured` (uma linha por dia). Com a chave mas sem armazenamento, `read_documents` regista `error` / `store_not_configured`; em `staging` e `production` o `jobs` nem arranca sem a configuração do armazenamento.
   - **Textos que falham a indexação.** Um texto só conta como falhado quando o embedder funciona e esse texto falha (as falhas ficam em `derivados.archive_chunk_failure`, só com o código). Ao fim de 3 tentativas deixa de ser tentado, mas a falha expira ao fim de 7 dias e o texto volta a ser tentado. Para voltar a tentar já, como dono da base (o `hh_app` não tem DELETE nesta tabela): `DELETE FROM derivados.archive_chunk_failure;` (todos) ou `DELETE FROM derivados.archive_chunk_failure WHERE error_code = '<código>';`. Para ver o que há: `SELECT error_code, attempts, last_at FROM derivados.archive_chunk_failure ORDER BY last_at DESC;`.
5. Seguir `docs/validacao-iphone.md`.

## Incertezas a confirmar no primeiro deploy

- Os nomes dos campos de `railway/*.json` foram conferidos com o esquema oficial (`https://railway.com/railway.schema.json`, lido a 14/12/2026). O `builder: "RAILPACK"` está marcado como **experimental** nesse esquema; se falhar, trocar por `NIXPACKS`.
- O Railpack pode ou não incluir devDependencies na imagem final; por isso a produção usa só `node dist/...`.
- Um serviço com `cronSchedule` corre o `startCommand` e tem de terminar: o `jobs` fecha o pool e sai (código 0, ou 1 em erro; timeout global de 14 minutos; só se reclamam documentos novos se restarem pelo menos 9 minutos, porque uma leitura pode demorar até 8).
- O Railway só aplica o ficheiro de configuração ao serviço se o caminho estiver indicado nas definições.

## Testes locais: Postgres dentro do WSL2

A suite de testes arranca um Postgres com Testcontainers. No Windows, o redirecionador de portas do Docker Desktop corta por vezes ligações em rajadas (`ECONNRESET`); os testes já repetem as ligações (`RetryingPool`, só em testes). Para o evitar de vez, apontar `TEST_DATABASE_URL` para um Postgres (com pgvector) a correr dentro do WSL2, ligado pelo IP do WSL, p. ex. `TEST_DATABASE_URL=postgres://postgres:palavra-passe-ficticia@<ip-do-wsl>:5432/postgres pnpm test`. Não usar o mesmo cluster do `DATABASE_URL` de desenvolvimento (os testes redefinem a palavra-passe do papel `hh_app`).
