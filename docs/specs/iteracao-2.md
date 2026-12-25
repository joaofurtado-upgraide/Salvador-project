# Spec: Iteração 2 — MVP: documentos, frase do dia e ecrãs

- Estado: Concluída em código (commit 35f0b57, 15/12/2026); validação no iPhone e na conta Claude por fazer
- Data: 2026-12-15
- Issues: #17 [INF-6], #18 [D3], #19 [D4], #20 [ARQ-1], #21 [D5], #22 [E1], #23 [E2], #24 [E3], #25 [E4], #26 [E5], #27 [E7]
- Fontes: ADR 0005 (leitura e pesquisa), ADR 0006 (Atalho "Guardar no Health Hub"), ADR 0007 (artefacto), ADR 0008 (originais no Drive), ADR 0002 (tabela de ferramentas), `docs/requisitos.md` (QR1–QR12), `docs/specs/iteracao-0.md` e `iteracao-1.md` (o que já existe)

Autoridade para a iteração 2. Ordem de prevalência: issue do GitHub, esta spec, ADR.

## Global Constraints

As regras globais das iterações 0 e 1 continuam a valer (`iteracao-0.md` pontos 1 a 12, `iteracao-1.md` pontos 13 a 17): PT-PT nos textos, identificadores em inglês; versões fixas; nada de `console.*` nem de dados de saúde em logs; segredos só em variáveis de ambiente; escrita só por casos de uso em `server/src/domain/` com `runWrite`; contrato das ferramentas com `defineReadTool`/`defineWriteTool`, QR2 e snapshot; números de SQL; "hoje" em `Europe/Lisbon` a partir de `ctx.now`; testes com dados do gerador; **sem commits**; nunca `railway up` nem `railway variables set`.

Mais estas, novas:

18. **Nomes e conteúdos de documentos são dados de saúde.** Nome de ficheiro, texto extraído, nome de laboratório, marcadores e valores nunca vão para logs nem para valores do `audit_log`. Logs só com ids, contagens, estados e códigos estáveis.
19. **LLM atrás de uma interface.** Toda a chamada à API da Anthropic passa por uma interface injetável (`LlmClient` em `server/src/llm/`), com implementação real (`@anthropic-ai/sdk`) e falsa para testes. Nenhum teste da suite normal chama a API real; os testes "ao vivo" só correm com `LIVE_LLM=1` e `ANTHROPIC_API_KEY`, e ficam fora do CI. Modelos configuráveis por variável de ambiente, por omissão `claude-opus-5-5`; `output_config.effort` explícito; saída estruturada com `output_config.format` (zod); `stop_reason` igual a `refusal` ou `max_tokens` é erro, nunca resultado vazio. Referências: `.superpowers/sdd/iteracao-2/ref/claude-ts-readme.md` e `claude-ts-tool-use.md` (secção "Structured Outputs").
20. **O original é imutável e identifica-se pelo SHA-256 dos bytes tal como chegaram.** Conversões (HEIC → JPEG, rotação, redimensionamento) são derivados em memória, gerados a pedido, nunca guardados como original.
21. **Interpretações da AI ficam em `derivados`; factos só com confirmação.** A extração de um documento é guardada no `arquivo` (JSON bruto, modelo, versão do prompt); os marcadores só entram em `factos.lab_marker` por `confirm_document`.
22. **Jobs.** Os jobs novos correm no serviço `jobs`, decidem pela hora de Lisboa, são idempotentes e ficam em `sistema.job_run`. Jobs recorrentes (que correm em todas as janelas de 15 minutos) não podem ser bloqueados pela regra "já correu 'ok' hoje", que só vale para os jobs diários.
23. **Sem rede nos testes.** Drive e S3 testam-se com um teste de contrato comum: o driver `memory`, o `s3` contra MinIO em Testcontainers e o `drive` contra um servidor HTTP falso local que imita os endpoints usados da API do Drive v3.

---

## Task 1: [INF-6] `OriginalStore` com drivers `drive`, `s3` e `memory` (#17)

**Ficheiros:** `server/src/store/` (`original-store.ts` interface, `memory.ts`, `s3.ts`, `drive.ts`, `index.ts` fábrica a partir da config), `server/src/config.ts`, `server/src/http/startup.ts` (fail-closed), `.env.example`, `docs/staging.md` (variáveis novas e como criar o bucket do Railway e o Drive partilhado de teste), testes de contrato em `server/test/store/`.

**Requisitos:**
1. Interface: `put({ sha256, bytes, mimeType, year, appProperties }) → { key, driveFileId?, driveRevisionId?, webViewLink? }`, `get(key) → bytes`, `stat(key) → { sizeBytes, sha256? } | null`, `link(key) → { url, expiresAt? }`, `findBySha256(sha256) → key | null`. Idempotente por hash: `put` de bytes já guardados devolve a mesma chave sem duplicar.
2. Driver `drive`: autenticação por conta de serviço (`google-auth-library`, JWT, âmbito `https://www.googleapis.com/auth/drive`), com `subject` opcional (`DRIVE_IMPERSONATE`, para a DWD de produção). Chamadas REST ao Drive v3 com `supportsAllDrives=true`. Grava em `Originais/AAAA/` dentro do Drive partilhado `DRIVE_SHARED_DRIVE_ID` (cria as pastas se faltarem, sem duplicar), com upload multipart ou retomável, escreve `appProperties` (`hh_sha256`, `hh_document_id` quando houver) e confirma que o `sha256Checksum` devolvido é igual ao calculado (se não for, erro `store_checksum_mismatch`). Guarda `id`, `headRevisionId` e `webViewLink`. `link` devolve o `webViewLink` sem chamar a API. Nunca apaga.
3. Driver `s3` (plano B, também o do staging enquanto não houver Drive): `@aws-sdk/client-s3`, chave `originais/AAAA/<sha256>`, `link` por URL pré-assinado de 15 minutos. Aceita as variáveis do bucket do Railway.
4. Driver `memory`: só permitido com `NODE_ENV` de teste ou desenvolvimento.
5. Config: `ORIGINAL_STORE` (`drive` | `s3` | `memory`); `GOOGLE_SERVICE_ACCOUNT_JSON` (JSON ou base64), `DRIVE_SHARED_DRIVE_ID`, `DRIVE_IMPERSONATE?`; `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. Em staging/produção o arranque recusa configuração incompleta (como as chaves).
6. Teste de contrato único corrido contra os três drivers (MinIO em Testcontainers; Drive contra servidor falso que verifica cabeçalhos, `supportsAllDrives` e o corpo).

## Task 2: [D3] Upload de originais: `POST /v1/documents` e `upload_document` (#18)

**Ficheiros:** `server/migrations/0009_documents.sql`, `server/src/domain/originals.ts` (`ingestOriginal`), `server/src/domain/pdf.ts` (deteção de PDF com palavra-passe), `server/src/http/v1.ts` (rota), `server/src/mcp/tools/upload-document.ts`, `shortcuts/guardar.md` (Atalho "Guardar no Health Hub"), testes.

**Requisitos:**
1. `ingestOriginal(db, store, ctx, { bytes, filename?, mimeType, origin, batchId? })`: calcula o SHA-256; se já existe em `arquivo.document`, devolve `{ document_id, duplicate: true }` sem gravar nada; senão grava no `OriginalStore`, insere `arquivo.document` (driver, chave, ids do Drive, nome, tipo, tamanho, origem, `batch_id`) e `factos.document_status` com `unread`. Auditoria só com nomes de campos.
2. Tipos aceites: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif` (tipo confirmado pelos bytes, não só pelo cabeçalho). Outro tipo → 415 / `VALIDATION`. Limites: 25 MB no REST, 16 MiB no MCP.
3. PDF com palavra-passe (`/Encrypt` no trailer) → guardado tal como chegou, com estado `read_error` e `read_error_code = 'pdf_password'`.
4. Lote: fotos com o mesmo `batch_id` formam **um** documento lógico. Cada foto é um `arquivo.document`; o primeiro recebido é o principal e é o único com linha em `document_status`; os outros ligam-se a ele (`batch_primary_id`) e a ordem é a da receção. A leitura só começa 2 minutos depois da última página do lote.
5. `POST /v1/documents` (token dos Atalhos, multipart, campo `file` repetível, `batch_id` opcional): responde já com `{ document_id, status, duplicate }` e a mensagem PT ("Guardado. Vou ler e aviso no Claude." / "Já existia."). Erros no formato da `/v1`.
6. `upload_document` (escrita, `idempotentHint: true`): `filename`, `mime_type` e o conteúdo (argumento-ficheiro do artefacto, entregue em base64 em `content_base64`); mesma função de domínio.
7. Migração 0009: colunas novas em `factos.document_status` (`read_error_code`, `page_count`, `flags jsonb`), em `arquivo.document` (`batch_primary_id`), e tabela `sistema.document_read` (lease de leitura: `document_id`, `started_at`, `attempts`, `last_error_code`).
8. `shortcuts/guardar.md`: passo a passo PT-PT (folha de partilha → "Guardar no Health Hub" → `POST /v1/documents`), sem valores de token.

## Task 3: [D4] Dicionário de marcadores e conversão de unidades (#19, parte 1)

**Ficheiros:** `server/migrations/0010_marker_dictionary.sql`, `server/src/domain/markers/dictionary.json` (dados), `server/src/domain/markers/units.ts` (conversão), `server/src/domain/markers/dictionary.ts` (carregar e procurar), testes (TDD obrigatório, QR9).

**Requisitos:**
1. Tabela `factos.marker_dictionary` (`key` pk, `name_pt`, `synonyms text[]`, `canonical_unit` UCUM, `molar_mass` opcional, `loinc` opcional, `plausible_low`/`plausible_high` largos para apanhar erros de leitura) semeada pela migração a partir de `dictionary.json`, com 80 a 100 marcadores comuns em Portugal. Separa os que parecem iguais: PCR e PCR ultrassensível (`crp`, `hs_crp`), vitamina D 25-OH e 1,25-OH, T4 livre e total, testosterona total e livre, glicose em jejum e pós-prandial. Tem de cobrir todos os marcadores do gerador (`server/src/seed/labs.ts`).
2. Conversão em código determinístico, nunca o LLM: `@lhncbc/ucum-lhc` para conversões dimensionais (incluindo massa ↔ mol com a massa molar) e uma tabela de fatores/fórmulas por marcador para o resto (HbA1c % ↔ mmol/mol, UI de vitaminas). Normalização de unidades impressas comuns (`mg/dl`, `mg/dL`, `µg/L`, `ug/L`, `mmol/l`, `x10^9/L`, `10^3/µL`…) antes de converter.
3. `convertMarker(key, value, unitPrinted) → { value, unit } | { error: 'unit_unknown' | 'not_convertible' }`; a referência converte-se com o mesmo fator. Testes por tabela para cada conversão do dicionário e para os marcadores do gerador.

## Task 4: [D4] Leitura de documentos, verificação e confirmação (#19, parte 2)

**Ficheiros:** `server/src/llm/` (`client.ts` interface, `anthropic.ts`, `fake.ts`), `server/src/domain/reading/` (`extract-schema.ts`, `prompt.ts` com `PROMPT_VERSION`, `prepare.ts` HEIC/rotação/tamanho, `verify.ts`, `read-document.ts`), `server/src/domain/documents.ts` (estender `confirmDocument`, novo `rejectDocument`), `server/src/jobs.ts`/`domain/jobs.ts` (job recorrente `read_documents`), `server/src/http/v1.ts` e `mcp/tools/upload-document.ts` (disparar a leitura em segundo plano depois do upload), ferramentas `confirm-document.ts`, `reject-document.ts`, `server/src/seed/lab-pdf.ts` + script `seed:lab-pdf` (PDF fictício de análises a partir do gerador), testes e `server/test/reading/live.test.ts` (só com `LIVE_LLM=1`).

**Requisitos:**
1. Uma chamada por documento (`effort: high`, modelo `LLM_MODEL_READ`): devolve por schema o tipo de documento, língua, laboratório/clínica, médico, especialidade, data do documento, resumo em PT, etiquetas canónicas, transcrição do texto e a lista de marcadores com: nome impresso, chave do dicionário ou `null`, valor impresso (texto), valor numérico, comparador (`<`, `>`, `null`), unidade impressa, referência impressa, limites, sinal do laboratório, data da colheita, página e legibilidade (`boa` | `duvidosa`). O prompt inclui a lista de chaves do dicionário e as regras do ADR 0005 (ignorar "resultados anteriores", várias datas de colheita, qualitativos como texto, nunca converter nem calcular).
2. Preparação: PDF vai como bloco `document`; HEIC/HEIF convertidos para JPEG (`heic-convert`), rotação corrigida e lado maior ≤ 2576 px (`sharp`); lote = todas as imagens por ordem numa só chamada.
3. Verificação determinística por marcador, com `flags`: `unknown_marker`, `unit_unknown`, `value_mismatch` (valor impresso não dá o número), `implausible` (fora do intervalo do dicionário), `ref_invalid`, `date_invalid` (futuro ou antes de 1900), `illegible`. Conversão pela Task 3, com o original guardado. Verificação de provável duplicado: mesmo laboratório, mesma data de colheita e a maioria dos pares marcador/valor iguais a um documento confirmado → `flags.probable_duplicate_of`.
4. Resultado: `arquivo.document_extraction` (JSON bruto, modelo, versão do prompt, uso de tokens), `arquivo.archive_text` (título, resumo PT, etiquetas, língua, corpo = transcrição marcada como derivada) e `document_status` → `pending` com tipo, data, laboratório, especialidade e `flags`. Falha da API, `refusal` ou `max_tokens` → `read_error` com código estável e nova tentativa no job seguinte (até 3).
5. Execução: depois do upload, a leitura arranca em segundo plano no processo da `api`; o job recorrente `read_documents` apanha o que ficou por ler (lease de 10 minutos em `sistema.document_read`, `for update skip locked`, no máximo 4 em paralelo). Sem `ANTHROPIC_API_KEY`, o job regista `skipped` com `not_configured`.
6. `confirm_document(id, accept_flagged?: number[])`: todos os marcadores sem `flags` entram em `factos.lab_marker` de uma vez, com origem `documento`; os assinalados só entram se o índice vier em `accept_flagged`. Estado → `confirmed`. `confirmation_pt`: "Análises de 12/11/2026, Unilabs: 34 marcadores, 2 fora da referência. 1 por rever fica de fora." Documento já confirmado → `changed: false`.
7. `reject_document(id, reason?)`: estado → `rejected`; nada entra nos factos.
8. Conjunto de teste de extração: `seed:lab-pdf` gera PDFs fictícios das análises do gerador; o teste ao vivo lê-os e exige 100 % dos marcadores com valor, unidade e referência certos, ou assinalados (QR5). A suite normal usa o `fake` com as extrações esperadas.

## Task 5: [ARQ-1] Pesquisa no arquivo e documentos (#20)

**Ficheiros:** `server/migrations/0011_archive_search.sql`, `server/src/domain/archive.ts` (`searchArchive`, `listDocuments`, `getDocument`, `getDocumentLink`), ferramentas `search-archive.ts`, `list-documents.ts`, `get-document.ts`, `get-document-link.ts`, testes.

**Requisitos:**
1. `unaccent` utilizável por `hh_app`: o `hh_app` não tem acesso ao schema `public`. A migração cria uma função imutável num schema a que o `hh_app` tem acesso (por exemplo `arquivo.f_unaccent(text)`, que chama `public.unaccent` com o dicionário qualificado), com teste a correr **como `hh_app`**.
2. Índices: o `tsv` existente (português) passa a usar `f_unaccent`; mais um `tsvector` `simple` sem stemming para siglas (hs-CRP, LDL, TSH), ambos sobre título, resumo PT, etiquetas e corpo. A pesquisa combina os dois (`websearch_to_tsquery`), ordena por `ts_rank` e usa o `archive_text` mais recente de cada documento.
3. `search_archive(query, type?, from?, to?, doctor?, specialty?, limit?)`: máximo 10; cada resultado traz id, título, data, tipo, **origem** (laboratório, médico ou "nota criada na conversa"), estado e excerto (`ts_headline`). Pesquisas sem resultados ficam em `sistema.search_miss` (texto, filtros, hora) — tabela, nunca logs.
4. `list_documents(status?, type?, from?, to?)`: estado, tipo, data, número de marcadores e quantos fora da referência; inclui notas.
5. `get_document(id, page?)`: metadados, estado, `flags`, marcadores extraídos (ou confirmados) e texto paginado em blocos de 8 000 caracteres; nunca o binário.
6. `get_document_link(id)`: `OriginalStore.link`.
7. Critério da issue: "o que disse o cardiologista em 2024 sobre a PCR?" encontra o relatório de cardiologia do gerador (inglês, hs-CRP) com `query` "PCR cardiologista" e com "hs-CRP". Se o gerador não tiver o relatório em 2024, a data do teste segue a do gerador.
8. QR7: com o seed carregado, a pesquisa responde em menos de 2 s.

## Task 6: [D5] Frase do dia (#21)

**Ficheiros:** `server/src/domain/insight/` (`inputs.ts` agregação de 30 dias em SQL, `prompt.ts` com `PROMPT_VERSION`, `guard.ts`, `generate.ts`), `server/src/domain/insights.ts` (leitura `pending`), `server/src/jobs.ts`/`domain/jobs.ts` (job `daily_insight`), testes.

**Requisitos:**
1. Janela: entre as 06:30 e as 11:00 de Lisboa, em cada execução, gera a frase de hoje se ainda não existir **e** os dados da noite estiverem completos (as métricas do ecrã Hoje com valor para hoje); às 11:00 gera com o que houver, e a entrada regista o que falta. Idempotente: uma frase por dia (a segunda execução não gera).
2. Entrada: médias e valores dos últimos 30 dias por métrica (regra de fonte aplicada, scores de marca separados), tomas (adesão por suplemento) e mudanças de suplementos no período. Tudo de SQL.
3. Saída por schema: `sentence` (uma frase, ≤ 240 caracteres) e `per_metric` (uma frase por métrica do catálogo com dados). Modelo `LLM_MODEL_INSIGHT`, `effort: medium`.
4. G5: o prompt manda descrever e cruzar, nunca diagnosticar nem recomendar. Guarda determinística por lista de padrões PT (diagnóstico, doença, deves, recomendo, tratamento, toma…); se falhar, uma nova tentativa com o motivo; se falhar outra vez, não grava e o job regista `error` com `insight_guard`.
5. Grava em `derivados.daily_insight` com modelo, versão do prompt, entradas, uso de tokens e custo em USD (tabela de preços na config). QR12: o custo por dia fica consultável.
6. `get_daily_insight`: antes de existir a de hoje, devolve a da véspera com `status: 'pending'` e a data a que se refere (confirmar e completar o que a iteração 1 já faz).
7. Critério: com a mudança de magnésio do gerador, a frase pode referi-la; o teste com o `fake` verifica que a entrada inclui a mudança.

## Task 7: Ferramentas para os ecrãs: Hoje, análises e suplementos (#22, #24, #25 — lado do servidor)

**Ficheiros:** `server/migrations/0013_preferences.sql`, `server/src/domain/today.ts`, `server/src/domain/labs-read.ts` (estado face à referência), ferramentas `get-today.ts`, `set-today-metrics.ts`, testes.

**Requisitos:**
1. `sistema.preference` (chave, valor jsonb, `updated_at`). `set_today_metrics(metrics: 4 chaves do catálogo, sem repetidas)` grava a escolha (escrita, `idempotentHint: true`, `changed: false` se igual).
2. `get_today(date?)`: frase do dia (com estado) e 4 cartões, por omissão recuperação, sono, HRV e FC em repouso (chaves do catálogo), cada um com valor do dia, unidade, fonte, média dos 30 dias anteriores e variação em %. Calculado em SQL, nunca no artefacto (QR9).
3. `get_labs`: cada valor traz `ref_status` (`low` | `normal` | `high` | `unknown`) só face à referência do laboratório (G5: sem valores ótimos).
4. `get_intakes` já cobre a semana; confirmar que o ecrã Suplementos tem o que precisa (tomas por dia e bloco na semana) e acrescentar só o que faltar.

## Task 8: [E7] Dataset embutido para a UI (#27)

**Ficheiros:** `server/src/seed/dataset.ts` + script `dataset:build`, `artifact/data/calls.json` (as chamadas que o artefacto faz, com argumentos), `artifact/data/dataset.json` (gerado), teste.

**Requisitos:**
1. O dataset é gravado a partir das **respostas reais** das ferramentas: carrega o seed com âncora fixa numa base de teste, chama cada ferramenta de `calls.json` pelo servidor MCP em memória e guarda `{ generator_version, anchor, responses: { "<tool>|<args JSON canónico>": structuredContent } }`.
2. Teste: cada resposta valida contra o `outputSchema` da ferramenta; o dataset está atualizado face ao gerador (regenerar dá o mesmo ficheiro).
3. Só dados gerados (QR3). As datas são da âncora; a `FonteDemo` desloca-as para "hoje" ao carregar.

## Task 9: [E1]–[E5] Artefacto "Health Hub" (#22, #23, #24, #25, #26)

**Ficheiros:** `artifact/` (`index.html`, `src/*.js` em módulos ES sem build, `src/fonte/fonte-mcp.js`, `src/fonte/fonte-demo.js`, ecrãs `hoje.js`, `metrica.js`, `analises.js`, `suplementos.js`, `documentos.js`), `artifact/package.json` (workspace, testes com Vitest + jsdom), `artifact/README.md` (como publicar no claude.ai e o manifesto `mcp`). Regras da plataforma em `.superpowers/sdd/iteracao-2/ref/artifact-*.md`.

**Requisitos:**
1. Uma interface `FonteDeDados` com duas implementações: `FonteMcp` (conector chamado exatamente "Health Hub", só as ferramentas do manifesto do ADR 0007 ponto 3 mais `get_today` e `set_today_metrics`) e `FonteDemo` (`dataset.json`). O ecrã desenha logo com a demo enquanto o conector responde e mostra "Demo" sempre que a fonte é a demo.
2. Ecrãs: **Hoje** (frase com estado e data, 4 cartões com variação %); **Métrica** (frase própria e gráfico 7d / 30d / 1a com as mudanças de suplementos como linhas verticais, 1 ano agregado; Chart.js 4 + plugin de anotações do cdnjs); **Análises** (último valor, evolução e cor só face à referência); **Suplementos** (por bloco, tomas da semana, histórico); **Documentos** (lista com estado, abrir o original por `get_document_link`, botão "+" com `<input type="file">` e `upload_document` até 16 MiB, com a mensagem do Atalho acima disso).
3. PT-PT, legível no iPhone (áreas seguras, toque ≥ 44 px), nada de dados de saúde em `localStorage` (só separador e período).
4. Testes: com a `FonteDemo`, todos os ecrãs renderizam sem o conector (jsdom), e a lógica de apresentação (formatação, cores, períodos) tem testes.
5. Publicar não faz parte desta tarefa: fica para depois do staging, com o conector criado.

---

## Fim da iteração

SC1, SC4 e SC10 passam no staging (validação do João no iPhone). Em código: todas as tarefas revistas, suite verde, lint, formato e tipos limpos.
