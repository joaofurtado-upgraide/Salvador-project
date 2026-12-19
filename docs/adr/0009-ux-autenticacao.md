# 0009. Autenticação e confirmações vistas pela experiência de uso

- Estado: Aceite (João, 19/12/2026)
- Data: 2026-12-19
- Requisitos relacionados: C1, C3, C4, D3, D4, E1 a E6; princípio "Nada muda sem confirmação" (secção 2); fluxos 3 e 8 (confirmação e setup); secção 10 (validação do Félix). Reavalia, sem alterar, os ADR 0002 (autenticação e permissões), 0007 (autorização do artefacto) e 0008 (conector do Google Drive e abertura de originais).

## Contexto

A 19/12/2026 o João pôs um critério novo por cima das decisões já tomadas: o utilizador é uma pessoa de mais idade, "não podemos ser muito restritos", e a experiência tem de ser a mais simples e direta possível. Perguntou também se, já que os originais ficam no Google Drive, o acesso não devia passar pela conta Google dele.

Este ADR responde a uma pergunta: que combinação dá a experiência mais simples e mais estável ao longo do tempo, sem perder o essencial da privacidade (dados de saúde, um só utilizador)?

Fica num ADR novo, e não numa secção do 0002, por três razões: o tema atravessa quatro ADR (0002, 0006, 0007 e 0008); o 0002 estava "Aceite" e o que aqui se escreveu era "Proposta" (agora também aceite); e o critério (fricção para ele ao longo do tempo) é diferente do que guiou o 0002 (prazo e esforço).

### Três ligações diferentes

A pergunta do João mistura três ligações que convém separar, porque só uma delas toca na conta Google dele.

| Ligação | Quem se autentica | Como está decidida | Ele vê alguma coisa? |
|---|---|---|---|
| Claude → servidor Health Hub | O Claude, em nome da conta Claude dele | Chave fixa em cabeçalho (0002) | Não |
| Servidor Health Hub → Google Drive | O servidor, com conta de serviço | Conta de serviço, com delegação em produção (0008) | Não |
| Ele → um original no Drive | Ele, com a sessão Google do iPhone | Ligação do Drive devolvida por `get_document_link` (0008) | Sim: é o único sítio onde a conta Google dele aparece |

Pôr o login Google na primeira ligação não simplifica a segunda: o servidor já chega ao Drive sem lhe pedir nada, e essa ligação não caduca.

### O que a pesquisa confirmou (19/12/2026)

Nada disto foi testado por nós contra o Claude: vem de documentação e de relatos de terceiros. O guião `docs/validacao-iphone.md` ainda não tem resultados.

| Tema | O que se confirmou | Fonte |
|---|---|---|
| Chave fixa: disponibilidade | A documentação lista hoje a chave em cabeçalho (`static_headers`) para conectores personalizados em todos os planos (Free, Pro, Max, Ultra, Team, Enterprise). A 18/10/2026 e a 29/11/2026 a Anthropic ainda a descrevia como beta para um conjunto limitado de organizações. Continua a ter de ser vista na conta dele. | [1] [2] [21] [22] |
| Chave fixa: no iPhone | Um conector ligado na web fica disponível na app iOS da mesma conta. As definições de autenticação não se mudam depois: é preciso remover e voltar a adicionar. | [2] [10] |
| OAuth: o que o Claude exige | PKCE S256; `401` com `resource_metadata`; callback `https://claude.ai/api/mcp/auth_callback`; identificação por CIMD, por DCR ou por um cliente criado por nós ("Your own OAuth client"); parâmetro `resource` (RFC 8707) em todos os pedidos. | [1] [3] |
| OAuth: renovação | O Claude renova "reactively on a `401` response, and proactively up to five minutes before the stored expiry", e junta `offline_access` quando o servidor de autorização o anuncia. Não há intervalo fixo de novo login na documentação. | [1] |
| OAuth: quando falha | A mensagem é "Connection has expired. You can reconnect to re-authenticate." Recupera-se na página do conector, com "Connect" ou com desligar e voltar a ligar. A documentação diz que a web e o desktop são o caminho principal dos conectores personalizados; não diz se o novo login se consegue fazer na app iOS. | [10] [24] [25] |
| Google como servidor de autorização | O documento de descoberta da Google não tem `registration_endpoint` (sem DCR), não anuncia `client_id_metadata_document_supported` (sem CIMD), só aceita clientes com segredo e não lista `offline_access`. Tem PKCE S256. | [13] |
| Google: renovação | O refresh token só é emitido com o parâmetro próprio `access_type=offline`. A documentação do Claude não descreve o envio desse parâmetro. | [1] [14] |
| Fornecedores de identidade | WorkOS AuthKit documenta CIMD (desligado por omissão), DCR, `resource` a virar `aud`, tokens de acesso de 5 minutos e refresh tokens sem prazo; grátis até 1 milhão de utilizadores. Clerk tem CIMD em disponibilidade geral desde 17/09/2026. Auth0 e Stytch aparecem como compatíveis num artigo da WorkOS. | [17] [18] [19] [20] |
| Conector Google Drive | É a Google que o constrói e opera; ele entra com a conta Google; o Claude "can reach only the files that account can open", e lê e pesquisa sem perguntar. Não há restrição a uma pasta. Se perder o acesso mostra "Reconnect". | [4] [5] |
| Voz: regra oficial | "Connected tools work the same way in voice mode as they do in text chat." Português suportado, em beta. | [7] |
| Voz: o que se relata | Em voz, as escritas mostram um cartão só com "Decline" e "Allow once", mesmo com "Always allow"; se não for tocado a tempo fecha e a chamada perde-se sem aviso; uma aprovação falada não conta. O modo de voz pode expor só parte das ferramentas de um conector. | [32] [33] [34] |
| Artefacto | "claude.ai asks each viewer for permission before the page's first connector call." Uma recusa vale até recarregar a página. | [9] |

## Opções consideradas

### Opção A — Chave fixa no cabeçalho (a atual)

O conector é adicionado por nós na web, uma vez, com a chave. Ele nunca vê credenciais nem ecrãs de login do Health Hub.

**Fricção para ele**

- Logins no setup: nenhum (além da conta Claude, que é comum a todas as opções).
- Ao longo do tempo: nenhum. A chave não caduca, por isso o Claude nunca pede para "voltar a ligar".
- Quando falha: só se o servidor estiver em baixo ou a chave for trocada. Ele ouve o Claude dizer que não conseguiu chegar ao Health Hub. Não há nada que ele possa ou tenha de fazer; resolvemos nós, sem ele.
- Nosso trabalho no setup: adicionar o conector, pôr as 16 leituras em "Always allow" e as escritas em "Always ask" (15 na proposta; 14 depois da medida 1e, com o `build_dossier` em "Always allow"), abrir o artefacto e aprovar.

**Prós**

- É a única opção em que a ligação não tem estado que possa caducar. Para quem fala e não escreve, isso vale mais do que qualquer outro critério.
- Zero ecrãs de login, zero palavras-passe, zero códigos de dois passos no caminho do Health Hub.
- As falhas resolvem-se do nosso lado.

**Contras**

- A chave não expira: se escapar, dá leitura e escrita até ser trocada.
- Trocar a chave obriga a remover e voltar a adicionar o conector na conta dele, na web, e a repor as 31 permissões (cerca de 10 minutos, estimativa do 0002).
- Não prova quem ele é: prova que o pedido vem de uma conta Claude onde alguém pôs a chave.

**Custo/esforço:** nenhum; já está construída. **Risco para o MVP:** baixo.

### Opção B — OAuth 2.1 com login Google, através de um fornecedor de identidade

Um fornecedor (primeiro candidato: WorkOS AuthKit; alternativas: Clerk, Auth0, Stytch) faz de servidor de autorização. O login nesse fornecedor é "Continuar com Google", limitado a um único endereço. O nosso servidor valida o token (emissor, `aud`, validade, endereço) e publica os metadados de recurso protegido.

**Fricção para ele**

- Logins no setup: um, feito por ele, com a conta Google: página do fornecedor, escolha da conta Google, palavra-passe e segundo passo (o 0008 torna a verificação em dois passos obrigatória no Workspace), ecrã de consentimento, regresso ao Claude.
- Ao longo do tempo, no papel: nenhum. O Claude renova sozinho e os refresh tokens do AuthKit não têm prazo [17].
- Ao longo do tempo, nos relatos de 2026: depende da combinação de servidor e fornecedor. Há quem relate "Connection has expired" todos os dias ou de hora a hora (o intervalo segue a validade do token de acesso), quem relate de 1 a 3 dias, e quem relate 21 renovações seguidas sem falhas em quatro dias [24] [25] [30].
- Quando falha: a ferramenta desaparece da conversa "with no reauth prompt and no visible error" [26], ou a chamada falha com a mensagem de ligação expirada. Em voz ele só percebe que o Claude deixou de saber os dados dele. Para recuperar é preciso abrir a página do conector, carregar em "Connect" e passar outra vez pelo login Google. A sessão web da Google dura 14 dias por omissão [16], por isso o mais provável é pedir palavra-passe e segundo passo. Não conseguimos fazer isto por ele sem as credenciais Google dele.
- Nosso trabalho no setup: conta no fornecedor, cliente OAuth da Google próprio e publicado, lista de um só endereço, metadados no servidor, e o mesmo trabalho de permissões da Opção A.

**Prós**

- Tokens de acesso curtos e revogação sem mexer no conector.
- O login passa a ser prova de identidade.
- É o caminho que serve mais do que um utilizador (médicos, família).

**Contras**

- Troca uma ligação sem estado por uma que pode caducar, e o modo de falha é silencioso e só se resolve com ele ao ecrã.
- Os relatos de 2026 não estão resolvidos como classe (secção seguinte).
- Mais um fornecedor com o endereço de email dele e mais endpoints públicos.
- A Anthropic continua a guardar uma credencial de longa duração (o refresh token). O ganho de segurança face à chave fixa, com um só utilizador, é menor do que parece.

**Custo/esforço:** 1 a 2 dias (estimativa do 0002, que se mantém). Plano gratuito chega; domínio próprio no ecrã de login do AuthKit custa 99 USD por mês e sem ele o ecrã diz "continue to workos.com" [18]. **Risco para o MVP:** médio.

Se um dia for preciso ligar esta opção, dois cuidados tirados dos relatos: registar o Claude como cliente com segredo ("Your own OAuth client"), porque no AuthKit os clientes confidenciais não rodam o refresh token [17] e evita-se a corrida de duas renovações em simultâneo [28]; e testar a renovação durante uma semana no staging antes de o pôr à frente dele.

#### Relatos de 2026 sobre OAuth em conectores personalizados

Todos do repositório público `anthropics/claude-ai-mcp`, salvo indicação. São relatos de utilizadores; na maioria a Anthropic não respondeu.

| Relato | Estado a 19/12/2026 | O que diz |
|---|---|---|
| #215 (aberto a 23/04/2026) | Fechado como "not planned" a 07/06/2026 | O OAuth deixou de completar na web e no iOS por volta de 15/04. O caso do autor resolveu-se sozinho no fim de abril. A Anthropic atribuiu os dois fluxos que conseguiu seguir ao lado do servidor; comentários até 25/07 contestam. [23] |
| #228 (24/04/2026) | Aberto; último comentário a 14/12/2026 | Ligação expira e pede novo login, todos os dias ou de 1 em 1 ou 2 horas. Causas encontradas pelos próprios: o Entra recusa a renovação sem `scope`; erros dos servidores. Um operador relata renovações sem falhas em setembro. Um relato do iOS (#319) foi fechado como duplicado deste. Sem resposta da Anthropic. [24] |
| `claude-code` #65036 (03/06/2026) | Aberto; último comentário a 01/12/2026 | "Connection expired" diário apesar de refresh token válido. Evidência mista: nuns casos o Claude não tenta renovar, noutros tenta e o fornecedor recusa. Ponto comum: uma renovação recusada é definitiva, sem nova tentativa. Sem resposta da Anthropic. [25] |
| #702 (26/07/2026) | Aberto | Quando o token expira, a ferramenta desaparece sem pedido de novo login. [26] |
| #707 (26/07/2026) | Aberto; último comentário a 27/11/2026 | O token é emitido, mas o Claude não o usa; falha no iOS, na web e no desktop; relatado também com Auth0. "A bearer token works, the connector does not." [27] |
| #1194 (28/10/2026) | Aberto | Duas renovações em simultâneo com o mesmo refresh token desligam o conector em servidores com rotação. [28] |
| #1344 (21/11/2026) | Fechado a 29/11/2026 | A renovação acontece; a recusa era de configuração do Entra. [29] |

Leitura: não há um defeito único que tenha sido corrigido. Há configurações em que a renovação funciona e outras em que falha, e quando falha a recuperação é manual. Em dezembro de 2026 continuam a abrir-se relatos novos (por exemplo #1320 e #1379, lidos só pelo título [35]).

### Opção C — A Google diretamente como servidor de autorização

Apontar o `authorization_servers` do nosso servidor para `https://accounts.google.com`, sem fornecedor no meio.

Não serve, por quatro razões verificadas:

1. **Sem CIMD e sem DCR.** O Claude só se conseguiria identificar com um cliente criado por nós na Google, com identificador e segredo [13] [1].
2. **Sem renovação garantida.** A Google só emite refresh token com `access_type=offline`, que não é um parâmetro normalizado, e não anuncia `offline_access` [13] [14]. Sem refresh token, o token de acesso dura cerca de uma hora e ele teria de voltar a entrar várias vezes por dia.
3. **O token não é nosso.** Um token de acesso da Google serve as APIs da Google e não é emitido para o nosso servidor. A especificação MCP exige que o servidor valide "that access tokens were issued specifically for them as the intended audience" e proíbe aceitar outros tokens [12].
4. **O único precedente tem problemas em aberto.** Os servidores MCP da própria Google ligam-se assim ao Claude, e o relato #218 (aberto desde 23/04/2026) mostra permissões em falta sem solução do lado do utilizador [30].

Não verificámos como a Google trata o parâmetro `resource`. A Google entra, quando entrar, como método de login por trás de um fornecedor (Opção B).

Também não se aplicam: "Sign in with Claude" (só para conectores com listagem verificada no diretório, em beta, e o diálogo não aparece nas apps móveis [11]) e a ligação automática sem ecrã de consentimento, que a documentação descreve para organizações e não para uma conta pessoal [1] [2] (a página própria não foi lida).

### Opção D — Conector nativo do Google Drive, como complemento

Ligar na conta Claude dele o conector Google Drive, ao lado do Health Hub, para pedidos como "abre-me a análise de março".

**Fricção para ele**

- Logins no setup: mais um (conta Google, consentimento). Pode ser preciso o administrador do Workspace marcar o Claude como aplicação de confiança [5].
- Ao longo do tempo: sem intervalo documentado. Se o Claude perder o acesso, a linha do conector mostra "Reconnect" e ele tem de voltar a entrar na Google [4].
- Quando falha: "You may need to reconnect with your Google Drive account" [5].

**O que implica para as regras do produto**

- **Números só de SQL.** O Claude passava a ter duas fontes para a mesma pergunta e podia responder com um valor lido de um PDF em vez do facto confirmado.
- **Factos só o que ele confirmou.** O conector lê tudo o que a conta abre, sem restrição de pasta [4]. Num Workspace só dele isso é o Drive "Health Hub" inteiro, incluindo `Entrada/`, `Por tratar/` e `Duplicados/`: documentos ainda por ler, rejeitados ou repetidos.
- **Nada muda sem confirmação.** Em modo Auto o Claude pode criar, partilhar, mover e mandar para o lixo sem perguntar [4].
- **Privacidade.** O conteúdo lido fica guardado com a conversa na conta de consumidor [5].

**O caso de uso já está coberto.** "Abre-me a análise de março" resolve-se hoje com `list_documents` ou `search_archive` e `get_document_link`, que devolve a ligação do Drive. O seletor "Add from Google Drive" nem serviria: só lista Docs, Sheets e Slides, não PDFs [4].

**Um risco a mais na voz.** Há relatos de o modo de voz expor só parte das ferramentas quando há vários conectores, e uma das hipóteses (não confirmada) é colisão de nomes [33] [34]. As nossas ferramentas têm nomes genéricos (`get_*`, `list_*`, `search_*`). Menos conectores ligados é menos superfície para esse problema.

**Custo/esforço:** minutos no setup. **Risco:** contraria três regras do produto para um ganho que já existe.

### Comparação

| Critério | A — Chave fixa | B — OAuth com fornecedor | C — Google direta | D — Conector Drive (extra) |
|---|---|---|---|---|
| Logins dele no setup | 0 | 1 (Google, com segundo passo) | 1 | +1 |
| Logins dele ao longo do tempo | 0 | 0 no papel; de diário a nunca nos relatos | Vários por dia | Sem intervalo documentado |
| O que vê quando falha | O Claude diz que não chegou ao Health Hub | Ferramentas somem ou "Connection has expired" | O mesmo que B | "Reconnect" |
| Quem resolve | Nós, sem ele | Ele, ao ecrã, com palavra-passe | Ele | Ele |
| Se a credencial escapar | Vale até ser trocada | Token curto; refresh token longo na Anthropic | n/a | n/a |
| Respeita as regras do produto | Sim | Sim | Sim | Não (três regras) |
| Estado dos relatos de 2026 | Opção já em todos os planos na documentação | Em aberto | Em aberto (#218) | n/a |

### Outras fontes de fricção que o critério toca

#### 1. Confirmações "Always ask" na voz

A regra "nada muda sem confirmação" não se discute aqui. O que se avalia é quanto custa a ele e o que a pode tornar mais leve.

O que se sabe:

- Em voz, cada escrita mostra um cartão no ecrã com "Allow once" e "Decline". Segundo os relatos, isto acontece mesmo com a ferramenta em "Always allow" [32]. Ou seja: **hoje, afrouxar a permissão não tiraria o toque em voz.** A regra custa-lhe o mesmo que a alternativa.
- O risco real não é o toque, é perdê-lo: se o cartão não for tocado a tempo, fecha e a escrita não acontece, sem aviso falado [32].
- Um relato diz que as leituras deixam de pedir autorização em voz quando declaram `readOnlyHint: true` e `destructiveHint: false` [32]. As nossas leituras declaram só `readOnlyHint: true`.
- O modo de voz pode ver menos ferramentas do que o texto [33] [34].

O que proponho, por ordem de custo:

| # | Medida | Mexe em regras? | Custo | Troca |
|---|---|---|---|---|
| a | O Claude diz em voz o que vai gravar e pede o toque ("toque em Permitir no ecrã"); depois confirma "ficou gravado" ou "não ficou gravado". Vai nas `instructions` e nas descrições das escritas. | Não | Texto | Respostas um pouco mais longas |
| b | Uma confirmação por intenção: tensão e pulso numa só chamada (o `add_measurement` já aceita `values`); evitar várias escritas seguidas no mesmo pedido. | Não | Texto | Nenhuma |
| c | Declarar `destructiveHint: false` nas 16 leituras. | Não | Uma linha em `server/src/mcp/registry.ts` | Nenhuma conhecida; efeito por confirmar |
| d | Acrescentar ao guião do iPhone: quantas ferramentas o modo de voz vê (têm de ser 31), se as leituras pedem autorização em voz, quanto tempo o cartão fica no ecrã e o que acontece se for ignorado. | Não | 30 minutos de teste | Nenhuma. Tem de ser antes do setup, porque os nomes das ferramentas ficam congelados (0002) |
| e | Tirar o `build_dossier` do grupo "Always ask". | Sim, na forma como a regra se aplica: decide o João | Uma anotação e uma permissão | Gera um derivado regenerável e não toca em factos nem no arquivo, mas deixa de ser verdade que todas as escritas pedem autorização |

Não proponho:

- **`log_intake` e `add_note` sem confirmação.** Um "tomei" mal ouvido não se desfaz (`not_taken` nunca substitui `taken`, ADR 0006) e uma nota errada fica no arquivo, que só acrescenta.
- **Confirmação por formulário do servidor (elicitação)** em cima do cartão do Claude: seriam dois pedidos, com 90 segundos para responder, e a documentação diz para não contar com formulários nas versões antigas do protocolo, que é o que o modo de voz parece usar [8] [34].
- **Modo Auto ou "Always allow" nas escritas de factos.** Tira a garantia sem tirar o toque em voz.

#### 2. Pedido de autorização do artefacto

O claude.ai pede autorização antes da primeira chamada do artefacto ao conector [9]; a escolha fica guardada para esse artefacto (0007). Faz-se no setup e ele não o volta a ver, desde que:

- **A lista de ferramentas do artefacto fique fechada antes do setup.** Não está documentado se publicar o artefacto com ferramentas novas volta a pedir autorização a quem o abre. Assumir que sim e testar.
- **As 16 leituras estejam em "Always allow".** Uma leitura sem autorização não pergunta: a secção fica vazia (`approval_required`, 0002).
- **Cada secção ao vivo tenha uma mensagem de recurso em português** que diga o que se passa e a quem ligar, em vez de ficar em branco. A documentação recomenda-o [9].
- **Os botões de escrita no artefacto sejam os mínimos** ("Dossiê" e "+"), porque cada um pede autorização a cada toque. Se a medida 1e for aceite, o "Dossiê" passa a um toque.

#### 3. Abrir um original

É a única fricção ligada à conta Google dele, e não tem a ver com o Claude. A ligação do Drive pede a sessão Google no iPhone. Nas apps nativas a sessão não caduca, salvo mudança de palavra-passe; no Safari dura 14 dias por omissão [16].

Proposta para o setup: instalar a app Drive, entrar com a conta do Workspace e confirmar que a ligação aberta a partir do Claude vai para a app e não para o Safari. Se for para o Safari e pedir login, usa-se o plano B que o 0008 já prevê (ligação assinada servida pela nossa `api`), que não precisa de sessão nenhuma.

#### 4. Onde a conta Google dele faz sentido

A intuição do João tem um sítio certo, que não é o conector: **o login da própria conta Claude**. Se a conta Claude dele entrar com "Continuar com Google" e a conta do Workspace, ele fica com uma só identidade para a app Claude e para a app Drive, sem palavra-passe à parte nem códigos por email. A troca: se o Workspace caducar, perde também a entrada no Claude. Depende de a conta Claude já existir e de como entra hoje (pergunta 1).

## Decisão

Nota: a análise acima (secções "Outras fontes de fricção" e "Opções") descreve o estado anterior à decisão, com 15 escritas em "Always ask" e leituras só com `readOnlyHint`. A decisão e o estado atual estão na atualização desta secção.

**Proposta do agente, aceite pelo João a 19/12/2026 (ver a atualização no fim desta secção).**

1. **Manter a chave fixa (Opção A) no MVP e no setup.** O critério novo reforça a decisão do 0002 em vez de a mudar: é a única opção com zero logins e sem nada que caduque, e a única em que as falhas se resolvem sem ele.
2. **OAuth com fornecedor e login Google (Opção B) continua como plano B**, com os gatilhos do 0002 (segundo utilizador, chave retirada do produto, suspeita de fuga, chave fixa indisponível na conta dele). Não se constrói agora. Se for preciso: AuthKit como primeiro candidato, cliente com segredo, uma semana de renovações no staging antes de chegar a ele.
3. **Google direta (Opção C): excluída.**
4. **Conector Google Drive (Opção D): continua desligado**, como o 0008 decidiu. Na conta dele fica ligado só o Health Hub.
5. **Aceitar as medidas 1a a 1d, as quatro do artefacto e a do Drive.** Nenhuma mexe em regras do produto.
6. **Decidir à parte a medida 1e** (`build_dossier` fora de "Always ask"), de preferência depois do teste de voz mostrar se faz diferença.

> **Atualização (decisão do João, 19/12/2026).** O João aceitou tudo: os pontos 1 a 5 e também a medida 1e. O `build_dossier` sai de "Always ask" e passa a "Always allow", com `destructiveHint: false`; as outras 14 escritas ficam em "Always ask" (16 leituras em "Always allow", 1 escrita em "Always allow" e 14 em "Always ask", 31 no total). Fica por fazer, de propósito, o alerta para pedidos a `/mcp` vindos de fora das gamas da Anthropic: foi aceite mas **não se implementa agora** e fica pendente como tarefa futura. O que já está no código: `destructiveHint: false` nas leituras e no `build_dossier`, e as instruções de voz (1a e 1b). Falta o teste no iPhone (1d, secção G de `docs/validacao-iphone.md`), antes do setup real.

Para compensar a chave de longa duração sem custo para ele: manter o que o 0002 já prevê (hash, limite de tentativas com alerta, auditoria, duas chaves durante a troca) e acrescentar um alerta para pedidos a `/mcp` vindos de fora das gamas da Anthropic. Proponho alerta e não bloqueio: um bloqueio falharia em silêncio no dia em que a Anthropic mudasse as gamas, e a estabilidade é o critério. A chave roda-se por suspeita, não por calendário, porque cada rotação é uma intervenção na conta dele.

## Consequências

**Fica mais fácil**

- O setup: ele não faz nenhum login para o Health Hub. O guião fica em três passos nossos (conector, permissões, artefacto) e um dele (app Drive).
- O suporte: nenhuma falha de autenticação depende de ele estar ao ecrã.
- O MVP: a autenticação não muda. Entram verificações novas no guião do iPhone (voz, artefacto e ligação do Drive) e duas alterações pequenas no servidor (anotação das leituras e texto das instruções), a fazer só depois de o João aceitar.

**Fica mais difícil, ou é risco assumido**

- A chave continua sem prazo. O risco já estava aceite no 0002; aqui fica justificado pela experiência e não só pelo prazo.
- Trocar para OAuth mais tarde obriga a remover e voltar a adicionar o conector, repor 31 permissões e voltar a aprovar o artefacto, com ele presente.
- As confirmações em voz dependem de ele olhar para o ecrã. Não há forma de o evitar hoje sem quebrar a regra, e os relatos dizem que nem quebrando.
- O comportamento do modo de voz (cartões, ferramentas visíveis) vem de relatos sem resposta da Anthropic e pode mudar sem aviso. Só o teste no iPhone o fixa.

**Adiamos**

- A escolha final do fornecedor de identidade e o teste do OAuth contra o Claude.
- O conector do Drive, até haver um pedido concreto que as nossas ferramentas não cubram; nesse caso, com todas as ferramentas de alteração em "Blocked".
- Uma ferramenta para corrigir uma toma ou uma nota ditada por engano, que seria a condição para aliviar `log_intake` e `add_note`.

**Não verificado**

- Nada foi testado por nós contra o Claude.
- Se o novo login de um conector OAuth se consegue fazer na app iOS.
- Se republicar o artefacto com ferramentas novas volta a pedir autorização.
- Como a Google trata o parâmetro `resource`.
- O suporte de CIMD da Clerk, da Auth0 e da Stytch vem de notas de versão e de um artigo de um concorrente, lidos em resumo.

## Perguntas para o Salvador

1. A conta Claude dele já existe? Se sim, entra com email e código, com Google ou com Apple? Se for criada de novo, propomos "Continuar com Google" com a conta do Workspace, para ele ter uma só identidade no iPhone.
2. Quem consegue entrar na conta Claude dele num computador quando for preciso manutenção (trocar a chave, rever permissões), e a quem deve ele ligar quando alguma coisa não funcionar? O nome dessa pessoa entra nas mensagens do artefacto.

## Fontes

Todas consultadas a 2026-12-19.

Documentação do Claude

1. [Authentication for connectors](https://claude.com/docs/connectors/building/authentication) — tipos de autenticação, CIMD e DCR, PKCE, renovação de tokens, prazos
2. [Add a connector that isn't in the directory](https://claude.com/docs/connectors/custom/add-unlisted) — diálogo, chave em cabeçalho, definições que não se mudam depois
3. [Troubleshoot your connector](https://claude.com/docs/connectors/building/troubleshooting) — descoberta, parâmetro `resource`, audiência
4. [Google Drive](https://claude.com/docs/connectors/google/drive) — o que lê e altera, permissões, "Reconnect"
5. [Use Google Workspace connectors](https://support.claude.com/en/articles/10166901-use-google-workspace-connectors) — Centro de Ajuda: administrador, dados guardados com a conversa
6. [Use interactive connectors](https://claude.com/docs/connectors/interactive) — quando o Claude pede autorização; modos Manual e Auto nas apps móveis
7. [Use voice mode](https://support.claude.com/en/articles/11101966-use-voice-mode) — Centro de Ajuda: plataformas, línguas, ferramentas em voz
8. [Ask the user for input with MCP elicitation](https://claude.com/docs/connectors/building/elicitation) — onde aparecem os formulários, limites de tempo
9. [Share session output as artifacts: Pull live data with MCP connectors](https://code.claude.com/docs/en/artifacts#pull-live-data-with-mcp-connectors) — autorização de quem abre o artefacto
10. [Use connectors to extend Claude's capabilities](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) — Centro de Ajuda: conectores nas apps móveis, resolução de falhas
11. [Add Claude as a sign-in option for your connector](https://claude.com/docs/connectors/building/sign-in-with-claude) — só para listagens verificadas, beta

Especificação e Google

12. [Authorization, revisão 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) — Especificação MCP: audiência dos tokens, `resource`, registo de clientes
13. [Documento de descoberta OpenID da Google](https://accounts.google.com/.well-known/openid-configuration) — lido diretamente a 19/12/2026
14. [Using OAuth 2.0 for Web Server Applications](https://developers.google.com/identity/protocols/oauth2/web-server) — Google: `access_type=offline` (lidos os primeiros 100 000 caracteres)
15. [Using OAuth 2.0 to Access Google APIs](https://developers.google.com/identity/protocols/oauth2) — Google: quando um refresh token deixa de valer (visto no resumo da pesquisa)
16. [Set session length for Google services](https://knowledge.workspace.google.com/admin/security/set-session-length-for-google-services) — Ajuda do Google Workspace: 14 dias na web, apps nativas sem prazo (visto no resumo da pesquisa)

Fornecedores de identidade

17. [AuthKit: MCP](https://workos.com/docs/authkit/mcp) — WorkOS: CIMD, DCR, `resource`, validade e rotação de tokens
18. [Preços da WorkOS](https://workos.com/pricing) e [Google OAuth na WorkOS](https://workos.com/docs/integrations/google-oauth) — plano gratuito, domínio próprio, cliente Google próprio em produção
19. [Client ID Metadata Documents are now generally available](https://clerk.com/changelog/2026-09-17-client-id-metadata-documents-ga) — Clerk, 17/09/2026 (visto no resumo da pesquisa)
20. [The best providers for MCP server authentication in 2026](https://workos.com/blog/best-mcp-server-authentication-providers) — WorkOS, 06/05/2026 (fonte de um fornecedor, que se põe em primeiro lugar)

Relatos (repositório `anthropics/claude-ai-mcp`, salvo indicação)

21. [#10: Support custom headers for connectors](https://github.com/anthropics/claude-ai-mcp/issues/10) — anúncio da beta a 18/10/2026
22. [#685: Enable static request headers for Cowork custom connectors](https://github.com/anthropics/claude-ai-mcp/issues/685) — resposta da Anthropic a 29/11/2026
23. [#215: Custom connector fails at token exchange](https://github.com/anthropics/claude-ai-mcp/issues/215)
24. [#228: OAuth token refresh never attempted for custom connectors](https://github.com/anthropics/claude-ai-mcp/issues/228)
25. [`claude-code` #65036: MCP OAuth, daily "Connection expired" despite valid refresh token](https://github.com/anthropics/claude-code/issues/65036)
26. [#702: Custom connector doesn't prompt reauth when OAuth token expires](https://github.com/anthropics/claude-ai-mcp/issues/702)
27. [#707: broker receives a 200 token response, then reports the integration rejected the credentials](https://github.com/anthropics/claude-ai-mcp/issues/707)
28. [#1194: Concurrent refresh_token grants disconnect connectors on servers with rotation](https://github.com/anthropics/claude-ai-mcp/issues/1194)
29. [#1344: Custom connector (Entra) never uses its refresh token](https://github.com/anthropics/claude-ai-mcp/issues/1344)
30. [#218: custom connector fails to request server-declared scopes for Google Workspace](https://github.com/anthropics/claude-ai-mcp/issues/218)
31. [#42: `offline_access` not being added as a scope](https://github.com/anthropics/claude-ai-mcp/issues/42) — corrigido pela Anthropic a 09/02/2026
32. [#1245: voice mode ignores always allow settings](https://github.com/anthropics/claude-ai-mcp/issues/1245) — aberto a 10/11/2026, comentários até 19/12/2026
33. [#1310: Voice mode drops 9 core Notion connector tools](https://github.com/anthropics/claude-ai-mcp/issues/1310)
34. [#1370: Voice mode exposes only a subset of a custom remote MCP connector's tools](https://github.com/anthropics/claude-ai-mcp/issues/1370)
35. [Pesquisa de relatos sobre OAuth, renovação e "Reconnect"](https://github.com/anthropics/claude-ai-mcp/issues?q=is%3Aissue+oauth+refresh+reconnect+sort%3Aupdated-desc) — #1320 e #1379 lidos só pelo título

Notas: as estimativas de esforço são nossas ou do ADR 0002. Os relatos são de utilizadores e descrevem configurações concretas; não provam que o mesmo aconteceria connosco, só que o modo de falha existe e não está fechado.
