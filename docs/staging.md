# Staging no Railway

Guia para o João criar o staging. O repositório traz o código e a imagem (`railway/app.Dockerfile`, comum à `api` e ao `jobs`); o deploy, as definições dos serviços e as variáveis fazem-se à mão, a pedido do João. Os `railway/api.json` e `railway/jobs.json` ainda existem só até a migração do staging ser verificada (ver "Migração do staging para a imagem única").

> **`railway up` e `railway variables set` só se correm a pedido explícito do João.** Os agentes nunca os correm. Tudo o que está aqui é feito pelo João na interface do Railway (ou com a CLI, por ele).

Regras do staging: **só dados gerados** (nunca dados reais), região UE, sem proxy TCP público na base de dados. Custo esperado: **menos de 10 USD/mês** (QR12): dois serviços pequenos e um Postgres. Confirmar no separador "Usage" ao fim de uma semana.

## Estado atual (21/12/2026)

O staging existe e está no ar, com dados gerados e o RAG ligado (decisão do João, ADR 0005). Foi criado pela CLI a pedido explícito do João.

- Projeto Railway `salvador-health-app`, ambiente `staging` (EU West, Amesterdão). O ambiente `production` fica vazio até ao setup com o utilizador final; o serviço vazio que já lá estava não foi mexido.
- Serviços:
  - `Postgres` 18, a imagem oficial, que já traz pgvector;
  - `api`, com o domínio `api-staging-1055df4c.up.railway.app`;
  - `jobs`, com o cron de 15 em 15 minutos.
- Bucket `originais` (ams), ligado à `api` e ao `jobs` por referências.
- A `api` e o `jobs` têm cada um o seu volume em `/data`, e `EMBEDDINGS_CACHE_DIR=/data/models`.
- **Migrado para a imagem única a 21/12/2026** (a pedido do João): builder Dockerfile (`railway/app.Dockerfile`), cron do `jobs`, healthcheck e reinício gravados nos serviços com `railway environment edit` (CLI 5.91.2, JSON pelo stdin; ver "O que o primeiro deploy ensinou", ponto 4). `RAILPACK_BUILD_CMD` e `RAILPACK_START_CMD` apagadas; `DOSSIER_LINK_KEY` definida na `api`. A `api` aplicou as migrações 0017 a 0022 no arranque e serve as 31 ferramentas.
- Código no ar: ramo `fix/revisao-codigo` em `77a4b44` (enviado com `railway up`). Ainda sem `ANTHROPIC_API_KEY`: o João define-a na `api` e no `jobs`.
- A chave do conector e o token dos Atalhos foram entregues ao João fora do repositório. Só os hashes estão no Railway.

### O que o primeiro deploy ensinou

1. **O Railpack não lê o `startCommand` do `railway.json`** quando o caminho do ficheiro não está nas definições do serviço. Há duas formas de o resolver:
   - definir `RAILPACK_BUILD_CMD` e `RAILPACK_START_CMD` em cada serviço (é o que a `api` usa hoje; deixa de valer com a imagem única);
   - fazer o `railway up` com o ficheiro do serviço copiado para `railway.json` na raiz.

   O `cronSchedule` do `jobs` só ficou aplicado com a segunda forma. O `railway environment edit` não aplicou nada: responde "No changes to apply".

   **Porquê, e o prazo (verificado a 17/12/2026, ADR 0003).** O Railway descontinuou o Config as Code. Lê sozinho um `railway.json` ou `railway.toml` na raiz do que se envia, mas os serviços novos já não podem indicar outro caminho, e **a 01/01/2027 deixa de ler estes ficheiros**. O que o ficheiro define vale só para o deploy em que é lido e não fica guardado no serviço. Depois dessa data os deploys não falham: o `jobs` fica sem cron, corre uma vez e não volta a correr. **Até 31/12/2026**, gravar nas definições de cada serviço o cron, o builder, o caminho do Dockerfile, a política de reinício, o healthcheck e o Serverless desligado (tabela em `docs/producao.md`, secção 1), e confirmar com um deploy sem `railway.json` na raiz. Não há variável `RAILWAY_CONFIG_FILE`.
2. **O `onnxruntime-node`** (dependência do modelo local do RAG) tenta descarregar binários CUDA no `postinstall` e falha no build. Resolve-se com `ONNXRUNTIME_NODE_INSTALL=skip` nos dois serviços. Os binários de CPU já vêm no pacote.
3. **Sem chave SSH registada na conta do Railway** não há `railway ssh` (regista-se com `railway ssh keys add` ou `railway ssh keys github`, pelo João; a CLI também o propõe na primeira vez). Foi por isso que, no primeiro deploy, o arranque da `api` encadeava migrações, papel, seed e `start:api`. Hoje esses passos correm no `node dist/start.js` da imagem (`HH_SERVICE=api`), pela mesma ordem e todos idempotentes: as migrações só aplicam as que faltam, o papel e o seed saem sem fazer nada se já estiver tudo feito. O seed só corre com `NODE_ENV=staging` (em produção nem é chamado) e é idempotente pelo par (seed, versão do gerador): com o mesmo par, sai com sucesso seja qual for a âncora (só conta numa carga nova); outro seed ou outra versão do gerador não impede o arranque (fica um aviso).
4. **O `index_archive` indexa o que existir na execução seguinte do cron.** Depois de um seed novo, a pesquisa responde `retrieval: "text"` até essa execução.
5. **`railway environment edit` só aplica o que chega pelo stdin** (verificado a 21/12/2026, CLI 5.91.2). Com o stdin redirecionado (como num script), as opções `-s` são ignoradas e a resposta é "No changes to apply". Funciona assim: `echo '{"services":{"<id do serviço>":{"build":{"dockerfilePath":"railway/app.Dockerfile"}}}}' | railway environment edit -e staging -m "<mensagem>"`. Com `--stage`, um segundo patch pendente substitui o primeiro; usar commit direto.
6. **O `railway up` envia a cópia local, não o git.** A 21/12/2026 a `api` falhou no arranque com "A migração 0011_archive_search já foi aplicada, mas o ficheiro foi alterado": no Windows, algumas migrações tinham CRLF no disco, apesar de `*.sql text eol=lf` no `.gitattributes` (o git guarda-as em LF e o `git status` não mostra nada). O checksum é calculado sobre os bytes do ficheiro. Antes de um `railway up`, `git ls-files --eol | grep "i/lf.*w/crlf"` não pode listar nada em `server/` nem em `railway/`; para corrigir, `sed -i 's/\r$//' <ficheiro>`.

> **Imagem única.** A `api` e o `jobs` passam a usar a mesma imagem (`railway/app.Dockerfile`, com o `pg_dump` 18 do backup, `docs/producao.md`) e o serviço escolhe o que corre pela variável `HH_SERVICE`. O `ONNXRUNTIME_NODE_INSTALL=skip` já está no Dockerfile. Ainda **não foi feito deploy** com esta imagem no staging: o procedimento está abaixo.

### Migração do staging para a imagem única

Prazo: **31/12/2026**. Só o João a faz, e o `railway up` só a pedido dele. A ordem importa: se o deploy for antes das definições, o comando gravado na interface (ou o `RAILPACK_START_CMD`) sobrepõe-se ao `CMD` da imagem.

1. **Gravar as definições na interface**, em cada serviço (tabela "Definições a gravar na interface", `docs/producao.md`, secção 1):
   - `api`: builder Dockerfile, caminho `railway/app.Dockerfile`, healthcheck `/health` com 60 s, reinício `ON_FAILURE` com 5 tentativas, Serverless desligado, **sem** comando de arranque;
   - `jobs`: builder Dockerfile, caminho `railway/app.Dockerfile`, Cron Schedule `*/15 * * * *`, reinício `NEVER`, **sem** comando de arranque.
   - Apagar da `api` as variáveis `RAILPACK_BUILD_CMD` e `RAILPACK_START_CMD` (a cadeia antiga). Confirmar que nenhum dos dois serviços tem comando de arranque gravado.
   - Estas alterações ficam pendentes ("staged changes") no Railway: **não as aplicar com "Deploy"**, que voltaria a publicar o snapshot antigo (sem `railway/app.Dockerfile`: o build falha e a versão antiga fica no ar). Publicar o código novo (o deploy é feito pelo João).
2. **Definir as variáveis**, antes do primeiro deploy com a imagem nova:
   - `HH_SERVICE=api` na `api` e `HH_SERVICE=jobs` no `jobs`;
   - `NODE_ENV=staging` nos dois (o `jobs` já não herda o valor do Dockerfile: sem ele corre em `development`; nunca `production` no staging, exigiria `BACKUP_*`);
   - `MIGRATION_DATABASE_URL` e `APP_DB_PASSWORD` na `api` (obrigatórias em todos os ambientes, porque as migrações e o papel `hh_app` correm no arranque dela; no staging já existem);
   - `DOSSIER_LINK_KEY` na `api` e `TOKEN_ENCRYPTION_KEY` nos dois serviços (só nomes aqui; valores gerados pelo João e nunca no repositório). Opcional: `BACKUP_HEARTBEAT_URL` no `jobs`.
3. **Deploy sem `railway.json` na raiz** (`railway up`, a pedido do João). Neste deploy correm as migrações 0017 a 0022 no arranque da `api`. São compatíveis com a base do staging, que tem dados do seed; a 0017 apaga `sistema.oauth_token`, que nada usava. Entre a migração e o código novo, o `get_status` antigo pode falhar durante segundos.
   - **Ordem entre serviços:** publicar primeiro a `api`; o `jobs` só depois de o `/health` responder. O staging está na 9e69ad5: se o `jobs` for publicado antes, o cron corre código da iteração 4 contra uma base sem as migrações 0017 a 0022 e falha até a `api` migrar.
   - Um arranque sobreposto (a `api` velha ainda a terminar) pode fazer o seed falhar uma vez por concorrência; a política de reinício resolve-o.
   - Confirmar que o healthcheck de 60 s cobre o primeiro seed numa base vazia (no staging atual já há dados, por isso o seed sai logo).
4. **Verificar:**
   - **Cron:** 15 minutos depois, o `get_status` mostra `jobs_heartbeat` com `stale: false` (fica `stale` com mais de 35 minutos). No detalhe do deploy do `jobs`, o cron e o builder aparecem sem o ícone de ficheiro.
   - `/health` responde em `https://<PUBLIC_HOSTNAMES>/health` e a `api` não aparece como "Sleeping".
   - `tools/list` no conector "Health Hub" devolve as 31 ferramentas.
   - Um `ops:backup:built` por SSH (`railway ssh --service api --environment staging`) para um bucket de teste: exige as `BACKUP_*` definidas na `api` só nesse ensaio, por isso o bucket é o de teste e não o dos originais. `BACKUP_ENCRYPTION_KEY` e as cinco `BACKUP_S3_*` são tudo ou nada, e a `BACKUP_DATABASE_URL` é recusada sozinha: junta-se a elas e é igualmente necessária para o `ops:backup` (o `config.ts` recusa o arranque com o conjunto incompleto, linhas 156 a 159; `BACKUP_PG_DUMP_PATH` e `BACKUP_HEARTBEAT_URL` ficam de fora). A `api` só lê as variáveis novas depois de reiniciar ou de um redeploy: fazê-lo **antes** de entrar por SSH. A imagem da `api` já traz o `pg_dump` 18.
5. **Só depois** de tudo verificado, apagar `railway/api.json` e `railway/jobs.json` (o João decide quando).

Outros pontos do deploy:

- **Artefacto.** `build_dossier` é uma ferramenta nova: depois de publicar o artefacto, repetir o `declare_capabilities` (senão o botão "Dossiê" responde `not_granted`; ver `artifact/README.md`). Se a lista de ferramentas do conector "Health Hub" mudou, o Claude no iPhone precisa de a recarregar.
- **Variáveis opcionais no staging** (sem marcas ligadas nem backups): `OURA_ENABLED`, `BACKUP_*`, credenciais das marcas.
- **Linhas antigas de `midday_sync`** no `get_status` do staging continuam a aparecer (histórico): o job foi substituído por `sync_wearables`. É esperado e não há nada a limpar.
- **Âncora do seed.** Está fixa no código (`2026-12-16`); mudar o dia já não pára o arranque.

## 1. Criar o projeto

1. Criar um projeto Railway na região **EU West (Amesterdão, `europe-west4-drams3a`)**. Nome sugerido: `health-hub`.
2. Criar o ambiente `staging` (o `production` fica por criar até ao setup com o utilizador final).
3. Adicionar o **Postgres oficial** do Railway (não o template "Deploy pgvector"; ver ADR 0003). **Não ativar o proxy TCP público**: os serviços ligam-se pela rede privada.

## 2. Serviços

Criar dois serviços a partir deste repositório (ramo a decidir pelo João), ambos no ambiente `staging`:

| Serviço | `HH_SERVICE` | O que faz |
|---|---|---|
| `api` | `api` | HTTP: `POST /mcp`, `/health`. No arranque migra, aplica o papel `hh_app`, carrega o seed (só em `staging`) e serve a API. |
| `jobs` | `jobs` | Cron `*/15 * * * *` (UTC). Corre uma vez e sai; decide pela hora de Lisboa o que corre. |

Os dois usam a mesma imagem (`railway/app.Dockerfile`, com o `pg_dump` 18). O Config as Code do Railway está descontinuado, os serviços novos já não podem indicar o caminho de um ficheiro, e a 01/01/2027 os `railway/*.json` deixam de ser lidos. Em cada serviço, em Settings, gravar à mão o que a tabela de `docs/producao.md` (secção 1, "Definições a gravar na interface") diz.

Na `api`, confirmar que o **Serverless ("App Sleeping") está desligado**.

### Como arrancam

- Build: Dockerfile `railway/app.Dockerfile` (instala com pnpm e compila `server/dist`).
- O `CMD` da imagem é `node dist/start.js` (JavaScript compilado, sem `tsx`). `HH_SERVICE=api` migra (`MIGRATION_DATABASE_URL`), aplica o papel `hh_app` (`APP_DB_PASSWORD`), carrega o seed só com `NODE_ENV=staging` e arranca a API no mesmo processo. `HH_SERVICE=jobs` corre os jobs uma vez e sai. Sem `HH_SERVICE`, ou com outro valor, o contentor sai com código 1.
- Localmente os scripts leem `.env` da raiz (`--env-file-if-exists=../.env`); no Railway esse ficheiro não existe e as variáveis vêm do serviço.

## 3. Variáveis (nomes; nunca valores neste repositório)

Definidas por serviço, na interface do Railway. Usar referências (`${{Postgres.…}}`) para os URLs da base de dados.

| Variável | `api` | `jobs` | Notas |
|---|---|---|---|
| `HH_SERVICE` | `api` | `jobs` | **Obrigatória em cada serviço, antes do primeiro deploy com a imagem única.** Sem ela, ou com outro valor, o contentor sai com código 1. |
| `NODE_ENV` | `staging` | `staging` | **Tem de ser definida explicitamente nos dois serviços, antes do deploy** (o Dockerfile já não a fixa). O valor por omissão é `development`, que desliga a verificação de `Host` e aceita `localhost`. |
| `LOG_LEVEL` | opcional | opcional | `info` por omissão. |
| `DATABASE_URL` | sim | sim | Ligação como **`hh_app`** (sem permissões de dono), pela rede privada. |
| `MIGRATION_DATABASE_URL` | **sim, em todos os ambientes** | não | Ligação do dono do esquema. Só a `api` (as migrações correm no arranque dela). Sem ela o arranque falha. |
| `APP_DB_PASSWORD` | **sim, em todos os ambientes** | não | Palavra-passe do papel `hh_app`, aplicada no arranque da `api`. Sem ela o arranque falha. |
| `MCP_API_KEY_SHA256` | sim | não | Hash da chave do conector (passo 5). Um segundo hash, separado por vírgula, serve para a rotação. |
| `SHORTCUTS_TOKEN_SHA256` | sim | não | Hash do token dos Atalhos do iPhone (passo 5). Um segundo hash, separado por vírgula, serve para a rotação. Sem ele a `api` recusa arrancar em `staging`. |
| `PUBLIC_HOSTNAMES` | sim | não | **O domínio Railway da `api`** (só o nome, sem `https://`), p. ex. o que aparece em Settings, Networking. Sem isto o servidor recusa arrancar em `staging`. |
| `DOSSIER_LINK_KEY` | opcional | não | Chave HMAC (mínimo 32 caracteres, aleatória) das ligações assinadas do dossiê para o médico, válidas 15 minutos. Só na `api`. Sem ela, `build_dossier` responde com erro claro e `GET /v1/dossier/:token` dá 404. A ligação usa `https://<PUBLIC_HOSTNAMES>`. Para a trocar basta redefinir a variável (as ligações em curso deixam de valer). |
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
| `WHOOP_CLIENT_ID`, `WHOOP_CLIENT_SECRET`, `WHOOP_REDIRECT_URI` | só em produção | só em produção | Credenciais da app da Whoop e o redirect URI registado nela (igual, sem servir página). `oauth:connect whoop` usa-os. Não se definem no staging (sem marcas ligadas). Definem-se id e segredo em conjunto. |
| `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET`, `OURA_REDIRECT_URI` | só em produção | só em produção | O mesmo para a Oura. |
| `WHOOP_AUTH_URL`, `WHOOP_TOKEN_URL`, `WHOOP_API_URL`, `OURA_AUTH_URL`, `OURA_TOKEN_URL`, `OURA_API_URL` | opcional | opcional | URLs das marcas (omissão: os oficiais). Só se mudam nos testes, para servidores falsos; em `staging` e `production` têm de ser `https`. |
| `OURA_ENABLED` | opcional | opcional | `true` por omissão. `false` desliga a Oura sem deploy (interruptor de emergência, ADR 0004). |
| `BACKUP_DATABASE_URL`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | só para o `ops:backup` por SSH | opcional (todas ou nenhuma) | Backup diário cifrado das 03:30 (bucket S3 próprio, `pg_dump` 18 na imagem). A `api` precisa delas só para correr `ops:backup` e `ops:restore` por SSH. Obrigatórias só em production. Ver `docs/producao.md`. |
| `TOKEN_ENCRYPTION_KEY` | com marcas | com marcas | 32 bytes em base64 (`openssl rand -base64 32`), a chave AES-256-GCM dos tokens OAuth. Obrigatória só quando há credenciais de alguma marca; sem marcas o servidor arranca sem ela. Rotação: ver abaixo. |

### Ligações à Whoop e à Oura: ligar e rodar a chave

`pnpm --filter @health-hub/server oauth:connect <whoop|oura>` (em produção: `oauth:connect:built`) imprime o endereço de autorização da marca e pede que se cole o endereço completo para onde o navegador vai no fim; troca o código por tokens e guarda-os encriptados em `sistema.connection`. Correr o mesmo comando outra vez religa uma marca que ficou em `needs_relogin` (o `get_status` mostra-o e o Claude avisa). Rotação da `TOKEN_ENCRYPTION_KEY`: gerar uma chave nova, trocá-la nos dois serviços e correr `oauth:connect` para cada marca ligada, porque os tokens guardados com a chave antiga já não se conseguem ler (a ligação passa a `needs_relogin` na primeira utilização) e voltam a ser gravados com a nova. Não há tokens a migrar: com um só utilizador e duas marcas, religar custa um login por marca. Nunca registar nem partilhar a chave.

Sincronização da Whoop e da Oura (D1): o job `sync_wearables` corre nas janelas das 05:00, das 06:30 às 11:00 (de 15 em 15 minutos, cada marca pára quando o seu score de hoje chega: Recovery da Whoop, Readiness da Oura) e das 13:00 (hora de Lisboa), sempre sobre os últimos 3 dias. Marca sem credenciais ou ligação em `needs_relogin` ficam `skipped` (uma linha por dia); a Oura com `OURA_ENABLED=false` nem é chamada (e `get_status` diz "Oura desligada"). `WHOOP_API_URL` e `OURA_API_URL` (omissão: as APIs oficiais) só se mudam nos testes. O histórico no setup puxa-se com `pnpm --filter @health-hub/server sync:backfill --brand <whoop|oura> --from AAAA-MM-DD` (em produção: `sync:backfill:built`), em blocos de 30 dias; é seguro repetir.

### Originais: bucket do Railway (driver `s3`)

1. No projeto, **New, Bucket** (região UE). O Railway cria as variáveis do bucket (endpoint, nome, região, chave de acesso e chave secreta).
2. Na `api` e no `jobs`, definir `ORIGINAL_STORE=s3` e `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` como **referências** às variáveis do bucket (`${{Bucket.…}}`), nunca copiando valores.
3. Os ficheiros ficam em `originais/AAAA/<sha256>`. O acesso é por endereço de caminho (`forcePathStyle`); os links são URLs pré-assinados de 15 minutos.

### Originais: Drive partilhado de teste (driver `drive`)

1. No Google Cloud, criar um projeto, ativar a **Google Drive API** e criar uma **conta de serviço**; gerar uma chave JSON (vai só para a variável `GOOGLE_SERVICE_ACCOUNT_JSON`, em claro ou em base64; nunca para o repositório).
2. No Drive (Workspace), criar um **Drive partilhado** de teste e adicionar o e-mail da conta de serviço como **Gestor de conteúdo**. O id do Drive partilhado (o último segmento do URL) vai para `DRIVE_SHARED_DRIVE_ID`.
3. Definir `ORIGINAL_STORE=drive`. O servidor cria `Originais/AAAA/` sozinho. Os ficheiros têm como nome o SHA-256 (o nome original não vai para o Drive).
4. Em produção, com delegação ao nível do domínio (DWD) autorizada no Admin Console para o âmbito `https://www.googleapis.com/auth/drive`, definir também `DRIVE_IMPERSONATE`.
5. **Pasta `Entrada`.** Com `ORIGINAL_STORE=drive` o job `drive_inbox` (todas as janelas de 15 minutos, antes do `read_documents`) cria a pasta `Entrada` na raiz do Drive partilhado, se não existir. O que se puser lá (pela app Drive ou num computador) é ingerido como um upload (SHA-256, duplicados, gravação em `Originais/AAAA/`) e sai da `Entrada` (vai para o lixo do Drive). Duplicados saem sem criar outro documento. Um ficheiro que falha fica na `Entrada` e tenta-se 3 vezes. A conta de serviço tem de poder **mandar para o lixo** (papel Gestor de conteúdo; o de Colaborador não chega), e também repõe um original que alguém mande para o lixo. Só deixa linha em `job_run` quando faz algo (`ok`) ou quando um ficheiro falha (`error` / `inbox_file_failed`). Com `s3` ou `memory` o job não se aplica: não corre nem regista.

## 4. Papel `hh_app` e migrações

1. A `api` corre as migrações e aplica a palavra-passe do papel `hh_app` em cada arranque (`MIGRATION_DATABASE_URL` e `APP_DB_PASSWORD`, obrigatórias). Num ambiente novo: definir as duas; fazer o primeiro deploy da `api` (migra e aplica o papel; a aplicação pode falhar o arranque por falta de `DATABASE_URL` válido).
2. Compor `DATABASE_URL` com o utilizador `hh_app` e essa palavra-passe, e fazer novo deploy.

> **Onde correr os comandos de operador.** `railway run` executa **localmente** com as variáveis do serviço, por isso não chega a `*.railway.internal` (a base de dados não tem proxy TCP público, de propósito). Os comandos têm de correr **dentro do contentor** da `api`, com `railway ssh --service api --environment staging` (a pedido do João; exige uma chave SSH registada com `railway ssh keys add`) e, lá dentro, os scripts `:built` (`node dist/...`), porque o `tsx` pode não estar na imagem. Scripts disponíveis: `oauth:connect:built`, `sync:backfill:built`, `ops:backup:built`, `ops:restore:built`, `seed:staging:built` e `seed:export:built` (as migrações e o `db:app-role:built` já correm no arranque). A interface do Railway não tem terminal no serviço: só "Copy SSH Command", que usa a mesma CLI e a mesma chave. A imagem única traz o `pg_dump` e o `pg_restore` 18, por isso o backup e o restauro correm na `api` (ver `docs/producao.md`).

## 5. Chave do conector

1. `pnpm --filter @health-hub/server key:new` imprime a chave e o hash. A chave vai para o cofre do João e para o conector; **não fica em lado nenhum do repositório nem dos logs**.
2. O hash vai para `MCP_API_KEY_SHA256` na `api`.
3. O token dos Atalhos é outro: `pnpm --filter @health-hub/server key:new --kind shortcuts` imprime o token (`hh_sc_…`) e o hash. O hash vai para `SHORTCUTS_TOKEN_SHA256` na `api`; o token vai para o cofre e para o Atalho (ver `shortcuts/README.md`). A chave do conector não vale em `/v1` e o token dos Atalhos não vale em `/mcp`.

## 6. Dados gerados

Com `NODE_ENV=staging` e `DATABASE_URL` do `hh_app`:

`pnpm --filter @health-hub/server seed:staging:built` (dentro do contentor da `api`, ver a nota do passo 4)

O comando recusa correr em `production`, é idempotente (com o mesmo seed e versão do gerador repetir não faz nada, seja qual for a `--anchor`), recusa misturar com outro seed ou outra versão do gerador e recusa uma base com dados que não vêm do gerador. Se a carga for interrompida a meio, a mensagem seguinte diz "carga anterior incompleta": **recriar a base de staging** (o arquivo só acrescenta, não se limpa). Duas cargas em simultâneo são recusadas por um trancador na base.

## 7. Verificação (issue #3)

As consultas SQL abaixo (e as do guia do iPhone, passo 7) correm no separador **Data / Query** do Postgres, na interface do Railway (não há proxy TCP público para ligar um cliente de fora). Com uma chave SSH registada, `railway connect <serviço Postgres> --environment staging` abre um `psql` local por um túnel SSH, sem proxy público. As verificações de permissões do ponto 2 exigem ligar como `hh_app`; se a interface só ligar como dono, correr esse ponto de dentro do contentor da `api` com um pequeno `node` que use o `DATABASE_URL`.

1. **Extensões.** Como dono, `SELECT name, default_version FROM pg_available_extensions WHERE name IN ('vector', 'unaccent');` devolve as duas linhas.
2. **`arquivo` só acrescenta.** Ligado como `hh_app`: `UPDATE arquivo.note SET text = text;` e `DELETE FROM arquivo.note;` falham com "permission denied".
3. **`api` sempre ligada.** Sem tráfego durante 30 minutos, `GET https://<PUBLIC_HOSTNAMES>/health` responde de imediato (não há arranque a frio) e o serviço não aparece como "Sleeping".
4. **`jobs`.** Há linhas em `sistema.job_run` (ver `SELECT job, day, status, error_code FROM sistema.job_run ORDER BY created_at DESC LIMIT 10;`), nas horas certas de Lisboa. `close_day` (05:00), `daily_insight` (06:30 a 11:00) e `read_documents` (todas as janelas, só deixa linha quando há documentos) e `index_archive` (todas as janelas, depois do `read_documents`; só com `RAG_ENABLED=true`, só deixa linha quando indexou algo, ou `error` / `index_text_failed` se algum texto falhou; sem embedder utilizável, ou com o embedder a falhar na sonda do início da execução (modelo que não descarrega, chave errada, rede), fica `skipped` / `not_configured`, uma linha por dia, e não se grava nenhuma falha por texto: volta a tentar na janela seguinte; o código do erro fica só no log, `job.finished`) correm a sério; `backup` (03:30) corre a sério quando há `BACKUP_*` (ver `docs/producao.md`), senão fica `skipped` / `not_configured` (uma linha por dia; no staging não é obrigatório); `sync_wearables` (05:00, 06:30 a 11:00 e 13:00) sincroniza a Whoop e a Oura e fica `skipped` / `not_configured` (uma linha por dia) sem credenciais de marcas, ou `skipped` / `needs_relogin` / `not_connected` por ligação; um erro leva a marca no código (`oura:forbidden`); `drive_inbox` (todas as janelas, só com `ORIGINAL_STORE=drive`) só deixa linha quando ingere algo ou um ficheiro falha; `backup` (03:30) fica `skipped` / `not_configured` sem `BACKUP_*`; o antigo `midday_sync` já não existe. Sem `ANTHROPIC_API_KEY`, `daily_insight` e `read_documents` ficam `skipped` / `not_configured` (uma linha por dia). Com a chave mas sem armazenamento, `read_documents` regista `error` / `store_not_configured`; em `staging` e `production` o `jobs` nem arranca sem a configuração do armazenamento.
   - **Textos que falham a indexação.** Um texto só conta como falhado quando o embedder funciona e esse texto falha (as falhas ficam em `derivados.archive_chunk_failure`, só com o código). Ao fim de 3 tentativas deixa de ser tentado, mas a falha expira ao fim de 7 dias e o texto volta a ser tentado. Para voltar a tentar já, como dono da base (o `hh_app` não tem DELETE nesta tabela): `DELETE FROM derivados.archive_chunk_failure;` (todos) ou `DELETE FROM derivados.archive_chunk_failure WHERE error_code = '<código>';`. Para ver o que há: `SELECT error_code, attempts, last_at FROM derivados.archive_chunk_failure ORDER BY last_at DESC;`.
5. Seguir `docs/validacao-iphone.md`.

## Incertezas a confirmar no primeiro deploy

- Os nomes dos campos de `railway/*.json` foram conferidos com o esquema oficial (`https://railway.com/railway.schema.json`, lido a 14/12/2026). O `builder: "RAILPACK"` está marcado como **experimental** nesse esquema; se falhar, trocar por `NIXPACKS`.
- O Railpack pode ou não incluir devDependencies na imagem final; por isso a produção usa só `node dist/...`.
- Um serviço com `cronSchedule` corre o `startCommand` e tem de terminar: o `jobs` fecha o pool e sai (código 0, ou 1 em erro; timeout global de 14 minutos; só se reclamam documentos novos se restarem pelo menos 9 minutos, porque uma leitura pode demorar até 8).
- O Railway só aplica o ficheiro de configuração ao serviço se o caminho estiver indicado nas definições ou se o ficheiro estiver na raiz com o nome `railway.json` ou `railway.toml`. **Confirmado a 16/12/2026** no staging e a 17/12/2026 na documentação. O mecanismo acaba a 01/01/2027: ver "O que o primeiro deploy ensinou", ponto 1.

## Testes locais: Postgres dentro do WSL2

A suite de testes arranca um Postgres com Testcontainers. No Windows, o redirecionador de portas do Docker Desktop corta por vezes ligações em rajadas (`ECONNRESET`); os testes já repetem as ligações (`RetryingPool`, só em testes). Para o evitar de vez, apontar `TEST_DATABASE_URL` para um Postgres (com pgvector) a correr dentro do WSL2, ligado pelo IP do WSL, p. ex. `TEST_DATABASE_URL=postgres://postgres:palavra-passe-ficticia@<ip-do-wsl>:5432/postgres pnpm test`. Não usar o mesmo cluster do `DATABASE_URL` de desenvolvimento (os testes redefinem a palavra-passe do papel `hh_app`).
