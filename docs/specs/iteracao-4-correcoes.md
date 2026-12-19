# Spec: Iteração 4, correções (operação no Railway e pontos adiados)

- Estado: **Aceite pelo João a 17/12/2026** (decisões D1 a D4), em execução. Adota as recomendações da verificação de 17/12/2026 (`0000-resumo.md`, secção "Verificações de 17/12/2026"; ADR 0003, secção "Verificação de operação no Railway").
- Data: 2026-12-17
- Prazo duro: **31/12/2026**. A 01/01/2027 o Railway deixa de ler o `railway.json`.
- Issues: #3 [INF-2], #31 [INF-7], #34 [E6], #6 [INF-5] (guião).
- Fontes:
  - ADR 0003, verificação de 17/12/2026: Config as Code, SSH, PGDG, cópias nativas;
  - `docs/producao.md` e `docs/staging.md`;
  - `.superpowers/sdd/iteracao-4/progress.md` (linhas `minor (deferred)`);
  - `.superpowers/sdd/iteracao-4/final-review.md`;
  - `.superpowers/sdd/auditoria-issues.md`.

Autoridade para estas correções. Ordem de prevalência: issue do GitHub, esta spec, ADR.

## Decisões que esta spec assume (aceites pelo João a 17/12/2026)

| # | Decisão | Alternativa | Custo se estiver errada |
|---|---|---|---|
| D1 | A `api` e o `jobs` usam **a mesma imagem Dockerfile** (opção A do ADR 0003). O serviço escolhe o que corre pela variável `HH_SERVICE`. | B: um serviço `ops` temporário com a imagem do `jobs`. | Task 1 muda; os comandos de operador ficam num serviço à parte. |
| D2 | Migrações e papel `hh_app` correm no arranque da `api` em todos os ambientes. O seed corre só no staging. Acaba o `preDeployCommand`, que também deixaria de ser lido a 01/01. | Gravar o pre-deploy à mão na interface de cada serviço. | Cerca de 2 s a mais em cada arranque. |
| D3 | O PGDG fica com o arquivo (`apt-archive.postgresql.org`) como segunda fonte, e a versão continua fixa. | Não fixar a versão menor. | Uns 6 MB de índice a mais em cada build. |
| D4 | Sinal de vida do `jobs`: cada execução do cron grava um batimento. O `get_status` mostra quando o cron parou. O backup bem-sucedido chama um URL externo opcional (dead man's switch). | Só o URL externo. | Sem aviso dentro do Claude quando o cron parar. |

## Global Constraints

Continuam a valer as regras das iterações 0 a 4 (pontos 1 a 31): PT-PT nos textos, versões fixas, nada de dados de saúde em logs, segredos só em variáveis de ambiente, escrita só com `runWrite`, sem rede nos testes, **sem commits**, e nunca `railway up` nem `railway variables set` sem pedido explícito do João.

Mais estas, novas:

32. **Nada de configuração de serviço em ficheiros do Railway.** Depois desta spec, o comportamento de cada serviço depende só da imagem e das variáveis de ambiente. A única exceção é o que só se pode definir na interface (cron, healthcheck, reinício, Serverless), e isso fica numa tabela em `docs/producao.md`, com o valor exato a gravar.
33. **Arranque que falha cedo.** Se `HH_SERVICE` faltar ou tiver um valor desconhecido, o contentor sai com código diferente de 0 e uma mensagem que diz a variável em falta. Nunca arranca a `api` por omissão.
34. **Os comandos de operador funcionam por `railway ssh --service api`.** `oauth:connect`, `sync:backfill`, `ops:backup` e `ops:restore` correm dentro do contentor da `api` sem instalar nada.

---

## Task 1: Imagem única para a `api` e o `jobs` (D1, D2, D3)

1. `railway/app.Dockerfile` substitui `railway/jobs.Dockerfile`. Mantém a mesma base fixa por digest, o `postgresql-client-18` fixo e `ONNXRUNTIME_NODE_INSTALL=skip`. A instalação passa a incluir o arquivo do PGDG como segunda fonte (o bloco testado está no ADR 0003, Proposta 3), com `pg_dump --version` verificado no build. `NODE_ENV` nunca se fixa na imagem.
2. Um ponto de entrada único, `server/src/start.ts` (compilado para `dist/start.js`), é o `CMD` da imagem:
   - `HH_SERVICE=api`: migra com `MIGRATION_DATABASE_URL`, aplica o papel `hh_app`, corre o seed só se `NODE_ENV=staging`, e depois arranca a API no mesmo processo. Cada passo regista só o nome e o resultado no log, sem dados.
   - `HH_SERVICE=jobs`: corre uma vez a lógica de `dist/jobs.js` e termina.
   - Qualquer outro valor, ou a variável em falta, faz sair com código 1 (constraint 33).
   - Se um passo falhar (migração, papel ou seed), a API não arranca e o processo sai com código diferente de 0. O Railway reinicia segundo a política gravada.
3. Os scripts `*:built` de `server/package.json` continuam a existir e funcionam dentro da imagem (constraint 34). Um teste confirma que `pg_dump` e `pg_restore` 18 estão no `PATH` da imagem: um teste de build documentado em `docs/producao.md` e corrido localmente, não no CI.
4. O `.dockerignore` mantém as fontes do pdfmake (`node_modules/pdfmake/build/fonts` ou equivalente) necessárias ao dossiê. Um teste gera um PDF a partir da árvore construída pela imagem, ou o passo fica documentado e verificado à mão.
5. `railway/api.json` e `railway/jobs.json` passam a referir `railway/app.Dockerfile` enquanto o Config as Code ainda for lido. Ficam marcados para remover depois de a Task 4 estar verificada.
6. Testes: um teste por valor de `HH_SERVICE`, com os passos simulados; a ordem dos passos; o seed só no staging; falha cedo; a falha de um passo impede a API de arrancar.

## Task 2: Sinal de vida do `jobs` e dead man's switch (D4)

1. Cada execução de `jobs` grava `sistema.client_heartbeat` com `client = 'jobs'`, mesmo que nenhum job tenha nada a fazer. O `CHECK` da tabela é alargado por uma migração nova, se for preciso.
2. O `get_status` ganha `jobs_heartbeat: { last_seen_at, stale }`. Fica `stale` com mais de 35 minutos sem batimento, ou quando nunca houve batimento. As instruções do servidor dizem ao Claude para avisar quando estiver `stale`. O snapshot das ferramentas é atualizado.
3. `BACKUP_HEARTBEAT_URL` é opcional, validado como https. Depois de um backup bem-sucedido, o job faz um `GET` sem corpo nem parâmetros, com timeout de 10 s. Se o ping falhar, isso fica registado sem fazer falhar o backup. Sem a variável, não faz nada. Fica documentado em `docs/producao.md`, com a caixa da lista de verificação.
4. O artefacto mostra o aviso no ecrã Hoje quando o `jobs` estiver parado. Se isso pedir uma ferramenta nova no manifesto, fica para depois e regista-se.
5. Testes: batimento gravado em cada execução; limiar de 35 minutos na hora de Lisboa; ping só em caso de sucesso e sem dados; falha do ping não afeta o backup.

## Task 3: Pontos adiados com risco real

Cada ponto tem teste. A origem está entre parênteses.

1. **Auditoria de erro perdida em `juntarEGravar`** (final N1): quando o upsert falha, a linha de auditoria `error` fica gravada fora da transação abortada.
2. **Auditoria `rejected` a cada 15 minutos** (Task 1 e Task 2): uma ligação `not_connected` ou `needs_relogin`, ou um 401 persistente, regista-se uma vez por mudança de estado e não em cada execução. O `get_status` continua a mostrá-lo.
3. **Ciclo de reposições do Drive sem limite** (Task 6): há um limite por execução e o `shouldStop` é respeitado. Um original que falha N vezes seguidas (N = 5) fica `failed` e aparece no `get_status`, em vez de se repetir para sempre.
4. **Dossiê** (Task 7):
   - o `sha256` passa a ser verificado ao servir, e um valor diferente dá 404 com registo sem dados;
   - há um teste que corta de facto pelos tetos de 5000 medições e de 2000 mudanças e vê o aviso no PDF.
5. **`BACKUP_PG_DUMP_PATH` passa para o `config.ts`** e o `Buffer.concat` quadrático do desencriptador é substituído (Task 5).
6. **O mesmo treino entra uma vez por marca** (Task 3): não se corrige, porque hoje não há leitor. Fica documentado no ADR 0004.

## Task 4: Definições dos serviços e documentação (prazo 31/12/2026)

1. `docs/producao.md` tem uma tabela "Definições a gravar na interface" por serviço, com o valor exato:
   - **`api`:** healthcheck `/health` com 60 s, reinício `ON_FAILURE` com 5 tentativas, Serverless desligado, builder Dockerfile em `railway/app.Dockerfile`;
   - **`jobs`:** cron `*/15 * * * *`, reinício `NEVER`, o mesmo builder;
   - as variáveis `HH_SERVICE` de cada serviço.
2. `docs/staging.md` tem o procedimento de migração do staging, por esta ordem:
   - gravar as definições na interface;
   - definir `HH_SERVICE` e as variáveis novas (`NODE_ENV=staging` no `jobs`, `DOSSIER_LINK_KEY`, `TOKEN_ENCRYPTION_KEY`);
   - deploy sem `railway.json` na raiz;
   - verificar o cron (batimento no `get_status` 15 minutos depois), `/health`, `tools/list` e um `ops:backup` por SSH para o bucket de teste;
   - só depois apagar `railway/*.json`.
3. Limpezas de texto adiadas:
   - restos de `preDeployCommand` em `docs/staging.md` (N2);
   - comentário solto em `jobs.ts` (N3);
   - ADR 0004 diz 7 dias onde o código usa 3;
   - `get_status` com linhas antigas de `midday_sync` no staging, documentado como esperado;
   - no `0000-resumo.md`, o risco 5 corrigido (os 30 dias contam depois de apagar; o DPA da API sem categorias especiais).

## Task 5: Guião de validação alargado (#6 e issues que dependem do cliente)

1. `docs/validacao-iphone.md` ganha uma secção "Conversa sobre o staging", com um passo por critério que só o cliente prova, e uma caixa de resultado em cada passo:
   - #4: o conector adicionado e as `instructions` recebidas;
   - #8: a resposta começa pelo número;
   - #9 e #12: pede autorização e repete antes de gravar;
   - #15: a rapamicina com fontes;
   - #16: interações com consulta a `get_supplements` e `get_profile`;
   - #21: frase do dia, depois de a `ANTHROPIC_API_KEY` estar no staging;
   - #34: abrir o dossiê pelo artefacto;
   - #35: email ao médico redigido sem envio.
2. Para cada passo, o guião diz a frase a dizer por voz, o resultado esperado e a issue que fecha.
3. O guião diz como medir o p95 do QR7 a partir dos logs da `api`, que já registam a duração sem dados.

## Fora desta spec (ações do João, não são código)

- Definir a `ANTHROPIC_API_KEY` no staging.
- Correr `railway upgrade` (a CLI 5.27.2 está desatualizada).
- Registar a chave SSH com `railway ssh keys add`.
- Fazer push do ramo e ver o CI verde (#2, #28).
- Decidir sobre o DPA da API da Anthropic, a rotina de limpeza das conversas e a política de região do Drive (`0000-resumo.md`).
- Assinar o DPA do Railway por DocuSign.

## Fim das correções

- Todas as tasks revistas. Suite verde, com lint, formato e tipos limpos.
- Imagem construída localmente, com `pg_dump --version` 18 e um PDF gerado dentro dela.
- Staging migrado segundo a Task 4 antes de 31/12/2026, com pedido explícito do João para o deploy e para as variáveis. Verificado com o batimento do `jobs`, `/health`, `tools/list` e um `ops:backup` por SSH.
- `railway/*.json` removidos depois dessa verificação.
