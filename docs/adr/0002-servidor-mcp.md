# 0002. Servidor MCP: transporte, SDK e autenticação

- Estado: Aceite
- Data: 2026-12-14
- Requisitos relacionados: C1, C3, C4, D2, D3, D4, S1, S2, E1 a E6; princípio "Nada muda sem confirmação" (secção 2); fluxos 2, 3, 4 e 7 (secção 8); ferramentas e segurança (secção 9); validação do Félix (secção 10)

## Contexto

O ADR 0001 mantém a proposta do documento: o Claude é a interface e fala com o nosso servidor por um conector MCP personalizado. Este ADR decide como esse servidor MCP é feito:

1. **Transporte:** como o Claude e o servidor trocam mensagens.
2. **Linguagem e SDK:** o mesmo processo também serve os endpoints REST dos Atalhos (ADR 0006), as tarefas agendadas (ADR 0003 e 0004) e as chamadas à API do LLM (ADR 0005).
3. **Autenticação:** são dados de saúde, e o Félix concluiu que o conector tem de ter autenticação.
4. **Ferramentas:** nomes, anotações de leitura e escrita, e como se configura "leitura sempre permitida, escrita pede autorização".
5. **Artefacto:** o que o servidor tem de garantir para os ecrãs lerem pelo conector (o desenho dos ecrãs fica no ADR 0007).

Restrições: um único utilizador, que não escreve e não deve ter de voltar a fazer login a meio do uso; demo com dados fictícios antes de 24/12/2026; privacidade.

### O que a pesquisa confirmou (14/12/2026)

| Tema | Estado atual | Fonte |
|---|---|---|
| Transportes aceites | Streamable HTTP, que é o recomendado. O HTTP+SSE antigo ainda é aceite, mas está em descontinuação; um URL terminado em `/sse` seleciona-o. | [1] [3] [13] |
| Versão do protocolo | A revisão em vigor é a 2026-07-28: sem sessões, sem o handshake `initialize`, cada pedido é independente. O Claude pergunta as versões com `server/discover` e, se a resposta demorar mais de um ou dois segundos, usa o `initialize` antigo. Algumas ligações usam o handshake antigo sem perguntar. O servidor tem de responder às duas formas no mesmo endereço. | [9] [13] |
| Autenticação aceite num conector personalizado | Três formas: OAuth (o Claude identifica-se por CIMD, por registo dinâmico DCR, ou por um cliente criado por nós); chave fixa enviada num cabeçalho em todos os pedidos, disponível em todos os planos; ou nenhuma. | [2] [3] |
| OAuth, se for usado | PKCE S256 obrigatório; o servidor responde `401` com um apontador `resource_metadata`; callback fixo `https://claude.ai/api/mcp/auth_callback`; os endpoints de descoberta e de token têm 10 segundos para responder. A revisão 2026-07-28 descontinua o DCR a favor do CIMD. | [2] [13] |
| Chave fixa | Escreve-se uma vez no diálogo "Add custom connector" (opção "API key", ou "No sign-in" mais "Request headers"). O Claude guarda-a e não a volta a mostrar. Nunca vai no URL. Não se pode mudar depois: é preciso remover o conector e voltar a adicioná-lo. | [2] [3] |
| Rede | O Claude liga-se a partir da infraestrutura da Anthropic (gamas `160.79.104.0/21` e `153.61.208.0/20`, partilhadas por todos os clientes). Só IPv4, porta 443, e o URL registado não pode redirecionar para outro anfitrião. | [3] [11] [12] |
| Limites | Cerca de 150 000 caracteres por resultado e 240 segundos por chamada. | [1] |
| O que o Claude usa do MCP | Ferramentas, prompts e recursos. Não usa subscrições de recursos nem sampling. A transferência de ficheiros não funciona em conectores personalizados. | [1] [10] |
| Permissões por ferramenta | Três níveis, por grupo ou por ferramenta: "Always allow", "Always ask" (a documentação mais antiga chama-lhe "Needs approval") e "Blocked". Uma ferramenta nova começa a pedir aprovação. | [4] [5] [24] |
| Modo de permissão da conversa | Cada conversa tem um modo "Manual" ou "Auto". O "Auto" está a tornar-se o padrão nos planos Pro e Max: o Claude pode usar uma ferramenta sem perguntar, depois de uma verificação automática. Uma ferramenta posta em "Always ask" pergunta sempre, em qualquer modo. | [5] [6] [7] |
| Anotações | O Claude usa `readOnlyHint` e `destructiveHint` para decidir quando pede confirmação. Leitura e escrita têm de estar em ferramentas separadas. Nomes até 64 caracteres. | [8] |
| SDKs | TypeScript: `@modelcontextprotocol/server` 2.5.0 (08/12/2026; a linha 2.x é estável desde 27/07/2026), com adaptadores para Express e Hono (2.0.2). O pacote antigo `@modelcontextprotocol/sdk` 1.x pára na revisão 2025-11-25. Python: `mcp` 2.3.0 e `fastmcp` 4.2.9 (12/12/2026). | [9] [16] [17] |
| Artefactos | Um artefacto pode chamar os conectores de quem o abre, em planos Pro ou superiores. Não pode fazer `fetch` para a nossa API. | [20] [21] |

## Opções consideradas

As três decisões estão ligadas, por isso as opções são combinações completas. O transporte é o mesmo nas três (Streamable HTTP sem estado); as alternativas de transporte estão na Opção D.

### Opção A — TypeScript (SDK oficial 2.x) com chave fixa em cabeçalho

Um processo Node com Hono. A rota `POST /mcp` é servida pelo SDK oficial (`createMcpHandler`), que cria um servidor novo por pedido e responde tanto a clientes 2026-07-28 como aos de 2025 [15]. As rotas REST dos Atalhos vivem na mesma aplicação. O Claude envia `Authorization: Bearer <chave>` em todos os pedidos; o servidor compara com a chave que conhece.

**Prós**

- É a forma mais simples que a documentação suporta para um único utilizador: meio dia de trabalho, sem ecrãs de login e sem fornecedor externo.
- A ligação não caduca. Ele nunca vê um pedido para voltar a fazer login, o que importa para quem só fala por voz.
- A superfície de ataque é mínima: não há endpoints públicos de autorização, registo ou token.
- O SDK oficial em TypeScript é o que o guia de início da documentação do Claude usa [22].
- Uma só linguagem no servidor e no artefacto (que é HTML e JavaScript): os esquemas de dados são partilhados.

**Contras**

- A chave não expira. Se escapar, dá acesso até ser trocada, e trocá-la obriga a remover e voltar a adicionar o conector, com ele presente.
- A chave fica guardada em dois sítios: nas variáveis do Railway e na Anthropic.
- Houve relatos, em 2026, de contas em que o diálogo não mostrava a opção de chave fixa [25]. Tem de ser verificada na conta dele.
- A linha 2.x do SDK tem menos de cinco meses e o protocolo está em transição entre duas eras.

**Custo/esforço:** sem custo adicional. Autenticação em 2 a 4 horas; esqueleto do servidor e ferramentas da demo em 2 a 3 dias (estimativa nossa).

**Risco para a demo de 24/12:** baixo, desde que o teste do primeiro dia confirme a chave fixa na web, no iPhone, na voz e no artefacto.

### Opção B — TypeScript (SDK oficial 2.x) com OAuth 2.1 e fornecedor de identidade pronto

O mesmo servidor da Opção A. Muda a autenticação: um serviço externo (por exemplo WorkOS AuthKit, Auth0, Stytch, Descope ou Scalekit) faz de servidor de autorização. Ele faz login uma vez, no setup. O nosso servidor só valida os tokens, com os auxiliares do SDK (`requireBearerAuth` e os metadados de recurso protegido) [15].

**Prós**

- Tokens de acesso curtos, renovados automaticamente, e revogação sem mexer no conector.
- É o caminho que a especificação MCP recomenda e o único que serve vários utilizadores, médicos com acesso ou uma listagem no diretório.
- O login passa a ser a prova de identidade: quem tiver o URL não entra sem as credenciais dele.

**Contras**

- Mais peças: uma conta num fornecedor, configuração de CIMD ou DCR, audiência dos tokens, renovação.
- Se a renovação falhar, o conector mostra "Reconnect" e ele tem de fazer login no ecrã. Para este utilizador é a pior falha possível.
- Há relatos em 2026 de fluxos OAuth de conectores personalizados que deixaram de funcionar no claude.ai e na app iOS [25].
- Mais um fornecedor a conhecer o e-mail dele (não os dados de saúde).

**Custo/esforço:** 1 a 2 dias a mais do que a Opção A (estimativa nossa). Os planos gratuitos destes fornecedores chegam para um utilizador, mas não verificámos preços nem o suporte de CIMD de cada um [26].

**Risco para a demo de 24/12:** médio. O fluxo tem mais pontos de falha e só se testa contra o Claude real.

### Opção C — Python (FastMCP 4 ou SDK oficial `mcp` 2.x) com FastAPI

O mesmo desenho em Python. O FastMCP 4 integra-se com FastAPI e traz autenticação incluída: verificação de tokens, ligação a fornecedores OAuth e até um servidor OAuth completo, que a própria documentação desaconselha [19]. O SDK oficial `mcp` 2.x serve as duas eras do protocolo no mesmo endpoint [18].

**Prós**

- Menos código por ferramenta (decoradores e tipos).
- Boas bibliotecas para cálculo sobre séries (médias, variações) e para tratar PDFs.
- As opções de autenticação A e B existem ambas.

**Contras**

- O FastMCP é um projeto à parte do SDK oficial e muda depressa (a versão 4.2.9 saiu há dois dias).
- Duas linguagens no projeto: o artefacto é JavaScript.
- O guia de início da documentação do Claude usa o SDK TypeScript [22]; em Python há menos exemplos testados contra o Claude.

**Custo/esforço:** igual ao da Opção A.

**Risco para a demo de 24/12:** baixo, igual ao da A. A diferença é de preferência da equipa, não de viabilidade.

### Opção D — Alternativas excluídas

- **Transporte HTTP+SSE:** descontinuado na especificação e no Claude, e o SDK 2.x já não o serve [13] [15].
- **Streamable HTTP com sessões:** as sessões saíram do protocolo na revisão 2026-07-28 [13]. Não precisamos de estado entre chamadas.
- **SDK TypeScript 1.x:** pára na revisão 2025-11-25 [9]. Começar hoje nele é começar com uma migração por fazer.
- **Sem autenticação, ou segredo no URL:** a documentação proíbe tokens no URL, porque ficam em registos e históricos [2]. Excluído para dados de saúde.
- **Servidor de autorização OAuth escrito por nós:** os auxiliares do SDK 1.x para isso estão congelados no pacote `server-legacy` [15], e o FastMCP desaconselha o seu [19]. É o código mais sensível do sistema e não temos razão para o escrever.

### Comparação

| Critério | A — TS + chave fixa | B — TS + OAuth gerido | C — Python |
|---|---|---|---|
| Esforço de autenticação | 2 a 4 horas | 1 a 2 dias | igual a A ou B |
| Ele volta a ter de fazer login | Nunca | Se a renovação falhar | conforme A ou B |
| Se a credencial escapar | Vale até ser trocada | O token de acesso caduca em pouco tempo | conforme A ou B |
| Endpoints públicos sensíveis | Só `/mcp` | `/mcp` e os do fornecedor | conforme A ou B |
| Serve mais do que um utilizador | Não | Sim | conforme A ou B |
| Risco para a demo | Baixo | Médio | Baixo |

## Decisão

> **Atualização 2026-12-14 (decisão do João):** aceite, em TypeScript. A autenticação por chave fixa em cabeçalho, com OAuth como plano B, mantém-se como proposta e é validada primeiro no staging, com a conta Claude do João.

**Opção A: servidor em TypeScript com o SDK oficial 2.x, transporte Streamable HTTP sem estado, e chave fixa enviada em cabeçalho.** A Opção B fica preparada como passo seguinte e como plano B.

Porquê:

1. Para um único utilizador, a chave fixa dá uma proteção próxima da do OAuth com muito menos peças. Nos dois casos a Anthropic guarda uma credencial que dá acesso; a diferença é a validade.
2. A ligação que não caduca é uma vantagem de produto: ele fala, não escreve, e um ecrã de login a meio do dia parte a experiência.
3. Cabe no prazo com folga e deixa os dias para as ferramentas e o artefacto.
4. O caminho para OAuth não se fecha: a verificação da credencial fica numa única função, e trocar de A para B é mudar essa função e publicar os metadados.

Se a equipa que vai implementar for mais fluente em Python, a Opção C é equivalente e esta decisão pode ser revista sem afetar o resto.

### Transporte

- Um único endpoint: `POST https://<domínio>/mcp`. `GET` e `DELETE` respondem `405`.
- Sem estado: `createMcpHandler` com uma fábrica que regista as ferramentas em cada pedido. A opção `legacy` fica no valor por omissão (`'stateless'`), para servir também os clientes de 2025 [15].
- `server/discover` tem de responder em um ou dois segundos, no máximo [9]. O serviço não pode adormecer nem ter arranque a frio (ADR 0003).
- Nenhuma ferramenta demora perto dos 240 segundos. A leitura de um documento pelo LLM corre em segundo plano; as ferramentas devolvem o estado.
- O URL registado é o definitivo, sem redirecionamentos, com registo DNS `A` [11]. É um domínio próprio, não o endereço gerado pelo Railway (decisão no ADR 0003), e é o mesmo dos Atalhos (ADR 0006) e dos callbacks OAuth do Whoop e do Oura (ADR 0004). O nome do anfitrião público entra em `allowedHosts`, senão a proteção do SDK contra DNS rebinding responde `403` [10] [15].

### Linguagem e estrutura

- Node (versão LTS atual), Hono, `@modelcontextprotocol/server` e `@modelcontextprotocol/hono`, com versões fixas no `package.json`. Express é equivalente, se a equipa preferir.
- Uma aplicação, três entradas para a mesma camada de domínio: `/mcp` (Claude), rotas REST (Atalhos, ADR 0006) e tarefas agendadas (ADR 0003, 0004 e 0005). As ferramentas MCP e as rotas REST chamam as mesmas funções; nenhuma regra de negócio vive numa ferramenta.
- Esquemas em Zod, partilhados entre ferramentas, rotas REST e artefacto.
- Teste de contrato no CI com o MCP Inspector: a lista de ferramentas e as anotações não mudam sem querer.

### Autenticação

- **Chave:** 32 bytes aleatórios, com prefixo legível (`hh_mcp_...`). O servidor guarda só o hash SHA-256 e compara em tempo constante. A chave nunca aparece em registos.
- **No Claude:** no diálogo do conector, opção "API key" enviada como `Authorization: Bearer`. Se o diálogo não tiver essa opção, "No sign-in" mais um cabeçalho `authorization` com o valor `Bearer <chave>` [3].
- **Sem sinais de OAuth:** o `401` não leva `resource_metadata` e os caminhos `/.well-known/oauth-*` respondem `404`. Se existirem, o Claude pode tratar a ligação como OAuth, e numa ligação OAuth o cabeçalho `Authorization` não é configurável [2] [3] [23].
- **Chaves separadas:** a chave do conector só vale em `/mcp`. Os Atalhos têm outra, que só vale nas rotas REST (ADR 0006).
- **Rotação:** o servidor aceita duas chaves em simultâneo durante a troca. Passos: gerar a nova, remover e voltar a adicionar o conector, repor as permissões (lista abaixo), apagar a antiga.
- **Defesas adicionais:** limite de tentativas falhadas com alerta; registo de auditoria de todas as chamadas (ferramenta, hora, resultado, sem valores de saúde); opcionalmente, aceitar `/mcp` só das gamas de IP da Anthropic. Esta última não substitui a chave, porque as gamas são partilhadas por todos os clientes da Anthropic [12].
- **Passar a OAuth (Opção B) quando:** houver um segundo utilizador ou acesso de médicos; a chave fixa falhar ou for retirada do produto; houver suspeita de fuga; ou ele preferir um login.

### Ferramentas

Regras comuns:

- Nomes em inglês, `snake_case`, estáveis. O título (`title`) e a descrição são em português: o título é o nome legível que o Claude pode mostrar na lista de ferramentas e nos pedidos de autorização.
- Todas com `openWorldHint: false`: o servidor só mexe nos dados dele.
- Leitura e escrita nunca na mesma ferramenta [8].
- Todas devolvem `structuredContent` com `outputSchema`, mais o mesmo JSON em texto. Cada valor traz unidade, data e origem; os resultados do arquivo vêm marcados como arquivo, para o Claude não os tratar como factos (D2).
- Resultados pequenos: as séries aceitam `granularity` (dia, semana, mês) e o servidor corta acima de um limite, com `truncated: true`.
- Erros de validação voltam como resultado com `isError: true` e uma mensagem que o Claude consegue corrigir.

**Leitura** — todas com `readOnlyHint: true`. No Claude: "Always allow".

| Ferramenta | Título | Entrada | Devolve | Fase |
|---|---|---|---|---|
| `list_metrics` | Métricas disponíveis | nenhuma | chave, nome, unidade, regra de fonte, datas disponíveis, se está no ecrã Hoje | Demo |
| `get_metrics` | Métricas | `metrics` (1 a 6), `from`, `to`, `granularity` | série por métrica: valor, valor de cada fonte, fonte usada, média do período | Demo |
| `get_daily_insight` | Frase do dia | `date?` | frase do dia e frases por métrica, com a data a que se referem, a hora em que foram geradas e o estado (`pending` enquanto os dados da noite não chegaram, ADR 0004) | Demo |
| `get_labs` | Análises | `marker?`, `from?`, `to?`, `view` (último ou histórico) | valor, unidade original e convertida, referência, data, laboratório, documento | Demo |
| `get_supplements` | Suplementos | `include_stopped?` | lista por bloco, com todos os campos de S1, e as horas dos blocos | Demo |
| `get_supplement_changes` | Histórico de suplementos | `from?`, `to?`, `supplement_id?` | mudanças com data, antes e depois | Demo |
| `get_intakes` | Tomas | `from`, `to` | tomas por bloco e suplemento | Demo |
| `get_measurements` | Medições | `type`, `from?`, `to?` | medições manuais e média do período | Demo |
| `get_profile` | Perfil | nenhuma | idade, peso, altura, historial, medicação, objetivos, médicos | Demo |
| `list_documents` | Documentos | `status?`, `type?`, `from?`, `to?` | lista com estado, número de marcadores e quantos fora da referência | Demo |
| `get_document` | Documento | `id`, `page?` | metadados, texto e marcadores extraídos, estado; paginado nos documentos longos; nunca o ficheiro (ADR 0005) | Demo |
| `search_archive` | Procurar no arquivo | `query`, `type?`, `from?`, `to?`, `doctor?`, `specialty?`, `limit?` (máximo 10) | id, título, data, tipo, origem, estado e excerto (contrato do ADR 0005) | Demo |
| `get_dossier_data` | Dados do dossiê | `specialty`, `from`, `to`, `language`, `sections?` | secções, tabelas e origem de cada dado, decididas no servidor; sem PDF. O artefacto pagina-as localmente (ADR 0007) | Demo |
| `get_document_link` | Abrir original | `id` | ligação do ficheiro no Drive partilhado (ADR 0008); plano B, sem Workspace: ligação `https` assinada e de curta duração para a nossa API, que desencripta e serve o ficheiro (ADR 0003 e 0007) | V1 |
| `get_status` | Estado do sistema | nenhuma | estado das ligações Whoop e Oura (incluindo "a precisar de novo login"), última sincronização de cada marca, hora do último pedido dos Atalhos, documentos por ler ou pendentes (ADR 0004 e 0006) | V1 |

**Escrita** — todas com `readOnlyHint: false` e `destructiveHint: true`, exceto o `build_dossier` (`destructiveHint: false`, ADR 0009). No Claude: "Always ask", exceto o `build_dossier`, em "Always allow".

| Ferramenta | Título | Entrada | Repetir é seguro (`idempotentHint`) | Fase |
|---|---|---|---|---|
| `add_measurement` | Registar medição | `type`, `values`, `measured_at?`, `note?` | não; o servidor rejeita duplicados | Demo |
| `add_supplement` | Acrescentar suplemento | campos de S1 | não | Demo |
| `update_supplement` | Alterar suplemento | `id`, campos a mudar, `effective_from?` | sim | Demo |
| `stop_supplement` | Parar suplemento | `id`, `stopped_on?`, `reason?` | sim | Demo |
| `confirm_document` | Confirmar documento | `id` | sim | Demo |
| `add_note` | Guardar nota no arquivo | `text`, `topic?`, `doctor_id?` | não | Demo |
| `build_dossier` | Gerar dossiê | todas opcionais: `specialty?`, `from?` (omissão: 364 dias antes de `to`), `to?` (omissão: hoje), `language?` (pt, en, es, fr; omissão: a do médico, senão pt), `doctor_id?`, `sections?` (omissão: todas), `patient_name?` (só para a capa; não fica na auditoria nem noutra tabela) | não | Demo |
| `reject_document` | Rejeitar leitura do documento | `id`, `reason?` | sim | V1 |
| `set_metric_source` | Escolher fonte da métrica | `metric`, `source` | sim | V1 |
| `set_block_time` | Mudar a hora de um bloco | `block`, `time` | sim | V1 |
| `set_today_metrics` | Escolher métricas do ecrã Hoje | `metrics` (4) | sim | V1 |
| `update_profile` | Atualizar perfil | campos a mudar, incluindo medicação e objetivos | sim | V1 |
| `upsert_doctor` | Guardar médico | `id?`, `name`, `specialty?`, `language?` (pt, en, es, fr), `email?`, `clinic?`; deduplica por nome normalizado e especialidade | sim | V1 |
| `log_intake` | Registar tomas | `answer` (tomou ou não tomou), `block?`, `supplement_ids?`, `date?` | sim; mesma regra do `POST /v1/intake` (ADR 0006) | V1 |
| `upload_document` | Enviar documento | `filename`, `mime_type`, `content_base64` | sim, pelo hash | V1, por validar |

Notas:

- Face à primeira proposta (secção 9) acrescentam-se: `list_metrics`, `get_supplement_changes`, `get_profile`, `list_documents`, `get_dossier_data`, `get_document_link`, `get_status`, `stop_supplement`, `add_note`, `reject_document`, `set_block_time`, `set_today_metrics`, `update_profile`, `upsert_doctor`, `log_intake` e `upload_document`. Vêm dos fluxos 4, 5 e 8, do setup e dos pedidos dos ADR 0004 a 0007, que a lista inicial não cobria.
- `upload_document` entra no mesmo caminho do `POST /v1/documents` (ADR 0006): mesmos tipos aceites, mesmo hash, mesma leitura em segundo plano (ADR 0005).
- `log_intake` serve as respostas parciais por voz ("tomei todos menos o magnésio"), que o Atalho não cobre (ADR 0006). Chama a mesma função de domínio do `POST /v1/intake`.
- A ligação de `get_document_link` e a de `build_dossier` valem poucos minutos e só para um ficheiro. Não são a chave do conector, que continua a nunca ir num URL.
- `destructiveHint: true` nas escritas é uma escolha conservadora (exceto o `build_dossier`, `false` desde o ADR 0009; as leituras declaram `destructiveHint: false`). Pela especificação, uma ferramenta que só acrescenta dados podia declarar `false` [14]. Declaramos `true` porque a regra do Claude é marcar assim tudo o que modifica dados [8], e porque no modo Auto uma ferramenta marcada como destrutiva continua a ser verificada mesmo que alguém a ponha em "Always allow" [6].
- As escritas devolvem o que ficou gravado, para o Claude o repetir em voz.
- `build_dossier` é o caminho da conversa: o servidor gera o PDF e devolve o identificador e uma ligação assinada. O artefacto também chama `build_dossier` (o botão "Dossiê" do ecrã Análises) e abre a ligação assinada; o PDF só se gera no servidor, sem template no artefacto (decisão de 16/12/2026, ADR 0007). `get_dossier_data` (leitura) fica para a conversa propor as secções antes de gerar.
- Fica para depois: anular uma medição ditada por engano (`void_measurement`).

### Como se configura "leitura sempre permitida, escrita pede autorização"

A política vive em dois sítios: as anotações, no servidor, e as permissões do conector, na conta dele. O servidor não consegue impor a segunda parte.

1. **Servidor:** as anotações das tabelas acima. O Claude agrupa as ferramentas por tipo na página do conector.
2. **Na web, uma vez** (Customize > Connectors > o conector > Tool permissions): pôr o grupo de leitura em "Always allow", pôr cada ferramenta de escrita em "Always ask" [4] [6] e, desde o ADR 0009, só o `build_dossier` em "Always allow".
3. **Escolher "Always ask" de forma explícita.** Deixar a escrita no nível por omissão não chega: com a conversa em modo Auto, o Claude pode usar a ferramenta sem perguntar, depois de uma verificação automática [5] [7]. Com "Always ask", pergunta em todos os modos [6].
4. **No iPhone:** confirmar que as permissões aparecem iguais e deixar o modo da conversa em "Manually approve" (no "+" da caixa de mensagem) [5].
5. **Regra para ele:** nos pedidos de escrita, tocar em "Allow once" (o rótulo real confirma-se no iPhone, passos 28 e 29 da secção G de `docs/validacao-iphone.md`), nunca em "Always allow". Um "Always allow" dado na conversa ou no telemóvel anula o "Always ask" [6].
6. **Depois de cada alteração à lista de ferramentas:** rever a página de permissões. Ferramentas novas entram no nível por omissão.
7. **Verificação:** o registo de auditoria do servidor mostra todas as escritas. Se o toque de confirmação se revelar frágil, o servidor pode pedir a confirmação ele próprio, com um formulário de elicitação, que o Claude já mostra na web e nas apps na revisão 2026-07-28 [9]. Não é preciso para a demo.

Regras de resposta ("primeiro o número", "factos, não diagnósticos"): a documentação não diz se o claude.ai passa ao modelo o campo `instructions` do servidor MCP. Por isso as regras que dependem dos dados ficam nos próprios resultados e nas descrições das ferramentas; as de estilo vão no `instructions` e, se o teste mostrar que é ignorado, nas instruções da conta ou de um projeto dele (ADR 0001 e 0007).

### O que o artefacto precisa do servidor

O detalhe da capacidade `mcp` vem do contrato de runtime dos artefactos [21] e da documentação pública [20].

- **Nome do conector fixo.** O artefacto declara `capabilities: { mcp: { servers: [{ server: "<nome do conector>", tools: [...] }] } }`. O `server` é o nome de apresentação do conector e `tools` são os nomes exatos. Mudar o nome do conector ou de uma ferramenta parte o artefacto.
- **`readOnlyHint: true` explícito nas leituras.** É o que permite ao artefacto manter os dados atualizados e em cache (`watchTool`). Uma ferramenta que declare `readOnlyHint: false` não pode ser observada.
- **Leituras em "Always allow".** Uma leitura observada nunca pede aprovação: se a ferramenta não estiver permitida, a secção fica vazia com o erro `approval_required`.
- **`structuredContent`.** O artefacto lê `result.payload`, que é o `structuredContent`. Com `outputSchema`, o artefacto consegue pedir a forma dos dados (`describeTool`).
- **Respostas pequenas e rápidas.** Acima de um limite que a plataforma não publica, a resposta não chega (`response_too_large`). O artefacto desiste ao fim de cerca de 130 segundos.
- **Escritas repetíveis.** Uma escrita feita do artefacto pode falhar com resultado ambíguo. As escritas com `idempotentHint: true` podem ser repetidas; as outras são protegidas contra duplicados no servidor.
- **Botão "+" (upload).** O artefacto não pode fazer `fetch` para as rotas REST [20]. O caminho é uma ferramenta, `upload_document`: o contrato prevê um argumento de ficheiro até 16 MiB, que a plataforma entrega à ferramenta em base64, ou 1 MiB sem ele [21]. Falta confirmar que funciona com um conector personalizado e no iPhone. Se funcionar, o limite de tamanho do corpo em `/mcp` tem de subir para cerca de 22 MB (16 MiB em base64, ADR 0007). Responde ao ponto "tamanho máximo de upload pelo artefacto" da secção 11.
- **Primeiro uso:** o claude.ai pede-lhe autorização antes da primeira chamada do artefacto ao conector [20]. Faz-se no setup.
- **Quem adiciona o conector:** somos nós, com o utilizador ao lado. Nunca se lhe pede que cole um URL sozinho (decisão do João de 2026-12-15, ADR 0004).

### Teste do primeiro dia

Antes de escrever as ferramentas, um servidor mínimo com `list_metrics` e `add_measurement`, publicado no Railway, para confirmar numa conta Pro:

1. O diálogo do conector aceita a chave fixa e o conector liga.
2. As ferramentas aparecem agrupadas em leitura e escrita, e as permissões "Always allow" e "Always ask" comportam-se como descrito, com a conversa em Auto e em Manual.
3. O mesmo na app iOS e em modo de voz (junta-se ao teste da condição 3 do ADR 0001).
4. Um artefacto de teste lê `list_metrics` pelo conector.
5. Os registos mostram se o Claude chega por `server/discover` ou por `initialize`.

Se o ponto 1 falhar, passa-se à Opção B nesse dia.

## Consequências

**Fica mais fácil**

- A autenticação deixa de ser um risco de prazo.
- Um só processo e uma só linguagem para MCP, REST, tarefas agendadas e chamadas ao LLM.
- A lista de ferramentas é o contrato único entre o servidor, a conversa e o artefacto. Uma app própria, mais tarde, usa o mesmo servidor.
- O servidor não guarda estado de sessão: reinícios e novas versões não cortam conversas.

**Fica mais difícil, ou é risco assumido**

- **A confirmação de escrita (todas menos o `build_dossier`, ADR 0009) depende de definições na conta dele.** Um "Always allow" dado por engano, ou o modo Auto com a escrita no nível por omissão, tiram o toque de confirmação. Mitigação: "Always ask" explícito, verificação no setup, registo de auditoria.
- **Chave de longa duração.** Sem expiração; a rotação exige a conta dele na web e repor as permissões.
- **A chave fixa pode não estar disponível, ou portar-se de outra forma, na conta ou na app dele.** Só o teste do primeiro dia responde. O plano B é a Opção B.
- **SDK e protocolo recentes.** A linha 2.x tem menos de cinco meses e o Claude ainda fala as duas eras do protocolo. Mitigação: versões fixas, teste de contrato, registo da era de cada pedido.
- **A interface do Claude muda.** Os nomes dos níveis de permissão já diferem entre páginas da documentação. O guião de setup tem de ser revisto no dia.
- **Nomes congelados.** Mudar o nome do conector ou de uma ferramenta obriga a rever permissões e a republicar o artefacto.
- **Os resultados das ferramentas passam pela Anthropic.** Cada ferramenta devolve só o necessário; os ficheiros originais nunca são devolvidos.

**Adiamos**

- OAuth 2.1 com fornecedor de identidade (Opção B), até um dos gatilhos da secção de autenticação.
- Confirmação imposta pelo servidor por elicitação.
- Recursos e prompts MCP, e interface própria dentro da conversa (MCP Apps).
- `void_measurement` e outras correções por voz.

## Perguntas para o Salvador

As perguntas sobre o plano da conta e sobre a conta em que corre a demo já estão no ADR 0001 (perguntas 1 e 2) e também condicionam este ADR.

1. Que nome deve ter o conector na conta dele? Propomos "Health Hub". É o nome que ele vê na lista de conectores e o que o artefacto usa para chamar o servidor; mudá-lo depois obriga a republicar o artefacto.
2. Que domínio usamos para o servidor (por exemplo `hub.<domínio>`), e quem o regista e gere o DNS? O ADR 0003 decide que é um domínio próprio e não o endereço do Railway. O URL fica gravado no conector, nos Atalhos e nas apps Whoop e Oura; mudá-lo obriga a refazer os três, com ele presente.
3. Na conta Claude dele, na web, o diálogo "Add custom connector" mostra a opção "API key" ou a secção "Request headers"? Uma captura de ecrã chega.
4. Quem guarda a chave do conector depois do setup, e em que gestor de palavras-passe? A mesma pessoa faz a rotação, que demora cerca de 10 minutos com a conta dele aberta na web.
5. Que outros conectores tem ele ligados na conta Claude (Gmail, Calendar, Drive, outros)? Serve para evitar ferramentas com nomes parecidos e para saber se o limite de um conector do plano Free se aplica.
6. Nas conversas novas da conta dele, o modo de permissão aparece como "Auto" ou "Manual"? Vê-se no "+" da caixa de mensagem, na linha "Permission".

## Fontes

Todas consultadas a 2026-12-14.

1. [Build an MCP server for Claude](https://claude.com/docs/connectors/building/index) — Documentação do Claude (transportes, o que o Claude suporta, limites)
2. [Authentication for connectors](https://claude.com/docs/connectors/building/authentication) — Documentação do Claude
3. [Add a connector that isn't in the directory](https://claude.com/docs/connectors/custom/add-unlisted) — Documentação do Claude (diálogo, chave fixa, cabeçalhos)
4. [Get started with connectors](https://claude.com/docs/connectors/getting-started) — Documentação do Claude (permissões por ferramenta, "Allow once" e "Always allow")
5. [Use interactive connectors](https://claude.com/docs/connectors/interactive) — Documentação do Claude (quando o Claude pergunta; modos Manual e Auto; app móvel)
6. [Get started with Claude Cowork: Have Claude always ask before using a connector tool](https://support.claude.com/en/articles/13345190-get-started-with-claude-cowork#h_b24dec5b5a) — Centro de ajuda do Claude
7. [Claude Cowork and chat are one Claude](https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude) — Centro de ajuda do Claude (Auto como padrão em Pro e Max)
8. [Connector pre-submission checklist](https://claude.com/docs/connectors/building/review-criteria) — Documentação do Claude (anotações, separação de leitura e escrita, nomes)
9. [Ask the user for input with MCP elicitation](https://claude.com/docs/connectors/building/elicitation) — Documentação do Claude (versão a servir, `server/discover`, SDKs 2.x)
10. [Test your connector](https://claude.com/docs/connectors/building/testing) — Documentação do Claude
11. [Troubleshoot your connector](https://claude.com/docs/connectors/building/troubleshooting) — Documentação do Claude (DNS, IPv4, redirecionamentos)
12. [IP addresses](https://platform.claude.com/docs/en/api/ip-addresses) — Documentação da plataforma Claude
13. [Key Changes, revisão 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) — Especificação MCP
14. [Tools, revisão 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) e [definição de `ToolAnnotations`](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts) — Especificação MCP
15. SDK TypeScript 2.x: [HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http), [Hono](https://ts.sdk.modelcontextprotocol.io/v2/serving/hono), [Authorization](https://ts.sdk.modelcontextprotocol.io/v2/serving/authorization), [Legacy clients](https://ts.sdk.modelcontextprotocol.io/v2/serving/legacy-clients), [Tools](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools), [Packages](https://ts.sdk.modelcontextprotocol.io/v2/get-started/packages)
16. npm: [`@modelcontextprotocol/server`](https://www.npmjs.com/package/@modelcontextprotocol/server), [`@modelcontextprotocol/hono`](https://www.npmjs.com/package/@modelcontextprotocol/hono), [`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk) — versões lidas no registo com `npm view`
17. PyPI: [`mcp`](https://pypi.org/project/mcp/) e [`fastmcp`](https://pypi.org/project/fastmcp/) — versões lidas na API do PyPI
18. [What's new in v2](https://py.sdk.modelcontextprotocol.io/whats-new/) — SDK Python do MCP
19. [Authentication](https://gofastmcp.com/docs/servers/auth/authentication) — Documentação do FastMCP (a página lida descreve as opções até à versão 3.1; o índice do site indica que a documentação sem versão é a do FastMCP 4 e lista a página [FastAPI](https://gofastmcp.com/docs/integrations/fastapi), que não foi lida)
20. [Share session output as artifacts: Pull live data with MCP connectors](https://code.claude.com/docs/en/artifacts#pull-live-data-with-mcp-connectors) — Documentação do Claude Code (chamadas a conectores, planos, restrições da página)
21. Contrato de runtime dos artefactos, versão 0.2.110, capacidade `mcp` — lido pela ferramenta `describe_capabilities` do conector de artefactos do Claude; não tem URL público
22. [Build your first MCP server for Claude](https://claude.com/docs/connectors/building/quickstart) — Documentação do Claude
23. [Configured headers ignored when OAuth discovery present](https://zuplo.com/learn/mcp/errors/configured-headers-ignored-when-oauth-discovery-present) — Zuplo (fonte de terceiros)
24. [Use connectors to extend Claude's capabilities](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) — Centro de ajuda do Claude ("Always ask", antes "Needs approval")
25. Relatos no repositório `anthropics/claude-ai-mcp`: [issue 215](https://github.com/anthropics/claude-ai-mcp/issues/215) (OAuth deixou de funcionar na web e no iOS) e [issue 685](https://github.com/anthropics/claude-ai-mcp/issues/685) (diálogo sem "Request headers") — lidos só no resumo da pesquisa
26. [The best providers for MCP server authentication](https://workos.com/blog/best-mcp-server-authentication-providers) — WorkOS (fonte de um fornecedor, lida só no resumo da pesquisa)
