# 0007. Artefacto: ecrãs, acesso ao servidor e modo demo

- Estado: Aceite (com alteração)
- Data: 2026-12-14
- Requisitos relacionados: E1, E2, E3, E4, E5, E6, E7, D3, D5, S1, S2, fluxos 4, 7 e 8, secção 11 ("Por confirmar": artefacto na app do iPhone; tamanho máximo de upload pelo artefacto)

## Contexto

Os ecrãs do Health Hub (Hoje, Métrica, Análises, Suplementos, Documentos, Dossiê) vivem num artefacto do Claude que "lê do servidor pelo conector MCP, usa o ditado para voz e gera ficheiros para descarregar". O utilizador só usa iPhone e iPad. O artefacto em modo demo (E7) é a peça mais visível da demo de Natal (antes de 24/12/2026) e não pode depender do servidor. O Félix validou a conversa + MCP numa app Android, mas o artefacto nunca foi testado.

Este ADR decide: como o artefacto chega aos dados, como se faz o upload do botão "+", onde se gera o PDF do dossiê e como se monta o modo demo.

### O que a plataforma permite hoje (pesquisa de 14/12/2026)

| Pergunta | Resposta | Origem |
|---|---|---|
| O artefacto pode chamar o nosso conector MCP? | Sim. A página declara a capacidade `mcp` com a lista de conectores e ferramentas que usa; as chamadas correm com as credenciais de quem está a ver, feitas pelo claude.ai (a página nunca vê tokens). Exige plano Pro, Max, Ultra, Team ou Enterprise (o Free não tem conectores em artefactos). | Docs Claude Code, Centro de Ajuda, contrato de runtime 0.2.110 |
| Como são as permissões? | Na primeira chamada o Claude mostra as apps e ferramentas e pede aprovação; cada ferramenta pode ser desligada e a escolha fica guardada para esse artefacto. Uma ferramenta que exija aprovação por chamada volta a pedir a cada `callTool`. As leituras em modo "manter atualizado" (`watchTool`) nunca pedem: recebem `approval_required`. | Centro de Ajuda, contrato de runtime |
| O artefacto pode fazer `fetch`/REST ou upload multipart para o Railway? | Não. A CSP bloqueia `fetch`, XHR e WebSocket para outros hosts; formulários não têm para onde submeter; imagens remotas não carregam. Só carregam scripts de 6 CDNs públicas (cdnjs, jsDelivr, unpkg, Tailwind, jQuery, Plotly). Um `<a href>` simples abre fora da página. | Docs Claude Code (Page constraints), guia de páginas |
| Então como se envia um ficheiro? | Pelo próprio MCP: o `callTool` aceita um argumento-ficheiro (`$file`) até **16 MiB**, que a plataforma entrega à ferramenta em base64. Onde a vista não suportar (`fileArgs` ausente), só cabe base64 dentro do limite de **1 MiB** do input. `<input type="file">` funciona (no iOS dá Fototeca / Tirar fotografia / Ficheiros). | Contrato de runtime (`mcp`) |
| Há limite na resposta das ferramentas? | Sim, existe (`response_too_large`), mas o valor não está documentado. As ferramentas de leitura têm de agregar e filtrar. | Contrato de runtime (`mcp`) |
| Abre dentro da app do Claude no iPhone? | Os artefactos estão nas apps iOS/Android desde 21/07/2025 e veem-se no separador Artefactos. O contrato de runtime refere explicitamente a app iOS (áreas seguras; folha de partilha nativa nos downloads). **Mas** os conectores em artefactos estão documentados só "on Claude on web and desktop". iPad não é mencionado. | Centro de Ajuda, blog, contrato de runtime |
| Gerar ficheiros para descarregar? | Sim, com a capacidade `downloads` (`save({filename, data})`, PDF incluído). Na app iOS o ficheiro sai pela **folha de partilha nativa**. Descargas iniciadas pela página (`<a download>`, `blob:`) e `window.print` são bloqueadas. Quem só tem o link público recebe `null`. | Contrato de runtime (`downloads`), docs Claude Code |
| Ditado? | A capacidade `dictation` só existe em browsers Chromium e na app desktop; no iPhone devolve `null`. Microfone e Web Share diretos são bloqueados. Resta o ditado do teclado do iOS em campos de texto. | Contrato de runtime (`dictation`), guia de páginas |
| Persistência? | `localStorage`/IndexedDB ficam num único browser e podem falhar. A capacidade `db` guarda até 100 MB / 25 000 documentos, e `assets` guarda ficheiros (20 MB cada), ambos **na infraestrutura da Anthropic**. As respostas MCP ficam em cache no browser de quem vê (até 7 dias, limpas no logout). | Centro de Ajuda, contrato de runtime |
| Partilha? | Um artefacto nasce privado. Em planos pessoais só há partilha por link público; quem abre de fora não tem `mcp`, `downloads` nem `dictation`. Mudar a partilha exige web ou desktop. | Docs Claude Code, Centro de Ajuda |
| Limites da página? | 16 MiB renderizada; publicada a partir de ficheiros pode ter ficheiros ao lado (por exemplo um `.json`) lidos por caminho relativo. Não pode embutir PDFs. Só `#nome` simples no URL. | Guia de páginas |

Nota: os artefactos criados em chat antes de 16/09/2026 são "legacy" (armazenamento de 20 MB, só texto). Tutoriais anteriores a essa data não se aplicam.

## Opções consideradas

### Opção A — Artefacto do Claude a ler por MCP (proposta do documento)

Uma página única, publicada na conta do utilizador, com a capacidade `mcp` apontada ao conector "Health Hub" e `downloads` para o PDF. Modo demo com dados embutidos.

- Prós: é o desenho do documento de requisitos; sem autenticação nossa (usa a ligação do conector); as permissões nativas respeitam "nada muda sem confirmação"; cache e atualização incluídas (`watchTool`); o PDF sai pela folha de partilha do iPhone; o modo demo funciona sem servidor e sem conector.
- Contras: conectores em artefactos na app iOS não estão documentados (pode obrigar a abrir no Safari); upload limitado a 16 MiB (ou 1 MiB); limite de resposta desconhecido; sem ditado próprio no iPhone; plataforma a mudar depressa; exige plano pago e que o artefacto seja da conta dele.
- Custo/esforço: cerca de 5 a 6 dias para os 6 ecrãs em modo demo, mais 2 a 3 dias para ligar ao servidor.
- Risco para a demo: baixo. O modo demo não usa nenhuma capacidade incerta, exceto `downloads` para o PDF.

### Opção B — Artefacto a falar diretamente com a REST do servidor

A página faria `fetch` aos endpoints REST (os dos Atalhos) e `POST /documents` multipart.

- Prós: uploads sem limite da plataforma; um só contrato (REST).
- Contras: **tecnicamente impossível**. A CSP bloqueia qualquer pedido a hosts externos e não há configuração que a alargue. Além disso obrigaria a pôr um token dentro da página.
- Custo/esforço: não aplicável.
- Risco para a demo: total. Excluída.

### Opção C — Web app/PWA nossa servida pelo Railway

Os mesmos ecrãs numa PWA nossa, com link a partir da conversa e "Adicionar ao ecrã principal".

- Prós: controlo total (upload multipart sem limite, Web Share com ficheiros, ícone e nome próprios, offline); é o caminho natural para a "app própria".
- Contras: autenticação e sessão nossas para dados de saúde expostos na web (mais superfície de ataque, mais trabalho); sai do Claude, contra a tese do produto ("a cara é o Claude"); duplica o que o conector já dá; mais uma peça para alojar e manter.
- Custo/esforço: 8 a 10 dias com autenticação decente. Só em modo demo seria semelhante à opção A.
- Risco para a demo: médio. Tecnicamente previsível, mas não mostra o produto que vamos entregar.

### Opção D — Híbrido: artefacto para os ecrãs, página no servidor para upload e dossiê

Artefacto para ler e mostrar; o botão "+" e o dossiê abrem uma página nossa por `<a href>`.

- Prós: contorna os limites de upload e de resposta; mantém os ecrãs no Claude.
- Contras: herda a autenticação web da opção C para duas funções; o utilizador salta entre a app do Claude e o Safari; o Atalho "Guardar no Health Hub" já cobre o upload do dia a dia (D3) com token.
- Custo/esforço: opção A mais 3 a 4 dias.
- Risco para a demo: baixo para a demo (não precisa da parte web), mas acrescenta trabalho sem necessidade provada.

## Decisão

> **Atualização 2026-12-14 (decisão do João):** não há demo de Natal. O artefacto liga-se ao servidor de staging desde o início (fonte MCP), com dados fictícios carregados na base de dados de staging. O modo demo com dataset embutido (E7) deixa de ser prioritário: fica como fonte de dados para desenvolvimento e testes da UI, não como entrega.

> **Atualização 2026-12-14 (ADR 0008):** proposta, por aceitar. `upload_document` não muda (o servidor grava no Google Drive do utilizador). `get_document_link` passa a devolver a ligação do Drive, que abre na app Drive ou no Safari com a sessão Google dele; a ligação assinada para a `api` fica como plano B e para o PDF do dossiê. Acrescentar ao teste do primeiro dia (ponto 10): abrir uma ligação do Drive a partir do artefacto no iPhone e no iPad.

> **Atualização 2026-12-15 (research: widgets do Claude, artigo enviado pelo Salvador):** o Salvador enviou o artigo ["Make your own phone widgets with Claude"](https://claude.com/resources/articles/make-widgets) (14/12/2026). O artigo, a entrada do changelog e as duas páginas do Centro de Ajuda foram lidos na fonte a 15/12/2026. A funcionalidade tem um dia e está em beta. Nada foi testado por nós: o que não vem com citação é inferência nossa e está marcado como tal.
> - **O que são (documentado).** Widgets do **ecrã principal do telemóvel** (iPhone, iPad e Android), que o próprio utilizador cria ao pedir ao Claude numa conversa ("Make me a water tracker widget") ou a partir de um modelo em Settings > Widgets. Depois adiciona-se o widget ao ecrã principal pelo menu normal do iOS (Editar > Adicionar widget > Claude). Gere-se em Artifacts (alterar, "Permissions", "Delete"). **Não são MCP Apps nem UI devolvida pelo nosso servidor:** o artigo e a ajuda não falam de MCP, e a página dos conectores interativos não fala de widgets. A linha "Conectores interativos (MCP Apps)" em "Adiamos" fica como está.
> - **De onde vêm os dados (documentado).** Cada widget pode usar **um** conector ("Each widget can use one connected app"), websites aprovados, a localização, o próprio Claude, ou conteúdo entregue por uma tarefa agendada ou por uma conversa. O widget espera por um toque em "Allow" na app; depois funciona com a app fechada.
> - **Conectores de saúde (documentado).** Um widget não pode usar "Most apps for finance, health, or fitness, such as QuickBooks, TurboTax, Credit Karma, Stripe, and Strava", nem "Some other connectors that the directory lists under finance or health". Mas a mesma página diz: "This kind of information can still reach a widget through a connector you add yourself, a website, or an email." O "Health Hub" é um conector personalizado, fora do diretório, por isso cai na exceção. Há um aviso para esses conectores: "If the card says it "Can't reach" a connector you added yourself, give it a short, plain name and try again." Não sabemos se "Health Hub" (duas palavras) passa; o artefacto depende desse nome exato, por isso não o podemos mudar.
> - **Atualização e persistência (documentado).** O widget fica no ecrã principal e é o iOS que decide quando vai buscar dados: de 15 a 60 minutos nos widgets vistos com frequência, mais espaçado à noite. Sem abrir a app durante cerca de sete dias, pára e mostra "Update in Claude". O que se escreve num widget (contadores, listas) fica só nesse dispositivo, sem sincronização e fora dos backups; para nós é irrelevante, porque os dados vêm do servidor.
> - **Disponibilidade (documentado).** Beta nos planos Pro, Max e Ultra ("Claude may not get one right on the first try"). Exige a app atualizada e iOS ou iPadOS 26.4 ou mais recente; o tamanho extra grande exige iPhone com iOS 27. Não se criam em conversas incógnitas. Não se partilham ("You can't share widgets yet"; "the link only opens for you"): cada pessoa pede o seu. Criar ou alterar um widget conta para os limites do plano; cada widget pode perguntar ao Claude 30 vezes por dia e por dispositivo, e acima do limite do plano gasta créditos, se estiverem ligados, mesmo com a app fechada.
> - **Escritas (documentado, com uma lacuna).** "If the sheet where you tap "Allow" says "Can read and make changes," tapping a button in the widget can change things in the connected app, such as archiving an email." E: "Claude can check a widget's actions for safety." A página do iOS **não diz** se uma ferramenta em "Always ask" volta a pedir confirmação dentro do widget (a do Android refere um segundo toque, "Tap again", em ações como apagar). Até prova em contrário, um botão de escrita num widget não garante a nossa regra "nada muda sem confirmação" (QR2).
> - **Privacidade (documentado).** "A small widget can also show in StandBy, CarPlay, and on an iPad Lock Screen." "Claude tries to mark values such as money, health, and messages as private, and it can miss some", e o iOS só os esconde com os Lock Screen Widgets desligados em Definições > Face ID e código. Os pedidos que o widget fez ao Claude ficam guardados segundo a retenção normal, mesmo depois de o apagar.
> - **Tarefas agendadas (documentado).** É a via para conteúdos como um resumo da manhã: a tarefa corre remotamente, pode juntar vários conectores, tem cadência mínima de uma hora e cada execução conta para os limites. Uma ferramenta em "Always ask" pode deixar a tarefa à espera ou a terminar sem ela. Aqui o conteúdo é escrito pelo modelo.
> - **O que não está documentado.** (a) Voz e idiomas: nada; os widgets não têm relação com a voz. (b) Se os valores de um conector chegam ao widget diretamente da resposta da ferramenta ou passam pelo modelo. (c) Se há gráficos: a ajuda só fala de texto, listas, botões e cores. (d) Se um conector com chave fixa em cabeçalho funciona em segundo plano. (e) Se tocar no widget pode abrir o nosso artefacto. (f) Se o widget se pode pedir na web ou no desktop, ou só na app.
> - **Inferências nossas.**
>   - **Não substitui o artefacto.** Os ecrãs E2 a E4 (gráficos de 3 meses com as mudanças de suplementos, tabela de análises com 34 marcadores, histórico de suplementos), o upload e o dossiê não cabem num widget com um conector e sem navegação. O que cabe é um resumo do ecrã Hoje.
>   - **Pode complementar com quase nenhum código.** O servidor já tem a leitura certa (`get_today`, com `readOnlyHint`). O widget seria criado por um pedido ao Claude, não por código em `artifact/`; no repositório ficaria só o texto do pedido. Trabalho: um teste no iPhone e um passo novo no setup.
>   - **Português.** O texto do widget sai do pedido que se faz ao Claude, por isso deve poder ficar em português de Portugal (QR11). Por testar, incluindo datas e separador decimal.
>   - **Valores exatos (QR5).** Se os números passarem pelo modelo, deixam de ser "de SQL" em sentido estrito. O widget não deve usar a via "perguntar ao Claude" nem a tarefa agendada para números, e o teste tem de comparar o widget com a resposta de `get_today`.
>   - **Factos, não diagnósticos.** O widget mostra o que `get_today` devolve; a frase do dia, se aparecer, é a que o servidor já gerou e guardou em `derivados`. Nenhuma interpretação nova gerada pelo widget.
>   - **Risco 2 (iPhone).** Ao contrário dos conectores em artefactos (documentados só na web e no desktop), os widgets estão documentados para a app iOS. Não é rede de segurança para os ecrãs, só para o resumo do dia.
>   - **Lembretes de suplementos (S3, S4).** O widget não avisa nem toca: não substitui o Atalho. Um botão "Tomei" no widget seria uma escrita sem confirmação documentada.
>   - **Logs e carga.** As chamadas do widget são chamadas normais ao `POST /mcp` (até cerca de 100 por dia a 15 minutos); a regra "nada de dados de saúde em logs" não muda. A exposição nova é no dispositivo: valores de saúde visíveis no ecrã principal e, no tamanho pequeno, em StandBy, CarPlay e no ecrã bloqueado do iPad.
>   - **Repositório público.** O pedido que gera o widget pode ficar em `docs/` porque não tem dados pessoais. O teste faz-se na conta do João, em staging, com dados gerados.
> - **Opções.** (A) Não mexer: custo zero; perde-se um resumo à vista sem abrir a app. (B) Complementar com um widget "Hoje" só de leitura, criado no setup: custo baixo (teste e passo de setup), depende de uma beta com um dia e do comportamento por documentar acima. (C) Substituir o artefacto por widgets: excluída, não dá os ecrãs E2 a E4 nem o upload.
> - **Proposta (para o João decidir; nada muda até lá).**
>   1. **Não substituir.** O artefacto continua a ser a entrega dos ecrãs E1 a E4. Nada muda no código, no âmbito do MVP nem na ordem das iterações.
>   2. **Um teste curto, junto com a validação do iPhone (INF-5),** na conta do João, em staging, com dados gerados: pedir um widget "Hoje" ao conector "Health Hub" e verificar: aceita o conector personalizado com chave fixa e com este nome (sem "Can't reach" nem "Can't use"); a folha de permissões diz só leitura; os números são iguais aos de `get_today`; texto em português; de quanto em quanto tempo atualiza de manhã; o que aparece em StandBy e no ecrã bloqueado; quanto gasta dos limites do plano.
>   3. **Se o teste passar, opção B fora do MVP:** um widget "Hoje" só de leitura, como complemento opcional, criado na conta do utilizador final durante o setup (não se partilha). O texto do pedido fica em `docs/`. Mostra os mesmos valores do ecrã Hoje, com o dia a que se referem e os scores de marca separados.
>   4. **Sem escritas em widgets.** Nenhum botão que chame ferramentas de escrita, e a folha de permissões do widget tem de dizer só leitura. "Tomei / Não tomei" continua no Atalho e na conversa. Reavaliar só quando a Anthropic documentar a confirmação por chamada dentro do widget.
>   5. **Números só pelo conector.** Não usar a via "perguntar ao Claude" nem tarefas agendadas para pôr valores no widget.
>   6. **Privacidade no dispositivo.** Não usar o tamanho pequeno (é o que aparece em StandBy, CarPlay e no ecrã bloqueado do iPad), ou desligar os Lock Screen Widgets. Mostrar dados de saúde no ecrã principal é uma escolha do utilizador final, feita no setup.
>   7. **Se o teste falhar, opção A:** fica registado e reavalia-se quando os widgets saírem de beta.
>
> **Aceite (decisão do João, 2026-12-15):** as propostas 1 a 7.

> **Atualização 2026-12-16 (implementação do E6, a validar pelo João):** o PDF do dossiê gera-se só no servidor (pdfmake 0.3.16, Roboto embutida, `server/src/domain/dossier/`). O artefacto não partilha o template: o botão "Dossiê" do ecrã Análises chama `build_dossier` e abre a ligação assinada (HMAC, 15 minutos, `DOSSIER_LINK_KEY`) com `<a href>`, porque a CSP impede a página de buscar os bytes para `downloads.save` e o artefacto não tem build para empacotar o template. O PDF guarda-se como derivado em `derivados.dossier` (bytea, até 8 MiB, limpo ao fim de um dia), não no `OriginalStore`, que é só para os originais do utilizador. `GET /v1/dossier/:token` não usa o token dos Atalhos: a ligação assinada é a autorização. **Limitação (QR11):** os nomes dos marcadores nas línguas que não o português saem em português (o código LOINC vai ao lado); aceitável no MVP.

**Opção A**, com o código preparado para as saídas da opção D e para uma futura PWA (opção C), que só se constroem se os testes no iPhone falharem.

1. **Um artefacto, duas fontes de dados.** Toda a UI lê de uma interface `FonteDeDados` com duas implementações: `FonteDemo` (dataset embutido) e `FonteMcp` (`watchTool`/`callTool`). O contrato são os esquemas de saída das ferramentas MCP (ADR 0002). Trocar mais tarde para uma `FonteRest` numa PWA não toca nos ecrãs. O ecrã Hoje trata o estado `pending` da frase do dia: enquanto os dados da noite não chegam, mostra a frase da véspera com a data (ADR 0003 e 0004).
2. **Build de Natal arranca em modo demo**, com etiqueta "Demo" sempre visível, e desenha logo, sem esperar pelo `claude.use()` (que pode demorar mais de 60 s a responder `null`). O modo "ao vivo" fica atrás de um interruptor.
3. **Manifesto `mcp` mínimo.** Só leituras (`list_metrics`, `get_daily_insight`, `get_metrics`, `get_labs`, `get_supplements`, `get_supplement_changes`, `get_intakes`, `get_measurements`, `list_documents`, `search_archive`, `get_document`, `get_document_link`, `get_status`) e três ações com toque explícito: `upload_document` (nova), `confirm_document` e `get_dossier_data` (nova, leitura). Os nomes são os da tabela do ADR 0002, que já inclui as duas novas. Registar medições e mudar suplementos continua a ser só pela conversa. As ferramentas de escrita mantêm "pedir sempre".
4. **Botão "+" (E5):** `<input type="file">` e `callTool("Health Hub", "upload_document", …)` com argumento-ficheiro. Limite: **16 MiB por ficheiro**; sem `fileArgs`, ou acima do limite, o ecrã explica que deve usar o Atalho "Guardar no Health Hub". Não usamos a capacidade `assets` (os originais ficariam na Anthropic e o servidor não os conseguiria ler). Abrir um original: `get_document_link` devolve uma ligação assinada de curta duração para a nossa API, aberta por `<a href>`. A API desencripta e serve o ficheiro; não é um URL pré-assinado do bucket, porque os originais estão encriptados (ADR 0003).
5. **Dossiê (E6):** o conteúdo (secções, dados e origem de cada um) é sempre decidido no servidor, de forma determinística, nunca pelo LLM. A paginação usa um único template **pdfmake** (0.3.x, corre em Node e no browser; tabelas, cabeçalhos repetidos, rodapé com páginas, Roboto com acentos portugueses). No artefacto o PDF é gerado localmente (demo e ao vivo) e sai por `downloads.save` para a folha de partilha. Na conversa, `build_dossier` gera no servidor com o mesmo template e devolve um link assinado. Se o ADR 0002 escolher Python, o servidor usa WeasyPrint ou ReportLab e o pdfmake fica só para a demo. Excluídos: Chromium headless no Railway (pesado), `window.print` (bloqueado) e PDF feito pelo Claude na conversa (não determinístico, contra "só dados em bruto"). Anexar os originais ao dossiê fica só do lado do servidor, depois da demo.
6. **Voz:** a voz é da conversa. O artefacto quase não tem campos de texto; onde houver, serve o ditado do teclado do iOS. Não usamos `dictation` nem `sample`.
7. **Sem dados de saúde no armazenamento do artefacto.** Nada de `db`/`assets`; `localStorage` só para conveniências (separador e período escolhidos). Os 4 cartões do Hoje são preferência guardada no servidor.
8. **Modo demo (E7):** um script com semente fixa (`scripts/gerar-demo`, o mesmo gerador do ADR 0004, de onde vêm as métricas Whoop e Oura) gera `demo/dataset.json` no formato exato das respostas das ferramentas MCP, validado contra os esquemas em CI. O mesmo ficheiro semeia a base de dados do servidor de demo, para a conversa e o artefacto contarem a mesma história. Conteúdo: 92 dias de Whoop e Oura (valor por fonte e média; scores proprietários separados), 2 análises de laboratórios diferentes com unidades diferentes (uma com 34 marcadores e 2 fora da referência), 8 suplementos em 3 blocos, tomas com algumas falhas, medições de tensão e 3 mudanças de suplementos. A narrativa é desenhada, não aleatória: o magnésio passa para a noite e a HRV cai três dias seguidos, e o último dia reproduz os números do fluxo 1 (recuperação 64, sono 7h12, HRV 58, FC 52). As datas são relativas e ancoradas a "hoje" ao carregar, para a demo nunca parecer desatualizada. Tudo inventado; nenhum dado real.
9. **Gráficos:** Chart.js 4 com o plugin de anotações (ambos no cdnjs) para as linhas verticais das mudanças de suplementos.
10. **Primeiro dia: teste num iPhone real** (app do Claude e Safari) com um artefacto mínimo: abrir na app; `mcp` com consentimento; upload de um PDF de 5 MB; `downloads.save` de um PDF; ditado do teclado; "Adicionar ao ecrã principal"; repetir no iPad. O resultado fecha os dois pontos "por confirmar" da secção 11.

Porquê: a opção B não existe; a C e a D pagam autenticação web para resolver problemas que ainda não provámos ter; a A é a única em que a demo de Natal já é o produto final com outra fonte de dados.

## Consequências

Fica mais fácil:
- A demo não depende do servidor, do conector nem do plano da conta (exceto o botão do PDF).
- Sem login nosso nos ecrãs; as confirmações de escrita são as nativas.
- Passar a PWA ou app própria: troca-se a fonte de dados, os ecrãs ficam.

Fica mais difícil ou passa a ser obrigação:
- O artefacto final tem de ser publicado **na conta do utilizador** (quem vem de fora não tem `mcp` nem `downloads`); passa a ser um passo do setup.
- O conector tem de se chamar exatamente "Health Hub" e não pode ser renomeado nem duplicado (o artefacto encontra-o pelo nome).
- Pedidos ao ADR 0002, já refletidos lá: ferramentas de leitura com `readOnlyHint: true` e esquema de saída; respostas agregadas e pequenas (1 ano em médias, não em bruto); novas ferramentas `upload_document` e `get_dossier_data`; corpo de pedido até cerca de 22 MB (16 MiB em base64); ligações assinadas de curta duração, servidas pela API e não pelo bucket (ADR 0003).
- Os ficheiros enviados pelo "+" passam em trânsito pela plataforma da Anthropic (não pela conversa), e as respostas MCP ficam em cache no browser do dispositivo.
- Se os conectores em artefactos não funcionarem dentro da app iOS, o modo ao vivo abre-se no Safari com "Adicionar ao ecrã principal"; se nem aí, avançamos para a opção D ou C.
- A vista "1a" na demo mostra só 3 meses (parâmetro do script, se quisermos mais).

Adiamos:
- Página de upload no servidor e PWA (opções D e C).
- Originais em anexo no dossiê.
- A "tarefa agendada que atualiza o artefacto" do documento: deixa de ser precisa, o artefacto lê ao vivo.
- Conectores interativos (MCP Apps, UI servida pelo nosso servidor dentro da conversa): a documentação sobre mobile é contraditória; reavaliar depois da demo.

## Perguntas para o Salvador

1. Qual é o plano da conta Claude onde o Health Hub vai correr (Free, Pro, Max, Team)? Os dados ao vivo no artefacto exigem Pro ou superior.
2. A demo de 24/12 é mostrada na conta e no iPhone do utilizador final, ou numa conta e num dispositivo nossos? (O botão do PDF e os dados ao vivo só funcionam para o dono do artefacto.)
3. Podemos publicar o artefacto com sessão iniciada na conta dele (presencialmente, no setup), ou a conta pode ser adicionada a uma organização Team nossa?
4. Que modelos e versões tem (iPhone, iPad, iOS/iPadOS) e a app do Claude está instalada e atualizada nos dois?
5. Os PDFs de análises e exames que recebe costumam passar os 15 MB (por exemplo, exames de imagem)?

## Fontes

Consultadas a 2026-12-14.

- [What are artifacts and how do I use them? (Centro de Ajuda Claude)](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them): planos, iOS/Android, conectores "on web and desktop", armazenamento, uploads, artefactos legacy.
- [Share session output as artifacts (docs Claude Code)](https://code.claude.com/docs/en/artifacts): conectores MCP em artefactos, consentimento por quem vê, downloads, CSP, 16 MiB, partilha.
- [Third-party hosts for artifact fonts and libraries (docs Claude Code)](https://code.claude.com/docs/en/network-config#third-party-hosts-for-artifact-fonts-and-libraries): CDNs permitidas.
- [Add a connector that isn't in the directory (docs Claude)](https://claude.com/docs/connectors/custom/remote-mcp): conectores personalizados por plano, autenticação, permissões por ferramenta.
- [Use interactive connectors in Claude (Centro de Ajuda)](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude): MCP Apps e disponibilidade.
- [Build artifacts (blog Claude)](https://claude.com/blog/build-artifacts): datas (apps móveis a 21/07/2025; MCP e armazenamento a 21/10/2025).
- Contrato de runtime dos artefactos 0.2.110, lido pelo conector de artefactos do Claude (guia "pages" e capacidades `mcp`, `downloads`, `dictation`, `assets`); sem link público. Daqui vêm os limites de 16 MiB e 1 MiB, `response_too_large`, a folha de partilha no iOS e o ditado só em Chromium.
- [pdfmake 0.3 (documentação)](https://pdfmake.github.io/docs/0.3/) e [versão no cdnjs](https://api.cdnjs.com/libraries/pdfmake?fields=version,latest) (0.3.16).
- [Chart.js no cdnjs](https://api.cdnjs.com/libraries/Chart.js?fields=version,latest) (4.6.3) e [chartjs-plugin-annotation no cdnjs](https://api.cdnjs.com/libraries/chartjs-plugin-annotation?fields=version,latest) (3.1.0).
- [Documento de requisitos v2](../Health%20Hub%20-%20Documento%20completo%20v2.pdf) (14/12/2026), secções 4, 7, 8 e 11.

Widgets do Claude (consultadas a 2026-12-15):

- [Make your own phone widgets with Claude (artigo do Claude, 14/12/2026)](https://claude.com/resources/articles/make-widgets): o artigo enviado pelo Salvador. Beta em Pro, Max e Ultra; iOS 26.4 ou Android 12; um conector ou websites aprovados; atualização de 15 a 60 minutos e pausa aos sete dias; "most health and finance connectors aren't supported"; sem partilha.
- [Ask Claude for a Home Screen widget (changelog, 14/12/2026)](https://claude.com/changelog/home-screen-widgets-from-claude): data de lançamento, plataformas e planos.
- [Make your own Home Screen widgets with Claude for iOS (Centro de Ajuda)](https://support.claude.com/en/articles/18999074): criação, "Allow", "Can read and make changes", lista do que um widget não pode usar e a exceção do conector adicionado pelo próprio, "Can't reach", limite de 30 pedidos ao Claude por dia, StandBy, CarPlay e ecrã bloqueado do iPad, valores privados, dados no dispositivo, retenção, tarefas agendadas, sem partilha.
- [Make your own home screen widgets with Claude for Android (Centro de Ajuda)](https://support.claude.com/en/articles/18999073-make-your-own-home-screen-widgets-with-claude-for-android): só para comparar ("Tap again" nas ações de apagar; texto até 500 caracteres).
- [Schedule recurring tasks in Claude Cowork (Centro de Ajuda)](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork): tarefas agendadas correm remotamente, de hora a hora no mínimo; comportamento com ferramentas em "Always ask".
- [Use interactive connectors in Claude (Centro de Ajuda)](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude), já listada acima, relida a 2026-12-15: não fala de widgets do ecrã principal.

Não verificado nesta research: nada foi testado num dispositivo. As páginas foram lidas por leitura automática, que resume; as citações foram pedidas à letra, mas convém confirmá-las na página antes de as usar fora deste ADR. As páginas de ajuda não mostram data ("Updated today"). Ficam por confirmar no teste os pontos (a) a (f) de "O que não está documentado".
