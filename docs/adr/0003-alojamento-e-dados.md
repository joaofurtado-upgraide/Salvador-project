# 0003. Alojamento, base de dados, ficheiros, encriptação e backups

- Estado: Proposta
- Data: 2026-12-14
- Requisitos relacionados: D1, D2, D3, D4, D5, S1, S2, S3, S4, C3, C4, E5, E6; secção 7 (arquitetura), fluxos 1, 4, 5 e 6; secção 9 (dados e segurança mínima)

## Contexto

O servidor ("o brain") é a única peça que construímos e a única que guarda dados. Tem de:

- guardar a base de dados com as entidades da secção 9 e o arquivo dos ficheiros originais (PDF, fotos);
- separar duas camadas (D2): **arquivo** (tudo o que entra, tal e qual) e **factos confirmados** (o que a AI usa como verdade);
- correr tarefas agendadas: sincronização Whoop/Oura de madrugada e a meio do dia (fluxo 1), frase do dia às 7h (fluxo 6; a hora muda, ver "Tarefas agendadas"), e a cópia de segurança;
- cumprir a "segurança mínima": um único utilizador, **dados encriptados em repouso** e **cópia de segurança diária**.

Restrições:

- **Dados de saúde de uma pessoa em Portugal.** São uma categoria especial (art. 9.º do RGPD). Queremos região de alojamento na UE e o mínimo de cópias fora dela.
- **Um utilizador.** O volume é minúsculo (estimativa: base de dados abaixo de 200 MB, ficheiros abaixo de 5 GB ao fim de anos). Custo e escala não decidem nada; simplicidade, durabilidade e privacidade decidem.
- **Prazo.** Demo antes de 24/12/2026. A demo corre com dados fictícios e o artefacto "não depende do servidor" (E7), por isso o alojamento tem pouco risco direto para a demo; o que conta é não atrasar o setup com dados reais que vem a seguir.
- **O documento de requisitos já propõe o Railway**, e o servidor tem de sobreviver a uma eventual passagem a app própria.
- O ADR 0005 (leitura de documentos e RAG) pode precisar de pgvector. Este ADR não decide o RAG; só garante que a opção fica aberta.

O que pesquisámos e que muda a proposta inicial (detalhe e links nas Fontes):

1. **No plano Hobby do Railway não há backups nativos.** A documentação não o diz, mas um funcionário do Railway confirmou-o a 19/11/2026: "On Hobby, creating volume backups (manual or scheduled) and restoring from a backup are not available." e "Volume backups require the Pro plan." Segundo a conta de suporte do Railway, o mesmo vale para o point-in-time recovery (PITR).
2. **Os backups nativos do Railway não saem do Railway.** Ficam na mesma região, só se restauram no mesmo projeto e ambiente, não há exportação, e "wiping a volume deletes all backups". Os buckets não têm backups automáticos nem versões.
3. **Encriptação em repouso existe por defeito em todos os planos** (AES-256, chaves geridas pelo Railway, sem chaves do cliente), para volumes, backups e buckets.
4. **Região UE existe** (EU West, Amesterdão; buckets em `ams`), mas os **logs ficam sempre em US West**, o Railway **não dá compromisso contratual de tratamento só na UE**, e o DPA público declara "Sensitive Data or Special Categories of Data: None" e não é alterado para nenhum cliente. O BAA (HIPAA) só existe no Enterprise, com mínimo de 1000 USD/mês.
5. **A imagem Postgres do Railway já inclui pgvector** (e pg_cron), ativável com `CREATE EXTENSION vector;`. Confirmado na revisão cruzada de 14/12/2026 em duas fontes primárias: a documentação ("Railway's Postgres image ships the modules that come with PostgreSQL and these extensions", com pgvector, PostGIS, pgaudit, pg_cron e pgmq na tabela) e o `Dockerfile` da imagem `postgres-ssl`, que instala `postgresql-<versão>-pgvector` desde 13/03/2026 e o pg_cron desde 07/12/2026. Os módulos que vêm com o PostgreSQL incluem o `unaccent`, que o ADR 0005 pede. Os guias de RAG do próprio Railway ainda dizem "Railway's standard Postgres image does not include pgvector" e mandam usar o template "Deploy pgvector" (`railway.com/deploy/3jJFCA`, imagem `pgvector/pgvector`, de um autor da comunidade): estão desatualizados. Esse template corre outra imagem, que o Railway não mantém; o PITR nativo assenta no pgBackRest que vem na imagem oficial, por isso é de esperar que não funcione lá (não testado). Não o usamos. No primeiro deploy, confirmar com `SELECT name, default_version FROM pg_available_extensions WHERE name IN ('vector', 'unaccent');`. Uma base de dados criada há mais tempo pode precisar de um redeploy para apanhar a imagem atual.
6. **Os crons do Railway** são em UTC, com intervalo mínimo de 5 minutos, sem precisão ao minuto, e uma execução que não termine faz saltar as seguintes.

## Opções consideradas

### Opção A — Railway tudo-em-um (serviço + Postgres + Bucket) com cópia externa encriptada

Um projeto Railway na região EU West (Amesterdão) com: o serviço da API (MCP + REST), o Postgres do template oficial, um Storage Bucket S3-compatível para os originais, e um serviço cron. Os backups nativos (plano Pro) são a primeira linha; uma cópia diária encriptada por nós vai para fora do Railway (Cloudflare R2 com jurisdição UE).

- **Prós.** É o que o documento propõe. Uma só plataforma, uma fatura, deploy por `git push`. Postgres com pgvector na mesma imagem. Bucket a 0,015 USD/GB-mês com egress e operações gratuitas, privado, com URLs pré-assinados. Cron nativo com expressão crontab. Encriptação em repouso por defeito. Região UE para serviços, volumes, backups, PITR e buckets.
- **Contras.** Backups nativos só no Pro (20 USD/mês) e presos ao projeto. Logs em US West. Sem compromisso contratual UE e DPA sem categorias especiais. Buckets sem versões, sem SSE configurável e sem backups. Sem SLA no Hobby e no Pro. Postgres é um nó único mantido pelo Railway (não é um serviço gerido com alta disponibilidade).
- **Custo.** Demo: Hobby, cerca de 5 USD/mês. Dados reais: Pro, cerca de 20 USD/mês (o consumo estimado de 4 a 7 USD cabe nos 20 USD de crédito incluído). R2: 0 USD (abaixo dos 10 GB gratuitos).
- **Esforço.** O mais baixo das quatro opções. O trabalho extra é o job de backup externo (um script com `pg_dump`, encriptação e upload) e o teste de restauro.
- **Risco para a demo.** Baixo.

### Opção B — Fly.io (Machines + Managed Postgres + volume ou Tigris)

- **Prós.** Regiões UE com Managed Postgres (Amesterdão, Frankfurt). Managed Postgres com alta disponibilidade, backups automáticos, encriptação em repouso e em trânsito e pgvector, a partir de 4 USD/mês (plano Developer: 256 MB, 1 a 5 GB). Volumes encriptados por defeito com snapshots diários automáticos (5 dias por defeito, configurável de 1 a 60).
- **Contras.** Não há cron nativo com crontab: ou "scheduled machines" com granularidade hora/dia/semana/mês, ou instalamos Supercronic/Cron Manager. Mais peças para configurar (`fly.toml`, Machines, IPs). O plano Developer do Postgres não tem pooling nem suporte. Contraria o documento de requisitos sem ganho claro em privacidade (também é fornecedor americano).
- **Custo.** Cerca de 9 a 11 USD/mês (Machine 512 MB 4,39 + Postgres 4 + volume 0,15/GB + snapshots 0,08/GB com 10 GB grátis + IPv4 dedicado opcional 2).
- **Risco para a demo.** Médio: plataforma nova para a equipa e crons por montar.

### Opção C — Supabase (Postgres + Storage geridos) com o servidor MCP no Railway

- **Prós.** Postgres gerido em região UE específica (Frankfurt, Paris, Estocolmo) com backups diários retidos 7 dias incluídos no Pro, Storage de ficheiros integrado (100 GB), DPA disponível. É a opção com melhor história de "base de dados gerida".
- **Contras.** O plano gratuito não serve (sem backups, pausa após 1 semana de inatividade). O servidor MCP e os crons continuam a precisar de alojamento próprio, por isso ficam duas plataformas, duas contas e dois conjuntos de segredos. PITR custa mais 100 USD/mês. O add-on HIPAA só existe no plano Team. A documentação de RGPD avisa que backups, logs e sub-processadores podem afetar a residência dos dados.
- **Custo.** Cerca de 30 USD/mês (Supabase Pro 25 + Railway Hobby 5).
- **Risco para a demo.** Baixo a médio (mais integração, mas tecnologia conhecida).

### Opção D — Cloudflare (Workers + D1/SQLite + R2)

- **Prós.** O mais barato (Workers Paid, 5 USD/mês, inclui D1 e Cron Triggers; R2 com 10 GB gratuitos). É a melhor resposta à residência: D1 e R2 aceitam **jurisdição UE** definida na criação, que garante onde os dados são guardados. D1 tem Time Travel (restauro a qualquer minuto dos últimos 30 dias, sempre ligado, sem custo). R2 encripta tudo em repouso com AES-256.
- **Contras.** Muda o modelo de execução: Workers não são contentores (sem `pg_dump`, sem bibliotecas nativas de PDF, limites de CPU por invocação), o que pesa na leitura de documentos e na geração do dossiê em PDF. D1 é SQLite: sem pgvector (o RAG teria de usar outro produto), sem Postgres para uma futura app. Contraria o documento de requisitos e a experiência da equipa.
- **Custo.** Cerca de 5 USD/mês.
- **Risco para a demo.** Alto: reescrever o servidor para outro runtime a dez dias do prazo.

Também vimos o **Render** (Frankfurt; serviço web 7 USD + Postgres 6 USD + 0,30 USD/GB, PITR de 3 dias, crons faturados ao minuto, cerca de 14 a 16 USD/mês). É equivalente ao Railway, mais caro e sem vantagem que justifique sair da proposta; não avaliámos o armazenamento de ficheiros no Render.

### Comparação rápida

| Critério | A Railway | B Fly.io | C Supabase + Railway | D Cloudflare |
|---|---|---|---|---|
| Região UE | Amesterdão | Amesterdão, Frankfurt | Frankfurt, Paris, Estocolmo | Jurisdição UE (garantia de armazenamento) |
| Encriptação em repouso por defeito | Sim (AES-256, chaves do fornecedor) | Sim | Sim (não reverificado nesta pesquisa) | Sim (AES-256) |
| Backup diário nativo | Só no Pro (6 dias; semanal 27; mensal 89) + PITR de cerca de 4 semanas | Sim (snapshots 5 dias; backups do Postgres gerido) | Sim no Pro (7 dias) | Time Travel 30 dias |
| Backup sai da plataforma | Não (temos de fazer) | Não (temos de fazer) | Não (temos de fazer) | Exportação para R2 (temos de fazer) |
| Base de dados | Postgres + pgvector | Postgres + pgvector | Postgres + pgvector | SQLite (D1) |
| Ficheiros | Bucket S3 (Tigris) | Volume ou Tigris | Storage integrado | R2 |
| Cron | Nativo, crontab em UTC | Não nativo | pg_cron ou o cron do Railway | Cron Triggers |
| Custo mensal (1 utilizador) | 5 (demo) / 20 (real) USD | 9 a 11 USD | 30 USD | 5 USD |
| Risco para 24/12 | Baixo | Médio | Baixo a médio | Alto |

### Sub-decisão: motor de base de dados

| | Postgres (template Railway) | SQLite num volume | LibSQL/Turso ou D1 |
|---|---|---|---|
| Vários processos a escrever (API + crons) | Sim | Não: um volume Railway só liga a um serviço, os crons teriam de viver dentro da API | Sim (por HTTP) |
| Pesquisa vetorial para o ADR 0005 | pgvector incluído na imagem | Extensões existem, menos maduras | Fora da base de dados principal (D1) |
| Backups | Volume backups + PITR (Pro) e `pg_dump` | Volume backups (Pro) ou replicação com Litestream | Do fornecedor (Turso: 1 dia no plano gratuito) |
| Tipos úteis | JSONB para respostas em bruto, `tsvector` para `search_archive`, intervalos de datas | JSON como texto | JSON como texto |
| Outro fornecedor e outra conta | Não | Não | Sim |

Para um utilizador, o SQLite chegava em desempenho. Perde por três razões práticas: obriga a meter os crons no processo da API, fecha a porta ao pgvector antes de o ADR 0005 decidir, e tira-nos o PITR nativo. Postgres custa cerca de 1 a 2 USD/mês a mais em memória.

### Sub-decisão: onde ficam os ficheiros originais

| | Volume do Railway | Bucket do Railway | R2 (jurisdição UE) |
|---|---|---|---|
| Preço | 0,15 USD/GB-mês | 0,015 USD/GB-mês, egress e operações grátis | 0,015 USD/GB-mês (0,0185 a partir de 01/01/2027 para subscrições novas), 10 GB grátis |
| Limite | 5 GB no Hobby, até 1 TB no Pro | 1 TB no Hobby, ilimitado no Pro | Sem limite prático |
| Acesso por vários serviços | Não (um volume, um serviço; sem réplicas; paragem breve a cada deploy) | Sim (API S3) | Sim (API S3) |
| Encriptação em repouso | Sim | Sim | Sim (AES-256-GCM) |
| Backup nativo | Só no Pro | Nenhum; sem versões | Nenhum automático |
| Residência | EU West | `ams` (EU West), sem compromisso contratual | Garantia de armazenamento na UE |

O volume é dez vezes mais caro, prende os ficheiros a um serviço e mistura dados com disco de aplicação. Object storage é o sítio certo para originais imutáveis. Usamos **os dois buckets com papéis diferentes**: o do Railway como armazenamento principal (mesma plataforma, credenciais injetadas) e o R2 com jurisdição UE como cópia externa, noutro fornecedor.

## Decisão

> **Atualização 2026-12-14 (decisão do João):** o MVP corre num ambiente `staging` no Railway (plano Hobby), com dados fictícios, testado no iPhone e na conta Claude do João. Produção (plano Pro, dados reais) só depois do MVP validado.

> **Atualização 2026-12-14 (ADR 0008):** proposta, por aceitar. Se o Google Workspace do utilizador avançar, os originais passam a viver num Drive partilhado desse Workspace e o bucket do Railway deixa de os guardar. A camada 3 da encriptação (age nos originais) deixa de se aplicar ao armazenamento principal: no Drive ficam legíveis para ele, com a encriptação da Google. Mantêm-se a cópia diária encriptada para o R2 (linha 4 dos backups, agora a partir do Drive), o `sha256` como identidade do original e tudo o resto. A tabela `document` ganha `drive_file_id` e `drive_revision_id`. Sem Workspace, este ADR vale como está.

**Opção A: Railway (EU West, Amesterdão) com Postgres e Storage Bucket, mais uma cópia diária encriptada por nós para Cloudflare R2 com jurisdição UE.** Plano Hobby para a demo (dados fictícios); **plano Pro antes de entrar o primeiro dado real**.

Porquê: é a opção com menos risco para o prazo, é a que o documento já assume, e os pontos fracos que encontrámos (backups presos à plataforma, sem garantias contratuais para dados de saúde) resolvem-se com medidas nossas que seriam necessárias em qualquer das outras opções. Tudo o que usamos é portátil (contentor Docker, Postgres, API S3): mudar de fornecedor é um `pg_restore` e uma cópia de bucket.

### Topologia

| Serviço Railway | O que é | Notas |
|---|---|---|
| `api` | Servidor MCP + endpoints REST dos Atalhos, sempre ligado | Único serviço com domínio público. A opção Serverless (antes "App Sleeping") fica desligada: um serviço adormecido atrasa o primeiro pedido e pode responder `502`, e o conector MCP precisa de resposta em um a dois segundos (ADR 0002) |
| `postgres` | Template oficial (imagem `postgres-ssl`) com volume | Só rede privada; **não** ativar o proxy TCP público |
| `bucket` | Storage Bucket na região `ams` | Privado; a região não se muda depois de criado |
| `jobs` | Mesmo código da `api`, com outro comando de arranque e Cron Schedule | Termina sempre no fim de cada execução |

**Domínio.** O serviço `api` responde num domínio próprio (por exemplo `hub.<domínio>`), ligado ao Railway como domínio personalizado, e não no endereço `*.up.railway.app`. O endereço fica gravado em três sítios que só se mudam com o utilizador presente: o conector MCP (ADR 0002), os Atalhos (ADR 0006) e os redirect URIs das apps Whoop e Oura (ADR 0004). Com domínio próprio, mudar de alojamento é mudar o DNS. Tem de estar escolhido antes do primeiro registo do conector na conta dele; uma demo feita numa conta nossa pode usar o endereço do Railway. No teste do primeiro dia, confirmar que o domínio resolve em IPv4 e sem redirecionamentos, como o ADR 0002 exige.

Tudo na região `europe-west4-drams3a`. Um ambiente `production` para os dados reais; os dados fictícios da demo nunca se misturam com os reais (ambiente ou base de dados à parte, e o setup real começa de uma base vazia).

### Tarefas agendadas

> **Atualização (16/12/2026):** o backup passou para as **03:30** (spec da iteração 4, INF-7). Também é diário, cifrado com AES-256-GCM e vai para um bucket S3 próprio (`backups/AAAA/MM/DD.dump.enc`), com 30 diários e 12 mensais. Ver `docs/producao.md`.

Um único serviço `jobs` corre de 15 em 15 minutos (`*/15 * * * *`, UTC; o mínimo do Railway é 5 minutos) e decide o que há para fazer pela hora de **Europe/Lisbon**. Assim a mudança de hora (Lisboa é UTC no inverno e UTC+1 no verão) não obriga a mexer em crontabs. A maior parte das execuções não tem nada para fazer e termina em segundos. O horário de sincronização é o do ADR 0004.

| Tarefa | Hora local | Nota |
|---|---|---|
| Backup externo | 03:45 (03:30 desde 16/12/2026, ver nota) | Ver "Backups" |
| Fecho do dia anterior (Whoop/Oura) | 05:00 | Strain, ciclo e atividade da véspera |
| Janela da manhã (Whoop/Oura) | 06:30 a 11:00, de 15 em 15 minutos | Procura o sono e o Recovery/Readiness da noite; pára quando as duas marcas os entregarem |
| Frase do dia | Na execução em que a noite fica completa; o mais tardar às 11:00, com o que houver | Substitui a tarefa fixa das 7h: a essa hora os dados da noite ainda não existem (ADR 0004). Se a marca em falta chegar depois, a frase é gerada de novo uma vez |
| Sincronização do meio do dia | 13:00 | Apanha o que faltou e atualiza o Strain parcial |

Até a frase do dia existir, `get_daily_insight` responde com o estado `pending` e a frase da véspera, com a data a que se refere (ADR 0002); o ecrã Hoje mostra-a como sendo de ontem. O Railway não garante o minuto exato de cada execução.

Regras: cada tarefa é idempotente e regista-se numa tabela `job_run` (tarefa, dia, estado, duração, erro). Se uma execução falhar, a seguinte repete o que ficou por fazer nesse dia. Cada tarefa tem timeout próprio e o processo fecha as ligações e sai, porque o Railway não mata execuções presas e salta as seguintes enquanto houver uma ativa. Um ping externo de "dead man's switch" avisa-nos se o backup não correr em 36 horas.

### Encriptação em repouso, em concreto

| Camada | O quê | Como | Quando |
|---|---|---|---|
| 1. Plataforma | Volume do Postgres, backups, bucket | AES-256 por defeito no Railway, chaves geridas por eles; nada a configurar | Desde o primeiro deploy |
| 2. Cópias externas | Dumps da base de dados e cópia dos originais no R2 | Encriptados por nós **antes** de saírem do Railway, com chave pública; a chave privada de recuperação fica offline, fora do servidor | Antes dos dados reais |
| 3. Originais no bucket | PDF e fotos | Encriptação na aplicação antes do upload (formato [age](https://github.com/FiloSottile/age) com dois destinatários: chave do servidor e chave de recuperação offline) | Antes dos dados reais |
| 4. Segredos na base de dados | Tokens OAuth do Whoop e do Oura | Encriptados na aplicação com a chave do servidor | Com o ADR 0004 |

Notas:

- Com a camada 3, o sub-processador do bucket (Tigris) e o fornecedor da cópia externa (Cloudflare) só veem texto cifrado, e a cópia para o R2 é uma cópia direta de objetos já encriptados. O custo: os originais abrem-se sempre através do nosso servidor (que desencripta), não por URL pré-assinado do bucket. A ferramenta `get_document_link` (ADR 0002) devolve uma ligação para a `api`, assinada (HMAC), válida poucos minutos e só para esse ficheiro; a `api` desencripta e envia o ficheiro. O PDF do dossiê gerado no servidor sai da mesma forma.
- **Não** encriptamos colunas de métricas, marcadores ou suplementos na aplicação: impediria as agregações e os gráficos, e a camada 1 já cobre o requisito.
- Segredos (chave do servidor, tokens, chaves de API) em variáveis **seladas** do Railway. A chave de recuperação nunca está no Railway.
- Gerar as chaves com age 1.3 ou superior (chaves pós-quânticas; as X25519 antigas já dão aviso na 1.4). Confirmar o suporte na biblioteca da linguagem escolhida no ADR 0002.
- Conta Railway e conta Cloudflare com 2FA e o mínimo de membros.
- **Nunca escrever dados de saúde nos logs**: os logs do Railway ficam em US West seja qual for a região.

### Backups, em concreto

| Linha | Mecanismo | Frequência e retenção | Protege contra |
|---|---|---|---|
| 1 | Volume backups nativos do Postgres (Pro) | Diário (6 dias), semanal (27 dias), mensal (89 dias) | Erro nosso, migração falhada; restauro em minutos |
| 2 | PITR nativo do Postgres (Pro) | Contínuo, janela de cerca de 4 semanas | "Apaguei uma tabela às 15h12" |
| 3 | `pg_dump` encriptado para R2 (jurisdição UE) | Diário; guardar 35 diários e 12 mensais (regras de lifecycle por prefixo) | Perda do projeto, da conta ou do fornecedor; apagar o volume apaga as linhas 1 e 2 |
| 4 | Cópia dos originais para R2 | Diária, só objetos novos; nunca apaga | Os buckets do Railway não têm backup nem versões |

- A linha 3 é a que cumpre "cópia de segurança diária" de forma independente do plano; as linhas 1 e 2 dão restauro rápido.
- Os originais são imutáveis e guardados pela chave `originals/<sha256>`; a aplicação não tem nenhum caminho de código que apague ou reescreva um original (o mesmo hash serve para detetar duplicados, D4).
- **Um backup só conta depois de restaurado.** Antes dos dados reais: restaurar o dump numa base vazia e abrir um original a partir do R2 com a chave de recuperação. Repetir de três em três meses. O procedimento fica escrito no repositório.

### Esquema de dados de alto nível

Quatro zonas, cada uma um schema Postgres. A regra do D2 fica imposta pela base de dados e não só pelo código: o utilizador de base de dados da aplicação só tem `INSERT` e `SELECT` na zona `arquivo`.

**`arquivo` — tudo o que entra, tal e qual (só acrescenta, nunca altera)**

| Tabela | Conteúdo |
|---|---|
| `raw_sync` | Resposta em bruto de cada chamada ao Whoop e ao Oura (JSONB), fonte, endpoint, intervalo pedido, hora |
| `document` | Um registo por ficheiro original: `sha256` (único), chave no bucket, tipo MIME, tamanho, origem (atalho, artefacto, Drive), hora de receção, e um `batch_id` opcional que junta várias fotos do mesmo exame (ADR 0006) |
| `document_extraction` | O que a AI leu de um documento (JSON em bruto, modelo, versão do prompt). É uma leitura, não é um facto |
| `note` | Notas guardadas a pedido ("guarda isto para falar com o médico"), com texto e fontes |
| `archive_text` | Texto pesquisável de documentos e notas para `search_archive` (`tsvector` em português), com o resumo em português, as etiquetas e a língua que o ADR 0005 pede. Se o ADR 0005 escolher RAG, ganha uma coluna `embedding vector` na mesma tabela |

**`factos` — o que a AI usa como verdade**

| Tabela | Conteúdo |
|---|---|
| `daily_metric` | data, métrica, valor, unidade, fonte usada (Whoop, Oura, média), valor de cada fonte |
| `metric_source_config` | métrica → Whoop, Oura ou média |
| `document_status` | estado de cada documento (por ler, pendente, confirmado, rejeitado, erro de leitura; os mesmos estados nos ADR 0002, 0005 e 0006), data do documento, laboratório, tipo, data de confirmação |
| `lab_marker` | documento, nome normalizado, valor, unidade original, valor convertido, referência, data. Só entra com `confirm_document` |
| `measurement` | tipo, valores, data e hora, origem (voz) |
| `supplement`, `supplement_version`, `supplement_change`, `intake` | ver abaixo |
| `workout` | treinos da Whoop, como eventos e não como métricas diárias (ADR 0004) |
| `doctor` | nome, especialidade, língua |
| `profile`, `medication` | idade, peso, altura, historial, objetivos; medicação atual. **Não estão na tabela da secção 9**, mas o setup (passo 3), a verificação de interações (C5) e o dossiê (E6) precisam delas |

Todos os factos têm proveniência: `origin` (whoop, oura, documento, voz, setup), referência ao item do arquivo que lhes deu origem, `created_at` e, quando aplicável, `confirmed_at`. As métricas dos dispositivos entram nos factos sem toque de confirmação, por regra (fluxo 1); tudo o resto entra por uma ferramenta de escrita autorizada. Um facto corrigido não é apagado: fica marcado como substituído e aponta para o novo.

**`derivados` — gerado pela AI, pode ser refeito a qualquer momento**

| Tabela | Conteúdo |
|---|---|
| `daily_insight` | data, frase do dia, frases por métrica, hora de geração, modelo, dados usados |

A frase do dia é uma interpretação da AI. Pelo princípio "as interpretações da AI nunca entram nos factos sem o ok dele", fica fora de `factos` e nunca é usada como entrada para gerar outras frases.

**`sistema` — operação**

`oauth_token` (encriptado), `job_run`, `audit_log` (cada escrita por MCP ou REST: ferramenta, argumentos, antes, depois, hora), `backup_run`, `reminder_prompt` (avisos emitidos pelo `GET /v1/due`, com o `prompt_id`, e a hora do último pedido dos Atalhos; ADR 0006).

### Histórico de mudanças de suplementos

O exemplo do documento ("Magnésio: noite → almoço, **a partir de amanhã**") mostra que uma mudança tem duas datas: quando foi dita e a partir de quando vale. Por isso o suplemento tem versões com validade:

| Tabela | Campos | Para que serve |
|---|---|---|
| `supplement` | id, nome, motivo, data de início, data de paragem | A identidade do suplemento |
| `supplement_version` | suplemento, `valid_from`, `valid_to`, dose, forma, bloco, hora, com ou sem comida, atraso do lembrete | O que vale em cada período. `GET /due` e o ecrã Suplementos leem a versão válida "agora"; o dossiê e a AI leem a versão válida em qualquer data passada |
| `supplement_change` | suplemento, tipo (início, dose, hora ou bloco, forma, paragem, retoma), campo, antes, depois, `effective_date`, `recorded_at`, origem | A entidade "Mudança de suplemento" da secção 9. É daqui que saem as linhas verticais dos gráficos (E2) e os dados que a frase do dia cruza |
| `intake` | suplemento, dia, bloco, tomou, não tomou ou sem resposta, hora da resposta; único por (suplemento, dia, bloco) | Tomas (S3, S4) |

A versão nova e a linha de `supplement_change` são escritas na mesma transação. O histórico só acrescenta: corrigir um engano é uma nova mudança, não uma edição da antiga.

## Consequências

**Fica mais fácil**

- Uma plataforma para tudo o que corre, deploy por `git push`, custo previsível (cerca de 20 USD/mês com dados reais, fora o consumo da API do LLM, que é tema do ADR 0005).
- O ADR 0005 pode ativar o pgvector sem mudar de alojamento.
- A regra "arquivo vs factos" fica imposta por permissões da base de dados e é auditável.
- Sair do Railway é barato: dump, cópia de bucket, novo deploy.

**Fica mais difícil**

- Passamos a ter gestão de chaves. Perder a chave de recuperação torna as cópias externas ilegíveis; perder as duas chaves torna os originais ilegíveis. A chave de recuperação tem de estar guardada em dois sítios independentes.
- Os originais passam sempre pelo servidor para serem abertos (impacto no ADR 0007: o ecrã Documentos abre o ficheiro por uma ligação assinada para a API, não para o bucket).
- Duas contas de fornecedor (Railway e Cloudflare) para manter com 2FA.
- A disciplina de logs é obrigatória: um `console.log` de um payload de saúde é uma transferência para os EUA.

**Riscos que ficam em aberto**

- **Enquadramento RGPD (não é parecer jurídico).** O DPA do Railway tem de ser assinado por DocuSign para valer, indica que o tratamento principal é nos EUA e declara não haver categorias especiais de dados; o Railway não o adapta. Se a conta for do próprio utilizador e o uso for puramente pessoal, o RGPD não se lhe aplica como responsável (art. 2.º, n.º 2, alínea c)), mas o considerando 18 diz que se aplica a quem fornece os meios para esse tratamento, isto é, a nós se operarmos o servidor ou tivermos acesso aos dados. Mitigações: região UE, encriptação nas camadas 2 e 3, nada de saúde nos logs, acesso mínimo, consentimento explícito escrito. Se isto não chegar, o caminho de saída é a opção D ou um fornecedor europeu, e a arquitetura não muda.
- **Informação do Railway com origem no fórum.** A restrição dos backups ao Pro e a encriptação por defeito vêm de respostas de funcionários no fórum de suporte, não da documentação, e algumas respostas automáticas no mesmo fórum dizem o contrário. Confirmar no painel no primeiro deploy.
- **Sem SLA** no Hobby e no Pro. Aceitável para um utilizador: se o servidor estiver em baixo, os Atalhos não mostram nada e o Claude diz que não conseguiu ler; não se perdem dados.

**Adiamos**

- Alta disponibilidade do Postgres, réplicas e multi-região.
- Multi-utilizador (row-level security, separação por conta).
- Encriptação ao nível da coluna e chaves geridas pelo cliente.
- Ficheiros muito grandes (imagiologia): o desenho aguenta, mas os limites de upload dependem dos ADR 0006 e 0007.

## Perguntas para o Salvador

1. **De quem é a conta Railway (e a conta Cloudflare para a cópia externa) e quem paga?** Do utilizador final (email e cartão dele), tua ou nossa? Disto depende quem assina o DPA e quem é responsável pelos dados.
2. **Podemos passar ao plano Pro do Railway (20 USD/mês) no dia em que entrarem dados reais?** É o que dá backups nativos e point-in-time recovery; a demo corre no Hobby (5 USD/mês).
3. **Quem guarda a chave de recuperação das cópias de segurança, e onde?** Proposta: tu e o utilizador, cada um no seu gestor de palavras-passe. Se só nós a tivermos, o utilizador fica dependente de nós para recuperar os dados dele.
4. **Depois do setup, quem pode aceder aos dados reais além do utilizador?** Em concreto: a equipa de desenvolvimento pode entrar na base de dados de produção para dar suporte, ou só com pedido dele caso a caso?
5. **O utilizador aceita o alojamento num fornecedor americano com região na UE (Railway, Amesterdão; logs técnicos nos EUA), com consentimento explícito por escrito, ou exige um fornecedor europeu?**
6. **O histórico inclui exames pesados (imagens DICOM, vídeos de ecografias ou ressonâncias) ou só PDF e fotografias?** E, por alto, quantos ficheiros são?

## Fontes

Todos os links consultados a 2026-12-14.

Railway

- [Planos e preços (docs)](https://docs.railway.com/pricing/plans) e [página de preços](https://railway.com/pricing): Hobby 5 USD, Pro 20 USD, RAM 10 USD/GB, CPU 20 USD/vCPU, volume 0,15 USD/GB, limites por plano.
- [Regiões](https://docs.railway.com/deployments/regions): EU West Metal, Amesterdão, `europe-west4-drams3a`.
- [Volumes: referência](https://docs.railway.com/volumes/reference): 5 GB no Hobby, um volume por serviço, sem réplicas, paragem no redeploy.
- [Volumes: backups](https://docs.railway.com/volumes/backups): agendas e retenção, restauro só no mesmo projeto e ambiente, "wiping a volume deletes all backups".
- [Point-in-time recovery](https://docs.railway.com/volumes/point-in-time-recovery): pgBackRest para um bucket, janela de cerca de 4 semanas.
- [PostgreSQL](https://docs.railway.com/databases/postgresql): template de nó único, extensões incluídas (pgvector, pg_cron, PostGIS).
- [Repositório da imagem `postgres-ssl`](https://github.com/railwayapp-templates/postgres-ssl) (`Dockerfile.17` e README, secção "Extensions"): confirma o pgvector na imagem oficial. Lido na revisão cruzada.
- [Serverless](https://docs.railway.com/deployments/serverless): o serviço adormece 5 a 10 minutos depois do último tráfego de saída; o primeiro pedido seguinte atrasa e pode dar `502`.
- [Storage Buckets](https://docs.railway.com/storage-buckets) e [faturação dos buckets](https://docs.railway.com/storage-buckets/billing): Tigris, encriptados em repouso, sem versões nem backups, 0,015 USD/GB-mês.
- [Cron jobs](https://docs.railway.com/cron-jobs): UTC, mínimo 5 minutos, execuções saltadas se a anterior estiver ativa.
- [Variáveis (seladas)](https://docs.railway.com/variables).
- [DPA](https://railway.com/legal/dpa): assinatura por DocuSign, tratamento principal nos EUA, Exhibit A sem categorias especiais.
- Fórum de suporte (respostas de funcionários identificados): [backups não disponíveis no Hobby, 19/11/2026](https://station.railway.com/questions/request-to-increase-postgresql-manual-sn-d3c2d48b); [encriptação em repouso no Hobby em EU West, 11/10/2026](https://station.railway.com/questions/encryption-at-rest-coverage-for-hobby-se-05f05e27); [residência de volumes, backups, PITR e logs, 08/10/2026](https://station.railway.com/questions/data-residency-storage-region-for-volu-f90b5ca6); [DPA e dados de saúde (art. 9.º), 11/11/2026](https://station.railway.com/questions/gdpr-health-data-dpa-scope-and-isolated-75a9ab76).
- Fórum de suporte (conta "Railway", sem funcionário identificado): [backups e PITR não disponíveis no Hobby, 06/08/2026](https://station.railway.com/questions/backup-pitr-unavailable-for-staging-post-911535d8); [buckets em EU West e Tigris, 26/09/2026](https://station.railway.com/questions/storage-buckets-eu-west-and-tigris-as-67a8d930); [DPA e dados de saúde, BAA no Enterprise, 27/09/2026](https://station.railway.com/questions/does-railway-s-standard-dpa-allow-proces-94437f26); [backups crash-consistent e sem exportação, 20/10/2026](https://station.railway.com/questions/supported-consistent-full-volume-backup-4f156213); [backups, PITR e SLA, 19/10/2026](https://station.railway.com/questions/production-readiness-for-a-healthcare-ap-b9988970); [resposta contraditória sobre backups no Hobby, 04/06/2026](https://station.railway.com/questions/does-the-hobby-plan-include-automatic-po-295564ad).
- [Template oficial de backup de Postgres para S3](https://github.com/railwayapp-templates/postgres-s3-backups) (ponto de partida para o job de backup externo).

Cloudflare

- [R2: preços](https://developers.cloudflare.com/r2/pricing/): 10 GB gratuitos, 0,015 USD/GB-mês, subida para 0,0185 a 01/01/2027 (subscrições novas) e 15/03/2027 (existentes).
- [R2: localização dos dados e jurisdição UE](https://developers.cloudflare.com/r2/reference/data-location/).
- [R2: segurança dos dados](https://developers.cloudflare.com/r2/reference/data-security/) (AES-256 em repouso; visto no resumo da pesquisa, página não aberta).
- [D1: preços](https://developers.cloudflare.com/d1/platform/pricing/), [D1: Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [D1: jurisdição](https://developers.cloudflare.com/d1/configuration/data-location/).
- [Workers: preços](https://developers.cloudflare.com/workers/platform/pricing/).

Fly.io

- [Preços](https://fly.io/pricing), [Managed Postgres](https://docs.fly.io/mpg/overview), [regiões](https://docs.fly.io/reference/regions), [snapshots de volumes](https://docs.fly.io/volumes/snapshots), [tarefas agendadas](https://docs.fly.io/blueprints/task-scheduling).

Supabase

- [Preços](https://supabase.com/pricing), [RGPD e regiões](https://supabase.com/docs/guides/security/gdpr-compliance), [regiões](https://supabase.com/docs/guides/platform/regions) (visto no resumo da pesquisa).

Render e Turso

- [Render: preços](https://render.com/pricing), [Render: regiões](https://render.com/docs/regions).
- [Turso: preços](https://turso.tech/pricing) (visto no resumo da pesquisa; valores de agregadores, não confirmados na página oficial).

Outros

- [age: encriptação de ficheiros](https://github.com/FiloSottile/age) (vários destinatários, chaves pós-quânticas desde a 1.3.0).
- [RGPD, considerando 18](https://gdpr-info.eu/recitals/no-18/) (exceção doméstica e quem fornece os meios).

Notas sobre as estimativas: o consumo de 4 a 7 USD/mês no Railway é uma estimativa nossa (API com cerca de 200 MB de RAM, Postgres com cerca de 150 MB, CPU quase parada, 1 GB de volume, menos de 5 GB no bucket) aplicada aos preços unitários publicados; medir na primeira semana. O suporte de pgvector na Supabase e as extensões vetoriais para SQLite não foram reverificados nesta pesquisa.
