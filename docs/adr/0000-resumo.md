# 0000. Resumo da arquitetura

- Estado: Proposta
- Data: 2026-12-14
- Resume os ADR 0001 a 0007 depois da revisão cruzada. As perguntas em aberto estão em [perguntas-salvador.md](perguntas-salvador.md).

## Decisões do João (2026-12-14)

Estas decisões prevalecem sobre o texto original dos ADR.

1. **Arquitetura geral aceite:** Claude, conector MCP, servidor no Railway e Atalhos (0001).
2. **Não há demo de Natal com dados fictícios.** Em vez dela, um **MVP** que valida as funcionalidades principais num ambiente de **staging** no Railway, testado no iPhone e na conta Claude do João, com dados gerados. O setup com o utilizador final vem depois do MVP validado (0001, 0003, 0007).
3. **Servidor em TypeScript** (0002).
4. **O RAG fica dentro do âmbito do projeto:** primeiro a pesquisa de texto, depois o RAG híbrido com avaliação (0005).
5. **Os termos da Oura não bloqueiam: o João assume o risco** (0004). O historial da decisão: A 15/12/2026 o Salvador confirmou a restrição da Oura e o fluxo OAuth da Whoop, que já usa; os passos ficaram no 0004. Depois da research sobre um MCP pessoal de wearables (post no Reddit), o João aceitou: manter a opção A com a Oura dependente de autorização escrita; afinar o pedido à Oura (secção 2(a)(i) e base dos serviços alojados); o conector "Health Hub" é sempre adicionado por nós no setup; testes de contrato às datas da API da Oura na iteração 4. **Mais tarde, no mesmo dia, o João decidiu que a restrição da Oura não bloqueia o projeto:** com um único utilizador, assume o risco. A Oura entra como a Whoop, sem esperar por autorização nem enviar pedido à Oura; `OURA_ENABLED` fica só como interruptor de emergência, ligado por omissão (0004).
6. **Originais no Google Drive** do Workspace do utilizador, com o bucket como plano B (0008). A cópia diária para o R2 não se implementa já: reavalia-se mais à frente se é necessária.
7. **Widgets do Claude no ecrã principal** (aceite a 15/12/2026, 0007): não substituem o artefacto. Testam-se no iPhone do João junto com a validação do iPhone (INF-5). Se passarem, há um widget "Hoje" opcional, só de leitura, criado no setup, fora do MVP: sem escritas, números só pelo conector, sem o tamanho pequeno.
8. **Autenticação e confirmações vistas pela experiência de uso** (aceite a 19/12/2026, 0009). Para um utilizador de mais idade, o critério é zero logins e nada que caduque: a **chave fixa fica** no MVP e no setup, reforçada por este critério. OAuth com fornecedor de identidade e login Google é o plano B, não se constrói agora; a Google diretamente como servidor de autorização fica excluída; o conector Google Drive continua desligado. Medidas aceites: em voz o Claude diz o que grava, pede o toque em "Permitir" e confirma "ficou gravado", com uma confirmação por intenção; `destructiveHint: false` nas leituras; o guião do iPhone ganha a secção G (voz, artefacto e Drive); artefacto com a lista de ferramentas fechada e mensagens em português. O `build_dossier` sai de "Always ask" (grava só um derivado regenerável). O alerta para pedidos a `/mcp` de fora das gamas da Anthropic foi aceite mas fica pendente.
9. **Produção aberta antes do fim da validação do MVP** (aceite a 22/12/2026). A infraestrutura de produção existe já (`docs/producao.md`, "Estado"), mas **sem dados reais** até à lista de verificação da secção 6. Por agora: originais no bucket (`ORIGINAL_STORE=s3`) até haver Workspace, e o domínio do Railway até ao setup, quando passa ao domínio próprio. A `ANTHROPIC_API_KEY` fica: o João define-a **só em produção**, por isso a frase do dia (D5) e a leitura de documentos (D4) contra a API real só se validam lá. O conector "Health Hub" na conta do João aponta para produção quando for preciso testá-la.

Ficam como propostas por omissão, sem objeção: chave fixa no conector com OAuth como plano B (0002); frase do dia gerada quando chegam os dados da noite, o mais tardar às 11:00 (0004); restantes decisões dos ADR 0003, 0004 e 0006.

### Âmbito do MVP (aceite a 2026-12-14, data antecipada)

Validado em staging com o iPhone e a conta Claude do João, com dados gerados.

1. **Servidor base:** MCP em TypeScript com chave fixa, Postgres com o esquema de duas camadas, e dados gerados: 3 meses de Whoop e Oura, 2 análises e 8 suplementos.
2. **Conversa:** C1 (perguntar sobre os dados), C3 (registar por voz) e C4 (mudar suplementos), com "Always ask" na escrita, verificado no iPhone.
3. **Suplementos:** S1 e S2 (lista e histórico) e S3 e S4 (Atalho de hora a hora com "Tomei / Não tomei" e lembrete).
4. **Documentos:**
   - D3: upload pelo atalho "Guardar no Health Hub".
   - D4: leitura de análises com confirmação por documento.
   - `search_archive` com pesquisa de texto; o RAG híbrido vem a seguir, dentro do projeto.
   - Resultado da avaliação do RAG híbrido (iteração 3): `hybrid-local` ganha ao texto (recall@5 0,73 para 0,96), mas com 100% de falsos positivos (o limiar de distância não os reduz sem perder respostas); **aceite a 16/12/2026: o RAG fica ligado no staging** com o driver `local` e um volume para o modelo; o código continua com `false` por omissão (0005, "Resultado da avaliação").
5. **Frase do dia (D5):** gerada pelo LLM.
6. **Artefacto:** os ecrãs E1 a E4 (Hoje, Métrica, Análises, Suplementos), a ler do staging.
7. **Fora do MVP:**
   - Whoop e Oura reais.
   - Dossiê em PDF (E6).
   - Pasta `Entrada` do Drive para o histórico (setup).
   - Cópia para o R2 (a reavaliar).
   - No MVP, os originais vão para um Drive partilhado de teste (driver `drive`, ADR 0008); sem Workspace de teste, driver `s3`.

Por decidir: passar o repositório a privado antes do primeiro commit dos ADR e da criação das issues.

## Arquitetura decidida

```mermaid
flowchart LR
  subgraph IOS["iPhone e iPad"]
    C["Claude: conversa e voz"]
    A["Artefacto: ecrãs (demo embutida ou ao vivo)"]
    S["Atalhos: Suplementos e Guardar no Health Hub"]
  end
  subgraph RW["Railway, EU West, domínio próprio"]
    API["api: POST /mcp e REST /v1 (TypeScript, sempre ligada)"]
    J["jobs: cron de 15 em 15 minutos"]
    PG[("Postgres: arquivo, factos, derivados, sistema")]
  end
  W["API da Whoop"]
  O["API da Oura"]
  L["API da Anthropic: leitura de documentos e frase do dia"]
  D[("Google Drive partilhado (Workspace dele): originais")]
  R[("Cloudflare R2, UE: cópia diária (a reavaliar)")]
  C -->|"MCP, chave em cabeçalho"| API
  A -->|"MCP através do claude.ai"| API
  S -->|"REST, token próprio"| API
  API --> PG
  API --> D
  API --> L
  J --> PG
  J -->|"OAuth, polling"| W
  J -->|"OAuth, polling"| O
  J --> L
  J --> D
  J -.-> R
```

O artefacto não fala com o servidor por `fetch`: tudo passa pelo conector, incluindo o upload do botão "+". Os originais abrem-se pela ligação do Drive (ADR 0008).

## Uma linha por ADR

| ADR | Decisão |
|---|---|
| 0001 | Claude como interface (conversa, voz, artefacto), servidor próprio ligado por conector MCP remoto, Atalhos por REST. Conta Claude em plano Pro no mínimo; a lógica vive no servidor. |
| 0002 | TypeScript com o SDK MCP oficial 2.x e Hono; Streamable HTTP sem estado num único `POST /mcp`; chave fixa em cabeçalho, com OAuth como plano B. 16 ferramentas de leitura em "Always allow" e 15 de escrita em "Always ask" (31); o `build_dossier` passa a "Always allow" (0009). |
| 0003 | Railway em Amesterdão: `api` sem adormecer, Postgres oficial (já traz pgvector) e `jobs`; ambiente `staging` para o MVP. Originais no Drive (0008), com o bucket como plano B; cópia para o R2 a reavaliar. Plano Hobby no staging, Pro antes do primeiro dado real. |
| 0004 | Integração direta com as APIs da Whoop e da Oura, por polling (05:00, janela das 06:30 às 11:00, 13:00). Média só em medidas físicas comparáveis; scores de marca separados. Demo com gerador determinístico. A Oura liga-se como a Whoop; o João assume o risco dos termos (15/12/2026). |
| 0005 | Leitura: o LLM lê o PDF ou a imagem e devolve JSON por schema; código determinístico verifica e converte unidades. Pesquisa: texto do Postgres primeiro; RAG híbrido (tsvector + pgvector) a seguir, dentro do projeto, com avaliação e flag. |
| 0006 | Atalhos do iPhone com `GET /v1/due`, `POST /v1/intake` e `POST /v1/documents`; aviso em dois passos; toda a lógica no servidor. Plano B: Web Push. Fora da demo. |
| 0007 | Um artefacto que lê do servidor de staging pelo MCP desde o início; o dataset embutido fica só para desenvolvimento da UI. Upload por `upload_document`, dossiê em PDF com pdfmake. |
| 0008 | Originais num Drive partilhado do Workspace do utilizador, acedido por conta de serviço; Postgres como índice (SHA-256 e id do Drive); bucket como plano B; R2 a reavaliar. |
| 0009 | Chave fixa mantida (zero logins, nada que caduque); OAuth com fornecedor e login Google como plano B; Google direta excluída; conector Drive desligado. Voz com "Permitir" e "ficou gravado", `destructiveHint: false` nas leituras e no `build_dossier`; alerta de origem pendente. |

## Os 5 maiores riscos

1. **Termos da API da Oura (risco aceite).** O acordo em vigor desde 8/6/2026 proíbe usar a API para dar dados a um modelo de AI e limita o que se pode guardar. A 15/12/2026 o João decidiu que isto não bloqueia o projeto: um só utilizador, os próprios dados, risco assumido. Pior cenário: a Oura revoga o acesso e perde-se a sincronização. Ação: `OURA_ENABLED` como interruptor de emergência; se isso acontecer, fica-se só com a Whoop (0004).
2. **iPhone por validar.** O Félix testou em Android. Falta confirmar na app iOS: conector e voz em português, autorização de escrita durante a voz, e o artefacto a chamar o conector (a documentação só o descreve na web e no desktop). Ação: teste do primeiro dia num iPhone; o modo demo embutido é a rede de segurança (0001, 0002, 0007).
3. **Prazo.** Faltam menos de 10 dias e as estimativas somadas (artefacto 5 a 6 dias, servidor e ferramentas 2 a 3, dados fictícios e testes) passam esse número para uma pessoa. A parte de conversa da demo precisa do servidor e do conector ligados; só o artefacto é independente. Ação: fechar as perguntas A1 a A6 e B1 já e dar prioridade ao artefacto em modo demo.
4. **A confirmação de escrita (todas menos o `build_dossier`, ADR 0009) depende de definições na conta dele.** Com a conversa em modo Auto, ou com um "Always allow" dado por engano, o toque de confirmação desaparece sem aviso. Ação: "Always ask" explícito em cada escrita, verificação no setup, registo de auditoria (0002).
5. **Dados de saúde em fornecedores americanos sem garantias à medida.** Conta Claude de consumidor (os 30 dias de retenção contam depois de a conversa ser apagada; até lá fica no histórico), DPA do Railway e DPA da API da Anthropic sem categorias especiais ("nenhuma"), logs nos EUA, termos da Whoop que limitam cópias permanentes. Ação: consentimento escrito, região UE, encriptação nossa, nada de saúde nos logs (0001, 0003, 0004). Não é parecer jurídico.

A seguir a estes: um valor de análise mal lido que passe as verificações (0005), a fiabilidade das automações dos Atalhos (0006) e a opção de chave fixa não existir na conta dele (0002).

## Mudanças a fazer ao documento de requisitos

1. **Fluxo 4, D3 e E5 (botão "+").** O artefacto não consegue fazer `POST /documents`. O upload segue pelo conector, com a ferramenta `upload_document`, até 16 MiB por ficheiro e ainda por validar no iPhone. Acima disso usa-se o Atalho. Responde ao ponto "tamanho máximo de upload" da secção 11.
2. **D5, E1, fluxo 6 e fluxo "A manhã".** A frase do dia deixa de ser às 7h: os dados da noite só existem depois de ele acordar e abrir a app Oura. É gerada quando a noite chega, o mais tardar às 11:00; até lá o ecrã Hoje mostra a frase da véspera.
3. **D1 e fluxo 1 (regra de fonte).** A temperatura só entra na média como desvio face ao normal dele; a Whoop dá temperatura absoluta. Fases do sono, passos e energia mostram-se por marca. O cartão "recuperação" é o Recovery da Whoop.
4. **Fluxo 3 e secção 10 (confirmação).** "Permitir sempre na leitura, pedir na escrita" não é o comportamento por omissão. A escrita (exceto o `build_dossier`, ADR 0009) tem de ser posta em "Always ask" de forma explícita, e ele responde sempre "Allow once".
5. **Secção 9 (ferramentas MCP).** A lista passa de 14 para 31 ferramentas. Entram, entre outras, `upload_document`, `get_dossier_data`, `get_document_link`, `log_intake`, `get_status`, `add_note` e `get_profile`.
6. **Secção 10 (planos).** Os conectores existem em todos os planos, mas o produto exige Pro: no Free a voz fica limitada e os artefactos não chamam conectores.
7. **Fluxo 7.** O ditado do artefacto não existe no iPhone; a voz é a da conversa. A "tarefa agendada que atualiza o artefacto" deixa de ser precisa.
8. **Secção 9 (segurança e dados).** A cópia de segurança diária exige o plano Pro do Railway e uma cópia externa. Os originais são encriptados por nós e abertos pela API. Entidades novas: perfil e medicação, notas, treinos, versões de suplementos; o documento ganha os estados "por ler", "rejeitado" e "erro de leitura".
9. **S3 e fluxo 5.** No iOS 18 a 26 são 17 automações criadas à mão; no iOS 27.2 vão dentro do atalho. O aviso passa a ter dois passos, e o mesmo atalho corre por voz.
10. **Secção 11 (por confirmar).** Acrescentar: como a pasta do Google Drive chega ao servidor no setup.

## Sem ADR, por decidir

- Frase do dia: prompt, modelo, custo e como se avalia. Nenhum ADR a trata; só a hora ficou decidida.
- Política de privacidade e texto do consentimento, que a Whoop, a Oura e o 0003 pedem.

## Decisões de implementação por confirmar (iterações 2 e 3)

Tomadas durante o desenvolvimento para não parar o trabalho. São **Proposta** até o João as aceitar; o registo completo, com o custo de cada uma, está em `.superpowers/sdd/iteracao-2/progress.md` e `iteracao-3/progress.md`.

- `confirm_document` exige `extraction_id` (ele confirma exatamente o que viu) e só leva marcadores sem sinais, salvo `accept_flagged`.
- Leitura por LLM: limite de 8 min por chamada, sem novas tentativas do SDK, lease de 15 min.
- `date_inferred` só quando a data do documento foi inferida; um marcador sem data herda a do documento.
- Regra única para "fora da referência" (`refStatus`), igual em TypeScript e em SQL; o sinal H/L do laboratório só conta sem referência numérica.
- Ecrã Hoje: mostra o último valor até 7 dias antes, com a data a que se refere, para não ficar vazio de manhã.
- Frase do dia: uma frase por métrica que falha a guarda duas vezes é descartada; "risco", "grave" e "febre" passam da guarda para proibição no prompt.
- Gráficos de análises usam o valor e a referência originais, só na unidade da última colheita.
- O dataset da demo tem uma frase do dia fixa.
- Lote de fotos: o primeiro ficheiro é o documento principal e as páginas seguintes ficam ligadas a ele.
- Chaves dos marcadores iguais às do gerador (`hs_crp`); "testosterona" e "vitamina D" sem qualificação = total e 25-OH.
- RAG: falhas de indexação por texto com no máximo 3 tentativas, que expiram ao fim de 7 dias; uma falha do embedder inteiro (sonda no início de cada execução) regista `skipped`/`not_configured` e não conta contra os textos; o limiar de distância existe mas não separa respostas de ruído com o e5-small (0005).
- RAG: cada resultado de `search_archive` diz `via: "texto" | "significado"`, e o Claude avisa que os resultados por significado são aproximados; o pedaço das análises leva o resumo sem algarismos (corta também os de nomes como "COVID-19").
- RAG: reindexar apaga só os pedaços do mesmo modelo.

## Decisões de implementação por confirmar (iteração 4)

Tomadas durante a iteração 4 (dados reais e setup, parte de código) e apontadas pela revisão final (`.superpowers/sdd/iteracao-4/final-review.md`). São **Proposta** até o João as confirmar.

- **OAuth por CLI, sem rotas HTTP.** `oauth:connect` imprime o endereço de autorização e pede que se cole o endereço de retorno; o servidor não tem `/oauth/<marca>/callback` (o 0004 falava em callbacks no domínio do servidor). Proposta. Consequência: o comando é interativo e tem de correr dentro do contentor (`docs/producao.md`, secção 6).
- **`jobs` por Dockerfile** (`railway/jobs.Dockerfile`), para trazer o `pg_dump` 18 do backup. O `NODE_ENV` não se fixa na imagem: vem sempre da variável do serviço. Proposta.
- **PDF do dossiê só no servidor** (pdfmake), guardado como derivado em `derivados.dossier` (até 8 MiB, limpo ao fim de um dia), aberto por ligação assinada de 15 minutos (HMAC, `DOSSIER_LINK_KEY`). O artefacto chama `build_dossier`; não tem template. Proposta (ADR 0007). O `hh_app` tem DELETE só nessa tabela, por ser um derivado regenerável.
- **`sync_wearables` substitui o `midday_sync`:** janelas 05:00, 06:30 a 11:00 e 13:00, sobre os últimos 3 dias, com a Whoop e a Oura em sequência (uma falha não trava a outra; o `error_code` leva a marca, p. ex. `oura:forbidden`). Pára para deixar pelo menos 10 minutos aos jobs seguintes. Proposta.
- **Migrações, papel `hh_app` e seed na cadeia de arranque da `api` no staging** (sem SSH). O seed é idempotente por (seed, versão do gerador), seja qual for a âncora. Em produção o seed não corre. Proposta.
- **Backups:** bucket próprio, cifra AES-256-GCM em blocos de 1 MiB, retenção 30 diários + 12 mensais, `BACKUP_DATABASE_URL` com credenciais de dono no `jobs` (raio de impacto aceite). Só `production` exige `BACKUP_*`. O "dead man's switch" a 36 horas fica por montar (lista de verificação). Proposta.
- **Dossiê sem nome na capa por omissão:** o perfil não guarda o nome; `patient_name` vai no pedido (o botão do artefacto não o passa). A escolher pelo João: guardar o nome no perfil no setup, ou dizê-lo na conversa. Por decidir.
- **Um valor que a marca passa a `UNSCORABLE` fica gravado** (não é apagado); só um `PENDING_SCORE` ou `UNSCORABLE` novo nunca vira zero (0004). Proposta.

## Verificações de 17/12/2026 (por decidir pelo João)

Research com fontes nos ADR 0001, 0003, 0004 e 0008. Nenhuma decisão foi mudada; tudo o que se segue é **Proposta**.

- **Prazo do Railway, 01/01/2027:** o Railway deixa de ler o `railway.json` (Config as Code descontinuado). Um `jobs` sem cron gravado no serviço corre uma vez e pára, sem erro. Proposta: gravar à mão, até 31/12/2026, o cron `*/15 * * * *`, o builder Dockerfile e o caminho, o healthcheck e o reinício em cada serviço, no staging e em produção, e confirmar com um deploy sem `railway.json` na raiz (0003).
- **Onde correm `ops:backup` e `ops:restore`:** só a imagem do `jobs` tem o `pg_dump`/`pg_restore` 18, e o `jobs` é um cron sem contentor ativo para o SSH. Proposta: a `api` passa a usar a mesma imagem Dockerfile; alternativa temporária, um serviço `ops` com essa imagem (0003). Bloqueia o ensaio de restauro.
- **Versão fixa do `postgresql-client-18`:** sai do `apt.postgresql.org` ao terceiro pacote novo. Proposta: juntar o `apt-archive.postgresql.org` como segunda fonte no Dockerfile (testado numa imagem descartável) (0003).
- **Base de produção só depois de o workspace estar em Pro** (as cópias nativas só nascem ligadas assim) e PITR ligado à mão (0003).
- **DPA da API da Anthropic declara "categorias especiais: nenhuma"**, como o do Railway. Proposta: aceitar o risco com consentimento expresso no ponto D; a alternativa (Claude por Bedrock ou Google Cloud na UE) pede conta e driver novos (0001). O risco 5 deve passar a incluí-lo.
- **Retenção da conta Claude:** os 30 dias contam depois de a conversa ser apagada; até lá fica no histórico. Corrigir o risco 5 e decidir se há rotina de limpeza (0001).
- **Drive:** manter a delegação ao nível do domínio em produção e pôr na preparação a política de região "Europa" na unidade organizacional de topo, com o Drive partilhado "Health Hub" nessa unidade (0008).

**Decisão do João, 21/12/2026 (revisão de código, PR #37):** o refresh dos tokens das marcas audita o `ok` depois do commit e, se a transação falhar depois da resposta da marca, resgata os tokens novos numa ligação nova, com o mesmo advisory lock (ADR 0004; `docs/specs/revisao-codigo-correcoes.md`, C4).

**Aceite pelo João a 17/12/2026:** as decisões D1 a D4 de `docs/specs/iteracao-4-correcoes.md` — a `api` e o `jobs` com a mesma imagem Dockerfile (`HH_SERVICE`), migrações no arranque da `api`, PGDG fixo com o arquivo como segunda fonte, e batimento do `jobs` no `get_status` com ping externo opcional depois do backup. As restantes propostas desta secção continuam por decidir.
