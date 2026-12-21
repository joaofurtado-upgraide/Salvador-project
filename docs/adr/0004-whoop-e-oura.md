# 0004. Integração Whoop e Oura

- Estado: Proposta
- Data: 2026-12-14
- Requisitos relacionados: D1, D2, D5, E1, E2, E6, E7, C1; fluxo técnico 1 (sincronização); secção 9 (Métrica diária, Configuração de fonte, `set_metric_source`); secção 11 ("acesso às APIs do Whoop e do Oura: registo da app, histórico, limites")

## Contexto

O Health Hub serve uma única pessoa que usa Whoop e Oura. O servidor no Railway tem de ir buscar os dados das duas marcas de madrugada e a meio do dia, guardar a resposta em bruto, normalizar para métricas diárias comuns e aplicar a regra de fonte: quando os dois medem a mesma coisa física (HRV, FC em repouso, horas de sono, temperatura) usa a média; quando só um mede, usa esse; a fonte é configurável por métrica. Os scores de cada marca (Recovery, Strain, Readiness) nunca se misturam. No setup puxa-se o histórico que as APIs derem.

Restrições:

- A demo antes de 24/12/2026 usa dados fictícios (3 meses de Whoop e Oura) e o modo demo do artefacto não depende do servidor (E7). A integração real vem depois, no setup.
- O documento de requisitos deixa por confirmar o acesso às APIs (registo, histórico, limites). Era preciso saber já se o registo das apps de developer pode atrasar o setup.
- Apple Health está fora da v1 e ele não usa Apple Watch.

### O que a documentação oficial diz hoje (consultada a 14/12/2026)

| Tema | Whoop (API v2) | Oura (API v2) |
|---|---|---|
| Registo da app | Self-service no Developer Dashboard, com login de conta WHOOP. Cria-se uma "Team" e até 5 apps. Recebe-se Client ID e Client Secret na hora. | Self-service no portal novo (developer.ouraring.com), com login de conta Oura. Client ID e Client Secret na hora. |
| Aprovação | Não é precisa até 10 membros ligados (nível "Sandbox"). Só se pede revisão para passar de 10. | Não é precisa até 10 utilizadores. Só se pede revisão para passar de 10. |
| Autenticação | OAuth 2.0 (authorization code). Scopes: `read:recovery`, `read:cycles`, `read:sleep`, `read:workout`, `read:profile`, `read:body_measurement` e `offline` (obrigatório para ter refresh token). O parâmetro `state` tem de ter 8 caracteres. | OAuth 2.0 (authorization code, PKCE recomendado). Scopes: `daily`, `heartrate`, `spo2`, `heart_health`, `workout`, `personal`, `email`, `session`, `tag`. Os personal access tokens foram descontinuados em dezembro de 2025 e já não existem. |
| Tokens | Access token curto (o exemplo mostra 3600 s). Refresh token rotativo: cada refresh devolve um novo e invalida o anterior. Dois refresh em simultâneo fazem falhar um deles. | Refresh token de uso único (cada uso invalida o anterior). A documentação contradiz-se na duração do access token (24 horas num sítio, 30 dias noutro); usar sempre o `expires_in` da resposta. |
| Endpoints úteis | `/v2/recovery`, `/v2/cycle`, `/v2/activity/sleep`, `/v2/activity/workout`, `/v2/user/measurement/body`, `/v2/user/profile/basic`. Paginação com `nextToken`, máximo 25 registos por página, filtros `start` e `end`. | `/v2/usercollection/sleep`, `daily_sleep`, `daily_readiness`, `daily_spo2`, `daily_activity`, `daily_stress`, `daily_resilience`, `daily_cardiovascular_age`, `vO2_max`, `workout`, `heartrate`. Filtros `start_date` e `end_date`, paginação com `next_token`. |
| Limites de taxa | 100 pedidos por minuto e 10 000 por dia. | 5000 pedidos por 5 minutos (por token e por aplicação). |
| Webhooks | Sim: `recovery.updated`, `sleep.updated`, `workout.updated` e os `.deleted`. Só trazem o id; os dados vão-se buscar à API. Assinatura HMAC-SHA256 com o client secret. 5 tentativas em cerca de uma hora. Não há webhooks para ciclos nem para o Strain do dia. A Whoop recomenda um job de reconciliação porque há eventos que se perdem. | Sim: uma subscrição por par (tipo de dado, tipo de evento). Verificação inicial por desafio, assinatura HMAC em `x-oura-signature`, 10 tentativas. As subscrições expiram e têm de ser renovadas. Chegam cerca de 30 segundos depois de a app sincronizar o anel. |
| Histórico | Não há limite documentado. `start` é opcional ("sem filtro mínimo"). | Não há limite documentado. A Oura recomenda pedir em janelas de 1 a 3 meses. |
| Requisitos do utilizador | Conta WHOOP com dados. SpO2 e temperatura da pele só existem do WHOOP 4.0 em diante. | Anel Gen3 ou posterior precisa de subscrição Oura (Membership) ativa; sem ela a API responde 403. Todos os pedidos têm de levar um cabeçalho `User-Agent`. |
| Custo | Gratuita (a Whoop reserva-se o direito de cobrar com aviso). | Gratuita (idem). |

### Três conclusões que mudam o plano

**1. O registo das apps não demora.** Nas duas marcas o registo é imediato e, com um único utilizador, nunca chegamos ao limite de 10 que obriga a revisão. Os relatos de meses à espera no fórum da Whoop são de quem pediu para passar dos 10 utilizadores, o que não é o nosso caso. O setup não fica dependente de nenhuma aprovação técnica.

**2. O que pode demorar são os termos de utilização, sobretudo os da Oura.** Esta é a nossa leitura dos textos, não um parecer jurídico.

- Oura, "API and MCP Agreement" em vigor desde 8/6/2026:
  - Secção 4(d): quem quiser usar dados Oura com um modelo de linguagem só o pode fazer através do servidor MCP da própria Oura; é proibido usar a API da Oura para "prompt, or otherwise provide input or data to any AI Model or AI Platform". O Health Hub faz exatamente isso: o Claude lê as métricas pelo nosso conector e a frase do dia é gerada pela API do LLM.
  - Secções 3(m) e 4(a)(xx): os dados obtidos pela API não podem ser guardados "para além do estritamente necessário", e agregar, guardar ou fazer cache de dados de utilizador é uso proibido sem consentimento escrito da Oura. O nosso arquivo em bruto e o histórico de anos chocam com isto. (A própria documentação técnica da Oura recomenda guardar o histórico na nossa base de dados, portanto os dois textos contradizem-se.)
  - Secção 4(c): estas proibições aplicam-se mesmo que o utilizador consinta.
  - Secção 2(c): um agregador não pode entregar dados Oura a nenhum sistema de AI. Ir por um agregador não contorna o problema.
  - Não encontrámos documentação pública sobre como aceder ao servidor MCP da Oura referido no acordo.
  - **Verificação na revisão cruzada (14/12/2026).** O texto foi relido na fonte (`cloud.ouraring.com/legal/api-agreement`, "Effective date: June 8, 2026") e confirma os quatro pontos. Continua a ser a nossa leitura, não um parecer jurídico. Citações literais:
    - 4(d): "To the extent you seek to use any Oura Data or User Data in connection with a large language model, you may (unless you are an Aggregator) access and process such Oura Data or User Data solely through the MCP Server subject to the provisions of this Agreement. You shall not use, and shall not permit any third party to use, the Oura API to develop, train, fine-tune, evaluate, prompt, or otherwise provide input or data to any AI Model or AI Platform."
    - 3(m): "Unless and until you are authorized to do so by the Company in a separate written agreement or consent, you shall not store or cache any data accessed or obtained through the MCP Server. In addition, Aggregators shall not store or cache any User Data or Oura Data. Subject to the foregoing, User Data or Oura Data and User Data accessed or obtained through the Oura API may not be stored or retained beyond the duration strictly necessary."
    - 4(a) e 4(a)(xx): "You shall not use, access, process, or exploit Oura Intellectual Property or any User Data for any of the following purposes (each, a 'Prohibited Use'), unless Oura provides prior written consent: [...] (xx) aggregating, caching, or storing geographic location information or other User Data accessible via the Oura API or MCP Server."
    - 4(c): "With respect to User Data, the foregoing Prohibited Uses shall apply regardless of whether a User has purportedly consented to any such use, and you shall implement data minimization principles by requesting only the User Data necessary for each User request and promptly deleting User Data that is no longer needed."
    - 2(c), sobre agregadores: "no Aggregator shall relay, transmit, transfer, make available, disclose, distribute, redistribute, or otherwise provide or permit any Oura Data or User Data (or any data or information derived therefrom) to any AI Model, AI Platform, large language model, or other artificial intelligence or machine learning system".
  - Três pormenores do texto que interessam ao pedido a fazer à Oura:
    - A saída está prevista no próprio acordo: as proibições da 4(a) valem "unless Oura provides prior written consent" e a 3(m) admite "a separate written agreement or consent". O consentimento do utilizador, sozinho, não chega (4(c)).
    - O acordo não é coerente consigo próprio. A secção 2(a)(i) autoriza usar a nossa aplicação com a API da Oura "whether directly or through the use of another technology (including any AI Platform) to which you input or provide such User Data", o que a 4(d) parece proibir. Só a Oura pode dizer qual das duas leituras vale.
    - A definição de "Aggregator" é larga: "any person or entity (including any User)" que passe dados Oura a um terceiro para servir os produtos desse terceiro.
  - **Servidor MCP oficial da Oura.** Existe no contrato: o acordo define "MCP Server" como "the technical infrastructure operated by the Company that implements the Model Context Protocol to facilitate controlled access to User Data by you" e diz que a Oura disponibiliza "its Oura API and MCP Server". Não encontrámos forma pública de o usar: a especificação OpenAPI 1.43 não tem nenhuma menção a MCP, o artigo de ajuda sobre a API também não, o portal de developer só mostra o login, não há anúncio no blogue da Oura e não encontrámos conector da Oura no diretório do Claude. Os servidores "Oura MCP" que aparecem nas pesquisas são de terceiros e usam a API da Oura, por isso caem na proibição da 4(d).
- Whoop, "API Terms of Use" em vigor desde 6/10/2026:
  - Proíbe usar a API para dar "medical advice" e para apoiar um dispositivo médico. O princípio "factos, não diagnósticos" do produto encaixa, mas a expressão "médico pessoal de bolso" não deve aparecer no registo da app.
  - Proíbe criar bases de dados ou cópias permanentes dos dados e usá-los para criar, treinar ou melhorar modelos ou aplicações de AI, "salvo autorização expressa do titular dos dados ou lei aplicável". Aqui o titular é o próprio utilizador, que pode autorizar por escrito. Não treinamos modelos.
  - Exige encriptação em trânsito e em repouso, política de privacidade e aviso de incidentes em 48 horas.

**3. Os dados da noite só existem depois de ele acordar.** A Oura só envia o sono, o Readiness e a temperatura quando ele abre a app Oura e o anel sincroniza. A Whoop calcula o Recovery quando ele acorda. O fluxo "A manhã" do documento assume que às 7h os dois já sincronizaram e que a frase do dia já inclui a noite, com ele a acordar às 7h30. Isso não é possível: às 7h a noite ainda não acabou. Uma sincronização "de madrugada" só fecha o dia anterior (Strain, atividade).

## Opções consideradas

### Opção A — Integração direta com as duas APIs oficiais, por polling agendado

O servidor regista uma app em cada marca, guarda os tokens OAuth dele e corre tarefas agendadas que pedem os dados novos às duas APIs.

- Prós: gratuita; sem intermediários a ver dados de saúde; controlo total sobre a resposta em bruto (o arquivo do D2 fica com o JSON original de cada marca); os limites de taxa sobram por várias ordens de grandeza para um utilizador; é o que o documento de requisitos já descreve (cron no Railway).
- Contras: dois clientes OAuth para manter, com refresh tokens rotativos que se perdem se houver uma falha entre o refresh e a gravação; o modelo de dados de cada marca é diferente e a normalização é nossa; a frescura dos dados depende do intervalo do polling.
- Custo/esforço: 0 € por mês. Cerca de 4 a 6 dias de desenvolvimento para as duas marcas (OAuth, sincronização, histórico, normalização, testes com dados reais).
- Risco para a demo de 24/12: nenhum. A demo não toca nas APIs.

### Opção B — Integração direta com webhooks (e polling de reconciliação)

Igual à A, mas as marcas avisam o servidor quando há dados novos e o servidor vai buscá-los nesse momento.

- Prós: os cartões do ecrã Hoje atualizam-se segundos depois de ele abrir as apps de manhã; é o padrão que a Oura recomenda.
- Contras: não substitui o polling. A Whoop não tem webhooks para ciclos nem para o Strain e as duas marcas avisam que há eventos que se perdem, por isso é preciso manter um job de reconciliação. Acrescenta endpoints públicos, validação de assinaturas, tratamento de duplicados e, na Oura, criar e renovar uma subscrição por cada par de tipo de dado e evento.
- Custo/esforço: 0 € por mês. Mais 2 a 3 dias por cima da opção A.
- Risco para a demo de 24/12: nenhum.

### Opção C — Agregador de terceiros (Terra, Junction, Spike, ROOK)

Um serviço intermédio trata do OAuth e entrega os dados das duas marcas num formato único.

- Prós: um só formato e um só fluxo de ligação; fazia sentido com muitas marcas ou muitos utilizadores.
- Contras: preço desproporcionado para um utilizador (Terra desde 399 a 499 USD por mês; Junction 300 USD por mês; Spike desde 450 USD por mês; ROOK 399 USD por mês com contrato de 12 meses). A Terra continua a exigir as nossas próprias credenciais de developer da Whoop, portanto não poupa o registo. O formato unificado esconde campos originais, o que enfraquece o arquivo "tal e qual". Os dados de saúde passam por mais uma empresa. O acordo da Oura proíbe expressamente os agregadores de passarem dados a sistemas de AI (secção 2(c)) e exige aprovação da Oura por cada cliente do agregador (secção 3(e)).
- Custo/esforço: 3600 a 6000 USD por ano. Cerca de 2 dias de desenvolvimento.
- Risco para a demo de 24/12: nenhum.

### Opção D — Sem sincronização no servidor (conectores MCP das marcas no Claude, ou exportação manual)

Ligar o Claude diretamente a um servidor MCP de cada marca, ou pedir a ele que exporte os dados de vez em quando.

- Prós: no caso da Oura, o servidor MCP oficial é o único caminho que o acordo permite para usar dados com um modelo de linguagem. A exportação manual (Membership Hub da Oura) não depende da API.
- Contras: não cumpre os requisitos. Sem os dados no nosso servidor não há média entre marcas, gráficos de 1 ano, linhas verticais de suplementos, frase do dia nem dossiê. O acordo da Oura proíbe guardar o que vem do servidor MCP. Não há servidor MCP oficial da Whoop, e os que existem são projetos de terceiros. A exportação da Oura pode demorar até 10 dias a ficar pronta. A via Apple Health através de Atalhos não resolve: a Oura não escreve HRV nem temperatura no Apple Health, e está fora da v1.
- Custo/esforço: baixo, mas o produto deixa de fazer o que promete.
- Risco para a demo de 24/12: nenhum.

## Decisão

> **Atualização 2026-12-14 (decisão do João):** a questão dos termos da Oura fica para o Salvador responder (perguntas-salvador.md). No staging do MVP usam-se dados gerados pelo gerador determinístico, carregados na base de dados, já que o João não tem os dispositivos.

> **Atualização 2026-12-15 (informação do Salvador):**
> - **Whoop.** O Salvador já tem uma ligação à API da Whoop a funcionar, com o fluxo previsto neste ADR. Não há acesso só com email e password: o fluxo é OAuth 2.0 com uma confirmação no navegador, feita uma única vez. Para o setup:
>   1. **Criar a app.** No Developer Dashboard (developer.whoop.com), com a conta WHOOP normal, cria-se uma app com os scopes (`read:recovery read:sleep read:cycles read:workout read:profile`, mais `read:body_measurement` e `offline`) e um Redirect URI. A app dá o `client_id` e o `client_secret`.
>   2. **Autorizar.** Abre-se o link de autorização com o `client_id`, os scopes e o redirect. O email e a password só se escrevem na página de login da Whoop. Segue-se um ecrã de consentimento, e a Whoop volta ao redirect com um `code`.
>   3. **Obter os tokens.** O `code` troca-se por tokens em `POST https://api.prod.whoop.com/oauth/oauth2/token`. O access token dura cerca de 1 hora. O refresh token só vem com o scope `offline`; sem ele é preciso voltar a fazer login.
>   4. **Renovar.** Cada renovação devolve um refresh token novo e invalida o anterior. É preciso guardar sempre o novo, senão volta-se ao passo 2. Na implementação do Salvador, o refresh token fica num gestor de segredos. Aqui fica encriptado na base de dados, como decidido abaixo.
>   5. **Ler os dados.** Os pedidos vão para `https://api.prod.whoop.com/developer/v2/...` (recovery, sleep, cycle, workout) com `Authorization: Bearer <access token>`.
>
>   Resumo para o utilizador final: o email e a password só na página da Whoop, na primeira autorização; aprova-se o acesso uma vez e, a partir daí, o servidor vive do refresh token.
> - **Oura.** O Salvador confirma a restrição: a Oura não deixa usar os dados com LLMs sem pedido direto e aceitação dela, como na secção 4(d) do acordo, citada acima. Ele indicou também o servidor MCP de terceiros [mitchhankins01/oura-ring-mcp](https://github.com/mitchhankins01/oura-ring-mcp), que não expõe o stress. Esse servidor chama a API da Oura por baixo, por isso cai na mesma proibição da 4(d) e não resolve a questão dos termos. Para nós, o stress existe na API (`daily_stress`).
> - **O que muda no plano.** Nada. A Whoop segue a opção A na iteração 4. A Oura continua dependente da autorização escrita da Oura (perguntas-salvador.md); a alternativa é ficar só com a Whoop.

> **Atualização 2026-12-15 (research: post no Reddit sobre um MCP pessoal de wearables):** o João partilhou um post do r/ouraring. O Reddit bloqueia a leitura automática, por isso o post e os comentários foram lidos a partir do texto que o João colou; as páginas do serviço foram lidas na fonte a 15/12/2026. Pela idade dos comentários ("há 8 meses"), o post é de cerca de abril de 2026, **anterior** ao acordo da Oura de 8/6/2026. O que toca nos termos é a nossa leitura, não é parecer jurídico.
> - **O que o post descreve.** O autor do post gere um serviço de análise de treino (cerca de 3000 utilizadores, segundo ele) e construiu o Freddy (freddy.coach): um servidor MCP **alojado e multi-marca**. O utilizador liga as contas das marcas ao Freddy e cola um URL pessoal no cliente de AI (Claude, ChatGPT e outros). Segundo o post: Oura, Polar e Withings a funcionar; Whoop e Dexcom em beta; Garmin à espera de aprovação da equipa da API. Dados Oura expostos: sono (fases, duração, eficiência, latência, horários), HRV noturna (rMSSD), FC em repouso, SpO2, atividade, Readiness com os contribuintes, treinos e desvios de temperatura. O stress não aparece na lista. O autor escreve "Just got Oura API approved for public access".
> - **O que o post não tem.** Não há repositório de código nem descrição técnica: nada sobre endpoints, scopes, refresh de tokens, webhooks ou frequência de sincronização, nem da Oura nem da Whoop. O post não fala dos termos da Oura nem do servidor MCP oficial, e não cita nenhuma declaração da Oura. Tem menos detalhe de implementação do que parecia.
> - **O que as páginas do serviço acrescentam (15/12/2026).**
>   - Oura por "Official OAuth", sem o utilizador registar uma app de developer (artigo de comparação do Freddy). Lê sono, Readiness e atividade; FC, HRV, temperatura, SpO2 e treinos "when available"; stress e resiliência dependem do anel e das permissões (ajuda da Oura no Freddy).
>   - Guarda tudo do lado deles. O autor, na página do Product Hunt: "We store all the data, as fetching live wouldn't work with API limits." A política de privacidade indica infraestrutura nos EUA, encriptação e um registo dos pedidos MCP guardado 90 dias. O operador é uma LLC do Wyoming.
>   - Não normaliza. O autor, no Product Hunt: "pure relay/connector. No preaggregation". O conector tem duas ferramentas (`list_metrics`, `query_metrics`) e devolve a fonte de cada métrica.
>   - Hoje já não se cola um URL: o Freddy está no diretório de conectores do Claude e entra-se por OAuth com o email (ajuda "Connect freddy to Claude", 26/10/2026).
>   - A Whoop continua em "Waitlist" oito meses depois, sem explicação na página.
> - **A aprovação da Oura referida no post: o que é.** Não está claro. O mais provável (inferência nossa) é ser a revisão para passar dos 10 utilizadores, e não uma autorização para uso com LLMs ao abrigo da 4(d):
>   - A especificação da Oura diz "API Applications are limited to **10** users before requiring approval from Oura. There is no limit once an application is approved." É o único processo de aprovação documentado, e "public access" encaixa nele.
>   - O post é anterior ao acordo de 8/6/2026, por isso a aprovação não pode ter sido dada ao abrigo dele.
>   - Nem os termos, nem a política de privacidade, nem a ajuda, nem o artigo do Freddy falam de aprovação, parceria, acordo da Oura ou 4(d). Os termos dizem o contrário de uma parceria: "freddy is not affiliated with, endorsed by, or sponsored by any connected provider." A página de integrações da Oura não lista o Freddy nem nenhum assistente de AI.
>   - Os termos do Freddy põem a passagem ao modelo do lado do utilizador: "You choose which AI client to connect to your MCP endpoint, and that client accesses your data at your direction", e "freddy does not perform AI or machine-learning processing on your stored health data". Inferência nossa: é uma posição parecida com a da secção 2(a)(i) do acordo, citada acima. Não sabemos se a Oura a aceita. O armazenamento integral choca com a 3(m) e a 4(a)(xx) na nossa leitura, a não ser que exista um consentimento escrito que não é público.
> - **Servidor MCP oficial da Oura.** O artigo do Freddy (atualizado a 27/10/2026) afirma "Oura also operates its own MCP server. The options below are third-party routes", sem dizer como se lhe acede. Um guia de terceiros (Fitcoin, 25/11/2026) diz que não encontrou endpoint nem página de configuração. A especificação OpenAPI 1.43 continua sem nenhuma menção a MCP. Fica como estava: existe no contrato, sem acesso público conhecido.
> - **O que é novo face a este ADR.**
>   - Há pelo menos um serviço comercial que entrega dados Oura a clientes de AI em público, listado no diretório do Claude, seis meses depois de o acordo entrar em vigor. É um indício de que a Oura tolera ou autorizou este modelo. Não prova nada para o nosso caso, porque não sabemos com que base o serviço opera.
>   - Parâmetros de data da Oura. Um comentador que fez um MCP da Oura "numa hora", alojado gratuitamente, diz: "Most annoying thing was their inconsistent date parameters." A especificação confirma-o em parte: quase todos os endpoints usam `start_date` e `end_date`, mas `heartrate` e `ring_battery_level` usam `start_datetime` e `end_datetime`. O `heartrate` está adiado neste ADR; os que usamos são coerentes entre si.
>   - Conector personalizado. Um comentador colou o link na pesquisa de conectores do Claude, recebeu "no connectors match your search" e não sabia criar um conector personalizado. O nosso conector "Health Hub" é personalizado e não está no diretório.
>   - "Health Connect" nas definições do Claude. Um comentador diz que se pode ligar diretamente; o autor responde "US only, and limited to Claude". Não verificámos. Não se aplica: o utilizador está em Portugal e os dados não ficariam no nosso servidor (opção D).
> - **O que confirma as nossas decisões.**
>   - O difícil é o acesso, não o código. O autor: "the complexity is very low. The biggest hurdle is getting API access to all the services." A Garmin estava à espera de aprovação e a Whoop continua em lista de espera. Confirma a conclusão 2. No nosso caso, com um utilizador, o registo é imediato (conclusão 1); a dificuldade dele é o limite de utilizadores, que não nos toca.
>   - Guardar os dados no servidor em vez de os pedir em direto (opção A contra a D): é o que o Freddy faz, pelos limites das APIs.
>   - Scores de marca separados. Um comentador que trabalha num agregador lembra que métricas com nomes parecidos (sono, HRV, recovery, readiness) são calculadas de forma diferente por marca; o autor responde que não normaliza e entrega os dados em bruto por marca. A nossa regra vai no mesmo sentido para os scores. A diferença é a média das medidas físicas comparáveis, que é um requisito do produto; como guardamos sempre o valor de cada marca, nada se perde.
>   - O arquivo e os factos. Um comentador chama "the memory gap" ao problema que vem depois do acesso. É o que o brain em duas camadas resolve; o Freddy só tem as métricas.
>   - Dados da manhã (conclusão 3). A ajuda do Freddy diz, para a Oura, "if new sleep is missing, open Oura and let the ring sync" e, para a Whoop, que um registo pode aparecer antes de a Whoop acabar de calcular o score. Coincide com a janela da manhã e com o tratamento de `PENDING_SCORE`.
> - **O que contradiz.** Nenhuma decisão. Há uma tensão por explicar: o Freddy faz em público o que a nossa leitura da 4(d) proíbe a quem usa a API. Ou a Oura lê o acordo pela 2(a)(i), ou autorizou este serviço, ou ainda não atuou. Só a Oura pode dizer qual.
> - **Proposta (para o João decidir; nada muda até lá).**
>   1. **Manter o plano.** Opção A, com a Oura dependente da autorização escrita. O post não traz base nova para ligar a Oura sem ela.
>   2. **Não pedir a "aprovação" do post.** É quase de certeza a do limite de 10 utilizadores, de que não precisamos. Em vez disso, afinar o pedido à Oura já previsto em "Termos de utilização: o que fazer já": perguntar se o caso de uma pessoa a consultar os seus próprios dados através de um cliente de AI que ela própria liga cabe na 2(a)(i), e que autorização têm os serviços alojados que já o fazem.
>   3. **Registar um plano B para a Oura, sem o adotar:** ser o próprio utilizador a ligar a Oura a um serviço de terceiros como o Freddy, como segundo conector no Claude. A favor: sem código, gratuito com uma fonte, e a relação com a Oura passa a ser desse serviço. Contra: os dados de saúde ficam numa empresa pequena nos EUA (a política deles apoia a transferência no consentimento e diz que não estão certificados no Data Privacy Framework); os dados Oura não entram no nosso servidor, logo não há média Whoop e Oura, gráficos, frase do dia nem dossiê com Oura, como na opção D; o utilizador final passa a ter dois conectores; e não sabemos se o serviço cumpre o acordo. Recomendação: fica abaixo de "avançar só com a Whoop" na lista do ponto 5.
>   4. **Setup.** O conector "Health Hub" é adicionado por nós, com o utilizador ao lado, e nunca se lhe pede que cole um URL sozinho. Juntar à lista de verificação do setup (ADR 0002).
>   5. **Implementação da Oura (iteração 4).** Testes de contrato para os parâmetros de data de cada endpoint, incluindo o que acontece no limite de `end_date`.
>
> **Aceite (decisão do João, 2026-12-15):** as propostas 1, 2, 4 e 5. A proposta 3 (Freddy como plano B para a Oura) não foi aceite e fica só registada.

> **Atualização 2026-12-15 (decisão do João, prevalece sobre as anteriores):** a restrição da secção 4(d) deixa de bloquear a Oura. O João assume o risco: o produto tem um único utilizador, que consulta os seus próprios dados, e há serviços que já fazem o mesmo em público. O pior cenário realista é a Oura revogar o acesso à API; perde-se a sincronização, não os dados já guardados.
> - A Oura entra como a Whoop: opção A, integração direta, na iteração 4.
> - Já não se espera por autorização escrita da Oura, e o pedido à Oura deixa de ser preciso (a proposta 2 cai).
> - `OURA_ENABLED` fica como interruptor de emergência, ligado por omissão, para desligar a Oura sem deploy se a Oura revogar o acesso.
> - O repositório [mitchhankins01/oura-ring-mcp](https://github.com/mitchhankins01/oura-ring-mcp) serve só de referência de leitura: não tem licença (consultado a 15/12/2026), por isso não se copia código.

**Opção A: integração direta com as APIs oficiais da Whoop e da Oura, por polling agendado no servidor, com apps de developer próprias e OAuth.** Os webhooks (opção B) ficam para uma segunda fase, se a frescura dos dados de manhã o justificar. Os agregadores ficam de fora: custam centenas de dólares por mês para poupar poucos dias de trabalho e não resolvem nem o registo na Whoop nem os termos da Oura.

Para a demo de 24/12 não há integração real: um gerador determinístico produz 3 meses de dados fictícios das duas marcas, no formato das APIs e no formato normalizado (ver abaixo).

Antes de ligar os dados reais da Oura é preciso resolver a questão dos termos (ver "Termos de utilização: o que fazer já").

### Registo e autenticação

- Uma app por marca, registada com a conta que o Salvador indicar (ver perguntas). Redirect URIs no domínio definitivo do servidor (ADR 0003), para não terem de mudar: `/oauth/whoop/callback` e `/oauth/oura/callback`. **Nota (implementação, 16/12/2026, Proposta):** o servidor não tem estas rotas. O `oauth:connect` é uma CLI que imprime o endereço de autorização e pede que se cole o endereço de retorno; o redirect URI registado na marca não precisa de servir nenhuma página.
- Scopes pedidos, só os necessários. Whoop: `read:recovery read:cycles read:sleep read:workout read:body_measurement read:profile offline`. Oura: `daily spo2 heart_health workout personal`.
- Os tokens ficam encriptados na base de dados. O refresh é feito por um único processo, dentro de uma transação que grava o novo refresh token antes de o usar, para nunca ficarmos com um token já invalidado. Se o refresh falhar de vez, o servidor marca a ligação como "a precisar de novo login" e o Claude avisa-o; religar é repetir o login do passo 2 do setup.
  - **Atualização (decisão do João, 21/12/2026):** a linha `ok` da auditoria do refresh grava-se depois do commit dos tokens, fora dessa transação. Uma falha da auditoria deixa de desfazer o refresh token novo, que a Whoop já trocou. Se a transação falhar depois da resposta da marca, os tokens novos gravam-se numa ligação nova (resgate), com o mesmo advisory lock, e só se a ligação não tiver mudado entretanto. Pormenores em `docs/specs/revisao-codigo-correcoes.md`, C4.
- Todos os pedidos à Oura levam `User-Agent: HealthHub/1.0`.

### Sincronização

- Tarefas agendadas no fuso dele (Europe/Lisbon, a confirmar). O serviço `jobs` do ADR 0003 corre de 15 em 15 minutos e aplica este horário:
  - 05:00: fecha o dia anterior (Strain e ciclo da Whoop, atividade da Oura).
  - Janela da manhã, das 06:30 às 11:00, de 15 em 15 minutos: procura o sono e o Recovery/Readiness da noite e pára assim que as duas marcas os tiverem entregado. São 2 a 4 pedidos por tentativa, muito abaixo dos limites.
  - 13:00: sincronização do meio do dia (apanha o que faltou e atualiza o Strain parcial).
- Cada execução volta a pedir os últimos 3 dias. As duas marcas corrigem registos depois de os publicarem (por exemplo `score_state` da Whoop a passar de `PENDING_SCORE` a `SCORED`, ou um sono editado). Os registos são gravados por identificador da marca, com substituição, por isso repetir pedidos não duplica nada.
- Arquivo: cada página de resposta é guardada tal como veio (marca, endpoint, intervalo pedido, data, corpo JSON). As métricas diárias são sempre recalculáveis a partir do arquivo, o que permite mudar regras de normalização sem voltar às APIs.
- Um registo com `PENDING_SCORE` ou `UNSCORABLE` nunca vira zero: a métrica fica sem valor para essa marca nesse dia e a regra de fonte usa a outra. **Nota (implementação, 16/12/2026, Proposta):** se um valor já gravado passar depois a `UNSCORABLE`, a execução seguinte não o apaga: o valor gravado fica (só se substitui por um valor novo e válido). "Sem valor" vale para dias que nunca tiveram valor dessa marca.
- Histórico no setup: pedir tudo desde o início. Na Whoop pagina-se com `nextToken` sem `start`; três anos são cerca de 180 pedidos. Na Oura pede-se em janelas de 3 meses. Demora minutos. Como nenhuma das marcas documenta um limite, o servidor regista a data mais antiga recebida e compara-a com a data em que ele começou a usar cada dispositivo.

### Modelo comum: a que "dia" pertence cada dado

Regra: **o dia de uma noite é a data local em que ele acordou.** O sono de domingo para segunda pertence a segunda, e o Recovery e o Readiness dessa manhã também.

- Whoop: não trabalha por dias, trabalha por ciclos fisiológicos, que começam quando ele adormece e só acabam no sono seguinte. O dia do ciclo é a data local do fim do sono principal desse ciclo, calculada com o `timezone_offset` do próprio registo. O Recovery está ligado ao ciclo e ao sono (`cycle_id`, `sleep_id`) e herda o mesmo dia. O Strain, a energia e os passos do ciclo ficam nesse dia. O ciclo em curso não tem `end`: os valores dele são gravados como provisórios e fecham na sincronização das 05:00 do dia seguinte. Um ciclo sem sono associado fica no dia local do seu ponto médio.
- Oura: cada documento já traz o campo `day`. No sono, a mudança de dia é às 18h locais (definição do tipo `late_nap` na especificação). Na atividade diária, o dia vai das 4h às 4h. Usamos o `day` da Oura tal como vem e verificamos, com os dados reais, que coincide com a data local de `bedtime_end`.
- Sono principal e sestas: na Whoop, o sono principal é o registo com `nap: false`; na Oura é o período `long_sleep` mais longo do dia. As sestas (`nap: true` na Whoop; tipos `sleep` e `late_nap` na Oura) ficam numa métrica à parte e não entram nas "horas de sono".
- Viagens: confia-se no fuso de cada registo, sem converter para a hora de Lisboa.

### Modelo comum: mapeamento das métricas

Medidas físicas (entram na regra de fonte; por defeito, média quando os dois medem):

| Métrica | Unidade | Whoop | Oura | Notas |
|---|---|---|---|---|
| `hrv` | ms (rMSSD) | recovery → `hrv_rmssd_milli` | sleep → `average_hrv` | Comparáveis na unidade, mas não no método: a Whoop dá um valor único por noite, a Oura a média de amostras de 5 em 5 minutos. A Whoop tende a ficar 5 a 10 ms acima. Guardam-se sempre os dois valores. |
| `fc_repouso` | bpm | recovery → `resting_heart_rate` | sleep → `lowest_heart_rate` | A Oura mostra como FC em repouso o mínimo da noite; a Whoop não documenta o método, e é de esperar uma diferença sistemática de poucos bpm, a medir com os dados dele. A especificação da Oura avisa que o valor da API (amostras de 30 segundos) difere do que a app mostra (amostras de 5 minutos). A alternativa do lado da Oura é `average_heart_rate`. |
| `sono_duracao` | minutos | sleep → soma de `total_light_sleep_time_milli`, `total_slow_wave_sleep_time_milli` e `total_rem_sleep_time_milli`, a dividir por 60 000 | sleep → `total_sleep_duration` a dividir por 60 | A Whoop não documenta a fórmula do tempo a dormir; confirmar com a app no setup. |
| `sono_tempo_na_cama` | minutos | sleep → `total_in_bed_time_milli` | sleep → `time_in_bed` | |
| `sono_profundo`, `sono_rem`, `sono_leve` | minutos | sleep → `total_slow_wave_sleep_time_milli`, `total_rem_sleep_time_milli`, `total_light_sleep_time_milli` | sleep → `deep_sleep_duration`, `rem_sleep_duration`, `light_sleep_duration` | As fases dependem do algoritmo de cada marca; a média é pouco fiável. Proposta: mostrar por marca. |
| `sono_eficiencia` | % | sleep → `sleep_efficiency_percentage` | sleep → `efficiency` | |
| `freq_respiratoria` | respirações por minuto | sleep → `respiratory_rate` | sleep → `average_breath` | |
| `spo2` | % | recovery → `spo2_percentage` | daily_spo2 → `spo2_percentage.average` | Whoop só do 4.0 em diante. |
| `temperatura_desvio` | °C face ao normal dele | recovery → `skin_temp_celsius` menos a mediana dos 30 dias anteriores (calculada por nós) | daily_readiness → `temperature_deviation` | **Não são comparáveis em bruto**: a Whoop dá a temperatura absoluta da pele (cerca de 33 a 35 °C) e a Oura dá o desvio face à linha de base (por exemplo −0,2 °C). Só se pode fazer média de desvios. Nos primeiros 14 dias de dados Whoop, usa-se só a Oura. A temperatura absoluta da Whoop fica guardada como `temperatura_pele_whoop`. |
| `passos` | passos | cycle → `step_count` | daily_activity → `steps` | Janelas diferentes (ciclo contra 4h às 4h). Proposta: Oura por defeito. |
| `energia_total` | kcal | cycle → `kilojoule` a dividir por 4,184 | daily_activity → `total_calories` | Estimativas de algoritmo. Proposta: mostrar por marca. |

Scores de marca (nunca entram na regra de fonte; cada um fica com o seu nome):

| Métrica | Escala | Origem |
|---|---|---|
| `whoop_recovery` | 0 a 100 % | recovery → `recovery_score` |
| `whoop_strain` | 0 a 21 | cycle → `strain` |
| `whoop_sleep_performance` | 0 a 100 % | sleep → `sleep_performance_percentage` |
| `oura_readiness` | 0 a 100 | daily_readiness → `score` |
| `oura_sleep_score` | 0 a 100 | daily_sleep → `score` |
| `oura_activity_score` | 0 a 100 | daily_activity → `score` |
| Só Oura: stress, resiliência, idade cardiovascular, VO2 máx. | variável | daily_stress, daily_resilience, daily_cardiovascular_age, vO2_max |

O cartão "recuperação" do ecrã Hoje é o `whoop_recovery`. Os treinos vêm só da Whoop (`/v2/activity/workout`) e ficam numa tabela de eventos, não em métricas diárias.

Cada métrica diária guarda o valor final, a fonte usada (Whoop, Oura ou média) e o valor de cada marca, como prevê a secção 9. Quando uma marca não tem valor nesse dia, a regra usa a outra e regista-o. Quando as duas divergem muito (por exemplo HRV com mais de 25 % de diferença), o valor fica assinalado para o Claude o poder mencionar.

### Dados fictícios para a demo (3 meses)

Um único gerador, com semente fixa, produz as duas marcas a partir da mesma "verdade" fisiológica. É isto que torna os dados credíveis: as duas marcas contam a mesma história com pequenas diferenças, como na realidade.

1. Estado diário de base: hora de deitar e de acordar, duração do sono, HRV, FC em repouso, desvio de temperatura e carga de treino. Cada valor depende do dia anterior (inércia), tem ritmo semanal (fins de semana com mais sono, um dia de descanso com menos Strain) e ruído pequeno. Linhas de base alinhadas com o exemplo do documento: HRV à volta de 65 ms, FC em repouso 52 bpm, sono perto de 7h, Recovery médio perto de 70.
2. Vista de cada marca: a Whoop lê a HRV uns 4 ms acima e a Oura uns 3 ms abaixo; a FC em repouso da Oura fica 2 bpm abaixo da Whoop; a duração do sono difere 5 a 20 minutos; a Whoop dá temperatura absoluta (33,5 °C mais o desvio) e a Oura dá o desvio. Arredondamentos e unidades iguais aos das APIs (milissegundos na Whoop, segundos na Oura, HRV inteira na Oura).
3. Scores de cada marca calculados por fórmulas próprias e plausíveis: Recovery a partir da HRV e da FC face à média de 30 dias e do sono; Strain entre 8 e 16 nos dias de treino; Readiness e Sleep Score da Oura entre 60 e 95. Nunca um score de uma marca derivado do score da outra.
4. Acontecimentos de guião, para a demo ter o que mostrar:
   - Os últimos 3 dias com a HRV a cair (por exemplo 66, 63, 60, 58), a coincidir com a mudança do magnésio para a noite. O dia de hoje bate com o ecrã do documento: Recovery 64 (−8 %), sono 7h12 (+3 %), HRV 58 (−11 %), FC 52 (=).
   - Uma constipação de 4 dias há cerca de 6 semanas: temperatura +0,6 °C, FC +6 bpm, HRV −25 %, Recovery no vermelho.
   - Uma viagem a Londres de 3 dias (liga com o fluxo do cardiologista), com noites mais curtas.
   - Duas ou três noites de jantar tardio com pior sono.
   - 3 dias sem dados de uma das marcas (anel a carregar, pulseira esquecida) e 1 dia sem nenhuma, para mostrar a regra "só um mede".
5. Duas saídas do mesmo gerador: (a) respostas no formato exato das APIs v2 das duas marcas, que entram no servidor pelo mesmo caminho que os dados reais (arquivo, normalização, regra de fonte) e servem de testes de contrato para a integração real; (b) um JSON de métricas diárias já normalizadas, para embutir no artefacto em modo demo (E7, ADR 0007). Como vêm da mesma semente, o servidor e o artefacto mostram os mesmos números.
6. Datas relativas: os dados são guardados como "hoje menos N dias" e convertidos em datas ao abrir, para a demo nunca parecer desatualizada.
7. Tudo marcado como demo (`origem: demo`) e apagado no setup, antes de entrarem dados reais.

Para a demo de 24/12 basta a saída (b). A saída (a) pode ficar para a primeira semana de janeiro. A Oura tem endpoints de sandbox (`/v2/sandbox/...`) com dados falsos que ajudam a desenvolver o cliente sem anel.

### Termos de utilização: o que fazer já

1. Esta semana, escrever à Oura (api-support@ouraring.com) a descrever o caso (uma pessoa, os seus próprios dados, com consentimento, guardados num servidor privado e consultados através de um assistente de AI) e pedir consentimento escrito ou indicação de como aceder ao servidor MCP da Oura. O prazo de resposta é desconhecido; é este o prazo que pode atrasar o setup, não o registo da app.
2. Obter dele uma autorização escrita simples para guardarmos e processarmos os dados Whoop e Oura (cobre a exceção "autorização do titular" dos termos da Whoop e o consentimento exigido pela Oura).
3. Publicar uma política de privacidade de uma página (exigida pelas duas marcas).
4. No registo das apps, descrever o produto como "painel pessoal de dados de bem-estar", sem "médico" nem "diagnóstico".
5. Decidir entre nós, antes do setup, o que fazer se a Oura não responder ou recusar: avançar só com a Whoop (a regra de fonte já trata "só um mede"), usar a exportação manual da Oura, ou aceitar o risco. Esta decisão não bloqueia a demo.

## Consequências

Fica mais fácil:

- A demo não depende de nenhuma conta, aprovação ou API. O risco de prazo para 24/12 é nulo neste tema.
- Custo de operação zero e nenhum intermediário com acesso aos dados de saúde.
- O arquivo em bruto permite recalcular tudo se mudarmos a normalização ou a regra de fonte.
- Se uma marca falhar ou for desligada (token perdido, subscrição Oura expirada, acesso revogado), o produto continua com a outra sem mudanças de código: a configuração de fonte por métrica já o prevê.
- O gerador de dados fictícios deixa testes de contrato prontos para a integração real.

Fica mais difícil:

- A normalização é nossa e tem decisões que só se validam com dados reais (duração do sono na Whoop, FC em repouso da Oura, linha de base de temperatura da Whoop). Reservar meio dia no setup para comparar 30 dias com o que as apps mostram.
- Os refresh tokens rotativos das duas marcas obrigam a cuidado; se um se perder, ele tem de voltar a fazer login.
- O fluxo "A manhã" tem de mudar: a frase do dia às 7h só pode usar dados até à véspera. Para falar da noite que acabou, tem de ser gerada (ou regenerada) quando o sono das duas marcas chegar, dentro da janela da manhã. Isto afeta o D5 e o E1. Decidido na revisão cruzada: a frase do dia deixa de ter hora fixa e é gerada na execução em que a noite fica completa, ou às 11:00 com o que houver; até lá o ecrã Hoje mostra a frase da véspera, identificada como tal (horário no ADR 0003, estado `pending` em `get_daily_insight` no ADR 0002).
- O sono da Oura só chega se ele abrir a app Oura de manhã. Se não abrir, os cartões desse dia mostram só a Whoop até ele o fazer.
- Os termos da Oura são um risco real para a parte de AI do produto e podem mudar de novo sem aviso. Os da Whoop foram revistos em outubro de 2026. Convém voltar a lê-los antes do setup.

Adiamos:

- Webhooks (opção B), até haver evidência de que 15 minutos de atraso de manhã incomodam, ou até haver mais utilizadores.
- Frequência cardíaca ao longo do dia (`heartrate` da Oura), stress e resiliência como métricas com gráfico próprio.
- Pedidos de aumento de limites ou de aprovação para mais de 10 utilizadores, que só interessam se o produto passar a ter vários utilizadores. Nesse cenário os prazos de aprovação da Whoop (semanas a meses, segundo o fórum) passam a ser críticos.

## Perguntas para o Salvador

1. Oura: a subscrição (Oura Membership) está ativa, e até quando? Que anel é (Gen3, Ring 4)? Sem subscrição ativa a API não devolve dados.
2. Whoop: que modelo é (4.0, 5.0, MG) e a subscrição está ativa? O SpO2 e a temperatura só existem do 4.0 em diante.
3. Quem regista as apps de developer e em nome de quem? A consola da Whoop exige login com uma conta WHOOP e a da Oura com uma conta Oura. As opções são: registar com as contas dele (connosco ao lado), ou ele convidar um de nós para a "Team" da Whoop (precisamos de saber que email de conta WHOOP usar). Que nome e email de contacto ficam nas apps e na política de privacidade?
4. Como é que ele entra nas contas Whoop e Oura (email e password, Apple, Google)? Tem verificação em dois passos? No setup o login é feito por ele, no telemóvel dele.
5. Desde quando usa cada dispositivo (mês e ano)? Serve para confirmar que o histórico veio completo.
6. Abre a app Oura todas as manhãs? A que horas costuma acordar, e o fuso de referência é Lisboa? O sono da Oura só chega ao servidor depois de ele abrir a app.
7. Dorme sempre com os dois dispositivos? Costuma tirar algum (sauna, banho gelado, carregamento) e com que frequência viaja para outros fusos?
8. Na temperatura, serve-lhe ver o desvio face ao normal dele (por exemplo +0,3 °C), que é o que a Oura mostra, em vez de uma temperatura absoluta?

## Fontes

Todas consultadas a 2026-12-14.

Whoop:

- [WHOOP Developer: Getting Started](https://developer.whoop.com/docs/developing/getting-started) (registo da app, Team, limite de 5 apps)
- [WHOOP Developer: App Approval](https://developer.whoop.com/docs/developing/app-approval) (Sandbox até 10 membros, níveis seguintes, revisão manual sem prazo)
- [WHOOP Developer: OAuth 2.0](https://developer.whoop.com/docs/developing/oauth) (scope `offline`, rotação do refresh token, `state` de 8 caracteres)
- [WHOOP Developer: Rate Limiting](https://developer.whoop.com/docs/developing/rate-limiting) (100 por minuto, 10 000 por dia)
- [WHOOP Developer: Webhooks](https://developer.whoop.com/docs/developing/webhooks) (eventos, assinatura, tentativas, o que não tem webhook)
- [WHOOP API Reference v2](https://developer.whoop.com/api) (endpoints, scopes, paginação, modelos)
- [WHOOP Developer: Cycle](https://developer.whoop.com/docs/developing/user-data/cycle), [Recovery](https://developer.whoop.com/docs/developing/user-data/recovery), [Sleep](https://developer.whoop.com/docs/developing/user-data/sleep) (ciclo fisiológico, `score_state`, campos e unidades)
- [WHOOP API Terms of Use, em vigor desde 2026-10-06](https://developer.whoop.com/api-terms-of-use/)
- [Fórum WHOOP: "No response on API app approval to raise the 10-user limit"](https://www.community.whoop.com/t/no-response-on-api-app-approval-to-raise-the-10-user-limit/15246) (esperas de 3 semanas a 5 meses para passar dos 10 utilizadores)

Oura:

- [Oura API v2: documentação](https://cloud.ouraring.com/v2/docs) e [especificação OpenAPI 1.43](https://cloud.ouraring.com/v2/static/json/openapi-1.43.json) (endpoints, limite de 10 utilizadores, fim dos personal access tokens, limites de taxa, webhooks, comportamento de sincronização, sandbox, modelos de dados)
- [Oura API: Authentication](https://cloud.ouraring.com/docs/authentication) (fluxo OAuth, scopes, refresh token de uso único, `User-Agent`)
- [Oura API and MCP Agreement, em vigor desde 2026-06-08](https://cloud.ouraring.com/legal/api-agreement) (secções 2(a), 2(c), 3(e), 3(m), 4(a), 4(c), 4(d), 5(f) e definições; relido na fonte na revisão cruzada de 2026-12-14)
- [Oura Help: The Oura API](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API) (portal novo, exigência de subscrição para Gen3 e posteriores)
- [Oura Help: Export & Share Your Oura Data](https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data) (exportação pelo Membership Hub, até 10 dias)
- [Oura Help: Apple Health](https://support.ouraring.com/hc/en-us/articles/360025438734) (a Oura não escreve HRV nem temperatura no Apple Health)

Agregadores e comparações:

- [Terra: preços](https://tryterra.co/pricing) (Quick Start desde 399 a 499 USD por mês)
- [Terra: Oura API, AI apps e restrições comerciais](https://tryterra.co/blog/oura-api-ai-apps-access-permissions-commercial-restrictions) (resumo do acordo da Oura; confirmado por nós no texto original)
- [Terra: WHOOP API em 2026](https://tryterra.co/blog/whoop-api-data-access-permissions-limitations-2026) (a Terra exige credenciais WHOOP próprias; o que a API não dá)
- [Terra: comparação de HRV entre Oura e Whoop](https://tryterra.co/blog/hrv-comparison-oura-vs-whoop-cc7d9a2540dd) (Whoop 5 a 10 ms acima numa amostra de uma semana)
- [Junction (antiga Vital): preços](https://www.junction.com/pricing) (Launch a 300 USD por mês)
- [Spike: preços](https://www.spikeapi.com/pricing) (desde 450 USD por mês)
- [ROOK: preços](https://www.tryrook.io/pricing) (Core a 399 USD por mês, contrato de 12 meses)
- [Open Wearables: disponibilidade de histórico por marca](https://openwearables.io/docs/providers/historical-data.md) (sem limite conhecido para Whoop e Oura)

Post do Reddit e serviço Freddy (consultadas a 2026-12-15):

- [Reddit, r/ouraring: "I built a personal wearable MCP that connects your Oura ring (and many others) to Claude"](https://www.reddit.com/r/ouraring/comments/1shxwkf/i_built_a_personal_wearable_mcp_that_connects/) (post e comentários lidos a partir do texto colado pelo João; o Reddit bloqueia a leitura automática)
- [freddy.coach](https://freddy.coach/) (fontes suportadas, Whoop em "Waitlist", preços, servidores nos EUA)
- [Freddy: Terms](https://freddy.coach/terms) e [Privacy Policy](https://freddy.coach/privacy), em vigor desde 2026-12-10 (sem afiliação com as marcas, acesso do cliente de AI "at your direction", sem processamento de AI do lado deles, retenção, transferências para os EUA)
- [Freddy: "Oura MCP servers: 8 options compared"](https://freddy.coach/articles/oura-mcp-servers), atualizado a 2026-10-27 ("Official OAuth"; "Oura also operates its own MCP server")
- [Freddy, ajuda: Oura](https://freddy.coach/help/oura), [Whoop](https://freddy.coach/help/whoop) e [Connect freddy to Claude](https://freddy.coach/help/connect-claude) (dados lidos, sincronização, diretório de conectores do Claude)
- [Product Hunt: freddy](https://www.producthunt.com/p/freddy/freddy) (comentários do autor: guarda todos os dados; sem pré-agregação)
- [Oura: integrações](https://ouraring.com/integrations) (parceiros listados; nem o Freddy nem assistentes de AI)
- [Fitcoin: "Oura MCP: How to Connect Your Oura Ring to Claude and ChatGPT"](https://www.fitcoin.co/articles/connect-oura-to-claude), atualizado a 2026-11-25 (guia de terceiros: não encontrou endpoint público do servidor MCP da Oura)
- Especificação OpenAPI 1.43 da Oura, já listada acima, relida a 2026-12-15 (limite de 10 utilizadores e aprovação; parâmetros de data por endpoint; nenhuma menção a MCP)

Não verificado nesta research: a data exata do post; a base contratual com que o Freddy usa a API da Oura; a afirmação de que o "Health Connect" nas definições do Claude só existe nos EUA; a página de integrações da Oura foi lida truncada.

Não verificado nesta pesquisa: o limite real de histórico de cada API (nenhuma o documenta; só se confirma com a conta dele), a duração do access token da Oura, se é possível criar conta WHOOP ou Oura de developer sem dispositivo, que scope da Oura cobre exatamente cada endpoint, e o suporte de Whoop e Oura no Spike e no ROOK (as páginas de preços não o dizem). A escala 0 a 21 do Strain, a unidade da HRV da Oura (ms) e o intervalo típico da temperatura da pele da Whoop não vêm na documentação das APIs; são o que as apps mostram.

## Atualização 2026-12-16: parâmetros de data da Oura (a confirmar no primeiro uso real)

A sincronização da Oura (iteração 4, D1) foi escrita contra um servidor falso com o formato v2 e **não foi verificada contra a API real** (regra 28). O que se assume, e que tem de ser confirmado no primeiro uso real (o setup, com a conta dele):

- **Parâmetros de data por endpoint.** `sleep`, `daily_sleep`, `daily_readiness`, `daily_spo2`, `daily_activity`, `daily_stress` e `workout` usam `start_date` e `end_date` (AAAA-MM-DD). O `heartrate` (adiado) usa `start_datetime` e `end_datetime` (ISO 8601). Os testes de contrato (`server/test/sync/oura-client.test.ts`) fixam isto: nenhum endpoint de coleção leva `*_datetime` e o `heartrate` nunca leva `start_date`.
- **Limite de `end_date`.** Não sabemos se é inclusivo ou exclusivo. O servidor falso assume inclusivo e os testes cobrem as duas hipóteses. O código não depende da resposta: pede sempre `end_date` igual ao dia seguinte ao último que interessa (hoje + 1), por isso o dia de hoje entra nos dois casos. Se a API real for exclusiva, não há nada a mudar; se aceitar mesmo o dia seguinte, também não.
- **O que confirmar:** (1) pedir um intervalo de um só dia com `start_date` igual a `end_date` e ver se devolve esse dia; (2) pedir `end_date` do dia seguinte e ver se a API aceita (sem 400); (3) se o `sleep` filtra pelo campo `day`; (4) o cabeçalho `User-Agent` obrigatório (vai `health-hub`); (5) o formato dos treinos (`start_datetime`, `end_datetime`, `label`, `calories`) e do `daily_stress`, que o gerador não produz.
- **Interruptor.** `OURA_ENABLED=false` desliga a Oura sem deploy: o job `sync_wearables` não a chama, `oauth:connect oura` e `sync:backfill --brand oura` recusam ("A Oura está desligada (OURA_ENABLED=false).") e o `get_status` diz "Oura desligada". Os dados já gravados ficam.

## Limitação conhecida (19/12/2026): o mesmo treino entra uma vez por marca

Os treinos ficam em `factos.workout` com o identificador da marca (`external_id`) e a coluna `source` (`whoop` ou `oura`). Quando ele treina com o anel e com a pulseira, a Whoop e a Oura registam cada uma o seu treino e entram **duas linhas** para o mesmo treino real: não há deduplicação entre marcas.

**Não se corrige agora**, porque hoje nenhuma ferramenta, nenhum ecrã nem o dossiê lê `factos.workout`: o dado é só arquivado, por isso a duplicação não tem efeito visível. Fundir os treinos exigiria uma regra de equivalência entre marcas (sobreposição de horário, desporto, duração) que só vale a pena desenhar quando houver um leitor e se saiba que dados ele precisa; escolher agora uma regra seria adivinhar. **Quando se criar o primeiro leitor de treinos, esta decisão tem de ser reaberta** (agrupar por sobreposição de horário e mostrar a origem de cada marca, sem apagar nenhuma linha: Brain em duas camadas e "scores de marca não se misturam").

## Verificação de fornecedores (17/12/2026): onde a Whoop e a Oura guardam os dados

Nota curta para o consentimento e a política de privacidade (`docs/legal/`). Fontes das próprias marcas, lidas a 17/12/2026. Não é parecer jurídico.

- **Oura, região: sem país fixo (confirmado).** A política de privacidade de 15/6/2026 diz que a Oura é "a global company with servers around the world" e não indica países nem fornecedor de cloud. O responsável pelo tratamento é a Oura Health Oy (Oulu, Finlândia); a Ouraring Inc. (EUA) só responde pelo marketing. O artigo de ajuda antigo que dizia "servers located in Europe" já não está acessível e não deve ser citado.
- **Oura, transferências: Data Privacy Framework (confirmado).** A política diz que a Oura participa no quadro UE-EUA, na extensão do Reino Unido e no quadro Suíça-EUA. Não fala de cláusulas contratuais-tipo.
- **Whoop, região e transferências: inconclusivo.** As páginas de privacidade em `whoop.com` recusaram a leitura automática (erro 403). Os excertos que o motor de pesquisa mostra da política oficial dizem que a Whoop trata os dados nos EUA, "where WHOOP is based", e que usa cláusulas contratuais-tipo com fornecedores e, a pedido, com clientes. Falta abrir a página num browser e confirmar o texto e a data. Na política de privacidade do Health Hub ficou `[A CONFIRMAR]`.
- **Whoop, termos da API: confirmado, com uma correção de palavras.** Os termos em vigor desde 6/10/2026 mantêm as proibições 4.2.2 (bases de dados e cópias permanentes) e 4.2.3 (criar, treinar ou melhorar modelos e aplicações de AI), precedidas de "Unless expressly authorized by the WHOOP Data owner or by applicable law". O texto diz "WHOOP Data owner", que os termos não definem, e não "titular dos dados". Ler "owner" como o próprio utilizador continua a ser a nossa interpretação (a secção 4.1 fala do "owner of that WHOOP Data" e de quem o disponibiliza). Mantêm-se a encriptação em trânsito e em repouso, a política de privacidade e o aviso de incidentes em 48 horas.
- **Impacto:** nenhum na decisão. O ponto B do consentimento já pede ao utilizador a autorização expressa para a cópia e para o uso com AI; convém que o jurista confirme a leitura de "WHOOP Data owner". Nenhuma das duas marcas dá garantia de região UE: os dados que o servidor vai buscar saem de sistemas que podem estar nos EUA.

Fontes: [política de privacidade da Oura](https://ouraring.com/privacy-policy) (15/6/2026); [How Oura Protects Your Data](https://support.ouraring.com/hc/en-us/articles/360025586673) (atualizado a 5/10/2026; não fala de localização); [WHOOP API Terms of Use](https://developer.whoop.com/api-terms-of-use/) (em vigor desde 6/10/2026); [política de privacidade da Whoop](https://www.whoop.com/us/en/full-privacy-policy/) (não lida na fonte: 403; só excertos de pesquisa).
