# Spec: Iteração 4 — Dados reais e setup (parte de código)

- Estado: Concluída em código (commit d8f2074, 17/12/2026); falta o setup presencial (#1, #36)
- Data: 2026-12-15
- Issues: #30 [D1], #31 [INF-7], #32 [INF-8], #33 [SEC-1], #34 [E6], #35 [C6]. Fora desta spec: #1 [Q-1] (perguntas) e #36 [SETUP-1] (setup presencial), que não são código.
- Fontes:
  - ADR 0004 (APIs, regra de fonte, janelas de sincronização, nota do Salvador e decisões de 15/12/2026);
  - ADR 0003 (produção, backups);
  - ADR 0008 (Drive, `Entrada`, `changes.list`);
  - ADR 0007 (dossiê, download no artefacto);
  - ADR 0002 (ferramentas, rotação da chave);
  - `docs/requisitos.md`.

Autoridade para a iteração 4. Ordem de prevalência: issue do GitHub, esta spec, ADR.

## Global Constraints

Continuam a valer as regras das iterações 0 a 3 (pontos 1 a 27). Resumo:
- PT-PT nos textos;
- versões fixas;
- nada de dados de saúde em logs;
- segredos só em variáveis de ambiente;
- escrita só por casos de uso com `runWrite`;
- números de SQL;
- "hoje" em Lisboa;
- sem rede nos testes;
- **sem commits**;
- nunca `railway up` nem `railway variables set`.

Mais estas, novas:

28. **Sem dados reais em desenvolvimento.** Os clientes da Whoop e da Oura testam-se contra servidores HTTP falsos locais que servem respostas no formato das APIs v2, construídas a partir do gerador (`server/src/seed/whoop.ts`, `oura.ts`). Nenhum teste chama as APIs reais. As credenciais OAuth reais só existem em produção, no setup.
29. **Tokens OAuth encriptados.** Access e refresh tokens ficam encriptados na base de dados com AES-256-GCM. A chave vem de `TOKEN_ENCRYPTION_KEY` (32 bytes em base64) e a rotação está documentada. O refresh faz-se dentro de uma transação que grava o refresh token novo antes de o usar. Nunca há dois refresh em paralelo para a mesma ligação (lock).
30. **A Oura entra como a Whoop.** A restrição dos termos da Oura não bloqueia (decisão do João de 15/12/2026, ADR 0004: um só utilizador, risco assumido). `OURA_ENABLED` é só um interruptor de emergência, `true` por omissão, para desligar a Oura sem deploy se a Oura revogar o acesso. O repositório `mitchhankins01/oura-ring-mcp` pode servir de referência de leitura, mas não tem licença: não se copia código dele.
31. **O dossiê só leva dados** (G5): tabelas com a origem de cada valor, nenhuma interpretação, nenhuma frase da AI.

---

## Task 1: Ligações OAuth (base para D1)

**Ficheiros:**
- `server/src/oauth/`: `crypto.ts`, `connections.ts`, `whoop-oauth.ts`, `oura-oauth.ts`;
- CLI de operador `oauth:connect` (o fluxo que o Salvador já usa: URL de autorização, colar o URL de retorno, troca por tokens), sem rotas HTTP;
- migração `0017_connections.sql`;
- `get_status`;
- testes.

**Requisitos:**
1. **Tabela `sistema.connection`.** Colunas: `brand`, estado (`connected | needs_relogin | disconnected`), scopes, tokens encriptados, `expires_at`, `updated_at`. O `hh_app` não apaga ligações (sem DELETE).
2. **`oauth:connect <whoop|oura>`** (CLI de operador, decisão do João de 15/12/2026: o fluxo que o Salvador já usa, sem rotas HTTP, sem tabela de `state` e sem `SETUP_TOKEN`). Gera um `state` aleatório com pelo menos 8 caracteres (Whoop) e PKCE (Oura), imprime o URL de autorização da marca e pede que se cole o URL de retorno completo. Valida o `state` (e o `code_verifier` na Oura), troca o `code` por tokens e grava-os encriptados. Mensagens em PT-PT, sem tokens nem detalhes técnicos no ecrã nem nos logs. O `redirect_uri` é configurável por marca (`WHOOP_REDIRECT_URI`, `OURA_REDIRECT_URI`) e tem de ser igual ao registado na app da marca; não precisa de servir nenhuma página. Scopes:
   - Whoop: `read:recovery read:cycles read:sleep read:workout read:body_measurement read:profile offline`.
   - Oura: `daily spo2 heart_health workout personal`.
3. Religar uma marca (`needs_relogin`) é correr o mesmo comando outra vez; substitui os tokens e volta a `connected`.
4. **`getAccessToken(brand)`.** Faz o refresh quando faltam menos de 5 minutos para expirar:
   - corre com lock (advisory) por marca;
   - grava o refresh token novo antes de devolver o access token;
   - um erro `invalid_grant` passa a ligação a `needs_relogin`.
5. **`get_status`** mostra o estado de cada ligação e a última sincronização com sucesso. O Claude avisa quando é preciso voltar a ligar.
6. Os URLs das marcas são configuráveis, para os testes apontarem para servidores falsos.

## Task 2: [D1] Sincronização da Whoop

**Ficheiros:**
- `server/src/sync/whoop.ts`: cliente v2, paginação `nextToken`, máximo de 25 por página;
- `server/src/sync/normalize-whoop.ts`;
- o job `sync_wearables`;
- testes com servidor falso.

**Requisitos:**
1. **Endpoints:** `/v2/recovery`, `/v2/cycle`, `/v2/activity/sleep`, `/v2/activity/workout`, `/v2/user/measurement/body`, com filtros `start`/`end`. O bruto de cada página vai para `arquivo.raw_sync` (`ingestRawSync`).
2. **Normalização para o "dia"**, que é a data local em que ele acordou. Reutiliza a lógica que o gerador já usa (`server/src/seed/normalize.ts`), extraída para `domain` se for preciso. As métricas diárias passam por `upsertDailyMetrics` com a regra de fonte (`source-rule.ts`), e os treinos por `upsertWorkouts`. A temperatura entra como desvio.
3. **Janelas** (Lisboa): 05:00 (fecha o dia anterior), de 15 em 15 minutos entre as 06:30 e as 11:00 (noite), e 13:00. Em cada execução a janela pedida vai dos últimos 3 dias até agora, o que torna o job idempotente e recupera falhas. Respeita o limite de taxa: 100 pedidos por minuto, com backoff em 429.
4. A ligação em `needs_relogin` regista `skipped` com o código `needs_relogin` uma vez por dia.
5. **Histórico no setup:** `pnpm sync:backfill --brand whoop --from AAAA-MM-DD`, em blocos de 30 dias.

## Task 3: [D1] Sincronização da Oura (com o interruptor `OURA_ENABLED`)

**Ficheiros:** `server/src/sync/oura.ts`, `server/src/sync/normalize-oura.ts` e testes.

**Requisitos:**
1. **Endpoints:** `/v2/usercollection/` `sleep`, `daily_sleep`, `daily_readiness`, `daily_spo2`, `daily_activity`, `daily_stress` e `workout`. Paginação com `next_token`. O bruto vai para `arquivo.raw_sync`.
2. **Testes de contrato aos parâmetros de data** de cada endpoint (decisão de 15/12/2026). Os endpoints usam `start_date`/`end_date`, mas `heartrate` usa `start_datetime`/`end_datetime`. Os testes cobrem o comportamento no limite de `end_date`, se é inclusivo ou exclusivo. O servidor falso documenta o que se assume, e o ADR 0004 regista que é preciso confirmar no primeiro uso real.
3. Usa a mesma normalização e a mesma regra de fonte da Whoop. O HRV médio entre as duas marcas só entra quando as duas fontes existem. O Readiness nunca se mistura com o Recovery.
4. Com `OURA_ENABLED=false`:
   - o job não chama a Oura;
   - `start` devolve 404;
   - `get_status` diz "Oura desligada".

## Task 4: [D1] `set_metric_source`

**Requisitos:** uma ferramenta de escrita com "Always ask" e QR2, que define por métrica física comparável a fonte usada: `average | whoop | oura`.
- Valida contra o catálogo: só métricas físicas, nunca scores de marca.
- Recalcula as métricas diárias afetadas a partir do valor de cada fonte guardado (QR4), sem voltar a pedir às APIs.
- `list_metrics` mostra a fonte configurada.

## Task 5: [INF-7] Produção: backups, restauro e rotação

**Ficheiros:**
- `server/src/ops/backup.ts`: job diário;
- `server/src/ops/restore.ts`: CLI;
- `docs/producao.md`;
- testes.

**Requisitos:**
1. **Backup diário às 03:30.**
   - Faz `pg_dump` em formato custom e encripta com AES-256-GCM, com a chave `BACKUP_ENCRYPTION_KEY`, diferente da dos tokens.
   - Envia para o bucket de backups (driver `s3`, prefixo `backups/AAAA/MM/DD.dump.enc`).
   - Guarda 30 diários e 12 mensais.
   - Regista o tamanho e a duração; nunca o conteúdo.
   - O binário `pg_dump` tem de existir na imagem do `jobs` (Railpack/nixpacks: documentar o pacote). O teste usa o `pg_dump` do contentor de teste, ou fica marcado como teste de integração com Docker.
2. **Restauro.** `pnpm ops:restore --file <chave> --target <DATABASE_URL>` descarrega, desencripta e corre `pg_restore` para uma base vazia. Um teste faz backup e restauro de uma base com o seed e compara contagens (QR10).
3. **`docs/producao.md`:** criação do ambiente de produção (Railway Pro, região UE, domínio próprio), variáveis por serviço, rotação da chave do conector e da chave dos Atalhos (cerca de 10 minutos), rotação das chaves de encriptação, procedimento de restauro e lista de verificação antes do primeiro dado real (QR10, QR3, QR12).
4. A cópia para o R2 fica reavaliada no documento: proposta, não implementação.

## Task 6: [INF-8] Pasta `Entrada` no Drive

**Ficheiros:** `server/src/store/drive-inbox.ts`, o job `drive_inbox` e testes contra o Drive falso.

**Requisitos:**
1. De 15 em 15 minutos, o job lê `changes.list` (o token de página fica guardado em `sistema`) sobre a pasta `Entrada` do Drive partilhado. Cada ficheiro novo passa por `ingestOriginal`, como no D3: SHA-256, duplicados e leitura. Depois de guardado no sítio definitivo, sai de `Entrada`.
2. **Original no lixo:** se um original conhecido aparece com `trashed=true`, o servidor repõe-no (`trashed=false`) e regista o caso no `audit_log`.
3. Só corre com `ORIGINAL_STORE=drive`.

## Task 7: [E6] Dossiê para o médico

**Ficheiros:**
- `server/src/domain/dossier/`: `data.ts` (`get_dossier_data`), `pdf.ts` (template pdfmake partilhado) e `i18n.ts` (PT, EN, ES e FR);
- as ferramentas `get_dossier_data` e `build_dossier`;
- a rota `GET /v1/dossier/:token`;
- o download no artefacto;
- testes.

**Requisitos:**
1. **`get_dossier_data(specialty, from, to, language)`.** Junta:
   - capa: nome, idade e médico;
   - medicação e suplementos atuais, com as mudanças no período;
   - análises por data e laboratório, com valor, unidade, referência e o estado face à referência do laboratório;
   - Whoop e Oura em médias mensais, por métrica e por marca, sem misturar scores;
   - medições.

   Cada valor leva a origem. Tudo vem de SQL e não há texto da AI.
2. **`build_dossier`** é uma escrita sem efeito clínico. Gera o PDF com pdfmake (versão fixa, fontes embutidas), guarda-o como derivado e devolve uma ligação assinada válida 15 minutos (HMAC, `DOSSIER_LINK_KEY`).
3. **Língua (QR11)** vem da língua do médico, ou do pedido. Os títulos e cabeçalhos vêm de `i18n.ts`, e os nomes dos marcadores do dicionário.
4. **Teste G5:** o PDF gerado com o seed não contém palavras da lista da guarda da frase do dia, nem texto de `derivados.daily_insight`.
5. **Artefacto:** um botão "Dossiê" no ecrã Análises, que chama `build_dossier` e abre a ligação. A capacidade `downloads` segue a referência da plataforma, ou a ligação se esta não existir.

## Task 8: [C6] Médicos e email

**Requisitos:**
1. **`upsert_doctor`** é uma escrita com "Always ask": nome, especialidade, língua, email e clínica, com deduplicação por nome normalizado e especialidade.
2. **`get_profile`** passa a mostrar a lista de médicos.
3. As instruções do servidor dizem ao Claude como redigir o email:
   - na língua do médico;
   - só com factos;
   - sem o enviar;
   - com a ligação do dossiê se o utilizador a pediu.

## Task 9: [SEC-1] Textos de privacidade e consentimento

**Ficheiros:** `docs/legal/consentimento.md` e `docs/legal/politica-privacidade.md`.

**Requisitos:** rascunhos em PT-PT, marcados "Rascunho, não é parecer jurídico". Têm de cobrir:
- os dados tratados;
- as finalidades;
- os subcontratantes (Anthropic, Railway, Google, Whoop, Oura e, se aceite, Voyage);
- a região;
- a retenção;
- os direitos;
- a revogação.

Não há pedido à Oura (decisão de 15/12/2026, ADR 0004). Não há nomes reais: usa placeholders.

---

## Fim da iteração

Em código:
- todas as tarefas revistas;
- suite verde, com lint, formato e tipos limpos;
- `docs/producao.md` e `docs/legal/` em rascunho.

O resto da iteração 4 (#1, #36) é presencial e depende do Salvador e do setup.
