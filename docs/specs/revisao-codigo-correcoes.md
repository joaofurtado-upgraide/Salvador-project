# Spec: Correções da revisão de código de 21/12/2026

- Estado: **Pedida pelo João a 21/12/2026.** Ele pediu "as falhas mais necessárias, até 5, com spec, e corrigi-las". A escolha das 5 foi do agente.
- Data: 2026-12-21
- Origem: revisão completa com 8 agentes Haiku (batedores por área) e um revisor Fable. Foram 22 achados confirmados: nenhum crítico, 1 alto, 8 médios e 13 baixos.
- Critério de escolha: primeiro o que viola uma regra do produto, depois o que leva a dados de saúde errados ou incompletos sem aviso, depois o que obriga o utilizador final a voltar a fazer login (memória "fricção mínima"), e por fim o que perde dados de operação sem recuperação.

Valem as regras globais das specs anteriores: PT-PT, escrita só com `runWrite`, nada de dados de saúde em logs, sem rede nos testes e sem commits.

## As 5 correções

| # | Achado | Gravidade | Porquê esta |
|---|---|---|---|
| C1 | `search_archive` devolve números de análises (também de documentos por confirmar e rejeitados) | alto | Viola "valores numéricos vêm de SQL, não do RAG" e "factos só o que ele confirmou" |
| C2 | Página de um lote que chega durante a leitura nunca é lida | médio | Ele confirma umas análises incompletas sem saber |
| C3 | Documento confirmado sem marcadores aparece como "extraídos por confirmar" | médio | Estado falso que o modelo não consegue resolver |
| C4 | Refresh token rotativo da Whoop trocado dentro da transação | médio | Uma falha depois do HTTP obriga a novo `oauth:connect` com o utilizador final |
| C5 | Backup (03:30) e fecho do dia (05:00) não recuperam se a janela falhar | médio | Dia sem backup; dia de tomas sem `no_answer` para sempre |

A C4 começou por ficar adiada e foi implementada depois, na mesma revisão (ver a secção C4).

Ficam de fora, para depois: o guarda da frase do dia (#7), o "hoje" congelado no artefacto (#8), o rótulo do resumo (#9), o arredondamento do desvio de temperatura (#6) e os 13 achados baixos.

---

## C1: `search_archive` sem números em análises nem em documentos rejeitados

`server/src/domain/archive.ts`, `excerto()`.

1. Quando o hit é um documento do tipo `analises` ou um documento `rejected`, o excerto devolvido (destaque do texto, resumo ou início do corpo, em qualquer dos ramos) passa por `semNumeros` (`rag/chunk.ts`). As marcas de destaque que ficam vazias («») saem.
2. O resto não muda: título, tipo, data, estado e `snippet_source`.
3. Notas e outros tipos de documento mantêm os números, porque não são valores de análises.

**Teste (integração, Postgres real, `test/mcp/archive-review.test.ts`):** três documentos com o mesmo corpo ("Xantelasma… LDL 310 mg/dL…"): uma análise `pending`, um relatório `rejected` e um relatório `confirmed`. Com um relatório rejeitado em vez de uma segunda análise, as duas condições (tipo e estado) são testadas em separado. `search_archive("xantelasma")` devolve os três. Os snippets da análise e do rejeitado não têm dígitos nem marcas vazias. O relatório confirmado continua a mostrar o 310. Quando o termo só aparece no resumo, o excerto do resumo também sai sem números.

## C2: página tardia de um lote obriga a ler de novo

`server/src/domain/documents.ts`, `recordReading`; `server/src/domain/originals.ts`.

1. Em `recordReading`, dentro da transação e depois da verificação do lease, contam-se as páginas atuais do lote (`id = $1 or batch_primary_id = $1`). Se forem mais do que as `page_count` lidas, o resultado é descartado (`discarded: true`), o documento fica como estava (`unread` ou `read_error`) e o lease fecha-se. O contador de tentativas recua uma, nunca abaixo de 1, porque a tabela exige `attempts > 0`. O job seguinte relê o lote com todas as páginas, depois da janela de sossego de 2 minutos.
2. Em `originals.ts`, quando chega uma página para um principal em `read_error`, as tentativas voltam ao valor inicial, tal como já acontece para `pending`, para a página nova dar direito a uma leitura. Isto vale também para um lease expirado de uma leitura abandonada.
3. Em `originals.ts`, o estado do principal lê-se com `for update`. Assim serializa com o `recordReading`, que bloqueia a mesma linha antes de contar as páginas, e uma das duas transações vê sempre a outra.

**Testes (integração):** (a) com o lease na mão, entra uma página nova antes do `recordReading`: o resultado é descartado, o estado continua `unread` e o documento volta a ser reclamável; (b) na 3.ª tentativa, a página tardia devolve a tentativa e o lote volta a ser reclamável; (c) um principal em `read_error` com as tentativas esgotadas volta a ser reclamável quando chega uma página.

## C3: documento confirmado não mostra a extração como "por confirmar"

`server/src/domain/archive.ts`, `getDocument`.

1. Os marcadores da extração só se mostram como `extraidos_por_confirmar` quando o estado é `pending`. Um documento `confirmed` sem marcadores confirmados devolve `markers_source: "nenhum"`.
2. Fica de fora (ver "Pontos em aberto"): um caminho para aceitar mais tarde os marcadores deixados de fora.

**Teste (integração):** o estado é montado por SQL: uma extração com um marcador assinalado e o documento `confirmed` sem marcadores em `lab_marker`. É o que deixa um `confirm_document` sem `accept_flagged`. `get_document` devolve `markers_source = "nenhum"`, nenhum marcador e `extraction_id` nulo.

## C4: a auditoria do refresh não pode desfazer os tokens novos

Implementada a 21/12/2026. O João aprovou a opção recomendada, a (a). O que ficou foi uma variante diferente, e depois ele pediu também o resgate (ponto 4). O ponto 4 cobre o caso em que a variante era pior do que a (a).

**Primeira tentativa, revertida:** gravar os tokens noutra ligação, em autocommit, com o advisory lock ainda na transação. Bloqueia com o pool cheio: as transações à espera do lock ocupam as ligações, e a escrita fica à espera de uma ligação livre. O teste "nunca faz dois refresh em paralelo" (6 pedidos, pool de 4) ficou preso.

**O que ficou** (`server/src/domain/connections.ts`, `getFreshAccessToken`):

1. O advisory lock, o pedido de refresh e o UPDATE dos tokens continuam numa só transação, numa só ligação. O commit grava os tokens novos.
2. A linha `ok` da auditoria sai dessa transação (`skipOkAudit`) e grava-se depois do commit. Se falhar, regista-se só `audit.write_failed` no log, e a chamada devolve o token novo. As falhas e as rejeições continuam auditadas pelo `runWrite`.
3. Não há segunda ligação, por isso não há o bloqueio da primeira tentativa.
4. **Resgate (extensão pedida pelo João a 21/12/2026):** se a transação falhar depois de a marca ter respondido ao refresh (ligação perdida, UPDATE ou commit falhados), os tokens novos gravam-se numa ligação nova, quando a da transação já foi libertada. Nunca se segura uma ligação à espera de outra. O resgate corre com o mesmo advisory lock do refresh. Assim, um refresh concorrente que leu o token antigo acaba antes dele, e o resgate corrige o `needs_relogin` que esse refresh deixou, ou começa depois e já lê os tokens novos.
   - O resgate só grava se o refresh token guardado ainda for o que foi usado. Assim, uma ligação refeita entretanto pelo operador não é pisada.
   - O estado volta a `connected`, porque estes tokens são os válidos, mas só a partir de `connected` ou de `needs_relogin`. Uma ligação posta em `disconnected` não é resgatada.
   - Com o resgate bem-sucedido, a chamada devolve o token novo, e o log regista `connection.tokens_rescued`, sem valores. A auditoria fica com a linha `error` da transação falhada e uma linha `ok` do resgate (campos de tokens e `status`).

**Diferença para a opção (a):** a (a) previa o lock de sessão numa ligação dedicada, com o HTTP fora da transação, e obrigava a acrescentar uma operação nova à interface `Db`.
- **A variante é melhor num caso:** cobre a falha da auditoria.
- **A variante, sem o resgate, era pior noutro:** a ligação fica em transação aberta durante o pedido HTTP. Se essa ligação caísse entre a resposta do refresh e o commit, os tokens novos perdiam-se. O resgate do ponto 4 cobre esse caso.

**Testes (integração):**
- Com todas as escritas no `audit_log` a falhar, o refresh devolve o token novo e grava-o, e a chamada seguinte usa-o sem novo refresh. Falhava antes da correção.
- Com o UPDATE da transação a falhar, o resgate grava os tokens e a chamada seguinte não faz novo refresh.
- Uma ligação posta em `needs_relogin` entretanto é resgatada e volta a `connected`. Uma posta em `disconnected` não é resgatada, e o erro original sobe.
- Um refresh concorrente com o token antigo, à espera do lock, recebe `invalid_grant`, e a ligação acaba `connected` com os tokens resgatados. Sem o lock no resgate, o teste falha sempre.
- Se a ligação mudou entretanto, o resgate não a pisa.
- Um refresh normal continua a deixar a linha `ok` com os nomes dos campos, sem valores.

## C5: backup e fecho do dia recuperam no próprio dia

`server/src/jobs.ts`.

1. `dueJobs`: o `backup` é devido das 03:30 às 04:45 de Lisboa e o `close_day` das 05:00 às 06:15. Antes valiam só na primeira janela. A guarda que já existe ("já há `ok` hoje → `already_done`") impede repetições. A janela termina onde começa a tarefa seguinte, em vez de ir até ao fim do dia. Assim um job em falta não aparece em todas as execuções do dia (seriam 80 linhas de log por dia e resultados a mais nos outros jobs). Uma falha de mais de 6 janelas seguidas fica coberta pelo ponto 3 no caso do fecho, mas não no do backup.
2. Teto de custo: com 3 erros no dia de Lisboa, o job não volta a tentar nesse dia (o mesmo limite da frase do dia).
3. O `close_day` fecha os dias que ficaram por fechar desde o último `ok` (o `ok` do dia D fechou D-1), até ontem e no máximo 7 dias. Sem nenhum `ok` anterior (instalação nova), fecha só ontem. Nunca se criam `no_answer` em dias em que o fecho não tinha de correr. Um suplemento com `started_on` no passado não ganha linhas retroativas. O `on conflict do nothing` mantém a idempotência.

**Testes:** unitários, com o `dueJobs` a partir da hora e na mudança da hora (mantendo os casos de março e outubro); de integração, com o backup falhado às 03:30 que corre às 03:45, 3 erros que param as tentativas, e o fecho dos dias perdidos (limite de 7 dias quando o último `ok` é antigo; só os dias em falta quando é recente).

## Pontos em aberto (para o João)

- C3: aceitar marcadores deixados de fora depois da confirmação (hoje não há caminho). É uma funcionalidade nova, não uma correção.
- C5: o `close_day` recupera no máximo 7 dias perdidos. Uma falha mais longa continua a precisar de intervenção. O backup só recupera dentro da janela das 03:30 às 04:45.
- C4: com o resgate, perdem-se os tokens novos em três casos.
  - A base de dados não aceita a escrita na ligação nova logo a seguir.
  - O processo morre entre a resposta da marca e o resgate.
  - O operador pôs a ligação em `disconnected` entretanto (aqui é de propósito).
