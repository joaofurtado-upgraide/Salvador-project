# Spec: Iteração 3 — RAG híbrido medido

- Estado: Concluída em código (commit 9e69ad5, 16/12/2026); RAG ligado no staging com o driver `local` (decisão do João, 16/12/2026)
- Data: 2026-12-15
- Issues: #28 [RAG-2], #29 [RAG-1]
- Fontes: ADR 0005 (secções "Opção E", "Opção F", "Desenho proposto para o passo 2", "Modelos de embeddings" e a atualização de 2026-12-14), `docs/requisitos.md` (QR3, QR5, QR9), `docs/specs/iteracao-2.md` (o que `search_archive` já faz)

Autoridade para a iteração 3. Ordem de prevalência: issue do GitHub, esta spec, ADR.

## Global Constraints

As regras das iterações 0 a 2 continuam a valer: `iteracao-0.md` pontos 1 a 12, `iteracao-1.md` pontos 13 a 17 e `iteracao-2.md` pontos 18 a 23. Ficam aqui resumidas:
- PT-PT nos textos e identificadores em inglês.
- Versões fixas.
- Nada de `console.*` nem de dados de saúde em logs.
- Segredos só em variáveis de ambiente.
- Escrita só por casos de uso com `runWrite`.
- Números de SQL.
- "Hoje" em Lisboa a partir de `ctx.now`.
- Sem rede nos testes da suite normal.
- **Sem commits**.
- Nunca `railway up` nem `railway variables set`.

Mais estas, novas:

24. **Medir antes de ligar.** O RAG só fica ligado por omissão se ganhar à pesquisa de texto no conjunto de avaliação. A comparação e a decisão ficam escritas no ADR 0005 como "Proposta", e o João decide. Até lá, `RAG_ENABLED=false` por omissão.
25. **Fornecedor de embeddings atrás de uma interface.** `Embedder` em `server/src/embeddings/` tem três drivers:
   - `fake`: determinístico, sem rede, só para testes;
   - `local`: modelo aberto a correr no próprio processo, sem dados a sair do servidor;
   - `voyage`: API da Voyage AI, só se o Salvador aceitar um segundo fornecedor (pergunta 5).

   O driver escolhe-se por `EMBEDDINGS_DRIVER`. O arranque falha se o driver for `voyage` sem chave, ou um valor desconhecido.
26. **Os números nunca vêm do RAG.** Os pedaços de análises indexam só o resumo do documento, nunca os valores. As respostas de `search_archive` mantêm a origem e o estado. O RAG muda apenas a ordem e a escolha dos documentos, nunca o conteúdo devolvido.
27. **Avaliação reprodutível.** O corpus e as perguntas de avaliação são ficção gerada, guardada no repositório (público), sem pessoas nem dados reais. Ninguém real tem o nome de nenhum médico do corpus. A avaliação de texto e a avaliação híbrida com o `fake` correm na suite normal. A avaliação com um embedder real corre à mão (`pnpm eval:archive --driver local`) e o resultado fica guardado em ficheiro.

---

## Task 1: [RAG-2] Conjunto de avaliação do arquivo (#28)

**Ficheiros:**
- `server/eval/archive/corpus.json`: documentos fictícios.
- `server/eval/archive/questions.json`: as perguntas.
- `server/src/eval/archive-eval.ts`: carrega o corpus numa base, corre as perguntas e calcula as métricas.
- O script `eval:archive`.
- `server/eval/archive/results/text.json`: a baseline.
- Um teste.

**Requisitos:**

1. **Corpus.** Tem 20 a 30 documentos de texto livre fictícios, coerentes com a pessoa do gerador:
   - relatórios de consulta (cardiologia, medicina geral, oftalmologia, dermatologia…), cartas, resumos de alta e notas criadas na conversa;
   - uma parte em inglês;
   - resumos de análises sem valores;
   - siglas (PCR/CRP, HbA1c, LDL), datas, nomes de médicos fictícios e paráfrases.

   Cada documento tem `id` estável, `kind`, `date`, `doctor`, `specialty`, `title`, `summary_pt`, `tags` e `body`. É carregado com os mesmos caminhos de escrita do arquivo (`arquivo.document`/`archive_text`/`note`) por uma função de carga própria da avaliação, com `ctx.now` fixo.
2. **Perguntas.** São 30 a 40, cada uma com `id`, `query` (como o Claude a passaria a `search_archive`), filtros opcionais e `expected` (1 ou mais ids de documentos relevantes). Misturam:
   - perguntas exatas (sigla, nome do médico);
   - paráfrases sem palavras em comum ("o médico dos olhos", "problemas de pele");
   - perguntas em PT sobre texto em EN, e o contrário;
   - perguntas sobre notas livres;
   - 3 ou mais perguntas sem resposta no corpus (`expected: []`), para medir falsos positivos.
3. **Métricas.** Por modo de pesquisa: recall@1, recall@5, recall@10 e MRR sobre as perguntas com resposta. Nas perguntas sem resposta, conta-se a taxa de "devolveu algo". Calcula-se também a lista de perguntas falhadas por modo.
4. **Baseline.** O resultado com a pesquisa de texto atual (`search_archive` tal como está) fica gravado em `results/text.json` (métricas e perguntas falhadas). Um teste da suite normal corre a avaliação de texto e compara com o ficheiro, em igualdade exata, porque é determinístico. Uma mudança na pesquisa que mude a baseline obriga a regenerar o ficheiro, o que fica visível no diff.
5. A avaliação chama a função de domínio da pesquisa (a mesma que a ferramenta usa), não SQL próprio.

## Task 2: [RAG-1] Pedaços, embeddings e indexação (#29, parte 1)

**Ficheiros:**
- `server/src/embeddings/`: `embedder.ts` (interface), `fake.ts`, `local.ts`, `voyage.ts` e `index.ts` (fábrica).
- `server/src/domain/rag/chunk.ts`.
- `server/src/domain/rag/index-archive.ts`.
- A migração `0016_archive_chunks.sql`.
- O job `index_archive`.
- Config e testes.

**Requisitos:**

1. **Pedaços** (ADR 0005, "Desenho proposto"):
   - uma nota é um pedaço;
   - relatórios e cartas partem-se por secção ou parágrafo, com 300 a 500 tokens (aproximados por caracteres) e sobreposição pequena;
   - as análises dão um único pedaço com título e resumo, sem valores.

   Cada pedaço leva um cabeçalho de contexto com título, data, médico, especialidade e tipo. `chunk.ts` é uma função pura com testes de tabela.
2. **Tabela `derivados.archive_chunk`.** Colunas:
   - `id`;
   - `document_id` ou `note_id`;
   - `archive_text_id`, que aponta para a versão do texto usada;
   - `ordinal`;
   - `content`, que é o texto com cabeçalho;
   - `model`;
   - `embedding vector` sem dimensão fixa, para os modelos poderem ter dimensões diferentes;
   - `created_at`.

   Fica em `derivados`, porque é uma interpretação e pode ser regenerada. O `hh_app` tem SELECT, INSERT e DELETE nesta tabela (reindexar apaga os pedaços de uma versão antiga). Não há índice aproximado: a pesquisa é exata, por ADR 0005.
3. **Interface `Embedder`:**

   ```ts
   embed(texts: string[], kind: "document" | "query"): Promise<number[][]>
   ```

   tem também `model` e `dimensions`. Comportamento por driver:
   - **`fake`:** um vetor determinístico por hashing de n-gramas de palavras normalizadas (sem acentos, minúsculas). Duas frases com palavras em comum ficam próximas. Não tem rede.
   - **`local`:** usa `@huggingface/transformers` (versão fixa) com um modelo multilingue pequeno, por omissão `Xenova/multilingual-e5-small` (384 dimensões; prefixos `query: ` e `passage: `). O modelo é configurável por `EMBEDDINGS_MODEL`, e a cache dos pesos fica numa pasta configurável fora do repositório.
   - **`voyage`:** chama a API REST da Voyage com `fetch`, `voyage-4` e `input_type` igual a `document` ou `query`. A chave vem de `VOYAGE_API_KEY`. Faz lotes, tem timeout e um retry. Só se testa com um servidor HTTP falso local.
4. **Indexação incremental.** O job recorrente `index_archive` corre em todas as janelas e não é bloqueado pela regra do "ok":
   - encontra as versões de `archive_text` (a mais recente por documento ou nota) sem pedaços para o modelo atual;
   - parte, calcula os embeddings e grava, em lotes de 32 e no máximo 200 pedaços por execução;
   - apaga os pedaços de versões antigas do mesmo documento.

   É idempotente e tem lock (advisory) para não correr duas vezes em paralelo. Só corre com `RAG_ENABLED=true`. Com o driver em falta ou mal configurado, regista `skipped/not_configured` uma vez por dia.
5. Nada dos textos vai para logs. Os logs só levam contagens, o modelo e a duração.

## Task 3: [RAG-1] Pesquisa híbrida com RRF, flag e decisão (#29, parte 2)

**Ficheiros:**
- `server/src/domain/archive.ts`: a pesquisa ganha um ramo híbrido.
- Config `RAG_ENABLED`.
- Os modos da avaliação em `archive-eval.ts`.
- `server/eval/archive/results/hybrid-fake.json`.
- `server/eval/archive/results/hybrid-local.json`: gerado à mão.
- ADR 0005: secção nova "Resultado da avaliação".
- Testes.

**Requisitos:**

1. Com `RAG_ENABLED=true` e pedaços indexados, `searchArchive` funde dois rankings numa só query SQL por Reciprocal Rank Fusion, com constante 60:
   - o ranking de texto atual (por documento);
   - o ranking vetorial: a distância de cosseno do embedding da pergunta aos pedaços, agregada por documento pelo melhor pedaço, sobre os 50 melhores pedaços.

   Os filtros (tipo, datas, médico, especialidade) aplicam-se aos dois ramos. O limite de 10 resultados mantém-se, e a resposta tem a mesma forma, mais `retrieval: "text" | "hybrid"`. O excerto vem do melhor pedaço quando é o ramo vetorial que traz o documento, com `snippet_source: "pedaço"`.
2. Com `RAG_ENABLED=false`, sem pedaços ou com o embedder a falhar, a pesquisa é exatamente a de texto (`retrieval: "text"`). Uma falha do embedder regista um código estável e nunca faz falhar a pesquisa.
3. Nenhuma ferramenta numérica muda (QR5). Há um teste que garante que `get_labs` e `get_metrics` não leem `archive_chunk`.
4. **Avaliação.** `pnpm eval:archive --mode hybrid --driver fake|local|voyage` grava `results/hybrid-<driver>.json`. A suite normal corre `hybrid` com `fake` e compara com o ficheiro, como na baseline.
5. **Decisão.**
   - Corre-se à mão a avaliação com `local` (descarrega o modelo uma vez) e grava-se o resultado.
   - No ADR 0005 escreve-se uma tabela com as três colunas `text`, `hybrid-fake` e `hybrid-local`, para recall@1, recall@5, recall@10, MRR e falsos positivos, mais a lista de perguntas que só um dos modos acerta.
   - Junta-se uma "Proposta" de ligar ou não `RAG_ENABLED` e de qual driver usar, dependente da pergunta 5 ao Salvador. O João decide.
6. `search_archive` (a descrição da ferramenta) passa a dizer quando a pesquisa é por significado. O snapshot e o contrato das ferramentas são atualizados.

---

## Fim da iteração

Em código:
- todas as tarefas revistas;
- suite verde, com lint, formato e tipos limpos;
- `results/text.json` e `results/hybrid-fake.json` atualizados;
- ADR 0005 com o resultado da avaliação e a proposta.

A avaliação com o modelo local corre nesta máquina, e o modelo descarrega-se uma única vez.
