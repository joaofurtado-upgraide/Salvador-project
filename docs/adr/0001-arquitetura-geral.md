# 0001. Arquitetura geral

- Estado: Aceite
- Data: 2026-12-14
- Requisitos relacionados: todos, em especial C1 a C6, D2, D3, D5, S3, S4, E1 a E7 e as secções 6, 7, 10 e 11 do documento

## Contexto

O Health Hub é um "médico pessoal de bolso" para uma única pessoa, que só usa iPhone e iPad e fala sempre por voz. Tem de conhecer os dados do Whoop, do Oura, das análises (PDF ou papel), de cerca de 8 suplementos e das medições manuais.

Restrições que pesam nesta decisão:

- **Prazo:** demo com dados fictícios antes de 24/12/2026, ou seja, 10 dias a contar de hoje.
- **Voz primeiro:** tudo o que ele faz tem de poder ser feito a falar, em português de Portugal.
- **O brain é sagrado:** arquivo e factos confirmados, em duas camadas, e nenhuma escrita sem confirmação dele.
- **Privacidade:** são dados de saúde de uma pessoa identificável.
- **Futuro:** o documento pede um desenho "como se fosse uma app", para passar a app própria sem deitar o servidor fora.

O documento de requisitos já propõe Claude (conversa, voz, artefacto) + conector MCP + servidor nosso no Railway + Atalhos do iPhone por REST. O Félix validou a 04/12/2026, numa conta pessoal e na app Android, que a voz lê e escreve pelo conector e que a autorização por ferramenta é nativa. Este ADR verifica essa proposta contra as alternativas e contra o estado atual do produto Claude.

Os temas de detalhe ficam nos ADRs 0002 (servidor MCP e autenticação), 0003 (alojamento e dados), 0004 (Whoop e Oura), 0005 (leitura de documentos), 0006 (Atalhos) e 0007 (artefacto). Aqui só são referidos.

### O que a pesquisa confirmou sobre o Claude (14/12/2026)

| Ponto | Estado | Fonte |
|---|---|---|
| Conectores personalizados (MCP remoto) | Disponíveis nos planos Free, Pro, Max, Ultra, Team e Enterprise. No Free, só um. | [1] [2] |
| App móvel | A app móvel usa conectores remotos. O conector personalizado adiciona-se na web ou no desktop e aparece no telemóvel no login seguinte. Instalar conectores no telemóvel está em beta. | [3] [4] |
| Voz com conectores | Desde 23/07/2026 o modo de voz usa as ferramentas ligadas e corre em Opus, Sonnet e Haiku. No plano Free fica limitado a Haiku e a uma ferramenta ligada. | [5] [6] |
| Português na voz | Suportado. As línguas além do inglês estão em beta. A Engadget lista "Portuguese (Portugal)" como variante; a TechCrunch e o 9to5Mac só referem a variante brasileira. | [5] [6] [7] |
| Permissões por ferramenta | "Always allow", "Always ask" (antes chamado "Needs approval") ou "Blocked", por ferramenta ou grupo. | [3] [4] |
| Autenticação | OAuth ou chave fixa em cabeçalho (por exemplo `Authorization: Bearer`), em todos os planos. Não se pode mudar depois de adicionar o conector: é preciso remover e voltar a adicionar. | [2] |
| Rede | O Claude liga-se a partir da infraestrutura da Anthropic. O servidor tem de estar na internet pública, na porta 443. | [1] [2] |
| Limites | Cerca de 150 000 caracteres por resultado de ferramenta e 240 segundos por chamada, em claude.ai e no desktop. | [8] |
| Ficheiros | Os conectores personalizados não suportam transferência de ficheiros. Confirma o que o Félix encontrou. | [1] |
| Artefactos com conector | Um artefacto pode chamar conectores, incluindo personalizados, nos planos Pro ou superiores. As chamadas passam pelo claude.ai; um `fetch` direto do artefacto para a nossa API é bloqueado. | [9] [10] |

## Opções consideradas

### Opção A — Claude + conector MCP remoto + servidor próprio (proposta atual)

O Claude é a interface (conversa, voz, artefacto). O servidor no Railway guarda os dados, sincroniza Whoop e Oura, expõe as ferramentas MCP e os endpoints REST dos Atalhos.

**Prós**

- A voz, a conversa, a pesquisa na web com fontes e a confirmação de escrita com um toque já existem. Não construímos nenhuma delas.
- iPhone, iPad e web ficam cobertos sem publicar nada na App Store.
- Os dados ficam no nosso servidor. O MCP é um protocolo aberto: o mesmo servidor serve outro cliente mais tarde (ver Opção B).
- Foi validada na prática pelo Félix, e a documentação oficial confirma os pontos principais.

**Contras**

- A autorização de escrita é um toque no ecrã, não é por voz. Com as mãos ocupadas, ele não consegue gravar nada.
- Dependemos de um produto de consumo que muda sem aviso. A voz em português e a instalação de conectores no telemóvel estão em beta.
- Não controlamos o comportamento do modelo na conversa. "Primeiro o número, depois o porquê" e "factos, não diagnósticos" ficam em instruções, não em código.
- Os dados dele passam pela Anthropic sempre que ele pergunta, nas condições de uma conta de consumidor.
- Sem ícone próprio e notificações de suplementos com dois toques (já aceite no documento).

**Custo mensal:** Claude Pro a 20 USD (17 USD com pagamento anual) ou Max a 100 USD [11]; Railway Hobby a 5 USD com 5 USD de uso incluído [12], previsivelmente 5 a 10 USD para uma app pequena com Postgres; API do LLM para a frase do dia e a leitura de documentos, alguns dólares (estimativa nossa, a fechar no ADR 0005). Total: cerca de 30 a 40 USD com Pro durante a demo. Com dados reais o Railway passa ao plano Pro, a 20 USD (ADR 0003), e o total fica em cerca de 45 a 50 USD.

**Esforço:** 8 a 10 dias de trabalho até à demo (servidor MCP, dados fictícios, artefacto). Estimativa nossa.

**Risco para a demo de 24/12:** baixo a médio. O modo demo do artefacto não depende do servidor (E7), por isso a demo sobrevive a uma falha do conector.

### Opção B — App própria ou PWA + API de LLM com voz

Uma app nossa (PWA ou nativa) que fala com uma API de voz em tempo real e com o mesmo servidor. Exemplos: OpenAI Realtime API, que aceita um servidor MCP remoto por URL na configuração da sessão [13], ou ElevenLabs Agents, que suporta MCP e modelos Claude [14].

**Prós**

- Ícone e nome próprios. Numa app nativa, notificações com um só toque.
- Controlo total: prompt de sistema, confirmação por voz, ecrãs, regras "factos, não diagnósticos" aplicadas em código.
- Voz em tempo real com interrupção. A voz do Claude funciona por turnos [7].
- Privacidade mais simples de explicar: as APIs seguem termos comerciais, fora das definições de treino das contas de consumidor [15].

**Contras**

- Temos de construir o que o Claude dá feito: interface de voz, conversa, pesquisa na web com fontes, confirmações, autenticação, bloqueio por Face ID, gráficos.
- PWA no iOS: há relatos recentes de falhas do microfone em apps web instaladas no ecrã principal no iOS 26, e as notificações push só funcionam em apps web instaladas [16]. É um risco direto para um produto de voz.
- App nativa: exige conta de programador da Apple e distribuição por TestFlight (não verificado nesta pesquisa).
- Custo variável com o uso da voz.

**Custo mensal:** servidor igual ao da Opção A, mais a voz. No `gpt-realtime-2.1`, o áudio custa 32 USD por milhão de tokens à entrada e 64 USD à saída [17]; um minuto de fala dele são cerca de 600 tokens e um minuto de resposta cerca de 1 200 [18]. Estimativas de terceiros apontam para 0,07 a 0,43 USD por minuto, consoante a cache [19]. Com 10 minutos por dia: 20 a 130 USD por mês. Na ElevenLabs, cerca de 0,08 USD por minuto mais o custo do LLM [14].

**Esforço:** 4 a 8 semanas para chegar ao mesmo nível da Opção A. Estimativa nossa.

**Risco para a demo de 24/12:** alto. Em 10 dias não se entrega uma app de voz com qualidade para mostrar.

### Opção C — Sem servidor: Claude Projects + ficheiros e conectores existentes

Um Project com instruções e os PDFs das análises, mais conectores já existentes. O diretório do Claude tem o conector "athletedata" (HealthspanOS AG, verificado pela Anthropic, adicionado em setembro de 2026), que lê Whoop e Oura [20]. As integrações de saúde da própria Anthropic (Apple Health, HealthEx, Function) são só para subscritores Pro e Max nos EUA [21].

**Prós**

- Sem infraestrutura. Monta-se num ou dois dias e custa só o plano do Claude.
- Cobre bem as perguntas (C1), a pesquisa cruzada (C2), as interações (C5) e os emails (C6).

**Contras**

- Não há brain em duas camadas (D2). Não há distinção entre arquivo e factos confirmados, nem histórico de mudanças fiável.
- Não há endpoints REST. Sem eles não existem as notificações Tomei / Não tomei (S3, S4) nem o atalho "Guardar no Health Hub" (D3).
- Não há tarefa das 7h no servidor. A frase do dia (D5) passaria a depender de tarefas agendadas na conta pessoal dele, o que o documento quer evitar.
- Os dados do Whoop e do Oura passariam por mais uma empresa, com política de privacidade e preço próprios (o preço não está na página do conector).
- Não deixa nada reutilizável para uma app própria. É o lock-in máximo.

**Custo mensal:** 20 USD (Pro), mais uma eventual subscrição do conector.

**Esforço:** 1 a 2 dias.

**Risco para a demo de 24/12:** baixo para mostrar a conversa, mas não demonstra o produto descrito no documento.

### Opção D — Outras alternativas avaliadas e excluídas

- **Servidor MCP local** (extensão de desktop): só corre na app de desktop do Claude. A app móvel só usa conectores remotos [3]. Os túneis MCP para redes privadas são do plano Enterprise [2]. Excluída: ele só usa iPhone e iPad.
- **ChatGPT como cliente do mesmo servidor MCP:** os conectores MCP personalizados com escrita estão disponíveis para Business, Enterprise e Edu, e só na web [22]. Excluída: não serve uma conta pessoal no iPhone.
- **Plataforma low-code** (por exemplo n8n ou Make com uma base de dados gerida, exposta como servidor MCP): acelera os primeiros endpoints, mas a regra de fonte, a conversão de unidades, a deteção de duplicados e a sincronização por OAuth pedem código de qualquer forma, e os dados de saúde passam por mais um fornecedor. Não foi pesquisada em profundidade. Excluída: não poupa tempo no que é difícil.

### Comparação

| Critério | A — Claude + MCP + servidor | B — App própria + API de voz | C — Só Claude Projects |
|---|---|---|---|
| Demo antes de 24/12 | Viável | Inviável com qualidade | Viável, mas incompleta |
| Custo mensal | 30 a 40 USD na demo, 45 a 50 USD com dados reais (Claude Pro) | 25 a 140 USD, variável | 20 USD ou mais |
| Esforço até à demo | 8 a 10 dias | 4 a 8 semanas | 1 a 2 dias |
| Onde ficam os dados | No nosso servidor; passam pela Anthropic nas perguntas | No nosso servidor; passam pela API de voz | Na conta Claude e num terceiro |
| Voz | Boa, por turnos, escrita com um toque | À medida, mas construída por nós | Igual à A, sem escrita estruturada |
| Lock-in | Médio na interface, baixo nos dados | Baixo | Alto |
| Caminho para app própria | Direto: o servidor mantém-se | É o destino | Recomeçar do zero |

## Decisão

> **Atualização 2026-12-14 (decisão do João):** aceite. Não há demo de Natal com dados fictícios: em vez disso, um MVP que valida as funcionalidades principais num ambiente de staging (Railway, conta Claude e iPhone do João). O setup com o utilizador final vem depois do MVP validado.

**Opção A: Claude como interface, servidor próprio no Railway ligado por conector MCP remoto, e Atalhos do iPhone por REST.** A proposta do documento mantém-se.

Porquê:

1. É a única opção que entrega o produto descrito dentro do prazo. A B não cabe em 10 dias e a C não cumpre D2, D3, D5, S3 nem S4.
2. A documentação oficial confirma o que o Félix testou: conectores personalizados em todos os planos, uso na app móvel, voz com ferramentas e permissões por ferramenta.
3. O investimento fica no servidor, que é nosso. A OpenAI Realtime API e a ElevenLabs aceitam servidores MCP remotos, por isso o mesmo servidor serve uma app própria mais tarde sem ser reescrito.

A decisão vem com cinco condições:

1. **Plano pago na conta dele, Pro no mínimo.** No Free a voz fica em Haiku com uma só ferramenta ligada, e os artefactos com conector exigem Pro.
2. **A lógica vive no servidor.** Regra de fonte, conversão de unidades, confirmação por documento e frase do dia ficam em código nosso, não em prompts nem no artefacto. As regras de resposta seguem com o conector (instruções do servidor MCP e descrições das ferramentas, ver ADR 0002).
3. **Teste num iPhone nos primeiros dois dias**, porque o Félix testou em Android. Verificar: o conector aparece na app iOS; a voz em português de Portugal lê e escreve; a autorização de escrita aparece durante a voz; o artefacto abre na app e consegue chamar o conector.
4. **Plano B para a demo:** o artefacto em modo demo, sem servidor (E7). Se o conector falhar a 24/12, a demo mostra os ecrãs e a conversa com dados fictícios.
5. **Privacidade configurada no setup:** opção de treino de modelos desligada, bloqueio por Face ID, leitura em "Always allow" e escrita em "Always ask" (exceto o `build_dossier`, ADR 0009), escolhido de forma explícita em cada ferramenta de escrita. Deixar a escrita no nível por omissão não chega quando a conversa está em modo Auto (ADR 0002).

## Consequências

**Fica mais fácil**

- Não construímos voz, conversa, pesquisa na web nem confirmações.
- A demo não precisa de App Store nem de TestFlight.
- A autenticação do conector pode começar por uma chave fixa em cabeçalho, que a documentação suporta em todos os planos (decisão no ADR 0002).
- A passagem a app própria reaproveita o servidor, a base de dados e as ferramentas MCP.

**Fica mais difícil, ou é risco assumido**

- **Dependência da plataforma.** A Anthropic pode mudar a voz, os conectores ou os artefactos sem aviso. Mitigação: lógica no servidor e ferramentas MCP estáveis.
- **iOS por validar.** A validação de 04/12 foi em Android. A documentação lista o uso de conectores na app móvel e de "ferramentas ligadas" na voz, mas não refere explicitamente conectores personalizados na voz nem descreve a autorização durante a voz no iOS.
- **Artefacto no iPhone.** O artigo de ajuda diz que no iOS e Android os artefactos se veem no separador Artifacts, e apresenta a ligação a apps e o armazenamento de dados no contexto da web e do desktop [9]. Não ficou confirmado que um artefacto consiga chamar o conector dentro da app iOS. Além disso, o artefacto não pode fazer `fetch` para a nossa API [10], o que condiciona o botão "+" de upload. É o maior risco técnico em aberto; fica no ADR 0007.
- **Privacidade.** Numa conta de consumidor, as conversas podem ser usadas para treino se a opção estiver ligada. Desligada, a retenção é de 30 dias; ligada, 5 anos [23]. Mesmo desligada, conversas assinaladas pelos classificadores de segurança podem ser usadas para fins de segurança [15]. A transcrição das conversas de voz fica no histórico; o áudio não é guardado por omissão [6]. O compromisso de não treinar com dados de saúde foi anunciado para as integrações de saúde dos EUA [21], não para conectores personalizados.
- **Voz em português de Portugal.** Está em beta e as fontes divergem sobre a variante europeia. Só o teste no dispositivo decide.
- **Um toque em cada escrita.** "Voz primeiro" tem esta exceção, já aceite no documento. Em modo de voz, nem todos os resultados aparecem no ecrã [6].
- **Limites de utilização.** A voz conta para os limites do plano [6]. Se ele usar muito, com Opus, o Pro pode não chegar e o custo sobe para 100 USD (Max).
- **Autenticação imutável.** Mudar a chave ou o URL do conector obriga a removê-lo e a adicioná-lo de novo, com ele presente. Por isso o servidor usa um domínio próprio e definitivo desde o primeiro registo (ADR 0003).
- **Termos da API da Oura.** O acordo em vigor desde 8/6/2026 proíbe usar a API da Oura para dar dados a um modelo de AI, que é o que esta arquitetura faz com os dados Oura (conversa pelo conector e frase do dia). Não bloqueia a demo, que usa dados fictícios, mas tem de estar resolvido antes de ligar o Oura real (ADR 0004).

**Adiamos**

- App própria com ícone e notificações de um toque (Opção B). Reavaliar depois de dois a três meses de uso real, ou antes se algum dos riscos acima se confirmar.
- Confirmação de escritas por voz.

## Perguntas para o Salvador

1. Que plano tem, ou vai ter, a conta Claude dele: Free, Pro ou Max? É uma conta individual ou está dentro de uma organização Team?
2. A demo de 24/12 corre na conta Claude dele ou numa conta nossa de demonstração? Se for na dele, quem faz o login na web para adicionar o conector, e quando?
3. Que versões de iOS e iPadOS têm o iPhone e o iPad dele? O bloqueio de apps por Face ID exige iOS 18.
4. Na conta dele, em Definições > Privacidade, a opção "Help improve our AI models" está desligada? Se não, podemos desligá-la no setup?
5. Ele aceita que os dados de saúde passem pela Anthropic quando faz perguntas, numa conta de consumidor com retenção de 30 dias? Se não aceitar, a Opção B passa a ser prioritária depois da demo.

## Fontes

Todas consultadas a 2026-12-14.

1. [Get started with custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) — Centro de ajuda do Claude
2. [Add a connector that isn't in the directory](https://claude.com/docs/connectors/custom/remote-mcp) — Documentação do Claude
3. [Get started with connectors](https://claude.com/docs/connectors/overview) — Documentação do Claude
4. [Use connectors to extend Claude's capabilities](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) — Centro de ajuda do Claude
5. [Voice mode: models, tools, languages](https://claude.com/changelog/voice-mode-models-tools-languages) — Changelog do Claude, 23/07/2026
6. [Usar o modo de voz](https://support.claude.com/pt/articles/11101966-use-voice-mode) — Centro de ajuda do Claude
7. [How to use Claude's voice mode](https://www.engadget.com/2231293/how-to-use-claude-voice-mode/) — Engadget, 09/08/2026; e [Anthropic updates Claude voice mode with more capable models](https://techcrunch.com/2026/07/23/anthropic-updates-claude-voice-mode-with-more-capable-models/) — TechCrunch, 23/07/2026 (lida só no resumo da pesquisa)
8. [Build an MCP server for Claude: design within the size and timeout limits](https://claude.com/docs/connectors/building/index#design-within-the-size-and-timeout-limits) — Documentação do Claude
9. [What are artifacts and how do I use them](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) — Centro de ajuda do Claude
10. [Share session output as artifacts](https://code.claude.com/docs/en/artifacts) — Documentação do Claude Code (chamadas a conectores e restrições da página)
11. [Preços do Claude](https://claude.com/pricing)
12. [Railway: pricing plans](https://docs.railway.com/pricing/plans)
13. [Realtime with tools (MCP)](https://developers.openai.com/api/docs/guides/realtime-mcp) — OpenAI (lida só no resumo da pesquisa)
14. [ElevenLabs Agents: preços](https://elevenlabs.io/pricing/agents) e [guia de preços de agentes de voz](https://elevenlabs.io/blog/ai-voice-agent-pricing-guide) (lidas só no resumo da pesquisa)
15. [What are the model improvement privacy settings](https://privacy.claude.com/en/articles/12109829-what-are-the-model-improvement-privacy-settings) — Centro de privacidade da Anthropic
16. [PWA iOS limitations and Safari support](https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide) — MagicBell; [WebKit bug 319706](https://bugs.webkit.org/show_bug.cgi?id=319706); [iOS 26.1 beta Safari audio input is broken](https://developer.apple.com/forums/thread/802555) — Apple Developer Forums (lidas só no resumo da pesquisa)
17. [Modelo gpt-realtime-2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1) — OpenAI
18. [Realtime costs](https://developers.openai.com/api/docs/guides/realtime-costs) — OpenAI
19. [OpenAI Realtime API pricing](https://www.cekura.ai/blogs/openai-realtime-api-pricing) — Cekura (estimativa de terceiros, lida só no resumo da pesquisa)
20. [Conector athletedata](https://claude.com/connectors/athletedata) — Diretório de conectores do Claude
21. [Claude AI iPhone app can now connect to Apple Health in the US](https://www.macrumors.com/2026/01/22/claude-ai-adds-apple-health-connectivity/) — MacRumors, 22/01/2026
22. [Developer mode and MCP connectors in ChatGPT](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors) — Centro de ajuda da OpenAI
23. [Updates to our consumer terms](https://www.anthropic.com/news/updates-to-our-consumer-terms) — Anthropic (lida só no resumo da pesquisa)

## Verificação de fornecedores (17/12/2026)

Verificação das afirmações sobre a Anthropic que estavam `[A CONFIRMAR]` em `docs/legal/consentimento.md` e `docs/legal/politica-privacidade.md`. Só fontes da própria Anthropic, lidas a 17/12/2026. Não é parecer jurídico.

### Factos

| Afirmação | Veredicto | O que a fonte diz | Fonte |
|---|---|---|---|
| Conta de consumidor: "retenção de 30 dias" com o treino desligado | Confirmado, com correção | Os 30 dias contam **depois de a conversa ser apagada**: sai do histórico na hora e dos sistemas da Anthropic "within 30 days". Enquanto não for apagada, fica no histórico. | [V1] [V2] [V3] |
| Com o treino ligado, 5 anos | Confirmado | "up to 5 years", em formato desidentificado, nos circuitos de treino. | [V1] [V3] |
| Conversas assinaladas por segurança usadas mesmo com o treino desligado | Confirmado, com números | Entradas e saídas guardadas até 2 anos e pontuações de classificação até 7 anos. | [V1] [V2] [V4] |
| Voz: transcrição no histórico, áudio não guardado por omissão | Confirmado | "the recording is deleted, and the transcript is saved in your chat history". | [V5] |
| O compromisso de não treinar com dados de saúde cobre conectores personalizados | Refutado | O anúncio de 11/1/2026 cobre só as integrações de saúde dos EUA (HealthEx, Function, Apple Health, Health Connect). Não fala de conectores personalizados. | [V6] |
| O conteúdo que chega por conectores personalizados entra no treino | Refutado em parte | Regra geral das contas de consumidor: os dados de treino não incluem "raw content from connectors (e.g. Google Drive), including remote and local MCP servers", salvo se forem copiados para a conversa. A conversa em si (o que ele diz e as respostas do Claude, que repetem os números) segue a opção de treino. O artigo dos conectores Google diz isso mesmo para as respostas do Claude. | [V7] [V8] |
| Região da conta Claude | Confirmado: EUA | "data is stored in the US". O tráfego pode ser encaminhado para "select countries in the US, Europe, Asia and Australia". Não há opção UE para contas de consumidor. | [V9] |
| Entidade responsável na UE (conta Claude) | Confirmado | "Anthropic Ireland, Limited", como responsável pelo tratamento. Transferências: decisões de adequação e cláusulas contratuais-tipo. A política não fala do Data Privacy Framework. | [V2] |
| API: não há treino com os dados | Confirmado | "Anthropic may not train models on Customer Content from Services." | [V10] [V11] |
| API: retenção | Confirmado: 30 dias | Entradas e saídas apagadas "within 30 days". Os modelos Fable e Mythos ("Covered Models") guardam pedidos e respostas "at least 30 days" e depois apagam; não aceitam retenção zero. Conteúdo assinalado: até 2 anos. | [V12] [V13] [V14] |
| API: região | Confirmado: EUA, sem opção UE | `inference_geo` só aceita `global` (por omissão) e `us`. O armazenamento (`workspace geo`) só existe em `us`. | [V15] |
| API: mecanismo de transferência | Confirmado: cláusulas contratuais-tipo | DPA incorporado nos termos comerciais; módulos 2 e 3 das cláusulas e adenda do Reino Unido. Para clientes na UE, a parte contratante é a Anthropic Ireland, Limited. | [V10] [V16] |
| API: o DPA cobre dados de saúde | **Refutado** | Anexo 1, B.3: "Special categories of personal data (if applicable): None." O DPA não proíbe enviar dados sensíveis, mas descreve o tratamento como não os incluindo. É a mesma situação do DPA do Railway (ADR 0003). | [V16] |

### Impacto

- **Consentimento e política de privacidade:** os dois textos foram atualizados com a região (EUA), a regra dos 30 dias corrigida, a regra dos conectores e o aviso sobre o DPA da API.
- **Condição 5 da decisão (treino desligado no setup):** mantém-se e fica mais importante. A regra dos conectores só protege o conteúdo em bruto das ferramentas; as respostas do Claude levam os mesmos números.
- **Risco 5 do resumo (0000):** a frase "retenção de 30 dias" está imprecisa (são 30 dias depois de apagar), e falta-lhe o ponto do DPA da API.
- **Modelo da frase do dia e da leitura de documentos:** com um modelo Fable, a Anthropic guarda os pedidos pelo menos 30 dias. Com os outros modelos, até 30 dias. A diferença é pequena, mas deve estar escrita.

### Propostas para o João

Nenhuma muda a arquitetura aceite. São para decidir.

1. **Proposta: aceitar o risco do DPA da API com consentimento expresso (ponto D), como já se faz com o Railway.** Alternativas avaliadas: (a) chamar o Claude por um fornecedor de cloud com região UE e DPA que cobre categorias especiais (Amazon Bedrock ou Google Cloud); a documentação da Anthropic diz que nesses casos o processador é o fornecedor de cloud [V13] e a região é a do endpoint [V15], mas os detalhes não foram verificados nesta pesquisa e implica conta e driver novos (ADR 0005); (b) retenção zero ou acordo à medida com a Anthropic, que não é self-service e não existe para os modelos Fable [V14]. Recomendação: aceitar agora, porque a conversa na conta Claude já leva os mesmos dados para os EUA; reavaliar (a) antes dos dados reais se o João quiser reduzir a exposição.
2. **Proposta: corrigir a frase "retenção de 30 dias"** no risco 5 do `0000-resumo.md` e na pergunta 5 deste ADR para "apagadas dos sistemas da Anthropic até 30 dias depois de ele as apagar", e acrescentar o DPA da API ao risco 5.
3. **Proposta: no setup, explicar-lhe que as conversas ficam no histórico até ele as apagar**, e decidir se se usa uma rotina de limpeza. Não há retenção automática curta nas contas de consumidor.

### Fontes da verificação

Todas lidas a 2026-12-17.

- [V1] [How long do you store my data?](https://privacy.claude.com/en/articles/10023548-how-long-do-you-store-my-data) — Centro de privacidade da Anthropic, artigo de 1/7/2026
- [V2] [Privacy Policy](https://www.anthropic.com/legal/privacy) — Anthropic, em vigor desde 10/12/2026
- [V3] [Updates to Consumer Terms and Privacy Policy](https://www.anthropic.com/news/updates-to-our-consumer-terms) — Anthropic, 28/8/2025 (desta vez lida na fonte)
- [V4] [What are the model improvement privacy settings](https://privacy.claude.com/en/articles/12109829-what-are-the-model-improvement-privacy-settings) — Centro de privacidade da Anthropic
- [V5] [Use voice mode](https://support.claude.com/en/articles/11101966-use-voice-mode) — Centro de ajuda do Claude
- [V6] [Advancing Claude in healthcare and the life sciences](https://www.anthropic.com/news/healthcare-life-sciences) — Anthropic, 11/1/2026, editado a 7/2/2026
- [V7] [Is my data used for model training? (consumidor)](https://privacy.claude.com/en/articles/10023580-is-my-data-used-for-model-training) — Centro de privacidade da Anthropic, artigo de 16/3/2026
- [V8] [Use Google Workspace connectors](https://support.claude.com/en/articles/10166901-use-google-workspace-connectors) — Centro de ajuda do Claude
- [V9] [Where are your servers located?](https://privacy.claude.com/en/articles/7996890-where-are-your-servers-located-do-you-host-your-models-on-eu-servers) — Centro de privacidade da Anthropic, artigo de 15/6/2026
- [V10] [Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms) — Anthropic, em vigor desde 17/6/2025
- [V11] [Is my data used for model training? (comercial)](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training) — Centro de privacidade da Anthropic, artigo de 18/8/2026
- [V12] [How long do you store my organization's data?](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data) — Centro de privacidade da Anthropic, artigo de 1/7/2026
- [V13] [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) — Documentação da API
- [V14] [Covered Models](https://support.claude.com/en/articles/15425695) — Centro de ajuda do Claude
- [V15] [Data residency](https://platform.claude.com/docs/en/manage-claude/data-residency) — Documentação da API
- [V16] [Data Processing Addendum](https://www.anthropic.com/legal/data-processing-addendum) — Anthropic, em vigor desde 24/2/2025; a linha B.3 foi confirmada no texto da página
- [Subprocessadores](https://trust.anthropic.com/subprocessors) — Trust Center da Anthropic: Google Cloud, AWS e Azure como infraestrutura "Worldwide"; nenhum subprocessador listado como só UE

Não verificado: se a Anthropic PBC está inscrita no Data Privacy Framework (a lista oficial não se deixou ler de forma automática); as regiões UE do Claude nos fornecedores de cloud.
