# 0005. Leitura de documentos e RAG sobre o arquivo

- Estado: Aceite (com alteração)
- Data: 2026-12-14
- Requisitos relacionados: D2, D3, D4, C1, C2, E3, E5, E6; fluxos 2 e 4; ferramentas MCP `search_archive`, `get_document`, `get_labs`, `confirm_document`

## Contexto

O Health Hub recebe análises e outros exames de uma única pessoa: o histórico carregado no setup (pasta do Google Drive) e depois vários documentos por ano. Chegam em PDF ou em foto de papel, de laboratórios portugueses e estrangeiros, e entram sempre por REST (`POST /documents`), nunca pela conversa. O servidor guarda o original, deteta duplicados por hash, lê o documento "pela API do LLM com prompt fixo", extrai marcador, valor, unidade, referência, data e laboratório, converte unidades e deixa tudo pendente até um `confirm_document` por documento.

Esta ADR decide duas coisas diferentes, que convém não misturar:

1. **Leitura (extração estruturada):** como transformar um PDF ou uma foto em linhas de marcadores fiáveis, com nomes normalizados e unidades convertidas.
2. **Recuperação sobre o arquivo:** o que está por trás de `search_archive(texto)`, e se vale a pena um RAG (pesquisa por embeddings). O developer quer avaliar o RAG também para ganhar experiência.

Factos que condicionam a decisão:

- **Volume pequeno.** Dezenas a poucas centenas de documentos. Assumindo 300 documentos de 4 páginas, são cerca de 1 200 páginas. A parte em texto livre (relatórios de consultas e de imagiologia, notas "guardar para falar com o médico") é uma fração disto, na ordem das dezenas de milhares de tokens.
- **Os números são o produto.** Um valor mal lido ou uma unidade mal convertida é pior do que um documento por ler. O princípio "o brain é sagrado" obriga a separar o original (arquivo), o que foi derivado por máquina (transcrição, resumo, índice) e os factos confirmados.
- **Quem pesquisa é o Claude, não um pipeline nosso.** O Claude chama `search_archive`, lê os resultados e decide se chama `get_document`. Pode reformular a pesquisa e chamar várias vezes. Isto muda a conta do RAG: já existe um "agente" a fazer a recuperação.
- **Várias línguas.** Há médicos estrangeiros. Um relatório em inglês fala de "hs-CRP"; a pergunta vem em português e fala de "PCR". (E em inglês "PCR" é outra coisa: um teste de biologia molecular.)
- **Prazo.** Demo com dados fictícios antes de 24/12/2026. Na tabela de features, D2, D3 e D4 **não estão marcadas para a demo**: a demo usa 2 análises fictícias já carregadas. A leitura de documentos não está no caminho crítico da demo; a pesquisa (`search_archive`, C1) está, mas sobre dados semeados.

Ordens de grandeza de custo usadas abaixo (estimativas nossas, a confirmar com documentos reais): um PDF de análises de 4 páginas consome cerca de 15 a 20 mil tokens de entrada (a API cobra 1 500 a 3 000 tokens de texto por página mais até 1 568 tokens da imagem da página) e 6 a 8 mil de saída.

| Modelo (API da Anthropic) | Preço entrada / saída por milhão de tokens | Custo estimado por documento | Histórico de 300 documentos |
|---|---|---|---|
| `claude-opus-5-5` | 4 USD / 20 USD | 0,20 a 0,25 USD | 60 a 75 USD (uma vez) |
| `claude-sonnet-5-5` | 2 USD / 10 USD | cerca de 0,10 USD | cerca de 30 USD |
| `claude-haiku-5-5` | 0,10 USD / 0,50 USD | menos de 0,01 USD | menos de 3 USD |

Em regime normal (20 a 30 documentos por ano) o custo de leitura fica abaixo de 10 USD por ano com qualquer modelo. **O custo não é critério de decisão em nenhuma das duas partes; a exatidão e a complexidade são.**

## Opções consideradas

### Parte 1 — Leitura e extração

#### Opção A — LLM com PDF e imagem nativos, saída estruturada

O servidor envia o ficheiro à API do Claude (bloco `document` para PDF, bloco `image` para fotos) com um prompt fixo e um JSON Schema (`output_config.format`, "structured outputs"). A resposta já vem como JSON válido: metadados do documento e uma lista de marcadores. Para PDFs a API entrega ao modelo o texto extraído de cada página e a imagem da página, por isso o modelo vê a tabela tal como está impressa.

- Prós: uma só chamada, um só fornecedor (o mesmo que o requisito já prevê). Lida com layouts diferentes de laboratório para laboratório sem regras por laboratório. Lê várias línguas. O JSON é garantido pelo schema. Um estudo de 2026 (EACL, pista industrial) conclui que, com modelos multimodais fortes, a entrada só com imagem fica ao nível de pipelines com OCR, e que o OCR prévio pode até prejudicar ligeiramente.
- Contras: os erros de um LLM são plausíveis (um "4,5" lido como "4,8" não dá erro nenhum). A documentação da Anthropic avisa que o modelo pode errar em imagens de baixa qualidade, rodadas ou muito pequenas. Não há score de confiança por campo. O schema não impõe limites numéricos (mínimos e máximos não são garantidos pela API).
- Custo/esforço: ver tabela acima. Cerca de 1,5 a 2 dias para o pipeline mínimo (endpoint, fila, chamada, schema, estado pendente).
- Risco para a demo de 24/12: baixo. Não está no caminho crítico.

#### Opção B — OCR dedicado seguido de LLM (ou regras)

Um serviço de OCR documental extrai texto e tabelas com coordenadas e confiança; depois um LLM (ou regras por laboratório) mapeia as células para marcadores.

| Serviço | Preço por 1 000 páginas | Notas |
|---|---|---|
| AWS Textract | 1,50 USD (texto), 15 USD (tabelas), 50 USD (formulários) | Português suportado em texto impresso; manuscrito só em inglês, segundo a documentação |
| Google Document AI | 1,50 USD (OCR), 10 USD (Layout Parser), 30 USD (Form Parser) | Preços de páginas em cache, a confirmar |
| Mistral OCR | 4 USD (OCR 4.1), 2 USD (OCR 3) | Devolve Markdown com tabelas; empresa europeia |

- Prós: confiança por palavra e coordenadas (útil para destacar no original o valor duvidoso). Leitura determinística e repetível do texto impresso.
- Contras: o OCR não sabe o que é um marcador, uma unidade ou uma referência: continua a ser preciso um LLM a seguir, e os erros do OCR propagam-se. Dois fornecedores a receber dados de saúde em vez de um, mais uma conta de cloud, mais código. Regras por laboratório não escalam para laboratórios estrangeiros.
- Custo/esforço: preço irrelevante (1 200 páginas custam entre 2 e 80 USD). Esforço: mais 2 a 3 dias do que a opção A.
- Risco para a demo de 24/12: médio, só pelo tempo que consome sem benefício visível na demo.

#### Opção C — Híbrido: LLM a ler, código a verificar (OCR só como verificador, e só se for preciso)

A leitura é a da opção A. A diferença está no que acontece depois: o servidor não confia na leitura, verifica-a com regras determinísticas e assinala o que não bate certo. É isto que torna viável o "só se revê o que for assinalado" do setup.

Verificações em código, sem LLM:

- **Camada de texto do PDF.** Num PDF digital (a maioria dos que vêm por email), cada valor extraído tem de existir, tal como impresso, no texto da página indicada. É uma verificação anti-alucinação gratuita.
- **Sinalização do laboratório.** O schema pede o sinal impresso (asterisco, H/L, negrito) e a referência impressa. O código recalcula "fora da referência" e compara. Se divergem, assinala.
- **Plausibilidade por marcador.** Unidade conhecida para aquele marcador e valor convertido dentro de um intervalo fisiológico largo. Apanha o erro clássico da vírgula decimal ("6.500" contra "6,5").
- **Dupla leitura** dos documentos sem camada de texto (fotos e digitalizações): duas extrações independentes e comparação campo a campo. A este volume custa cêntimos.
- **OCR dedicado como terceiro leitor**, só se as medições com fotos reais mostrarem erros que a dupla leitura não apanha.

- Prós: mantém a simplicidade da opção A e responde à sua principal fraqueza. As verificações são código simples e testável. A confirmação por documento (requisito D4) passa a ter conteúdo: "34 marcadores, 2 fora da referência, 1 valor a rever".
- Contras: mais código do que a opção A. Para fotos não há camada de texto: a garantia é mais fraca e apoia-se na dupla leitura e na confirmação humana.
- Custo/esforço: opção A mais 1 a 2 dias para as verificações; dupla leitura duplica o custo de API só nos documentos sem texto.
- Risco para a demo de 24/12: baixo. As verificações podem entrar depois da demo.

### Parte 2 — Recuperação sobre o arquivo

Antes das opções, uma distinção que decide quase tudo: **perguntas sobre valores não são um problema de pesquisa em texto.** "Qual foi a minha ferritina mais alta em 3 anos?" responde-se com `get_labs` (SQL sobre os factos confirmados). Um RAG aqui é pior: devolve pedaços de tabelas, não agrega, não ordena e pode misturar unidades. O RAG só entra em jogo no texto livre: relatórios de médicos, relatórios de imagiologia, cartas e notas.

#### Opção D — Sem RAG: dados estruturados, pesquisa de texto do Postgres e leitura integral

- Valores: SQL (`get_labs`, `get_metrics`).
- `search_archive(texto, filtros)`: pesquisa de texto do Postgres (`tsvector`, extensão `unaccent`) sobre o texto do documento **e sobre um enriquecimento feito na ingestão**: a mesma chamada que lê o documento devolve um resumo em português, a língua, o tipo, o médico e a especialidade, e os marcadores mencionados já com o nome canónico. Filtros opcionais por tipo, período, médico e especialidade. Devolve uma lista curta (título, data, tipo, origem, excerto).
- `get_document(id)`: devolve o texto completo, que o Claude lê por inteiro.
- Um catálogo (`list_documents`, de que o ecrã E5 precisa de qualquer forma): 300 documentos a uma linha cada são cerca de 12 mil tokens, o Claude consegue percorrê-lo todo.

- Prós: nada de novo na infraestrutura. Exato em siglas, nomes próprios e datas ("ApoB", "Lp(a)", "Dr. Smith", "2024"), que é onde os vetores são fracos. O enriquecimento resolve o problema das línguas na ingestão: um relatório em alemão fica pesquisável em português. Como quem pesquisa é o Claude, ele próprio expande a pergunta (PCR, proteína C reativa, CRP) e tenta de novo. A Anthropic diz o mesmo sobre bases pequenas: abaixo de cerca de 200 mil tokens (500 páginas) não é preciso RAG, cabe tudo no contexto.
- Contras: falha quando a pergunta e o texto não partilham palavras nem etiquetas (uma nota que diz "glicina antes de deitar" e a pergunta "aquele suplemento para dormir"). Depende da qualidade do enriquecimento. A ordenação `ts_rank` do Postgres é fraca, o que só pesa com muitos resultados.
- Custo/esforço: 0,5 a 1 dia. Zero custo de operação adicional.
- Risco para a demo de 24/12: muito baixo.

#### Opção E — RAG vetorial: pgvector e embeddings

Cada documento de texto é partido em pedaços (chunks), cada pedaço é convertido num vetor por um modelo de embeddings e guardado no Postgres (extensão `pgvector`). A pesquisa converte a pergunta num vetor e devolve os pedaços mais próximos.

- Prós: encontra por significado, sem palavras em comum, e entre línguas sem depender de etiquetas. É o caso das notas livres e de conceitos espalhados por vários documentos ("algum médico falou em resistência à insulina?" quando os textos dizem "HOMA-IR elevado" ou "pré-diabetes").
- Contras: sozinho, é fraco exatamente no que este arquivo mais tem: siglas curtas, números, nomes e datas. Os pedaços perdem o contexto (quem disse, quando) se não levarem um cabeçalho. Mais um fornecedor a receber texto dos documentos (ou um modelo alojado por nós). O Postgres oficial do Railway já traz `pgvector` (ADR 0003, confirmado na revisão cruzada), por isso não é preciso outro template. Sem um conjunto de perguntas de teste não se sabe se está a ajudar.
- Custo/esforço: embeddings do arquivo inteiro custam cêntimos (ver tabela na Decisão). Esforço: 2 dias. A este volume nem é preciso índice aproximado (HNSW): uma pesquisa exata sobre poucos milhares de vetores demora milissegundos.
- Risco para a demo de 24/12: médio. Não é difícil, mas compete com o que a demo mostra.

#### Opção F — RAG híbrido: texto e vetores fundidos, com reranking opcional

As opções D e E em paralelo, com os dois rankings fundidos por Reciprocal Rank Fusion (constante 60) numa só query SQL, e opcionalmente um reranker a reordenar os 20 primeiros. É a arquitetura que a Anthropic mediu em "Contextual Retrieval": acrescentar contexto a cada pedaço e juntar BM25 aos embeddings reduziu as falhas de recuperação em 49 %, e em 67 % com reranking (num corpus muito maior do que o nosso).

- Prós: o melhor recall dos três. Cobre os casos exatos (texto) e os semânticos (vetores). É o padrão atual e, por isso, o que mais vale a pena aprender.
- Contras: mais peças para manter e afinar. Com 300 documentos, os 20 primeiros resultados já são quase todo o conjunto relevante: o reranker tem pouco para reordenar. O ganho face à opção D é real mas pequeno, e só se mede com avaliação.
- Custo/esforço: mais 1 dia sobre a opção E, mais 1 dia para o conjunto de avaliação. Custo de operação desprezável.
- Risco para a demo de 24/12: alto se for feito antes da demo; nulo se ficar atrás de uma flag depois dela.

#### O que cada opção acrescenta em perguntas reais

| Pergunta | D — sem RAG | E / F — com vetores |
|---|---|---|
| "Qual foi a minha ferritina mais alta nos últimos 3 anos?" | `get_labs`, resposta exata | Não se aplica; usar vetores aqui seria um erro |
| "O que disse o cardiologista em 2024 sobre a PCR?" | Filtro (especialidade cardiologia, ano 2024) devolve 1 a 3 relatórios; o Claude lê-os por inteiro e cruza com `get_labs`. Se o relatório está em inglês ("hs-CRP"), acerta pela etiqueta canónica e pelo resumo em português | Acerta também. Ganha só se a menção estiver num documento sem metadados nem etiqueta |
| "O radiologista alemão disse alguma coisa sobre o fígado?" | Acerta pelo resumo em português feito na ingestão | Acerta por semelhança entre línguas, sem depender do resumo |
| "Guardei uma nota sobre aquele suplemento para dormir, o que era?" | Pode falhar à primeira; o Claude reformula ou lista as notas todas (são poucas) | Acerta à primeira. É o melhor caso do RAG |
| "Algum médico falou em resistência à insulina?" | Apanha a maior parte com expansão de termos pelo Claude | Melhor recall quando o conceito aparece com outras palavras |

## Decisão

> **Atualização 2026-12-14 (decisão do João):** o RAG fica dentro do âmbito do projeto, e não como exercício para depois do setup. Ordem: extração estruturada e `search_archive` com pesquisa de texto primeiro; a seguir, RAG híbrido (tsvector + pgvector, fusão RRF) dentro do mesmo projeto, com o conjunto de 30 a 40 perguntas de avaliação a medir o ganho. A flag mantém-se para comparar com e sem RAG. O fornecedor de embeddings continua dependente da pergunta de privacidade (perguntas-salvador.md, n.º 5).

> **Atualização 2026-12-14 (ADR 0008):** proposta, por aceitar. O histórico do setup entra pela pasta `Entrada` de um Drive partilhado no Google Workspace do utilizador, que o servidor vigia de 15 em 15 minutos. A leitura não muda: o servidor vai buscar o original ao Drive em vez do bucket. O hash continua a ser o SHA-256 do original; o `sha256Checksum` do Drive serve para detetar duplicados antes de descarregar.

**Leitura: opção C.** O Claude lê o PDF ou a imagem diretamente e devolve JSON por schema; o código verifica. Sem OCR dedicado para já.

**Recuperação: opção D para a demo e para a primeira versão com dados reais. RAG adiado, feito a seguir como exercício de aprendizagem na forma híbrida (opção F), atrás de uma flag, e só ligado em produção se uma avaliação mostrar que ajuda.**

Porquê: com este volume, a qualidade das respostas depende de os números estarem certos e de os documentos terem bons metadados, não da técnica de pesquisa. O RAG acrescenta pouco (notas livres e conceitos parafraseados), e esse pouco pode ser medido depois sem custo de retrabalho, desde que o contrato de `search_archive` não mude. Fazer o RAG como aprendizagem é uma boa ideia; fazê-lo antes de 24/12 não é.

### Leitura: o que fica decidido

- **Modelo:** `claude-opus-5-5` por omissão, definido numa variável de ambiente. A este volume a diferença de custo para modelos mais baratos é de poucos dólares por ano e o risco é um número errado num registo de saúde. Baixar para `claude-sonnet-5-5` ou `claude-haiku-5-5` é uma decisão a tomar depois, com medições em documentos reais.
- **Chamada:** `output_config.format` com JSON Schema (o modelo não aceita `tool_choice` forçado). `effort` definido explicitamente (`high`), porque o valor por omissão neste modelo é `medium`. Tratar `stop_reason` igual a `refusal` ou `max_tokens` como "erro de leitura, tentar de novo", nunca como documento vazio. Guardar em cada documento o modelo, a versão do prompt e o JSON bruto, para poder reprocessar.
- **Uma chamada por documento** devolve: tipo de documento, língua, laboratório ou clínica, médico e especialidade, datas, resumo em português, e a lista de marcadores (vazia se não for uma análise).
- **Cada marcador** leva: nome impresso, chave canónica do dicionário (ou vazio se desconhecido), valor tal como impresso (texto), valor numérico, comparador (`<`, `>`), unidade impressa, referência impressa, limites da referência, sinal do laboratório, data da colheita, página e legibilidade (boa ou duvidosa).
- **Regras do prompt que evitam erros conhecidos:** ignorar colunas de "resultados anteriores" (senão criam-se duplicados com datas erradas); aceitar várias datas de colheita no mesmo ficheiro (um PDF digitalizado pode trazer vários anos); resultados qualitativos ("Negativo") ficam como texto; nunca converter nem calcular.
- **Processamento assíncrono:** `POST /documents` responde logo com o id; a leitura corre em segundo plano (uma leitura pode demorar perto de um minuto). Estados: por ler, pendente de confirmação, confirmado, rejeitado, erro de leitura (os mesmos do ADR 0003).
- **Fotos:** a API só aceita JPEG, PNG, GIF e WebP. As fotos do iPhone são HEIC por omissão, por isso o servidor converte para JPEG e corrige a rotação antes de ler. O original fica guardado tal e qual e é sobre ele que se calcula o hash. (Afeta a ADR 0006.)
- **PDFs digitalizados:** a API reduz a imagem de cada página de um PDF a um máximo de 1 568 tokens visuais; uma imagem enviada à parte pode ir até 2 576 px no lado maior. Para PDFs sem camada de texto, o servidor converte as páginas em imagens e envia-as como imagens. A confirmar com exemplares reais se faz diferença.
- **PDFs com palavra-passe** não são aceites pela API: o servidor tem de os desbloquear antes (ver perguntas). O que o upload responde nesse caso está no ADR 0006; o original fica guardado tal como chegou e a cópia desbloqueada é um derivado.
- **Duplicados:** o hash apanha o mesmo ficheiro. Não apanha a mesma análise em PDF e em foto. Segunda verificação depois da leitura: mesmo laboratório, mesma data de colheita e a maioria dos pares marcador e valor iguais resulta em "provável duplicado", mostrado na confirmação.
- **Setup:** processar a pasta do Drive com a API normal e 4 ou 5 leituras em paralelo (cerca de 100 documentos em 20 a 30 minutos). A Batch API dá 50 % de desconto mas pode demorar horas, o que não serve uma sessão de uma hora; a poupança seria de 30 USD.

### Nomes de marcadores e unidades

- **Dicionário próprio de marcadores**, numa tabela: chave canónica (por exemplo `crp_hs`), nome em português, sinónimos em várias línguas, unidade canónica, massa molar quando se aplica, e código LOINC opcional. Começa com 80 a 100 marcadores (rascunho gerado por LLM, revisto por nós). A lista segue no prompt; o modelo escolhe uma chave ou devolve "desconhecido". Um marcador desconhecido fica assinalado e, quando é confirmado, o nome impresso entra como sinónimo. O dicionário aprende com o uso.
- **LOINC como referência, não como chave.** O LOINC é o padrão internacional e foi adotado em Portugal (o Catálogo Português de Análises de Laboratório mapeia para LOINC), mas cada código distingue método, amostra e escala, e acertar no código exato a partir de uma linha impressa é difícil. Guardar o código quando é óbvio deixa a porta aberta a exportações futuras sem bloquear nada agora.
- **O dicionário tem de separar o que parece igual:** PCR e PCR ultrassensível, vitamina D 25-OH e 1,25-OH, T4 livre e total, testosterona total e livre, glicose em jejum e pós-prandial.
- **Unidades em UCUM** (o padrão de códigos de unidades). **A conversão é sempre código determinístico, nunca o LLM.** A biblioteca `@lhncbc/ucum-lhc` (da National Library of Medicine) valida e converte, incluindo massa para mol quando se indica a massa molar. Conversões que não são dimensionais (HbA1c de % para mmol/mol, unidades internacionais de vitaminas) ficam numa tabela de fatores ou fórmulas por marcador. Guarda-se sempre o valor e a unidade originais ao lado do convertido, e a referência do laboratório converte-se com o mesmo fator.

### Recuperação: o que fica decidido

- **Contrato estável de `search_archive(texto, tipo?, de?, até?, médico?, especialidade?)`.** Devolve no máximo 10 resultados com id, título, data, tipo, **origem** (laboratório, médico, ou nota criada na conversa), **estado** (pendente ou confirmado) e um excerto. A origem é obrigatória: uma nota escrita pela AI não pode ser lida como "o que o médico disse".
- **As notas** "guardar para falar com o médico" são documentos do tipo nota no mesmo arquivo, pesquisáveis pela mesma ferramenta.
- **Texto pesquisável:** camada de texto do PDF quando existe; transcrição feita pelo LLM quando não existe (marcada como derivada, não como original). Índice de texto na língua do documento, mais um índice sem stemming para siglas, mais o resumo e as etiquetas em português.
- **`get_document(id)`** devolve metadados, texto e marcadores, nunca o binário, com paginação para documentos longos.
- **Registar as pesquisas sem resultados.** É a medida mais barata de "o RAG faz falta?".

### Caminho incremental

| Passo | Quando | O que se faz |
|---|---|---|
| 0 | Até 22/12 (demo) | `search_archive` e `get_document` com pesquisa de texto sobre dados semeados: as 2 análises fictícias mais 4 ou 5 documentos fictícios, incluindo um relatório de cardiologia em inglês que menciona "hs-CRP", para a pergunta "o que disse o cardiologista sobre a PCR?" funcionar na demo. Opcional, se sobrar 1 dia: passar 2 PDFs fictícios pelo pipeline real de leitura para semear os dados (valida a D4 cedo). |
| 1 | Antes do setup (janeiro) | Pipeline de leitura completo (opção C): verificações, dicionário, conversões, duplicados, HEIC, PDFs protegidos. Medir a exatidão com 3 a 5 documentos reais. |
| 2 | Depois do setup, como aprendizagem | RAG híbrido atrás de uma flag (`ARCHIVE_SEARCH_MODE` com os valores `fts` ou `hybrid`). Primeiro o conjunto de avaliação: 30 a 40 perguntas em português sobre o arquivo, cada uma com os documentos esperados. Depois comparar texto, vetores, híbrido e híbrido com reranker em recall@5. |
| 3 | Só se o passo 2 o justificar | Ligar o modo híbrido em produção. Critério proposto: o híbrido acerta em perguntas do conjunto que o texto falha, sem piorar as restantes, ou o registo mostra pesquisas reais sem resultados. |

Desenho proposto para o passo 2: uma nota é um pedaço; relatórios partem-se por secção ou parágrafo (300 a 500 tokens) com um cabeçalho de contexto (título, data, médico, especialidade); das análises indexa-se só um pedaço de resumo por documento, porque os valores vêm por SQL. Coluna `vector(1024)`, fusão por RRF em SQL.

### Modelos de embeddings (estado em dezembro de 2026)

| Modelo | Preço por milhão de tokens | Notas |
|---|---|---|
| Voyage `voyage-4` | 0,06 USD (200 milhões de tokens grátis por conta) | 1 024 dimensões, contexto de 32 mil tokens. A Anthropic não tem modelo de embeddings e aponta a Voyage na sua documentação. Na fronteira custo e qualidade do MTEB-PT. A família partilha o espaço vetorial: pode trocar-se para `voyage-4-large` (0,12 USD) ou `voyage-4-lite` (0,02 USD) nas perguntas sem reindexar |
| Google `gemini-embedding-001` | 0,15 USD | Primeiro lugar no MTEB-PT (média 0,682) |
| OpenAI `text-embedding-3-small` / `-large` | 0,02 USD / 0,13 USD | Modelos de 2024. O mais simples de integrar (é o do guia do Railway), atrás dos outros nos benchmarks recentes |
| Cohere `embed-v4` | 0,12 USD (fonte secundária) | Multilingue |
| Mistral `mistral-embed` | 0,10 USD | Empresa europeia |
| Abertos: `Qwen3-Embedding`, `bge-m3`, `voyage-4-nano` | Grátis, alojados por nós | `Qwen3-Embedding-8B` é segundo no MTEB-PT (0,670). As versões pequenas correm em CPU a este volume. Nenhum dado sai do nosso servidor |

Rerankers: Voyage `rerank-3` a 0,05 USD por milhão de tokens; Cohere Rerank 4 a partir de 2 USD por mil pesquisas (fonte secundária).

Duas ressalvas. O MTEB-PT avalia português do Brasil em domínio geral, e os seis primeiros modelos ficam a menos de 0,02 uns dos outros: a escolha faz-se por custo, licença e privacidade, e a nossa avaliação é que decide. E a correlação entre o ranking multilingue global e o português é só moderada (0,75), por isso os rankings gerais não chegam.

Proposta para o passo 2: `voyage-4`, se for aceite um segundo fornecedor a receber texto dos documentos; um modelo aberto alojado por nós, se não for. O arquivo inteiro são 1 a 2 milhões de tokens: menos de 0,15 USD, dentro da quota gratuita.

## Consequências

Fica mais fácil:

- Um só fornecedor de AI para a demo e para o setup, e nenhuma infraestrutura nova para a pesquisa.
- A confirmação por documento ganha conteúdo útil (o que rever), o que encurta o setup.
- Reprocessar: o original, o modelo e a versão do prompt ficam guardados, por isso pode reler-se tudo com um prompt ou um modelo melhor.
- Ligar o RAG mais tarde sem mexer no conector MCP nem no comportamento do Claude.

Fica mais difícil, ou passa a ser trabalho nosso:

- Manter o dicionário de marcadores e a tabela de conversões. É trabalho manual, pequeno mas contínuo.
- A qualidade da pesquisa depende do enriquecimento na ingestão. Um resumo fraco esconde um documento.
- Fotos de papel têm garantia mais fraca do que PDFs digitais.

Riscos:

- **Valor mal lido que passa nas verificações** (sobretudo em fotos). Mitigação: dupla leitura, verificação de plausibilidade, confirmação humana, original sempre a um toque no ecrã E5.
- **Marcador mapeado para a chave errada** (PCR contra PCR ultrassensível). Mitigação: o modelo pode responder "desconhecido"; novos sinónimos só entram com confirmação.
- **Conversão errada.** Mitigação: tabela por marcador com testes; valor original sempre guardado.
- **Pesquisa que não encontra uma nota** por não haver palavras em comum. Mitigação: o Claude reformula ou lista as notas; o registo de pesquisas vazias diz se é frequente.
- **Texto de documentos externos a chegar ao Claude** por `get_document` pode conter instruções. Risco baixo (os documentos são dele), e as ferramentas de escrita pedem sempre um toque.

Dependências de outras ADRs:

- **0003:** a imagem oficial de Postgres do Railway já inclui `pgvector` e os módulos que vêm com o PostgreSQL, entre eles o `unaccent` (verificado na revisão cruzada de 14/12/2026 na documentação e no `Dockerfile` da imagem; os guias de RAG do Railway dizem o contrário e estão desatualizados). O passo 2 não obriga a migrar a base de dados. Confirmar as duas extensões no primeiro deploy. A tabela de documentos precisa de campos para texto, resumo, etiquetas, língua, JSON bruto, modelo e versão do prompt.
- **0006:** o Atalho envia várias fotos como um só documento, com o mesmo `batch_id` (ou usa a digitalização do iOS, que gera um PDF único); envia o HEIC tal como está e a conversão fica no servidor; os PDFs com palavra-passe são guardados e ficam em erro de leitura até serem desbloqueados.
- **0002:** assinatura de `search_archive` com filtros e de `get_document` com paginação (já refletidas na tabela de ferramentas do ADR 0002).

Adiamos: OCR dedicado, RAG em produção, reranker, embeddings de imagens de páginas, mapeamento completo para LOINC.

## Perguntas para o Salvador

1. O histórico tem quantos documentos, mais ou menos, e de quantos anos? Que parte é PDF enviado pelo laboratório e que parte é papel (foto ou digitalização)?
2. Que laboratórios e clínicas usa, em Portugal e no estrangeiro, e em que línguas vêm os documentos (inglês, espanhol, alemão, outra)?
3. Os PDFs que os laboratórios lhe mandam por email vêm protegidos por palavra-passe? Se sim, qual é a regra (NIF, data de nascimento, código enviado por SMS)?
4. Além de análises ao sangue, que tipos de documento vão entrar: relatórios de consultas, imagiologia, ECG ou prova de esforço, genética, receitas? Há documentos manuscritos?
5. Em que unidades quer ver os marcadores: as dos laboratórios portugueses (mg/dL, ng/mL) ou SI (mmol/L, nmol/L)? Algum médico estrangeiro pede outras no dossiê?
6. Em que conta da API da Anthropic fica a chave do servidor, quem paga, e há um teto mensal? (A estimativa é de 60 a 75 USD uma vez, no setup, e menos de 10 USD por ano depois.)
7. O texto dos documentos pode ir para um segundo fornecedor além da Anthropic (Voyage AI, da MongoDB, nos EUA) para a pesquisa por embeddings, ou os dados só podem sair para a Anthropic?
8. Conseguimos 3 a 5 documentos reais (ou anonimizados) antes do setup, de laboratórios diferentes e pelo menos um em foto, para medir a leitura?

## Resultado da avaliação (iteração 3)

Conjunto de avaliação fictício do repositório (`server/eval/archive`): 25 documentos e notas, 55 perguntas (35 com resposta, 20 sem). Resultados guardados em `server/eval/archive/results/` (`text.json`, `hybrid-fake.json`, `hybrid-local.json`). O modo `hybrid` indexa o corpus com o embedder escolhido e corre `searchArchive` com a fusão RRF (k = 60, 50 melhores pedaços, melhor pedaço por documento, limiar de distância só para os documentos que só o ramo vetorial trouxe). O `local` é o `Xenova/multilingual-e5-small` (384 dimensões, int8), fixado no commit `761b726dd34fb83930e26aab4e9ac3899aa1fa78` e com o `@huggingface/transformers` 4.3.2; o resultado grava modelo, revisão, `dtype` e versão da biblioteca. A revisão entra em `archive_chunk.model` (`Xenova/multilingual-e5-small@761b726dd34f`): outra revisão não é lida e reindexa.

**Aviso sobre as perguntas.** O conjunto foi escrito para testar as fraquezas da pesquisa por texto (paráfrases, outra língua, siglas e muitas perguntas sem resposta), não para representar o que o utilizador vai perguntar: o ganho do híbrido aqui é um limite superior, e os falsos positivos de ambos os modos são pessimistas. As perguntas sem resposta `n06` a `n20` foram escritas antes de qualquer distância ser calculada.

| Métrica | text | hybrid-fake | hybrid-local |
|---|---|---|---|
| hit@1 | 0,800 | 0,829 | **0,914** |
| recall@1 | 0,539 | 0,568 | **0,625** |
| recall@5 | 0,729 | 0,810 | **0,962** |
| recall@10 | 0,757 | 0,824 | **0,986** |
| MRR | 0,810 | 0,861 | **0,943** |
| Falsos positivos (20 sem resposta) | **0,55** | 1,0 | 1,0 |

O `fake` é só um saco de palavras com hashing: serve para testar o código, não para decidir. A comparação que conta é `text` contra `hybrid-local`.

**Perguntas com resposta que só um dos modos acerta** (acertar = todos os documentos esperados nos 5 primeiros):

- Só o `hybrid-local` acerta (8): `q01` "hs-CRP", `q07` "colonoscopia", `q08` "o médico dos olhos", `q09` "problemas de pele", `q16` "ressonar à noite", `q20` "knee pain", `q21` "thyroid", `q25` "dieta mediterrânica". São paráfrases, perguntas noutra língua e siglas.
- Os dois híbridos acertam e o `text` não (2): `q15` "notas para a consulta do cardiologista" e `q18` "kidney stones".
- Nenhuma pergunta com resposta que o `text` acerte falha no `hybrid-local`.
- Nas 20 perguntas sem resposta, o `text` não devolve nada em 9 e o `hybrid-local` em nenhuma.

### Limiar de distância (calibração)

O ramo vetorial devolve sempre os 50 pedaços mais próximos, por isso sem limiar o híbrido nunca responde "não encontrei". O limiar (`v.dist <= τ`) só se aplica a documentos que o texto não trouxe. Varrido no conjunto de avaliação (`--sweep`; "falhadas" = perguntas com resposta sem todos os esperados no top 5):

| τ | recall@5 | MRR | Falsos positivos | Falhadas (35) |
|---|---|---|---|---|
| sem limiar | 0,962 | 0,943 | 1,00 | 3 |
| 0,10 a 0,12 | 0,757 | 0,836 | 0,55 | 12 |
| 0,13 a 0,14 | 0,800 | 0,871 | 0,55 | 11 |
| 0,15 | 0,886 | 0,929 | 0,85 | 7 |
| 0,17 | 0,886 | 0,929 | 0,95 | 7 |
| 0,19 | 0,914 | 0,929 | 1,00 | 5 |
| 0,195 | 0,943 | 0,943 | 1,00 | 4 |
| 0,205 | 0,952 | 0,943 | 1,00 | 3 |
| 0,21 a 0,30 | 0,962 | 0,943 | 1,00 | 3 |

**Resultado: o limiar não separa respostas de ruído neste modelo.** As distâncias dos documentos certos que só o vetor trouxe vão de 0,12 a 0,22, e as dos documentos irrelevantes das perguntas sem resposta, de 0,12 a 0,20: sobrepõem-se. Qualquer τ que reduza os falsos positivos (até 0,55, igual ao texto) custa 8 a 9 perguntas com resposta; os τ que perdem no máximo 1 pergunta (a partir de 0,195) não reduzem os falsos positivos. Regra aplicada: o maior corte de falsos positivos perdendo no máximo uma pergunta com resposta, com folga para o lado permissivo. Fica **τ = 0,23** por omissão para `Xenova/multilingual-e5-small@761b726dd34f` (chave: modelo e revisão, em `embeddings/index.ts`; `EMBEDDINGS_MAX_DISTANCE` sobrepõe). Corta só o que está muito longe e não muda nenhuma métrica: **o mecanismo existe, mas não tem efeito com o e5-small** (nenhum documento do conjunto passa de 0,23). É uma salvaguarda para outro modelo, não uma solução para o "não encontrei". Os falsos positivos do texto também existem (a pesquisa por termos alternativos devolve documentos só com um termo comum).

### Custos medidos (máquina de desenvolvimento, CPU, modelo já em cache)

- Embedding de uma pergunta com o modelo local: 8 a 22 ms em média (p95 10 a 48 ms; várias corridas, há ruído). Com o `fake`, 0,1 ms. A pesquisa tem tempo limite de 2 s (`EMBEDDINGS_QUERY_TIMEOUT_MS`): ao fim disso responde só por texto.
- Indexar o corpus de avaliação (25 pedaços) com o modelo local: 5 a 17 s, quase tudo carregamento do modelo.
- Memória e CPU do modelo no Railway: não medidos. O ficheiro do modelo tem cerca de 120 MB e o processo que o carrega precisa de algumas centenas de MB de RAM (estimativa, a confirmar no staging). Carrega-se uma vez por processo: a `api` carrega-o em segundo plano no arranque (e fica residente, porque nunca adormece), e o `jobs` em cada execução do `index_archive`.
- O modelo descarrega-se do Hugging Face **em tempo de execução**, na primeira utilização, para `EMBEDDINGS_CACHE_DIR`. Sem volume persistente montado nessa pasta repete-se a cada deploy e a cada execução do `jobs`: o volume na `api` e no `jobs` é condição para ligar o RAG (`docs/staging.md`).
- Voyage (`voyage-4`, 0,06 USD por milhão de tokens): indexar o arquivo inteiro, 1 a 2 milhões de tokens, custa 0,06 a 0,12 USD uma vez (dentro dos 200 milhões gratuitos), e cada pergunta custa uma fração de cêntimo. O custo não é razão para preferir o `local`; a razão é a privacidade (texto dos documentos a sair para um segundo fornecedor, pergunta 7 deste ADR).

### Proposta (para o João decidir)

**Aceite pelo João a 16/12/2026:** ligar o RAG no staging com o driver `local` (`RAG_ENABLED=true`, `EMBEDDINGS_DRIVER=local`), com volume persistente para o modelo na `api` e no `jobs`. O valor por omissão no código continua `false`. Para a produção falta medir a memória no staging e aceitar que, com o RAG ligado, a pesquisa nunca responde "não encontrei" (item 4).

1. **Ligar `RAG_ENABLED` no staging**, mantendo `false` por omissão no código até o João decidir. No conjunto de avaliação o `hybrid-local` ganha ao texto em tudo o que mede nas perguntas com resposta (recall@5 de 0,73 para 0,96, MRR de 0,81 para 0,94) e perde nos falsos positivos (1,0 contra 0,55; o limiar não resolve, ver acima). O conjunto é pequeno e fictício, e as perguntas foram escritas para testar o texto: o resultado indica a direção, não garante o ganho com os documentos reais.
2. **Driver `local`** como primeira escolha: ganha ao texto sem enviar dados para fora do servidor e sem depender da resposta do Salvador sobre um segundo fornecedor (Voyage AI, pergunta 7 deste ADR). O `voyage` não foi medido (sem chave); só vale a pena se o Salvador aceitar o fornecedor e o `local` ficar curto com os documentos reais (`pnpm eval:archive --mode hybrid --driver voyage`).
3. **Pré-condições já cumpridas no código:** tempo limite de 2 s da pergunta com recaída para texto, carregamento do modelo no arranque da `api` em segundo plano, limiar de distância por modelo e revisão, e revisão do modelo fixada e gravada nos pedaços.
4. **Falta antes de ligar em produção:** volume persistente em `EMBEDDINGS_CACHE_DIR` na `api` e no `jobs`; medir a memória da `api` e do `jobs` no staging com o modelo carregado; e o João aceitar que, com o RAG ligado, a pesquisa nunca responde "não encontrei" (o limiar não o resolve). A forma de o Claude o assinalar é o campo `via` de cada resultado de `search_archive`: `"significado"` quando só o ramo vetorial trouxe o documento (correspondência aproximada, que a descrição da ferramenta manda dizer ao utilizador) e `"texto"` quando o texto o trouxe.

## Fontes

Todas consultadas a 2026-12-14.

Leitura com a API do Claude:

- [PDF support — Claude API](https://platform.claude.com/docs/en/build-with-claude/pdf-support) (limites, tokens por página, PDFs com palavra-passe não suportados)
- [Vision — Claude API](https://platform.claude.com/docs/en/build-with-claude/vision) (formatos aceites, resoluções, limitações)
- [Structured outputs — Claude API](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) (JSON Schema, limitações do schema)
- [Pricing — Claude API](https://platform.claude.com/docs/en/about-claude/pricing) (preços por modelo, Batch API, cache)
- [OCR or Not? Rethinking Document Information Extraction in the MLLMs Era (EACL 2026)](https://aclanthology.org/2026.eacl-industry.28) e [pré-publicação no arXiv](https://arxiv.org/abs/2603.02789)
- [MedRepBench (arXiv 2508.16674)](https://www.arxiv.org/pdf/2508.16674) (relatórios médicos, limitações de OCR seguido de LLM)
- [LlamaIndex — erros de OCR por LLM](https://www.llamaindex.ai/blog/llm-ocr)

OCR dedicado:

- [Amazon Textract — preços](https://aws.amazon.com/textract/pricing/) e [línguas suportadas](https://docs.aws.amazon.com/textract/latest/dg/supported-languages.md)
- [Google Document AI — preços](https://cloud.google.com/document-ai/pricing)
- [Mistral — preços da API](https://docs.mistral.ai/inference/pricing) (OCR e `mistral-embed`)

Nomes de marcadores e unidades:

- [Portuguese Catalog for Laboratory Analysis (CPAL)](https://interop-pt.atlassian.net/wiki/display/CTCPT/Portuguese+Catalog+for+Laboratory+Analysis) e [CPAL v1.2, 2018 (PDF)](https://interop-pt.atlassian.net/wiki/download/attachments/58884224/CPAL_v1.2_Convencionados_20180529.pdf?api=v2)
- [LOINC — variante linguística em português do Brasil (UMLS)](https://www.nlm.nih.gov/research/umls/sourcereleasedocs/current/LNC-PT-BR/metadata.html)
- [Enabling international adoption of LOINC through translation](https://pubmed.ncbi.nlm.nih.gov/22285984/)
- [ucum-lhc — biblioteca UCUM da NLM](https://github.com/lhncbc/ucum-lhc) e [demo](https://ucum.nlm.nih.gov/ucum-lhc)
- [miracum/loinc-conversion](https://github.com/miracum/loinc-conversion) (exemplo de conversão para unidades UCUM por código LOINC)

Recuperação e RAG:

- [Anthropic — Contextual Retrieval](https://www.anthropic.com/engineering/contextual-retrieval) (limiar dos 200 mil tokens; reduções de 35 %, 49 % e 67 %)
- [Railway — RAG pipeline com pgvector](https://railway.com/guides/rag-pipeline-pgvector) (diz que o Postgres normal não inclui `pgvector`; está desatualizado: a [documentação do Postgres](https://docs.railway.com/databases/postgresql) e o [`Dockerfile` da imagem oficial](https://github.com/railwayapp-templates/postgres-ssl) mostram que inclui, ver ADR 0003)
- [Railway — hybrid search com Postgres e pgvector](https://railway.com/guides/hybrid-search-postgres-pgvector.md)
- [Supabase — hybrid search](https://supabase.com/docs/guides/ai/hybrid-search)
- [ParadeDB — Hybrid Search in PostgreSQL: The Missing Manual](https://paradedb.com/blog/hybrid-search-in-postgresql-the-missing-manual) (limitações do `ts_rank`)

Embeddings e rerankers:

- [Embeddings — Claude API](https://platform.claude.com/docs/en/build-with-claude/embeddings) (a Anthropic não tem modelo próprio; modelos Voyage)
- [Voyage AI — preços](https://docs.voyageai.com/docs/pricing) e [anúncio da família Voyage 4](https://blog.voyageai.com/2026/01/15/voyage-4/)
- [OpenAI — text-embedding-3-small](https://developers.openai.com/api/docs/models/text-embedding-3-small)
- [Google — preços da Gemini API](https://aistudio.google.com/docs/pricing) (`gemini-embedding-001`, `gemini-embedding-2`)
- [Cohere — como funciona o preço](https://docs.cohere.com/docs/how-does-cohere-pricing-work) e [resumo de preços de terceiros](https://developer.puter.com/tutorials/cohere-api-pricing/)
- [MTEB-PT: A Text Embedding Benchmark for Brazilian Portuguese (arXiv 2607.04581)](https://huggingface.co/papers/2607.04581)
- [Qwen3 Embedding (arXiv 2506.05176)](https://arxiv.org/pdf/2506.05176)
