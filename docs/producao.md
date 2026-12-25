# Produção

Guia operacional para o João. Complementa `docs/staging.md` (que descreve o staging real) e os ADR 0003 (alojamento e backups) e 0002 (chaves).

> **`railway up` e `railway variables set` só se correm a pedido explícito do João.** Aqui só há nomes de variáveis, nunca valores.

Produção leva **dados reais**. Só se liga depois do setup com o utilizador final e depois da lista de verificação (secção 6).

## Estado (22/12/2026)

Criada por CLI a pedido do João (decisão 9 do `0000-resumo.md`), ainda **sem dados reais**.

- **Nomes.** No Railway os nomes dos serviços e dos buckets são únicos no projeto, por isso em produção são `api-prod`, `jobs-prod`, `Postgres-Busn`, `originais-prod` e `backups`. Onde este guia diz `api`, `jobs` ou `Postgres`, em produção leia-se estes nomes (as referências usam `${{Postgres-Busn.…}}` e `${{originais-prod.…}}`).
- **Postgres 18** (imagem `postgres-ssl:18`), EU West, criado já com o workspace em Pro: agendas diária, semanal e mensal ativas e **PITR ligado**.
- **Buckets** `originais-prod` e `backups`, ambos em `ams`.
- **`api-prod`**: Dockerfile, healthcheck `/health` de 60 s, `ON_FAILURE` com 5 tentativas, volume `/data`, domínio `api-prod-production-66c4fb9a.up.railway.app` (`PUBLIC_HOSTNAMES`). **`jobs-prod`**: Dockerfile, cron `*/15 * * * *`, `NEVER`, volume `/data`. Definições gravadas no serviço com `railway environment edit`.
- **Variáveis** da secção 2 com `ORIGINAL_STORE=s3` e RAG local. Os segredos foram gerados e enviados pelo stdin, sem passarem por ecrã nem ficheiro. As chaves do conector e dos Atalhos de produção foram entregues ao João fora do repositório; só os hashes estão no Railway.
- **Falta:** `ANTHROPIC_API_KEY` nos dois serviços (João); Whoop e Oura (secção 2, com as contas reais); confirmar o primeiro backup das 03:30 em `backups` e o ensaio de restauro (secção 5); domínio próprio antes do setup; lista de verificação (secção 6).
- **Primeiro deploy** (`railway up`, código em `8dba432`): a `api-prod` aplicou as 22 migrações, criou o papel `hh_app`, não correu o seed e arrancou com 31 ferramentas; `/health` 200 e `/mcp` sem chave 401. O `jobs-prod` correu com `index_archive` ok e os outros em `not_configured`.
- **Ao fazer `railway add` no ambiente production nasce também um serviço vazio** com nome aleatório; a CLI não o deixou apagar ("Unauthorized"). Foi renomeado para `api-prod` e reaproveitado.

## 1. Criar o ambiente de produção

1. Plano **Railway Pro** (dá backups nativos de volume e PITR; ADR 0003). **Passar a Pro antes de criar a base de dados**: as agendas de backup só nascem ligadas numa base criada com o workspace já em Pro.
2. No projeto `salvador-health-app`, usar o ambiente `production` (hoje vazio). Região **EU West (Amesterdão)**.
3. Postgres oficial 18, sem proxy TCP público. No separador **Backups**: confirmar as agendas diária, semanal e mensal, e ligar o PITR ("Enable PITR"), que não vem ligado. A imagem fica na etiqueta `18`, sem versão menor (o PITR exige-o).
4. Serviços `api` e `jobs`, como no staging. Cada um com o seu volume em `/data` se houver RAG local. As definições de cada serviço gravam-se **no serviço** (ver "Definições dos serviços", abaixo).
5. **Dois buckets S3 separados**: `originais` (só com `ORIGINAL_STORE=s3`) e `backups`. Em produção os originais vão para o Drive (`ORIGINAL_STORE=drive`, ADR 0008) e o bucket `originais` fica por criar. O bucket `backups` cria-se na região **`ams` (EU West, Amesterdão)**: a região escolhe-se na criação e não se pode mudar depois.
6. **Domínio próprio** na `api`: Settings, Networking, Custom Domain, e o registo DNS que o Railway indicar. Pôr o nome (sem `https://`) em `PUBLIC_HOSTNAMES`. O conector do Claude passa a usar esse endereço.
7. `NODE_ENV=production` nos dois serviços. O `seed` não corre em produção.
8. Contas Railway, Cloudflare e Google com 2FA e o mínimo de membros.

### Definições dos serviços (o `railway.json` acaba a 01/01/2027)

O Railway descontinuou o Config as Code. Os ficheiros `railway/api.json` e `railway/jobs.json` **deixam de ser lidos a 01/01/2027**, e mesmo antes disso o que definem vale só para o deploy em que são lidos, sem ficar guardado no serviço (ADR 0003, "Verificação de operação no Railway"). Depois dessa data os deploys não falham: passam a valer só as definições guardadas. Um `jobs` sem cron guardado corre uma vez no deploy e não volta a correr, sem erro.

A `api` e o `jobs` usam **a mesma imagem**, construída por `railway/app.Dockerfile`, e o `CMD` da imagem é `node dist/start.js`. A variável `HH_SERVICE` escolhe o que corre. Por isso o comportamento de cada serviço depende só da imagem e das variáveis; o que só se define na interface fica na tabela abaixo.

#### Definições a gravar na interface

Em cada serviço, em **Settings**, o João grava à mão:

| Definição | `api` | `jobs` |
|---|---|---|
| Builder | Dockerfile | Dockerfile |
| Caminho do Dockerfile | `railway/app.Dockerfile` | `railway/app.Dockerfile` |
| Comando de arranque (Custom Start Command) | **Vazio.** Vale o `CMD` da imagem | **Vazio.** Vale o `CMD` da imagem |
| Cron Schedule | Vazio | `*/15 * * * *` |
| Política de reinício | `ON_FAILURE`, 5 tentativas | `NEVER` |
| Healthcheck | `/health`, 60 segundos | Nenhum |
| Serverless ("App Sleeping") | Desligado | Não se aplica |
| `HH_SERVICE` (variável) | `api` | `jobs` |

Notas:

- **Sem comando de arranque na interface.** Um comando gravado no serviço (ou `RAILPACK_START_CMD`, `RAILPACK_BUILD_CMD`) tem prioridade sobre o `CMD` da imagem e voltaria a arrancar a cadeia antiga. Na `api` do staging há que apagar essas duas variáveis.
- **`HH_SERVICE` antes do primeiro deploy** com esta imagem, em cada serviço. Sem ela, ou com um valor que não seja `api` ou `jobs`, o contentor sai com código 1 e diz que variável falta.
- **A `api` migra no arranque, em todos os ambientes.** `HH_SERVICE=api` corre, por esta ordem, as migrações (`MIGRATION_DATABASE_URL`), a palavra-passe do papel `hh_app` (`APP_DB_PASSWORD`), o seed só se `NODE_ENV=staging`, e a API no mesmo processo. Por isso `MIGRATION_DATABASE_URL` e `APP_DB_PASSWORD` são **obrigatórias na `api` em todos os ambientes** (sem elas o arranque falha com a variável em falta). Acaba o `preDeployCommand`.
- **O `jobs` corre uma vez e sai.** Com `HH_SERVICE=jobs` o contentor corre os jobs devidos e termina (código 0, ou 1 em erro); o cron volta a chamá-lo de 15 em 15 minutos.
- **Arranques sobrepostos.** Dois arranques da `api` ao mesmo tempo (por exemplo um deploy a meio de um reinício) podem fazer o seed falhar uma vez por concorrência; a política de reinício resolve-o. No primeiro deploy numa base vazia do staging, confirmar que o healthcheck de 60 s cobre o primeiro seed.
- Se o campo do caminho do Dockerfile não existir na interface, a alternativa documentada é a variável `RAILWAY_DOCKERFILE_PATH` (o exemplo da documentação para um ficheiro noutra pasta leva barra inicial: `/railway/app.Dockerfile`).

Como confirmar: na página de detalhe de um deploy, as definições que vieram de um ficheiro têm um ícone de ficheiro. Depois de gravadas no serviço, um deploy **sem** `railway.json` na raiz tem de mostrar o mesmo cron e o mesmo builder, sem esse ícone. O cron confirma-se pelo `jobs_heartbeat` do `get_status` (batimento de cada execução; `stale` com mais de 35 minutos).

Passar para o Infrastructure as Code (`.railway/railway.ts`) é uma proposta por decidir (ADR 0003).

## 2. Variáveis por serviço

Igual ao staging (tabela em `docs/staging.md`, secção 3), com estas diferenças.

| Variável | `api` | `jobs` | Notas |
|---|---|---|---|
| `NODE_ENV` | `production` | `production` | Explícita nos dois. |
| `ORIGINAL_STORE` | `drive` | `drive` | Com `GOOGLE_SERVICE_ACCOUNT_JSON`, `DRIVE_SHARED_DRIVE_ID`, `DRIVE_IMPERSONATE`. O job `drive_inbox` (pasta `Entrada`, ver `docs/staging.md`) precisa de a conta de serviço poder mandar para o lixo e repor ficheiros: Gestor de conteúdo (com DWD, o papel da conta dele). |
| `WHOOP_CLIENT_ID`, `WHOOP_CLIENT_SECRET`, `WHOOP_REDIRECT_URI` | sim | sim | Só em produção. |
| `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET`, `OURA_REDIRECT_URI` | sim | sim | Só em produção. |
| `TOKEN_ENCRYPTION_KEY` | sim | sim | 32 bytes em base64. |
| `DOSSIER_LINK_KEY` | sim | não | Chave HMAC (mínimo 32 caracteres) das ligações do dossiê para o médico, válidas 15 minutos. Sem ela, `build_dossier` recusa e `GET /v1/dossier/:token` dá 404. |
| `BACKUP_DATABASE_URL` | **sim** (para o `ops:backup` por SSH) | **sim** | Ligação do dono do esquema (referência ao Postgres): o `pg_dump` precisa de ler tudo. Só o backup a lê. |
| `BACKUP_ENCRYPTION_KEY` | **sim** (para `ops:backup` e `ops:restore` por SSH) | **sim** | 32 bytes em base64, **diferente** de `TOKEN_ENCRYPTION_KEY` (o arranque falha se forem iguais). |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | **sim** (para `ops:backup` e `ops:restore` por SSH) | **sim** | Referências ao bucket `backups`, **nunca** ao dos originais. |
| `BACKUP_PG_DUMP_PATH` | não | opcional | Caminho do `pg_dump`, se não estiver no `PATH`. |
| `BACKUP_HEARTBEAT_URL` | não | opcional | Dead man's switch: URL **https** (é um segredo, nunca vai para o log) chamado com um `GET` sem corpo nem parâmetros, timeout de 10 s, depois de cada backup bem-sucedido. Se o ping falhar, fica só um aviso no log e o backup não falha. Sem a variável, não faz nada. Usar um serviço que avise quando o ping deixa de chegar (36 horas). Fora do conjunto `BACKUP_*` das regras abaixo. |

Regras dos backups no arranque:

- `BACKUP_ENCRYPTION_KEY` e as cinco `BACKUP_S3_*` definem-se **todas ou nenhuma**; `BACKUP_DATABASE_URL` é do backup e junta-se a elas.
- Em `production`, sem elas o `jobs` **não arranca**.
- Em `staging`, sem elas o job regista `skipped` / `not_configured` (uma linha por dia).

Para o restauro, o `ops:restore` só precisa de `BACKUP_ENCRYPTION_KEY` e das `BACKUP_S3_*` (não precisa de `BACKUP_DATABASE_URL`, que é só do backup). A `BACKUP_DATABASE_URL` sozinha, sem as outras, é recusada.

## 3. Rotação de chaves

### Chave do conector (cerca de 10 minutos)

Com a conta Claude do utilizador aberta na web.

1. `pnpm --filter @health-hub/server key:new` imprime a chave e o hash.
2. Na `api`, `MCP_API_KEY_SHA256` passa a ter os **dois** hashes, separados por vírgula (o servidor aceita os dois).
3. No Claude, remover o conector "Health Hub" e voltar a adicioná-lo com a chave nova.
4. Repor as permissões: leituras e `build_dossier` em "Always allow"; as outras 14 escritas em "Always ask" (ADR 0009).
5. Confirmar que o conector responde.
6. Tirar o hash antigo de `MCP_API_KEY_SHA256`.
7. Guardar a chave nova no cofre. Apagar a antiga.

### Chave dos Atalhos (cerca de 10 minutos)

1. `pnpm --filter @health-hub/server key:new --kind shortcuts` imprime o token (`hh_sc_…`) e o hash.
2. `SHORTCUTS_TOKEN_SHA256` passa a ter os dois hashes, separados por vírgula.
3. Atualizar o token em cada Atalho do iPhone (ver `shortcuts/README.md`).
4. Confirmar que um Atalho funciona.
5. Tirar o hash antigo.

### `TOKEN_ENCRYPTION_KEY` (tokens da Whoop e da Oura)

1. Gerar: `openssl rand -base64 32`. Tem de ser diferente da `BACKUP_ENCRYPTION_KEY`.
2. Trocar nos dois serviços.
3. Os tokens guardados com a chave antiga deixam de ler-se: a ligação passa a `needs_relogin`.
4. Correr `oauth:connect:built <whoop|oura>` para cada marca. Custa um login por marca. Não há nada a migrar.

### `BACKUP_ENCRYPTION_KEY`

Cada backup é cifrado com a chave que estava ativa quando foi feito. Não há re-encriptação.

1. Gerar uma chave nova (`openssl rand -base64 32`), diferente da `TOKEN_ENCRYPTION_KEY`.
2. **Guardar a chave antiga no cofre, com o intervalo de datas a que corresponde.** Sem ela, os backups antigos não abrem. Guardar até o último backup feito com ela sair da retenção (até 12 meses, por causa dos mensais).
3. Trocar a variável no `jobs` e na `api`.
4. No dia seguinte, confirmar que o job `backup` ficou `ok` e fazer um restauro de ensaio (secção 5) com a chave nova.
5. Para restaurar um backup antigo, pôr a chave antiga no ambiente de quem corre o `ops:restore` (só aí).

### Chaves do bucket de backups

Criar uma chave de acesso nova no bucket `backups`, trocar as `BACKUP_S3_*` do `jobs` e da `api`, confirmar o dia seguinte, apagar a antiga.

Nunca registar nem partilhar nenhuma destas chaves.

## 4. Backups

- Job `backup` do `jobs`, às **03:30 de Lisboa** (janela de 15 minutos do cron).
- Faz `pg_dump` em formato custom, cifra com AES-256-GCM em streaming (blocos de 1 MiB, cada um autenticado) e envia para `backups/AAAA/MM/DD.dump.enc` no bucket de backups.
- O ficheiro temporário (já cifrado) vive na pasta temporária do sistema e é apagado no fim. O dump nunca fica em memória nem em claro no disco.
- **Retenção:** 30 diários (os 30 mais recentes) e 12 mensais (o backup mais antigo de cada mês, normalmente o do dia 1, nos 12 meses mais recentes). O resto é apagado depois de o envio ter corrido bem. Chaves que não seguem o formato nunca se apagam.
- A palavra-passe da base vai ao `pg_dump` e ao `pg_restore` por `PGPASSWORD`, nunca nos argumentos do processo.
- Regista só o tamanho (`size_bytes`), a duração e códigos de erro. Nunca o conteúdo.
- `sistema.job_run` tem uma linha por dia: `ok`, `error` (com o código) ou `skipped`.
- O job só tem **uma janela por dia**. Uma falha repete-se no dia seguinte, por isso o alerta é a **ausência de `ok`**. O ping externo de "dead man's switch" a 36 horas (ADR 0003) continua por montar (caixa na lista de verificação, secção 6).
- Para correr já, por exemplo antes do primeiro dado real: `pnpm ops:backup` (`ops:backup:built` na imagem).

Códigos de erro: `backup_db_unreachable`, `pg_tool_not_found`, `pg_dump_version_too_old`, `pg_dump_failed`, `backup_upload_failed`, `backup_store_failed`.

### O `pg_dump` tem de ser da versão 18

O Postgres do Railway é o **18**. O `pg_dump` tem de ser da mesma versão principal ou mais recente. O código verifica antes de correr e falha com `pg_dump_version_too_old`, sem criar nada no bucket.

Decisão (16/12/2026, alargada a 19/12/2026): o `jobs` e a `api` usam a mesma imagem, construída por **Dockerfile**, `railway/app.Dockerfile` (builder e caminho gravados em cada serviço, secção 1). O `pg_dump` 18 está por isso na `api` e no `jobs`.

- Porquê não o Railpack: `RAILPACK_DEPLOY_APT_PACKAGES=postgresql-client-18` só instala do repositório Debian da imagem, que não tem a 18. A documentação do Railpack não tem forma de juntar o repositório oficial do PostgreSQL (PGDG).
- A imagem parte de `node:24-bookworm-slim` fixada por digest, junta o PGDG com `postgresql-common` (`apt.postgresql.org.sh`) e o arquivo do PGDG (`apt-archive.postgresql.org`) como segunda fonte, e instala `postgresql-client-18` numa versão fixa (`18.7-1.pgdg12+5`).
- Corre `pnpm install --frozen-lockfile` (com `ONNXRUNTIME_NODE_INSTALL=skip`), compila o servidor e arranca com `node dist/start.js`, que escolhe o serviço por `HH_SERVICE`.
- **Verificado a 16/12/2026** com um `docker build` (então do `jobs.Dockerfile`, hoje o `app.Dockerfile`): a imagem constrói e `pg_dump --version` e `pg_restore --version` dizem `18.7`. Sem as variáveis, o `jobs` recusa arrancar em `production`, como esperado. Ainda não houve deploy no Railway da imagem única.
- **Verificada a 19/12/2026 a imagem única** (`railway/app.Dockerfile`): `docker build -f railway/app.Dockerfile -t hh-app:check .`; `docker run --rm --entrypoint sh hh-app:check -c 'pg_dump --version; pg_restore --version'` dá `18.7 (Debian 18.7-1.pgdg12+5)` nos dois; o `WORKDIR` é `/app/server`.
- Sem `HH_SERVICE`, `docker run --rm hh-app:check` sai com código 1 e a mensagem "Falta a variável de ambiente HH_SERVICE".
- O PDF do dossiê gera-se dentro da imagem: chamar `renderDossierPdf` de `/app/server/dist/domain/dossier/pdf.js` com um `DossierData` mínimo deu um ficheiro `%PDF-` de 18 453 bytes.
- Manutenção: para atualizar o digest da base ou a versão do cliente, `docker pull node:24-bookworm-slim` e `apt-cache madison postgresql-client-18` dentro da imagem.
- **A versão fixa sai do repositório principal.** O `apt.postgresql.org` guarda só as 3 versões mais recentes de cada pacote (a 17/12/2026: `18.7-1.pgdg12+5`, `18.7-1.pgdg12+2` e `18.6-1.pgdg12+2`). Por isso o Dockerfile junta também o arquivo (`apt-archive.postgresql.org`, que guarda todas as versões, decisão D3), e a versão fixa continua a instalar-se depois de sair do principal. O custo é uns 6 MB de índice a mais em cada build.
- Nenhum serviço usa `RAILPACK_BUILD_CMD` nem `RAILPACK_START_CMD`.
- Sem rede para o repositório PGDG, o build falha. `BACKUP_PG_DUMP_PATH` só serve para apontar para um binário noutro sítio.

## 5. Restauro

Um backup só conta depois de restaurado. Restaurar sempre para uma base **vazia** (o comando recusa uma base com tabelas: `restore_target_not_empty`).

1. Criar uma base vazia (um Postgres novo, ou uma base nova no mesmo servidor). Nunca por cima da de produção.
2. Ter no ambiente: `BACKUP_ENCRYPTION_KEY` (a da data do backup) e `BACKUP_S3_*`. Precisa de rede até ao bucket e até à base de destino. O bucket só se acede pela rede pública (HTTPS), de qualquer lado. A base de produção não tem proxy TCP público: restaurar de dentro do Railway (ou para uma base à qual o terminal chegue).
3. Ter `pg_restore` 18 (ou mais recente) no `PATH`. A imagem única traz-o, por isso o restauro corre dentro do contentor da `api`: `railway ssh --service api --environment <ambiente>`.
4. Escolher a chave: `backups/AAAA/MM/DD.dump.enc` (listar o bucket).
5. Correr:
   `pnpm ops:restore:built --file backups/AAAA/MM/DD.dump.enc --target <DATABASE_URL da base vazia>`
   (por SSH na `api`, onde só há o código compilado).
6. Antes do `pg_restore`, o comando cria o papel `hh_app` (`nologin`) no destino se não existir: o papel é global ao cluster e não vem no dump, e sem ele os GRANT falhariam. Precisa de uma ligação com permissão para criar papéis (`restore_role_failed` se não tiver). O comando descarrega, desencripta bloco a bloco (um byte alterado falha com `backup_decrypt_failed`) e corre `pg_restore --single-transaction --exit-on-error`. Se algo falhar, a base de destino fica vazia.
7. Verificar: contar as linhas das tabelas e comparar com a produção. O teste automático (`server/test/ops/backup-restore.test.ts`) faz isto com o seed.
8. Depois do restauro, `db:app-role:built` para dar palavra-passe ao papel `hh_app` (que o restauro criou sem palavra-passe) na base nova.
9. Repetir de três em três meses (ADR 0003).

## 6. Lista de verificação antes do primeiro dado real

**Pré-requisito, antes do setup: como correr os comandos de operador interativos**
- Os comandos `oauth:connect:built` (interativo: pede que se cole o endereço de retorno), `sync:backfill:built`, `ops:backup:built` e `ops:restore:built` têm de correr **dentro do contentor** do serviço, porque chegam à base pela rede privada. `railway run` corre localmente e não chega a `*.railway.internal`; a base não tem proxy TCP público. Não há forma de os encadear no arranque da `api` (o `oauth:connect` é interativo; os outros são de uma só vez, a pedido).
- **Entra-se no contentor com `railway ssh`** (verificado a 17/12/2026, ADR 0003). A interface do Railway não tem terminal: só tem "Copy SSH Command" (clique direito no serviço), que copia o comando para a CLI.
  - [ ] O João regista uma chave SSH na conta do Railway: `railway ssh keys add` (escolhe uma chave de `~/.ssh`) ou `railway ssh keys github` (importa as do GitHub). `railway ssh keys` lista as registadas. Sem chave, o `railway ssh` não liga.
  - [ ] Entrar na `api`: `railway ssh --service api --environment <ambiente>`. Um comando só: `railway ssh --service api --environment <ambiente> -- <comando>`. Com terminal dos dois lados há PTY, por isso o `oauth:connect:built` funciona.
  - Todos os comandos de operador (`oauth:connect:built`, `sync:backfill:built`, `ops:backup:built`, `ops:restore:built`) correm na `api`: a imagem única traz o `pg_dump` e o `pg_restore` 18. O `db:app-role:built` já corre sozinho no arranque da `api`.
- Para consultas SQL à mão há uma alternativa oficial que não expõe a base: `railway connect <serviço Postgres>` abre um `psql` local por um túnel SSH (usa a mesma chave); com `--tunnel-only` só abre o túnel. Atenção: os dados passam pela máquina de quem liga, por isso em produção só a pedido do João.
- [ ] **CLI atualizada.** A versão local (5.27.2) não tem `railway cron`, `railway postgres` nem `railway config migrate`. O João atualiza-a (`railway upgrade`) antes do ensaio.
- [ ] **Ensaio completo no staging**, na mesma forma que se vai usar em produção: entrar por `railway ssh`, correr `oauth:connect:built` (com as credenciais de uma app de developer da marca ou credenciais falsas, só para ver o fluxo e a mensagem de erro), `sync:backfill:built --brand <marca> --from AAAA-MM-DD`, `ops:backup:built` e o restauro de ensaio (secção 5, com `ops:restore:built`) para uma base vazia. No mesmo ensaio, tentar `railway ssh --service jobs` entre duas execuções, para ficar escrito se dá ou não. Se o ensaio não funcionar, o setup presencial (#36) não pode começar.
- [ ] **Definições gravadas nos serviços até 31/12/2026** (secção 1, "Definições a gravar na interface"), no staging e em produção: cron do `jobs`, builder e caminho do Dockerfile, política de reinício, healthcheck, Serverless desligado e `HH_SERVICE`. Confirmar com um deploy sem `railway.json` na raiz.
- `NODE_ENV` tem de estar definido (`production`) em cada serviço **antes** do primeiro deploy: a imagem não fixa o `NODE_ENV`, por isso define-se nos dois serviços.

**QR10, recuperabilidade**
- [ ] Deploy do `jobs` com o Dockerfile (secção 4) e `pg_dump` 18 na imagem.
- [ ] `BACKUP_*` definidas no `jobs` **e na `api`** (o `ops:backup:built` por SSH corre na `api` e precisa delas; a `BACKUP_DATABASE_URL` só a lê o backup); o `jobs` arranca em `production`. A `api` precisa de um redeploy para as ler.
- [ ] `pnpm ops:backup:built` corre e deixa um ficheiro em `backups/…`.
- [ ] Restauro de ensaio para uma base vazia, com contagens iguais (secção 5).
- [ ] Um restauro com a chave errada falha e deixa a base vazia.
- [ ] Backups nativos do Railway ligados (Pro): no separador Backups do Postgres estão as três agendas (diária, guardada 6 dias; semanal, 27 dias; mensal, 89 dias). Numa base criada antes da passagem a Pro vêm desligadas.
- [ ] PITR ligado no mesmo separador ("Enable PITR"; janela de cerca de 4 semanas). Não vem ligado por omissão.
- [ ] Bucket `backups` criado na região `ams` (ver no separador do bucket; a região não se muda).
- [ ] No dia seguinte, `sistema.job_run` tem o `backup` do dia em `ok`.
- [ ] Chaves antigas e novas no cofre, com datas.
- [ ] **Dead man's switch montado** (ADR 0003): um ping externo que avisa se o `backup` não deixar `ok` em 36 horas. A ausência de `ok` em `sistema.job_run` só se vê se alguém olhar.
- [ ] `BACKUP_HEARTBEAT_URL` (https) definida no `jobs` com o URL do ping, e confirmado que o serviço externo recebe o ping depois do backup. Além disso, o `get_status` mostra `jobs_heartbeat` (batimento de cada execução do cron; `stale` com mais de 35 minutos): confirmar que fica `stale: false`.

**QR3, nada de saúde em logs**
- [ ] `LOG_LEVEL` não é `debug` em produção.
- [ ] Ver os logs do `jobs` e da `api` num dia de uso: só códigos, tamanhos e durações.
- [ ] Os logs do Railway ficam em US West e **guardados 90 dias em todos os planos**, sem forma de os apagar antes (os 30 dias do Pro são só a janela de consulta): confirmar que nada de saúde lá entra. Os logs HTTP guardam o IP de quem faz o pedido.

**QR12, custo**
- [ ] Menos de 10 USD/mês no separador "Usage" ao fim de uma semana (o Pro inclui 20 USD de crédito).

**Segurança e arranque**
- [ ] `NODE_ENV=production` nos dois serviços e `PUBLIC_HOSTNAMES` com o domínio próprio.
- [ ] Domínio próprio com HTTPS e `/health` a responder.
- [ ] Chave do conector e token dos Atalhos novos, só com os hashes no Railway.
- [ ] `hh_app` sem permissões de dono; `arquivo` só acrescenta (`docs/staging.md`, secção 7).
- [ ] Sem proxy TCP público na base de dados.
- [ ] `api` sem "App Sleeping".
- [ ] Nenhum dado gerado na base de produção.

## 7. O que o staging ensinou

- **Railpack.** Não lê o `startCommand` do `railway.json` se o caminho do ficheiro não estiver nas definições do serviço. Já não se usa: os dois serviços constroem pelo Dockerfile e arrancam pelo `CMD` da imagem (`HH_SERVICE`).
- **Cron.** O `cronSchedule` do `jobs` só ficou aplicado com o ficheiro do serviço copiado para `railway.json` **na raiz** no momento do deploy. O `railway environment edit` não aplicou nada.
- **Porquê (verificado a 17/12/2026).** O Railway lê sozinho um `railway.json` na raiz do que se envia, mas o caminho próprio é uma definição que os serviços novos já não podem usar: o Config as Code está descontinuado e acaba a 01/01/2027. O que o ficheiro define vale só para esse deploy. A solução duradoura é gravar tudo no serviço (secção 1, "Definições dos serviços"), e não copiar o ficheiro para a raiz.
- **`onnxruntime-node`.** Define `ONNXRUNTIME_NODE_INSTALL=skip` nos dois serviços, senão o `postinstall` tenta descarregar binários CUDA e o build falha.
- **Sem SSH.** Sem chave SSH registada na conta do Railway não há `railway ssh`, e `railway run` corre localmente (não chega a `*.railway.internal`). A interface não tem terminal. O João regista uma chave SSH na conta (`railway ssh keys add`) e usa `railway ssh --service api`, a pedido dele. As migrações e o papel `hh_app` já correm sozinhos no arranque da `api`; o resto dos comandos de operador corre por SSH.
- **O `ops:restore` e o `ops:backup`** são comandos de operador: correm dentro de um contentor (ou num terminal que chegue à base), não por `railway run`.
- **`NODE_ENV`** tem de ser definida à mão nos dois serviços, antes do deploy (a omissão é `development`). A imagem não fixa o `NODE_ENV`: define-se nos dois serviços, e sem ela o `jobs` corre em `development`.

## 8. Cópia dos originais para o R2: reavaliação

**Proposta**, não implementação. Decisão do João.

Contexto: o ADR 0003 previa uma cópia diária dos originais para o R2 (jurisdição UE). Com o ADR 0008, os originais vivem no Drive partilhado do Workspace do utilizador, e o bucket do Railway deixa de os guardar em produção.

O que já está resolvido sem o R2:
- A **base de dados** (factos, arquivo, derivados) tem backup diário cifrado, com retenção, num bucket separado (secção 4).
- Os originais no Drive têm lixo de 30 dias e versões, mas **o Drive não é um backup** (ADR 0008): um apagão em massa ou uma conta suspensa perdem-nos.

Opções:

| Opção | Prós | Contras |
|---|---|---|
| A. Não copiar (só o Drive) | Zero trabalho e zero custo. Sem segunda cópia de dados de saúde. | Sem backup independente dos originais. Uma suspensão da conta Google perde-os. |
| B. Copiar para o bucket de backups que já existe | Sem novo fornecedor. Reaproveita o cliente S3 e a chave. | O bucket está no Railway (a mesma plataforma que se quer proteger). |
| C. R2 com jurisdição UE (o plano do ADR 0003) | Fornecedor independente. 10 GB gratuitos. | Mais um sub-processador com dados de saúde, mais uma conta e uma chave. Cifra com a chave nossa ou com `age` (ADR 0003). |

**Recomendação:** B agora (o volume são centenas de PDF e fotografias, abaixo de 1 GB), com os originais cifrados com a `BACKUP_ENCRYPTION_KEY` antes de saírem do Drive, e reavaliar o R2 se o Salvador aceitar um segundo fornecedor ou se o bucket do Railway falhar numa verificação. Só avançar depois do primeiro mês de dados reais, com o restauro dos backups da base de dados já ensaiado.
