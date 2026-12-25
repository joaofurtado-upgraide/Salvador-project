# 0006. Atalhos do iPhone (suplementos e upload)

- Estado: Proposta
- Data: 2026-12-14
- Requisitos relacionados: S3, S4, D3 (e S1 "atraso do lembrete", C4, fluxos 4 e 5, passo 6 do setup, secção 9 "token nos Atalhos", secção 11 "por confirmar")

## Contexto

O Health Hub não tem app própria, por isso não tem notificações nativas. O documento de requisitos propõe usar a app Atalhos do iPhone para duas coisas:

1. **Suplementos (S3, S4).** Automações de hora a hora, das 7h às 23h, perguntam ao servidor se há algo para tomar (`GET /due`). Se houver, aparece "Manhã: D3+K2, Ómega-3, Creatina, NMN" com "Tomei / Não tomei", e a resposta segue por `POST /intake`. As horas e o atraso do lembrete vivem no servidor, para que o Claude os mude por voz sem tocar no iPhone.
2. **Upload de originais (D3).** Um atalho "Guardar no Health Hub" no menu Partilhar envia o ficheiro original (PDF do Mail, foto do papel) por `POST /documents`, porque a conversa do Claude só passa texto extraído ao servidor (validado pelo Félix).

Restrições: um único utilizador, só iPhone e iPad, sem Apple Watch; ele não escreve, fala; o servidor está no Railway; a autenticação dos Atalhos é um token.

Ficou por confirmar (secção 11 dos requisitos) se as automações de hora a hora correm sem pedir confirmação e se só mostram o aviso quando há algo.

**Prazo.** S3, S4 e D3 não estão marcados para a demo de 24/12 (o modo demo E7 não depende do servidor). Esta decisão só condiciona o setup com dados reais.

### O que a pesquisa confirmou

A versão atual é o iOS 27; fontes de outubro e novembro de 2026 já referem a 27.2. O iOS 27 mudou a forma como as automações funcionam, por isso a versão do iPhone do Salvador muda os passos do setup.

| Pergunta | Resposta | Grau de certeza |
|---|---|---|
| Uma automação de "Hora do dia" corre sem pedir confirmação? | Sim. A Apple lista "Time of Day" entre as automações que podem correr automaticamente. No iOS 18 a 26 escolhe-se "Run Immediately" (Executar imediatamente). No iOS 27 liga-se o interruptor "Automation" do gatilho. | Apple (lista de gatilhos); guias de terceiros (nomes dos interruptores) |
| Corre em silêncio quando não há nada? | Sim. Com "Notify When Run" desligado (iOS 18 a 26) ou "Notify" desligado (iOS 27), a Apple diz "The automation will not notify you when it's triggered". O aviso só aparece se o nosso atalho o mostrar. | Documentação da Apple |
| Existe repetição "de hora a hora"? | Não. No iOS 18 a 26 a "Hora do dia" repete por dia, semana ou mês. São precisas 17 automações (7h a 23h). No iOS 27 podem empilhar-se vários gatilhos no mesmo atalho. | Guias de terceiros e MacStories |
| Há limite ao número de automações? | Não encontrei nenhum limite documentado nem relatos de limite. | Ausência de evidência |
| As automações podem ser partilhadas por link? | Só no iOS 27: fazem parte do atalho e vão no link iCloud, mas chegam desligadas e têm de ser ligadas à mão. No iOS 18 a 26 criam-se à mão no iPhone. Um guia relata que atalhos com vários gatilhos só chegaram completos a partir do iOS 27.2. | Apple, MacStories e um guia de terceiros |
| Corre com o iPhone bloqueado? | O pedido de rede corre. No iOS 27 depende de "Allow Running When Locked" (Privacidade do atalho). Há relatos de falhas com o Foco de Sono ativo e de atrasos com o Modo de Baixo Consumo. | Apple e relatos de fóruns |
| "Escolher do menu" ou "Mostrar alerta" aparecem no ecrã bloqueado? | **Não confirmado.** Guias de novembro e dezembro de 2026 dizem que um pedido de resposta não aparece no ecrã bloqueado e fica à espera do desbloqueio, ou termina sem mostrar nada. A Apple não documenta este comportamento. | Guias de terceiros, sem teste nosso |
| Limites de upload com "Obter conteúdo de URL"? | A ação aceita GET, POST, PUT, PATCH e DELETE, com corpo JSON, Formulário ou Ficheiro. A Apple não documenta tamanho máximo nem tempo limite. Diz apenas que atalhos com ficheiros grandes "may need to open in Shortcuts to finish" e que existe a definição "Allow Sharing Large Amounts of Data". | Documentação da Apple |
| Multipart ou corpo do ficheiro? | "Formulário" com um campo do tipo ficheiro envia `multipart/form-data`. "Ficheiro" envia o ficheiro como corpo. | Apple e referência de Matthew Cassinelli |

## Opções consideradas

### Opção A — Atalhos do iPhone a perguntar ao servidor (proposta dos requisitos)

Automações de hora a hora fazem `GET /due`. O atalho só mostra algo quando o servidor diz que há. O segundo atalho fica no menu Partilhar.

- Prós: não exige app, conta de programador nem serviço externo. As horas ficam no servidor. O mesmo mecanismo resolve o upload de originais, que as opções B e C não resolvem. O atalho também pode ser chamado por voz ("Siri, suplementos"), o que respeita o princípio "voz primeiro".
- Contras: o iPhone pergunta, o servidor não avisa. A granularidade é de uma hora. O comportamento do menu com o iPhone bloqueado não está confirmado. Um atalho não é código versionado: a lógica no telemóvel tem de ser mínima. O token fica em texto simples dentro do atalho. No iOS 18 a 26 são 17 automações criadas à mão.
- Custo/esforço: 3 endpoints REST mais um de teste; dois atalhos com menos de 10 ações cada; 15 a 30 minutos no setup.
- Risco para a demo de 24/12: nenhum, porque não entra na demo. O risco é no setup e resolve-se com um teste de 2 dias num iPhone real.

### Opção B — Web Push numa app web (PWA) no ecrã principal

O servidor serve uma página mínima que o Salvador adiciona ao ecrã principal. O servidor envia Web Push às horas certas. Tocar na notificação abre a página com dois botões.

- Prós: é o servidor que avisa, à hora exata, sem 17 automações. As notificações aparecem no ecrã bloqueado e integram-se com os modos de Foco. Custo zero. Dá um ícone próprio no ecrã principal.
- Contras: no iOS só funciona em apps web adicionadas ao ecrã principal (desde o iOS 16.4) e a permissão tem de ser pedida com um toque. **Não há botões de ação**: os dados de compatibilidade do MDN marcam `actions` como não suportado no Safari, e um relato do iOS 16.4 mostra só o botão "View". Continuam a ser dois toques. Há um relato de subscrições que expiram sem aviso, sem resposta da Apple. Não resolve o upload a partir do menu Partilhar. Exige construir e alojar uma página autenticada.
- Custo/esforço: 1 a 2 dias (chaves VAPID, subscrição, página de resposta, agendador no servidor).
- Risco para a demo de 24/12: nenhum (fora da demo).

### Opção C — Apps que já existem como canal: ntfy, Pushover ou Lembretes do iOS (CalDAV)

O servidor envia o aviso através de uma app de terceiros ou da app Lembretes.

- **ntfy.** A documentação indica botões de ação `view` e `http` suportados no iOS: o botão "Tomei" faria o `POST /intake` diretamente. É o mais próximo de uma notificação nativa. Contras: o próprio autor diz que a app iOS está "significantly behind the Android app" e que as notificações por vezes deixam de chegar até reinstalar a app. Um servidor ntfy próprio continua a depender do ntfy.sh para entregar no iOS. O token iria dentro da definição do botão. É mais uma app e mais um serviço.
- **Pushover.** Entrega fiável, compra única de 4,99 USD. Contras: só permite um link suplementar (`url`), que abre uma página; não tem ações personalizadas. A prioridade de emergência repete o aviso até ser reconhecido e chama um `callback`, mas só serve para "Tomei", repete com intervalos de 30 segundos ou mais e expira ao fim de 3 horas no máximo.
- **Lembretes do iOS via CalDAV.** O servidor teria de alojar um servidor CalDAV com tarefas (VTODO) e o iPhone de adicionar essa conta. A notificação de um lembrete tem "Marcar como concluído", mas não existe "Não tomei". Os relatos da comunidade apontam sincronização lenta ou falhada com servidores de terceiros, e os Lembretes do iCloud não são expostos por CalDAV.
- Custo/esforço: meio dia (Pushover) a vários dias (CalDAV).
- Risco para a demo de 24/12: nenhum (fora da demo). O risco está na fiabilidade diária e em fazer passar dados de saúde por terceiros.

### Opção D — App nativa mínima (TestFlight)

Uma app iOS só para notificações (APNs) com ações "Tomei / Não tomei" e uma extensão de partilha.

- Prós: notificações com ações reais, entregues pelo servidor à hora certa; ícone e nome próprios; extensão de partilha sem limites dos Atalhos. As ações de uma notificação nativa só aparecem ao pressionar ou expandir a notificação, por isso o ganho real é de dois toques para um gesto e um toque.
- Contras: contraria a decisão da secção 6 dos requisitos (não construir app para já). Exige o Apple Developer Program (99 USD por ano, valor a confirmar na página do programa). Cada build do TestFlight deixa de funcionar ao fim de 90 dias, o que obriga a republicar. Exige Mac, Xcode, certificados e código Swift.
- Custo/esforço: 1 a 2 semanas, mais manutenção de 90 em 90 dias.
- Risco para a demo de 24/12: alto se entrasse no prazo; por isso fica fora.

## Decisão

> **Atualização 2026-12-14 (ADR 0008):** proposta, por aceitar. O contrato de `POST /v1/documents` não muda: o Atalho envia para o servidor e é o servidor que grava o original no Google Drive do utilizador. A pasta `Entrada` do Drive passa a ser uma segunda via (app Drive ou computador), para o histórico e para ficheiros acima do limite de 25 MB; esses documentos ficam com a origem `drive`.

**Opção A, Atalhos do iPhone**, com quatro ajustes face à proposta dos requisitos e um plano B definido.

Porquê: é a única opção que resolve os dois problemas (lembretes e upload do original) sem app, sem conta de programador e sem serviço externo. A pesquisa confirma o ponto que estava por confirmar: uma automação de hora do dia corre sem confirmação e em silêncio quando não há nada. Nenhuma alternativa sem app dá um toque só, porque o Web Push no iOS não tem botões de ação. O contrato REST abaixo serve qualquer canal futuro, incluindo a app nativa.

Os quatro ajustes:

1. **Aviso em dois passos.** O atalho mostra primeiro "Mostrar notificação" (fica no ecrã bloqueado, com som) e só depois "Escolher do menu" com "Tomei / Não tomei". Se o menu não aparecer com o iPhone bloqueado, o Salvador viu pelo menos a notificação.
2. **O mesmo atalho corre à mão e por voz.** "Siri, suplementos" ou um toque no ecrã principal chamam o atalho com `source=manual`, que devolve tudo o que está pendente hoje. É a saída quando um aviso automático se perde.
3. **O servidor vigia o iPhone.** O servidor guarda a hora do último `GET /due`. Se passar mais de 3 horas sem pedidos entre as 7h e as 23h, o artefacto e o Claude dizem que os lembretes do iPhone pararam (leem-no pela ferramenta `get_status` do ADR 0002).
4. **Toda a lógica no servidor.** O atalho não decide nada: mostra o texto que o servidor manda e devolve a resposta. O servidor responde sempre com JSON que inclui `ok` e uma `message` em português pronta a mostrar.

**Plano B.** Se o teste no iPhone falhar (critérios abaixo), passa-se para a opção B (Web Push) nos suplementos, com o mesmo `POST /intake`. O atalho "Guardar no Health Hub" mantém-se em qualquer caso. A opção D fica para quando o uso justificar a app própria.

### Teste obrigatório num iPhone real antes do setup

Dois dias, com um iPhone da equipa na mesma versão de iOS do Salvador, contra um servidor de teste que regista cada pedido.

| # | O que testar | Critério para avançar |
|---|---|---|
| T1 | 17 automações (7h a 23h) com o iPhone bloqueado, no bolso, a carregar e com Modo de Baixo Consumo | Pelo menos 9 em cada 10 pedidos chegam ao servidor até 5 minutos depois da hora |
| T2 | "Mostrar notificação" com o iPhone bloqueado | Aparece no ecrã bloqueado, com som |
| T3 | "Escolher do menu" com o iPhone bloqueado; e o que acontece quando a automação da hora seguinte dispara com um menu por responder | O menu aparece ao desbloquear, ou falha de forma limpa e o ajuste 2 cobre o caso |
| T4 | Modos de Foco (Não incomodar, Sono) e iPhone sem rede | Sabemos o que acontece e o que configurar |
| T5 | Partilhar um PDF de 20 MB do Mail, uma foto HEIC e cinco fotos de uma vez | Os ficheiros chegam completos e com o nome original |
| T6 | Só iOS 27: 17 gatilhos num atalho partilhado por link; iPad na mesma conta | O link instala tudo; sabemos se o iPad repete os avisos |

Se T1 ou T2 falharem, aplica-se o plano B.

### Contrato REST

Base: `https://<domínio>/v1`. É o mesmo domínio próprio do conector MCP (ADR 0002), decidido no ADR 0003. O URL fica gravado nos atalhos, por isso o domínio tem de ser definitivo antes do setup.

**Autenticação.** Cabeçalho `Authorization: Bearer <token>` em todos os pedidos, só por HTTPS.

- Token aleatório de 256 bits, gerado no servidor, mostrado uma única vez e guardado no servidor apenas como hash SHA-256.
- Âmbito limitado a estes endpoints. O token não lê métricas, análises nem documentos. Quem o roubar consegue ver os nomes dos suplementos pendentes, marcar tomas e enviar ficheiros, que ficam pendentes de confirmação.
- Revogável e substituível sem mexer no conector MCP. Limite de 120 pedidos por hora.
- Cabeçalhos opcionais em todos os pedidos: `X-Device-Time` (data e hora do iPhone em ISO 8601 com fuso, por exemplo `2026-12-14T09:00:07+00:00`) e `X-Shortcut-Version` (por exemplo `1`).

**Formato das respostas.** Sempre JSON com `ok` e `message`. Em erro: `{"ok": false, "error": {"code": "...", "message": "..."}}` com o código HTTP adequado (401, 413, 415, 429). O atalho só lê o corpo.

#### `GET /v1/ping`

Testa o token no setup. Resposta: `{"ok": true, "message": "Health Hub ligado."}`.

#### `GET /v1/due?source=auto|manual`

Pergunta se há algo para tomar agora. Resposta quando há:

```json
{
  "ok": true,
  "due": true,
  "prompts": [
    {
      "prompt_id": "2026-12-14.manha.h09",
      "block": "manha",
      "message": "Manhã: D3+K2, Ómega-3, Creatina, NMN",
      "items": [
        {"supplement_id": "sup_01", "name": "D3+K2", "dose": "1 cápsula"}
      ]
    }
  ]
}
```

Resposta quando não há: `{"ok": true, "due": false, "prompts": []}`.

Regras:

- O servidor calcula o que está pendente a partir da hora do bloco, das tomas do dia e do atraso do lembrete de cada suplemento. Usa o fuso de `X-Device-Time`; sem esse cabeçalho usa o fuso configurado.
- `prompt_id` é determinístico por dia, bloco e hora do aviso. Pedidos repetidos na mesma hora (iPhone e iPad, ou uma repetição) recebem o mesmo `prompt_id`.
- Com `source=auto`, o servidor regista que o aviso foi emitido. Sem resposta, os suplementos desse aviso só voltam a aparecer passado o atraso de cada um (requisito S4). É um efeito secundário deliberado de um `GET`: o atalho não tem forma fiável de avisar o servidor quando o utilizador ignora o menu.
- Com `source=manual`, devolve tudo o que está pendente hoje, ignora o atraso e não altera o registo de avisos.
- Suplementos do mesmo bloco com atrasos diferentes voltam em avisos separados, cada um só com os que estão em causa.
- À meia-noite local, o que ficou pendente passa a "sem resposta".

#### `POST /v1/intake`

Pedido:

```json
{
  "prompt_id": "2026-12-14.manha.h09",
  "answer": "taken",
  "answered_at": "2026-12-14T09:03:11+00:00"
}
```

`answer` é `taken` ou `not_taken`. Resposta:

```json
{
  "ok": true,
  "message": "Registado: manhã tomada.",
  "recorded": 4,
  "next_reminder_at": null
}
```

Com `not_taken`, a `message` diz quando volta ("Fica para mais tarde. Volto a lembrar às 15h.") e `next_reminder_at` traz a hora.

Idempotência:

- A chave é o `prompt_id`. O servidor grava uma toma por suplemento do aviso.
- Repetir o mesmo pedido devolve o mesmo resultado, com `"replayed": true`, sem gravar de novo.
- Respostas diferentes para o mesmo aviso: `taken` substitui `not_taken`; `not_taken` nunca substitui `taken`.
- Um `prompt_id` desconhecido ou de outro dia devolve `error.code = "prompt_expired"`.

Respostas parciais ("tomei todos menos o magnésio") ficam fora do atalho e fazem-se por voz no Claude. Usa-se a ferramenta MCP de escrita `log_intake`, que não estava na lista da secção 9 dos requisitos e entrou no ADR 0002. Segue as mesmas regras de idempotência deste endpoint.

#### `POST /v1/documents`

Pedido `multipart/form-data` (corpo "Formulário" no atalho):

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `file` | ficheiro | sim | O original, com o nome e o tipo que o iPhone envia |
| `batch_id` | texto | não | Igual para todos os ficheiros partilhados de uma vez (várias fotos do mesmo exame) |
| `source` | texto | não | `share-sheet` |

O servidor aceita também o ficheiro como corpo do pedido, com `Content-Type` e `X-Filename`, para o caso de o multipart falhar nos testes.

Resposta:

```json
{
  "ok": true,
  "document_id": "doc_8f3a",
  "duplicate": false,
  "status": "unread",
  "message": "Guardado: analises-unilabs.pdf. Confirma no Claude quando estiver lido."
}
```

Regras:

- O servidor responde logo depois de guardar o original. A leitura pelo LLM corre depois (ADR 0005). O `status` segue os estados do ADR 0005: `unread` (por ler) logo após o upload, depois pendente, confirmado, rejeitado ou erro de leitura.
- Idempotência por conteúdo: o servidor calcula o SHA-256 do ficheiro. Um ficheiro repetido devolve `"duplicate": true` com o `document_id` que já existia. Repetir um envio é sempre seguro.
- Tipos aceites: `application/pdf`, `image/jpeg`, `image/heic`, `image/heif`, `image/png`. Outros devolvem 415.
- Limite inicial de 25 MB por ficheiro (413 acima disso), a ajustar depois do teste T5. A Apple não documenta um limite do lado do iPhone.
- Fotos HEIC: o atalho envia a foto tal como o iPhone a tem e não usa a ação "Converter imagem". O servidor guarda o original, calcula o hash sobre ele e converte uma cópia para JPEG, com a rotação corrigida, só para a leitura (ADR 0005).
- Várias fotos do mesmo exame: as imagens com o mesmo `batch_id` são lidas e confirmadas como um só documento (ADR 0005). Cada ficheiro mantém o seu registo e o seu hash (ADR 0003). Um PDF é sempre um documento próprio, mesmo que venha no mesmo envio.
- PDFs com palavra-passe: a API do LLM não os aceita (ADR 0005). O servidor guarda o original tal como chegou e tenta abri-lo com as regras definidas no setup (pergunta 3 do ADR 0005, por exemplo o NIF), guardadas como segredo. Se não conseguir, responde `ok: true` com `status: "error"` e a `message` "Guardado, mas não consegui abrir o PDF: tem palavra-passe.", e o documento fica em erro de leitura. Como a palavra-passe chega ao servidor nesse caso decide-se depois da resposta do Salvador.

### Os dois atalhos

**"Suplementos"** (corre pelas automações, por voz ou à mão):

1. Texto com o token e texto com o URL base.
2. Data atual, formatada em ISO 8601.
3. Obter conteúdo de URL: `GET /v1/due`, com os cabeçalhos.
4. Se `due` for verdadeiro, repetir para cada item de `prompts`: mostrar notificação com `message`; escolher do menu com "Tomei" e "Não tomei"; `POST /v1/intake` com a resposta.
5. Sem mais nada: se `due` for falso, o atalho termina em silêncio.

As automações usam `source=auto`; a voz e o toque usam `source=manual`. Para distinguir os dois casos há duas hipóteses, a escolher no teste: dois atalhos (um com os gatilhos, outro para voz e toque) ou um só atalho que recebe a origem como entrada.

**"Guardar no Health Hub"** (menu Partilhar):

1. "Mostrar na folha de partilha" ligado, a aceitar PDF, imagens e ficheiros. Sem entrada, pede para escolher um ficheiro, para poder correr também do ecrã principal.
2. Criar um `batch_id` uma vez por execução (por exemplo a data atual com segundos). Repetir para cada item recebido: `POST /v1/documents` com corpo "Formulário", o campo `file` e o `batch_id`.
3. Mostrar notificação com a `message` da resposta.

### Distribuição e instalação no setup

- Os atalhos são construídos uma vez num iPhone da equipa e partilhados por "Copiar link iCloud".
- **O token nunca vai no link.** O link iCloud abre para qualquer pessoa que o tenha. O campo do token leva uma pergunta de importação (Setup > Add New Question): a Apple limpa o campo ao partilhar e pede o valor a quem recebe o atalho. O URL base vai como resposta por omissão.
- No setup, o servidor gera o token e mostra-o uma vez. Cola-se no iPhone do Salvador quando o atalho pede.
- Corre-se `GET /v1/ping` e um upload de teste à mão, para responder "Permitir sempre" aos pedidos de privacidade do iOS (ligação ao domínio e envio de ficheiros). Sem este passo, a primeira automação fica parada à espera de autorização.
- **iOS 27.2 ou superior:** os 17 gatilhos de hora do dia vão dentro do atalho "Suplementos". Chegam desligados: liga-se "Automation" em cada um, confirma-se "Notify" desligado e, na Privacidade do atalho, "Allow Running When Locked" ligado. As automações sincronizam entre dispositivos: no iPad desligam-se, salvo indicação em contrário.
- **iOS 18 a 26:** o link só instala os atalhos. Criam-se à mão 17 automações de "Hora do dia" (07:00 a 23:00, diariamente), cada uma a correr o atalho "Suplementos", com "Executar imediatamente" e "Notificar ao executar" desligado. Demora 10 a 15 minutos.
- Nos modos de Foco que ele usar, a app Atalhos entra na lista de apps permitidas.
- Depois do setup, as ações de cada atalho ficam descritas no repositório, porque o atalho em si não é versionável.

> **Atualização 2026-12-15 (iteração 1):** decisões do João na implementação.
>
> - **Avisos manuais:** o aviso do modo manual (`source=manual`) é gravado em `sistema.reminder_prompt` só para o `POST /v1/intake` o poder resolver; nunca conta para os atrasos dos lembretes automáticos.
> - **Fecho do dia:** o `close_day` corre às 05:00 (hora de Lisboa) e escreve `no_answer` para o dia anterior, em vez de à meia-noite.
> - **Atraso do lembrete:** conta-se desde o início da hora do aviso (`issued_hour`), não desde a hora da resposta; `next_reminder_at` é a hora cheia anunciada na mensagem ("às 15h"), ou `null` se o atraso passar a meia-noite.
> - **Dois Atalhos:** "Suplementos" (automação de hora a hora) e "Suplementos agora" (manual, para a Siri).

> **Atualização 2026-12-22 (decisão do João):** os Atalhos deixam de ser montados à mão e passam a ser gerados por comando, porque a montagem bloco a bloco se mostrou demorada e confusa.
>
> - **Como:** `shortcuts:build` (`server/src/shortcuts/`) gera os quatro Atalhos por ambiente, sem token; um Mac assina-os com `shortcuts sign --mode anyone`; o iPhone pede o token (pergunta de importação). Passos em `shortcuts/instalar.md`.
> - **Trade-off:** o formato dos ficheiros não está documentado pela Apple e assinar exige um Mac com iCloud. Em troca, os Atalhos ficam versionados e a instalação é igual em todos os iPhones.
> - **"Guardar no Health Hub":** envia um ficheiro por pedido, com o mesmo `batch_id`, porque não há prova de que um campo de formulário leve vários ficheiros.
> - **Lembretes:** os 17 gatilhos vão no ficheiro só com `--reminders` (iOS 27.2, assinado em macOS 27; formato observado por terceiros).
> - **Por validar:** nenhum ficheiro foi ainda assinado nem aberto num iPhone.
> - **Fontes:** [Cherri](https://github.com/electrikmilk/cherri) (formato e assinatura; [#214](https://github.com/electrikmilk/cherri/issues/214), gatilhos perdidos em Macs antigos), [EasyDrop](https://github.com/kk1355315/EasyDrop) (folha de partilha e ficheiros), [Apple, novidades do iOS 27](https://support.apple.com/en-us/149045) (automações dentro dos atalhos), [Apple, linha de comandos](https://support.apple.com/guide/shortcuts-mac/run-shortcuts-from-the-command-line-apd455c82f02/mac).

## Consequências

Fica mais fácil:

- Mudar horas, blocos e atrasos sem tocar no iPhone (C4): tudo vive no servidor.
- Trocar de canal mais tarde. Web Push ou uma app nativa usam o mesmo `POST /intake` e o mesmo cálculo de pendentes.
- Guardar originais a partir de qualquer app com menu Partilhar.
- Diagnosticar falhas: o servidor sabe quando o iPhone deixou de perguntar.

Fica mais difícil:

- Garantir a entrega. O aviso depende de uma automação do iOS que não controlamos: pode atrasar com o Modo de Baixo Consumo, falhar com o Foco de Sono e, segundo guias de terceiros, voltar a pedir confirmação depois de uma atualização do iOS.
- Responder com o iPhone bloqueado. São pelo menos dois toques mais o Face ID.
- Manter os atalhos. Qualquer mudança obriga a reinstalar no iPhone dele. Por isso o atalho envia `X-Shortcut-Version` e não contém lógica.
- Proteger o token. Fica em texto simples no atalho e sincroniza pelo iCloud com o iPad. O âmbito limitado e a revogação reduzem o dano.
- Avisar à hora exata. A granularidade é de uma hora e a janela é das 7h às 23h.

Adiamos:

- Notificações com um só gesto (opção D), até o uso justificar a app própria.
- Respostas por suplemento dentro do aviso; para já fazem-se por voz no Claude.
- Web Push (opção B), que só se constrói se o teste falhar.

## Perguntas para o Salvador

1. Qual é o modelo do teu iPhone e a versão exata do iOS (Definições > Geral > Informações)? E do iPad?
2. Se o iPhone estiver abaixo do iOS 27.2, podes atualizá-lo antes do setup?
3. O iPad usa a mesma conta Apple do iPhone? Queres os avisos dos suplementos só no iPhone ou também no iPad?
4. Usas modos de Foco com horário (Não incomodar, Sono, Trabalho)? Quais e a que horas?
5. Costumas ter o Modo de Baixo Consumo ligado durante o dia?
6. Em que app abres os emails dos laboratórios: Mail da Apple, Gmail, Outlook? Também recebes análises por WhatsApp?
7. Quando viajas para outro fuso horário, os avisos devem seguir a hora local do iPhone?
8. A janela das 7h às 23h serve, ou acordas ou deitas-te fora dessas horas?

## Fontes

Todas consultadas a 2026-12-14.

Atalhos e automações:

- [Apple, Shortcuts User Guide: Add automations (iOS 27)](https://support.apple.com/guide/shortcuts/apdfbdbd7123/ios)
- [Apple, Shortcuts User Guide: Enable or disable a personal automation (iOS 26)](https://support.apple.com/guide/shortcuts/apd602971e63/9.0/ios/26)
- [Apple, Shortcuts User Guide: Intro to automations](https://support.apple.com/guide/shortcuts/apd690170742/ios)
- [Apple, New in iOS, iPadOS, macOS, watchOS, and visionOS 27 (Shortcuts)](https://support.apple.com/en-us/149045)
- [MacStories, iOS and iPadOS 27 review: Shortcuts](https://www.macstories.net/stories/ios-and-ipados-27-review/13/)
- [9to5Mac, iOS 27.2 gives Shortcuts app these new and improved features (2026-10-29)](https://9to5mac.com/2026/10/29/ios-27-2-gives-shortcuts-app-these-new-and-improved-features/)
- [Calpaper, Shortcuts automation not working? Fixes for iOS 27, 26 and 18 (atualizado a 2026-11-26)](https://calpaper.app/guides/shortcuts-automation-not-running/)
- [Fwrd, Shortcuts Automation Only Runs When Unlocked? (atualizado a 2026-12-13)](https://www.fwrdsms.com/blog/shortcuts-automation-not-running-when-locked)
- [Finny, Why iOS Shortcuts Automations Are Flaky (2026-05-25)](https://getfinny.app/blog/ios-shortcuts-automations-flaky-fix)
- [Automators Talk, Why do some time-triggered shortcuts run on a locked iPhone and others fail? (2025-06)](https://talk.automators.fm/t/why-do-some-time-triggered-shortcuts-run-on-a-locked-iphone-and-others-fail/18608)
- [Apple Developer Forums, will a "Time of Day" personal automation run if the phone's not been picked up for a few hours? (2020 a 2024)](https://developer.apple.com/forums/thread/665845)

Pedidos HTTP, menu Partilhar e partilha de atalhos:

- [Apple, Shortcuts User Guide: Request your first API (Get Contents of URL)](https://support.apple.com/guide/shortcuts/apd58d46713f/ios)
- [Apple, Shortcuts User Guide: Launch a shortcut from another app](https://support.apple.com/guide/shortcuts/apd163eb9f95/ios)
- [Apple, Shortcuts User Guide: Input types](https://support.apple.com/guide/shortcuts/apd7644168e1/ios)
- [Apple, Shortcuts User Guide: About actions in complicated shortcuts (ficheiros grandes)](https://support.apple.com/guide/shortcuts/apd081d9d61f/ios)
- [Apple, Shortcuts User Guide: privacidade e "Allow Sharing Large Amounts of Data"](https://support.apple.com/guide/shortcuts/apd961a4fc65/ios)
- [Apple, Shortcuts User Guide: Add import questions to shared shortcuts](https://support.apple.com/guide/shortcuts/apdf330fd3a0/ios)
- [Apple, Shortcuts User Guide: Share shortcuts](https://support.apple.com/guide/shortcuts/apdf01f8c054/ios)
- [Matthew Cassinelli, Get Contents of URL (multipart com "Form")](https://matthewcassinelli.com/actions/get-contents-of-url/)
- [Badgerworks, Apple Shortcuts as an HTTP client (token em texto simples, mensagens prontas do servidor)](https://www.badgerworks.co.uk/posts/shortcuts-http-client/)

Web Push no iOS:

- [WebKit, Web Push for Web Apps on iOS and iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
- [WebKit, Meet Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/)
- [MDN browser-compat-data, ServiceWorkerRegistration.showNotification (`actions` não suportado no Safari)](https://github.com/mdn/browser-compat-data/blob/main/api/ServiceWorkerRegistration.json)
- [Apple Developer Forums, Does Web Push Notification Actions work on iOS 16.4?](https://developer.apple.com/forums/thread/726793)
- [Apple Developer Forums, Safari Web Push Notification Token Expiration Issues (2025-06, sem resposta)](https://developer.apple.com/forums/thread/786360)

ntfy, Pushover, Lembretes e TestFlight:

- [ntfy, Publishing: Action buttons](https://docs.ntfy.sh/publish/#action-buttons)
- [ntfy, Known issues](https://docs.ntfy.sh/known-issues/)
- [ntfy, issue 1680: iOS improvement plan (aberta a 2026-03-27, comentário de 2026-12-13)](https://github.com/binwiederhier/ntfy/issues/1680)
- [Pushover, Message API](https://pushover.net/api)
- [Pushover, Pricing](https://pushover.net/pricing)
- [Pushover Support, Actionable notifications](https://support.pushover.net/i231-actionable-notifications)
- [Apple Support Communities, iOS 13 Reminders e servidores CalDAV de terceiros (relato, só o resumo da pesquisa)](https://discussions.apple.com/thread/250655031)
- [Apple Support Communities, Reminders, CalDAV, 3rd party task apps not syncing (relato, só o resumo da pesquisa)](https://discussions.apple.com/thread/253006803)
- [Apple, App Store Connect Help: TestFlight overview](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview)
- [Apple, Compare memberships (Apple Developer Program)](https://developer.apple.com/support/compare-memberships/)
