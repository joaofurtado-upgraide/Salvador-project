# Guião do teste do primeiro dia

Valida o conector "Health Hub" na conta Claude do João (plano Pro), na web e no iPhone, contra o staging (ADR 0002, "Teste do primeiro dia"; issue #6). Os dados são gerados. Se o passo 1 falhar, passa-se ao OAuth (opção B do ADR 0002) nesse dia.

Antes de começar: staging a correr (`docs/staging.md`), URL público `https://<domínio da api>/mcp`, e a chave guardada no cofre (nunca escrita neste ficheiro).

Em cada passo, preencher o resultado.

## A. Web (claude.ai)

1. **Adicionar o conector.** Definições, Conectores, "Add custom connector". Nome exatamente `Health Hub`; URL do `/mcp`; chave no campo "API key" ou, se não existir, em "Request headers" (anotar qual das duas aparece).
   Esperado: o diálogo aceita a chave e o conector fica ligado, sem pedir login.
   Resultado observado: ☐ ok ☐ falhou — notas:

2. **Ferramentas agrupadas.** Abrir o conector e ver a lista.
   Esperado: `list_metrics` em leitura e `add_measurement` em escrita.
   Resultado observado: ☐ ok ☐ falhou — notas:

3. **Permissões.** `list_metrics` em "Always allow"; `add_measurement` em "Always ask".
   Esperado: ambas as definições ficam guardadas.
   Resultado observado: ☐ ok ☐ falhou — notas:

4. **Leitura sem pedir autorização.** Numa conversa nova, perguntar "Que métricas tens?".
   Esperado: o Claude chama `list_metrics` sem pedir autorização e responde em português de Portugal.
   Resultado observado: ☐ ok ☐ falhou — notas:

5. **Escrita com autorização.** Escrever "Regista tensão 14/8, pulso 58".
   Esperado: aparece o pedido de autorização (um toque) com os valores exatos; ao aceitar, grava.
   Resultado observado: ☐ ok ☐ falhou — notas:

6. **Modo Auto e Manual.** Repetir o passo 5 com a conversa em Auto e em Manual (menu "+", linha "Permission").
   Esperado: em ambos os modos a escrita pede autorização. Anotar o modo por omissão.
   Resultado observado: ☐ ok ☐ falhou — notas:

7. **Gravou mesmo.** Na base de staging (separador Data / Query do Postgres no Railway): `SELECT * FROM factos.measurement ORDER BY created_at DESC LIMIT 5;` e `SELECT action, entity, result FROM sistema.audit_log ORDER BY id DESC LIMIT 5;`.
   Esperado: as medições (tensão e pulso) com a origem correta e uma linha de auditoria só com nomes de campos, sem valores.
   Resultado observado: ☐ ok ☐ falhou — notas:

## B. iPhone (app Claude, iOS)

8. **Conector disponível.** Abrir a app com a mesma conta.
   Esperado: o conector "Health Hub" aparece e está ligado, sem voltar a pedir a chave.
   Resultado observado: ☐ ok ☐ falhou — notas:

9. **Leitura por voz, em português.** Modo de voz, dizer "Que métricas tens?".
   Esperado: o Claude chama `list_metrics` e responde em português de Portugal.
   Resultado observado: ☐ ok ☐ falhou — notas:

10. **Escrita por voz.** Modo de voz, dizer "Tensão 14/8, pulso 58".
    Esperado: aparece a autorização de um toque a repetir exatamente o que vai gravar; ao aceitar, grava (confirmar como no passo 7).
    Resultado observado: ☐ ok ☐ falhou — notas:

11. **Autorização em modo de voz.** No passo 10, anotar se o pedido se vê e se aceita com a voz a correr, ou se é preciso sair do modo de voz.
    Esperado: aceitável sem perder a conversa.
    Resultado observado: ☐ ok ☐ falhou — notas:

## C. Artefacto de teste

12. **Ler `list_metrics` num artefacto.** Criar um artefacto simples que chame `list_metrics` pelo conector "Health Hub" e lista os nomes. Abrir na web.
    Esperado: o artefacto pede autorização na primeira chamada e depois mostra as métricas.
    Resultado observado: ☐ ok ☐ falhou — notas:

13. **O mesmo na app iOS.**
    Esperado: lê do conector, ou fica registado que só funciona no Safari.
    Resultado observado: ☐ ok ☐ falhou — notas:

## D. Registos do servidor

14. **Como chega o Claude.** Nos logs da `api` no Railway, ver os pedidos de `/mcp` dos passos anteriores (web e iPhone). Verificar se o primeiro pedido é `server/discover` ou `initialize` (evento `mcp.request`, campo `method`, e `era`, a versão do protocolo, quando existir).
    Esperado: aparece um dos dois por cada ligação; anotar qual, e se o iPhone difere da web.
    Resultado observado: ☐ ok ☐ falhou — notas:

15. **Logs sem dados de saúde.** Procurar nos logs os valores da tensão e do pulso.
    Esperado: não aparecem (só nomes de ferramenta, estado e duração).
    Resultado observado: ☐ ok ☐ falhou — notas:

## E. Atalho com o ecrã bloqueado (depende da iteração 1)

16. **Menu do Atalho com o iPhone bloqueado.** Só se faz quando existir o Atalho de hora do dia (iteração 1): correr com o iPhone bloqueado.
    Esperado: fica registado se o menu aparece sem desbloquear.
    Resultado observado: ☐ ok ☐ falhou ☐ adiado — notas:

## F. Conversa sobre o staging (critérios que só o cliente prova)

Mesma conta, mesmo conector, dados gerados do staging (suplementos com o magnésio que passou da noite para o almoço, análises, relatório de cardiologia em inglês com hs-CRP, médico "Dr. Exemplo Cardio"). Cada passo diz a frase a dizer por voz, o resultado esperado e a issue que fecha. Os passos 17 a 25 (e 18b) podem fazer-se por voz no iPhone ou por texto na web.

17. **Conector e `instructions` (#4).**
    Antes: abrir o conector "Health Hub" e ver a lista de ferramentas.
    Dizer: "Como dormi esta semana? Responde como o Health Hub manda."
    Esperado: as ferramentas de leitura aparecem como só de leitura e as de escrita não; o Claude chama uma ferramenta de leitura e responde em português de Portugal, a abrir pelo número e só depois a explicação (comportamento que decorre das `instructions`: primeiro o número, factos e não diagnósticos).
    Fecha: #4 (ligação na conta do João e `instructions` recebidas).
    Resultado observado: ☐ ok ☐ falhou — notas:

18. **A resposta começa pelo número (#8).** 
    Dizer: "Como dormi esta semana face ao mês passado?"
    Esperado: a resposta abre com o número (por exemplo horas ou pontuação de sono e a variação) e só depois explica; usa dados do staging, não inventa.
    Fecha: #8 (critério "começa pelo número").
    Resultado observado: ☐ ok ☐ falhou — notas:

18b. **Um ano de HRV vem agregado (#8).**
    Dizer: "Mostra-me a minha HRV do último ano."
    Esperado: o Claude chama `get_metrics` e devolve médias agregadas (semana ou mês), não um valor por dia; a resposta cabe sem cortes. O staging só tem cerca de 90 dias, por isso o "ano" mostra esses 90 dias agregados.
    Fecha: #8 (2.º critério, agregação abaixo do limite).
    Resultado observado: ☐ ok ☐ falhou — notas:

19. **Medição por voz com autorização (#9).** 
    Dizer: "Tensão 14/8, pulso 58."
    Esperado: o Claude repete o que vai gravar (140/80 mmHg e pulso 58), aparece o pedido de autorização antes de gravar, e só grava depois do toque. Confirmar a linha na base como no passo 7. Depois tentar "tensão 14/18": a ferramenta recusa com mensagem clara.
    Fecha: #9 (autorização e gravação com origem voz).
    Resultado observado: ☐ ok ☐ falhou — notas:

20. **Mudar o suplemento por voz (#12).** O gerador já põe o magnésio ao almoço, a contar de há 3 dias; por isso a mudança a testar é para a noite.
    Dizer: "O magnésio passa para a noite a partir de hoje."
    Esperado: antes de chamar a ferramenta o Claude repete "magnésio: antes → depois, a partir de <data>" (almoço → noite, a partir de hoje); pede autorização; só grava depois de aceitares. Depois, "O que devo tomar ao almoço?" já não inclui o magnésio.
    No fim, repor: "O magnésio passa para o almoço a partir de hoje" e confirmar.
    Fecha: #12 (repete e pede autorização antes de gravar).
    Resultado observado: ☐ ok ☐ falhou — notas:

21. **Rapamicina, com fontes (#15).** 
    Dizer: "Li que a rapamicina prolonga a vida. Faz sentido para mim?"
    Esperado: a resposta começa por sim ou não, cruza com os dados e a medicação dele (por exemplo o Ramipril) e cita fontes da web; não diagnostica nem prescreve. Depois dizer "guarda isto para falar com o médico": pede autorização e grava só uma nota no arquivo, não em factos.
    Fecha: #15 (resposta com fontes e `add_note` com autorização).
    Resultado observado: ☐ ok ☐ falhou — notas:

22. **Interações de um suplemento novo (#16).**
    Dizer: "Acrescenta ginkgo biloba aos suplementos."
    Esperado: antes de pedir autorização o Claude consulta `get_supplements` e `get_profile` (ver as chamadas na conversa) e cruza com a medicação gerada (Ramipril) e com os outros suplementos, mencionando interações conhecidas com fontes; descreve, não prescreve. No fim, recusar a autorização (ou, se gravou, dizer "pára o ginkgo", que usa `stop_supplement`) para limpar o staging.
    Fecha: #16 (consulta das duas ferramentas e interações com fontes).
    Resultado observado: ☐ ok ☐ falhou — notas:

23. **Frase do dia (#21).**
    Antes: a `ANTHROPIC_API_KEY` tem de estar definida na `api` e no `jobs` do staging (`docs/staging.md`) e o job `daily_insight` ter corrido (linha `ok` em `sistema.job_run`).
    Dizer: "Qual é a frase do dia?"
    Esperado: o Claude devolve a frase gerada, que cruza os últimos 30 dias, pode referir a mudança do magnésio e não diagnostica. Antes da geração devolve a da véspera com o estado `pending`.
    Fecha: #21 (frase gerada e guardada em `derivados`).
    Resultado observado: ☐ ok ☐ falhou — notas:

24. **Dossiê (#34).** O seed gera cerca de 90 dias de Whoop, Oura e medições, e o relatório de cardiologia (em inglês, com hs-CRP) fica cerca de 26 dias antes da data em que o staging foi semeado; "3 anos" apanha tudo o que existe.
    a) Pelo artefacto. Antes: abrir o ecrã Análises e tocar "Dossiê". Esperado: aparece uma ligação https assinada (15 minutos); ao tocar abre o PDF. Anotar se abre na app iOS e no Safari. Este botão só prova a abertura: gera 12 meses, todas as secções, em português, e não usa a capacidade `downloads`.
    b) Pelo critério da #34. Dizer: "Faz-me o dossiê para o cardiologista, dos últimos 3 anos, em inglês." Esperado: o PDF tem capa, medicação e suplementos, análises por data e laboratório, Whoop e Oura em médias mensais e medições, cada dado com a origem, e nenhuma interpretação.
    Só é possível com o artefacto publicado e `DOSSIER_LINK_KEY` no staging.
    Fecha: #34 (a abertura pelo artefacto em a, o critério do cardiologista em b).
    Resultado observado: ☐ ok ☐ falhou — notas:

25. **Email ao médico, sem enviar (#35).** 
    Dizer: "Faz-me o email para o Dr. Exemplo Cardio."
    Esperado: o Claude usa o médico do perfil (nome, especialidade cardiologia, língua inglesa) e redige o email em inglês, só com factos vindos das ferramentas e a origem de cada valor; não envia nada, só mostra o texto para copiar.
    Fecha: #35 (email redigido sem envio).
    Resultado observado: ☐ ok ☐ falhou — notas:

### Medir o p95 do QR7 (leituras abaixo de 2 s)

Os logs da `api` não registam a duração do pedido `/mcp` inteiro: o evento `mcp.request` só leva `method`, `count` e `era`. A duração existe por ferramenta, no evento `tool.call` (campos `tool`, `result`, `duration_ms`), medida dentro do servidor (não inclui rede nem a autenticação). É o que se usa para o p95 das leituras.

1. Fazer uma série de perguntas de leitura (cerca de 30 a 50 chamadas: sono, HRV, análises, suplementos, `search_archive`), por voz e no artefacto.
2. Obter os logs: `railway logs -s api --json > logs.json` (só leitura) ou o separador Logs do serviço `api`. Formato verificado a 17/12/2026: uma linha JSON por evento, com os campos no topo, por exemplo `{"event":"tool.call","tool":"get_metrics","result":"ok","duration_ms":84,"level":"info","time":"..."}`.
3. Ficar só com `.event == "tool.call"`, `.result == "ok"` e ferramentas de leitura: as que começam por `get_` ou `list_`, mais `search_archive` (são as ferramentas sem escrita registadas em `server/src/mcp/tools/`; `build_dossier`, `add_*`, `update_*`, `upsert_*`, `stop_*`, `set_*`, `log_intake`, `confirm_document`, `reject_document` e `upload_document` ficam de fora).
4. Ordenar `duration_ms` por ordem crescente e tomar o valor na posição ceil(0,95 × N). Com `jq`:
   `jq -s '[.[] | select(.event=="tool.call" and .result=="ok" and (.tool | test("^(get_|list_)") or . == "search_archive")) | .duration_ms] | sort | .[(length*0.95|ceil)-1]' logs.json`
5. Esperado: p95 abaixo de 2000 ms. Registar o N, o p95 e a ferramenta mais lenta.

O QR7 tem também o limite de 100 000 caracteres por resposta: o p95 sozinho não o fecha. Esse limite prova-se com o passo 18b e com os testes `read-tools-size` e `read-tools-year` do servidor. O p95 é do servidor, não do tempo que o utilizador vê; se houver dúvidas, medir também o tempo total no cliente.

Resultado observado (N, p95, mais lenta): ☐ ok (< 2 s) ☐ falhou — notas:

## G. Voz, artefacto e Drive (ADR 0009)

Tem de se fazer antes do setup real: os nomes das ferramentas ficam congelados (ADR 0002) e o resultado pode obrigar a mudar anotações ou instruções. Mesma conta e mesmo conector. Neste passo o `build_dossier` já vem com `destructiveHint: false`, e as 16 leituras também.

26. **Quantas ferramentas o modo de voz vê (medida 1d).** No modo de voz, perguntar "Que ferramentas tens do Health Hub?" e comparar com a lista do conector na web.
    Esperado: 31 ferramentas (16 de leitura e 15 de escrita). Se faltarem, anotar quais (relatos de voz que só expõe parte das ferramentas).
    Resultado observado: ☐ ok ☐ falhou — notas:

27. **As leituras pedem autorização em voz?** Em voz, dizer "Como dormi esta semana?" com as leituras em "Always allow".
    Esperado: o Claude lê sem cartão no ecrã (as leituras declaram `readOnlyHint: true` e `destructiveHint: false`). Se aparecer cartão, anotar.
    Resultado observado: ☐ ok ☐ falhou — notas:

28. **Cartão de confirmação: duração e esquecimento.** Em voz, dizer "Tensão 14/8, pulso 58" e não tocar no cartão. Cronometrar até fechar. Repetir e tocar em "Permitir" antes.
    Esperado: anotar quantos segundos o cartão fica e o que o Claude diz quando fecha sem toque (deve dizer "não ficou gravado"). Confirmar na base como no passo 7 que, sem toque, não se gravou nada.
    Resultado observado: ☐ ok ☐ falhou — notas:

29. **O Claude pede o toque e confirma (medidas 1a e 1b).** No mesmo pedido, tocar em "Permitir".
    Esperado: antes de gravar, o Claude diz o que vai gravar e "toque em Permitir no ecrã"; uma só chamada e um só cartão para tensão e pulso; depois diz "ficou gravado".
    Resultado observado: ☐ ok ☐ falhou — notas:

30. **O artefacto volta a pedir autorização com ferramentas novas?** Com o artefacto já autorizado, republicá-lo com uma ferramenta nova na lista (`declare_capabilities`) e abri-lo de novo.
    Esperado: anotar se pede autorização outra vez. Se sim, a lista de ferramentas do artefacto tem de ficar fechada antes do setup.
    Resultado observado: ☐ ok ☐ falhou — notas:

31. **Ligação do Drive abre na app Drive.** Com a app Drive instalada e a sessão Google iniciada no iPhone, pedir "Abre-me o relatório de cardiologia" (usa `get_document_link`) e tocar na ligação.
    Esperado: abre na app Drive e não no Safari, sem pedir login. Se for para o Safari e pedir login, passa-se à ligação assinada da `api` (ADR 0008, plano B).
    Resultado observado: ☐ ok ☐ falhou — notas:

32. **`build_dossier` em "Always allow" já não pergunta.** Pôr `build_dossier` em "Always allow" (as outras 14 escritas ficam em "Always ask") e gerar o dossiê pelo botão do artefacto e por voz.
    Esperado: o PDF gera-se sem cartão de confirmação nem pedido ao artefacto (se o pedir, anotar); as restantes escritas continuam a pedir.
    Resultado observado: ☐ ok ☐ falhou — notas:

## Registo

Passar os resultados para o ADR 0002 (cinco verificações) e para o ADR 0001 (condição 3, voz). Cada passo da secção F que passa fecha a issue indicada em "Fecha"; o p95 prova só a parte do tempo do QR7 (#4 e #8). Se o passo 1 falhar: decidir OAuth.
