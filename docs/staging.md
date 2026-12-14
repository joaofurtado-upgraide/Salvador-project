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
| `PORT` | o Railway define | n/a | Não definir à mão. |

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
4. **`jobs`.** Ao fim de 15 minutos há linhas em `sistema.job_run` (ver `SELECT job, day, status, error_code FROM sistema.job_run ORDER BY created_at DESC LIMIT 10;`). Nesta iteração as tarefas só se registam como `skipped` / `not_implemented`, nas horas certas de Lisboa (03:45, 05:00, 06:30 a 11:00, 13:00).
5. Seguir `docs/validacao-iphone.md`.

## Incertezas a confirmar no primeiro deploy

- Os nomes dos campos de `railway/*.json` foram conferidos com o esquema oficial (`https://railway.com/railway.schema.json`, lido a 14/12/2026). O `builder: "RAILPACK"` está marcado como **experimental** nesse esquema; se falhar, trocar por `NIXPACKS`.
- O Railpack pode ou não incluir devDependencies na imagem final; por isso a produção usa só `node dist/...`.
- Um serviço com `cronSchedule` corre o `startCommand` e tem de terminar: o `jobs` fecha o pool e sai (código 0, ou 1 em erro; timeout global de 10 minutos).
- O Railway só aplica o ficheiro de configuração ao serviço se o caminho estiver indicado nas definições.
