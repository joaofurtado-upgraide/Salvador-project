# Requisitos: goals, cenários, requisitos de sistema e de qualidade

- Data: 2026-12-14
- Derivado do documento de requisitos v2 (14/12/2026) e dos ADR 0000 a 0008. As decisões dos ADR prevalecem sobre o documento.
- Cada issue do GitHub tem uma chave no título (`[C1]`, `[INF-2]`…) e aponta para os IDs deste ficheiro.

## 1. Goals

| ID | Goal | De onde vem |
|---|---|---|
| G1 | **Voz primeiro.** Tudo o que ele faz tem de poder ser feito a falar. | Princípios |
| G2 | **O brain é sagrado.** O arquivo guarda tudo tal e qual. Os factos confirmados são a única verdade que a AI usa. Web e interpretações nunca entram nos factos sem o ok dele. | Princípios, D2, ADR 0003 |
| G3 | **Nada muda sem confirmação.** Ler é sempre permitido. Escrever pede um toque. | Princípios, fluxo 3, ADR 0002 |
| G4 | **Simples, com efeito uau.** Poucos ecrãs, nenhuma tarefa manual desnecessária, nada de gamificação. A frase do dia cruza os dados dele. | Princípios, D5, E1 |
| G5 | **Factos, não diagnósticos.** A app descreve e cruza dados; o dossiê só leva dados em bruto, com a origem. | Princípios, E6 |
| G6 | **Pronto depressa e reutilizável.** O servidor serve a interface Claude agora e uma app própria no futuro, sem deitar nada fora. | Secção 6, ADR 0001 |
| G7 | **Os dados de saúde são dele e estão protegidos.** Região UE, o mínimo de terceiros, consentimento explícito, nada de saúde em logs. | Segurança, ADR 0003, 0008 |

**Anti-goals (falha mesmo que funcione):**
- diagnosticar ou recomendar tratamento;
- gravar nos factos algo que ele não confirmou;
- obrigá-lo a escrever;
- gamificação e streaks;
- dados reais em staging.

**Fora da v1:**
- alimentação;
- treinos manuais;
- notificações "como estás";
- acesso dos médicos;
- email ligado;
- Apple Health;
- stock de suplementos;
- "valores ótimos de longevidade" automáticos.

## 2. Cenários

Derivados dos user flows do documento, já com as mudanças que os ADR obrigam.

| ID | Cenário | Passos principais | Requisitos |
|---|---|---|---|
| SC1 | **A manhã** | Ele acorda; os dados da noite chegam entre as 06:30 e as 11:00 e a frase do dia é gerada quando chegam. Abre o artefacto: frase do dia e 4 cartões com variação face à média de 30 dias. Toca na HRV: gráfico de 30 dias com a mudança de suplemento marcada. | D1, D5, E1, E2 |
| SC2 | **Suplementos da manhã** | O Atalho de hora a hora pergunta ao servidor; há suplementos e aparece o aviso. "Não tomei" fica gravado. X horas depois o aviso volta; "Tomei" fica gravado. Nas horas sem nada, não aparece nada. | S1, S3, S4 |
| SC3 | **Registar a tensão** | "Tensão 14/8, pulso 58." O Claude repete o que vai gravar e pede autorização. Um toque, e grava com data e origem. Responde comparando com a média do mês. | C3, C1 |
| SC4 | **Chegaram análises** | No Mail: Partilhar → "Guardar no Health Hub". O original vai para o servidor e fica no Drive. O servidor lê, converte unidades e verifica duplicados. "Análises de 12/11, Unilabs, 34 marcadores, 2 fora da referência. Guardar?" Ele confirma o documento inteiro, e os marcadores entram nos factos. | D3, D4, E3 |
| SC5 | **Leu um artigo** | "Li sobre rapamicina, faz sentido para mim?" O Claude lê o perfil, as análises e a medicação, pesquisa na web e responde primeiro "não, para já não", depois o porquê, com fontes. Não grava nada. "Guarda isto para falar com o médico": pede autorização e grava uma nota no arquivo, não nos factos. | C2, C1, D2 |
| SC6 | **Mudar um suplemento** | "O magnésio passa para o almoço." "Magnésio: noite → almoço, a partir de amanhã." Um toque. Grava a mudança com data; amanhã o aviso do almoço já o inclui; a mudança aparece nos gráficos. | C4, S2, S3, E2 |
| SC7 | **Consulta no cardiologista** | "Junta-me os últimos 3 anos." O Claude propõe as secções; ele tira algumas. Sai um PDF em inglês só com tabelas e origens, partilhado pelo iPhone. O Claude redige o email em inglês. | E6, C6 |
| SC8 | **Setup** | Conta Claude e conector com "Always ask" na escrita (exceto o `build_dossier`, em "Always allow", ADR 0009); Whoop e Oura ligados; perfil por voz; histórico de análises pela pasta `Entrada` do Drive, com confirmação por documento; suplementos reais; Atalhos instalados; Face ID. | SETUP-1, INF-7, INF-8 |
| SC9 | **Procurar no arquivo** | "O que disse o cardiologista em 2024 sobre a PCR?" O Claude procura no arquivo, por texto e por significado, e responde com o documento de origem e o link para o original. | ARQ-1, RAG-1 |
| SC10 | **Validar o MVP** | O João, no iPhone dele, com a conta Claude dele e dados gerados no staging, percorre os cenários SC1 a SC6 e SC9. | INF-5, todos os do MVP |

## 3. Requisitos de sistema

O ID é a chave do documento de requisitos. Os novos são `INF`, `ARQ`, `RAG`, `SEC` e `SETUP`. O detalhe fica em cada issue.

| ID | Requisito de sistema | ADR |
|---|---|---|
| INF-1 | Repositório TypeScript (strict), testes, lint e CI. | 0002 |
| INF-2 | Ambiente staging no Railway (`api`, `jobs`, Postgres com pgvector) com esquema em quatro schemas (`arquivo`, `factos`, `derivados`, `sistema`) e migrações. | 0003 |
| INF-3 | Servidor MCP: `POST /mcp` em Streamable HTTP sem estado, chave fixa em cabeçalho, anotações de leitura e escrita, `instructions`. | 0002 |
| INF-4 | Gerador determinístico de dados fictícios: 3 meses de Whoop e Oura, 2 análises, 8 suplementos e documentos de arquivo. | 0004, 0005, 0007 |
| INF-5 | Validação no iPhone: conector, voz, "Always ask", artefacto a chamar o conector, Atalho com ecrã bloqueado. | 0001, 0002, 0006, 0007 |
| INF-6 | `OriginalStore` com os drivers `drive` (Drive partilhado, conta de serviço) e `s3`. | 0008 |
| INF-7 | Produção: plano Pro, domínio próprio, backups e restauro testado, encriptação, logs sem saúde. Reavaliar o R2. | 0003, 0008 |
| INF-8 | Workspace do utilizador: DWD, região UE, pasta `Entrada` detetada por `changes.list`. | 0008 |
| C1–C6 | Conversa (perguntar, web, registar, suplementos, interações, email). | 0001, 0002 |
| D1–D5 | Dados (Whoop e Oura, duas camadas, upload, leitura de análises, frase do dia). | 0003, 0004, 0005, 0008 |
| S1–S4 | Suplementos (lista, histórico, Tomei / Não tomei, lembrete). | 0003, 0006 |
| E1–E7 | Ecrãs do artefacto (Hoje, Métrica, Análises, Suplementos, Documentos, Dossiê, dataset de desenvolvimento). | 0007 |
| ARQ-1 | `search_archive` com pesquisa de texto do Postgres, mais `get_document` e `list_documents`. | 0005 |
| RAG-1 | RAG híbrido (tsvector + pgvector, fusão RRF), atrás de uma flag. | 0005 |
| RAG-2 | Conjunto de avaliação de 30 a 40 perguntas e comparação com e sem RAG. | 0005 |
| SEC-1 | Privacidade e consentimentos: política, consentimento escrito, autorização à Whoop, pedido à Oura. | 0001, 0003, 0004 |
| SETUP-1 | Setup com o utilizador final (fluxo 8). | 0001, 0002, 0006 |

## 4. Requisitos de qualidade

| ID | Atributo | Requisito mensurável |
|---|---|---|
| QR1 | Segurança | O `/mcp` recusa qualquer pedido sem a chave certa (401). O token dos Atalhos só dá acesso a `/v1/due`, `/v1/intake` e `/v1/documents`, nunca à leitura de dados de saúde. Os segredos ficam só em variáveis de ambiente. |
| QR2 | Confirmação | Todas as ferramentas de escrita estão marcadas como escrita e configuradas como "Always ask", exceto o `build_dossier` (derivado regenerável, `destructiveHint: false`, "Always allow", ADR 0009); as de leitura têm `readOnlyHint: true` e `destructiveHint: false`. Um teste automático falha se uma escrita aparecer marcada como leitura. |
| QR3 | Privacidade | Nenhum valor de saúde, nome de documento ou texto extraído aparece nos logs; um teste verifica a função de log com dados de exemplo. Staging só com dados gerados. Região UE em repouso. |
| QR4 | Rastreabilidade | Cada facto tem origem (documento, dispositivo, voz), data e hora de registo. Cada escrita fica no `audit_log` só com nomes de campos. O `arquivo` só aceita acrescentar, e isso é imposto pelas permissões da base de dados. |
| QR5 | Exatidão | Valores numéricos vêm sempre de SQL, nunca do texto do RAG. As conversões de unidades são feitas em código, guardando o valor original. Na extração de análises, 100 % dos marcadores do conjunto de teste ficam com valor, unidade e referência certos, ou assinalados para revisão; nunca há valores inventados. |
| QR6 | Usabilidade por voz | As respostas começam pelo número ou pelo sim/não. A confirmação de escrita repete exatamente o que vai ser gravado, com data e hora. |
| QR7 | Desempenho | As ferramentas de leitura respondem em menos de 2 s (p95) no staging. Nenhuma resposta passa os 100 000 caracteres: períodos longos vêm agregados (médias semanais ou mensais). A `api` não adormece. |
| QR8 | Fiabilidade | Os jobs são idempotentes e ficam registados em `job_run`. Uma sincronização falhada repete na execução seguinte sem duplicar. Os uploads são idempotentes por hash. O servidor assinala quando os Atalhos ficam mais de 3 horas sem perguntar. |
| QR9 | Manutenibilidade | TypeScript strict. Testes escritos antes do código nas regras de negócio (regra de fonte, conversões, lembretes, versões de suplementos). O CI verde é condição para merge. A lógica vive no servidor, não em prompts nem no artefacto. |
| QR10 | Recuperabilidade (produção) | Backup diário da base de dados e restauro testado antes do primeiro dado real. Originais protegidos pelo lixo e pelas versões do Drive; o R2 é reavaliado. |
| QR11 | Língua | Interface e respostas em português de Portugal; dossiê e email na língua do médico. |
| QR12 | Custo | Staging abaixo de 10 USD por mês. Produção cerca de 50 USD por mês (Railway Pro, Workspace, API), mais a leitura inicial do histórico (60 a 75 USD, uma vez). |

## 5. Iterações

O desenvolvimento é iterativo. Cada iteração termina com algo que corre no staging e é validado no iPhone do João.

| Iteração | Objetivo | Conteúdo | Fim quando |
|---|---|---|---|
| **0 — Fundação** | Esqueleto a correr e riscos do iPhone eliminados primeiro. | INF-1 a INF-5, D2 | O conector "Health Hub" responde no iPhone com dados gerados, e as 5 verificações do primeiro dia estão feitas. |
| **1 — MVP: conversa e suplementos** | Cenários SC3, SC5 e SC6, e SC2 com o Atalho. | C1, C3, S1, S2, C4, S3, S4, C2, C5 | SC2, SC3, SC5 e SC6 passam no iPhone. |
| **2 — MVP: documentos, frase do dia e ecrãs** | Cenários SC1 e SC4 e os ecrãs. | INF-6, D3, D4, ARQ-1, D5, E1 a E5, E7 | SC1, SC4 e SC10 passam. **MVP validado.** |
| **3 — RAG** | Cenário SC9 com pesquisa por significado. | RAG-2, RAG-1 | A avaliação mostra o ganho (ou não) face à pesquisa de texto, e a decisão de ligar fica registada. |
| **4 — Dados reais e setup** | Passagem ao utilizador final. | D1, INF-7, INF-8, SEC-1, E6, C6, SETUP-1 | SC7 e SC8 feitos com ele. |

**Prioridades:**
- **P0:** sem isto, nada funciona ou o risco fica por eliminar.
- **P1:** núcleo do MVP.
- **P2:** v1, antes do setup.
- **P3:** pode esperar.
