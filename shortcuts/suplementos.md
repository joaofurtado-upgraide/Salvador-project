# Atalho "Suplementos"

Lembra os suplementos de hora a hora e regista "Tomei" ou "Não tomei". O servidor decide tudo (o que está pendente, os atrasos, as repetições): o Atalho só mostra o que o servidor manda.

Os nomes das ações estão como aparecem na app Atalhos em português. Se a tua versão do iOS usar outro nome, procura pela ação equivalente. **Nunca escrevas o token neste ficheiro nem em capturas de ecrã.**

## O que precisas

- O endereço do servidor (`https://<domínio da api>`), que é o mesmo do conector.
- O token dos Atalhos (`hh_sc_…`), guardado no cofre do João (ver `shortcuts/README.md`).

## Parte 1. Testar o token

1. Abre a app **Atalhos** e toca em **+** para criar um atalho. Dá-lhe o nome `Teste Health Hub`.
2. Acrescenta a ação **Obter conteúdo do URL**.
   - URL: `https://<domínio da api>/v1/ping`
   - Toca em **Mostrar mais**. Método: **GET**.
   - Em **Cabeçalhos**, toca em **Adicionar novo cabeçalho**: chave `Authorization`, texto `Bearer ` seguido do token.
3. Acrescenta **Obter valor do dicionário**: valor para a chave `message`, no **Conteúdo do URL**.
4. Acrescenta **Mostrar notificação** com o resultado.
5. Corre o atalho. Esperado: a notificação diz `Health Hub ligado.`. Se disser outra coisa, o token ou o endereço estão mal.

## Parte 2. O Atalho "Suplementos" (pergunta ao servidor e regista a resposta)

Cria um atalho novo com o nome **Suplementos**. Ele serve para as duas situações: as automações de hora a hora (modo `auto`) e a voz (modo `manual`). Para isso, começa por perguntar de onde vem:

1. **Texto**: escreve `auto`. Depois **Definir variável** `origem`.
   (Na Parte 4 explica-se como a Siri o chama com `manual`.)
2. **Obter conteúdo do URL**
   - URL: `https://<domínio da api>/v1/due?source=` seguido da variável `origem`.
   - Método: **GET**.
   - Cabeçalhos:
     - `Authorization`: `Bearer ` seguido do token.
     - `X-Device-Time`: acrescenta a variável **Data atual** e, em cima dela, toca para escolher **Formato de data: ISO 8601** (tem de levar o fuso, por exemplo `2026-12-14T09:00:07+00:00`).
     - `X-Shortcut-Version`: `1`.
3. **Obter valor do dicionário**: valor para a chave `prompts`, no resultado do passo anterior. (Uma lista; vazia quando não há nada.)
4. **Repetir com cada item** de `prompts`. Dentro do ciclo:
   1. **Obter valor do dicionário**: chave `message` do **Item a repetir**. **Definir variável** `mensagem`.
   2. **Obter valor do dicionário**: chave `prompt_id` do **Item a repetir**. **Definir variável** `prompt`.
   3. **Mostrar notificação**: título `Suplementos`, corpo a variável `mensagem`. É o primeiro passo do aviso: fica no ecrã bloqueado, com som.
   4. **Escolher do menu**, com o aviso `mensagem` e duas opções, **Tomei** e **Não tomei**.
   5. Dentro de **Tomei**: ação **Obter conteúdo do URL**
      - URL: `https://<domínio da api>/v1/intake`
      - Método: **POST**.
      - Cabeçalhos: os mesmos três do passo 2 (`Authorization`, `X-Device-Time`, `X-Shortcut-Version`).
      - **Corpo do pedido: JSON**, com dois campos de texto: `prompt_id` = variável `prompt`; `answer` = `taken`.
   6. Dentro de **Não tomei**: igual, mas `answer` = `not_taken`.
   7. Depois do **Fim do menu**: **Obter valor do dicionário** com a chave `message` do resultado do pedido e **Mostrar notificação** com esse texto. O servidor responde com frases prontas, como `Registado: manhã tomada.` ou `Fica para mais tarde. Volto a lembrar às 15h.`.
5. Fim do ciclo. Quando não há nada para tomar, a lista é vazia e o atalho termina em silêncio.

Em **Detalhes do atalho** desliga **Mostrar no ecrã principal** só se não o quiseres lá; em qualquer caso ativa **Permitir execução em modo bloqueado**, se a opção aparecer, para o aviso funcionar com o iPhone bloqueado. O menu pode só aparecer quando desbloqueares o iPhone: é por isso que o aviso tem dois passos.

Se o servidor devolver um erro (`ok` falso), o atalho não faz nada de especial: o servidor trata de tudo no pedido seguinte. Um aviso antigo dá a mensagem `Este aviso já expirou.`, e é normal.

## Parte 3. As 17 automações de hora a hora

O servidor decide o que há para tomar; as automações só têm de perguntar de hora a hora, das 07:00 às 23:00 (17 horas).

Para cada hora, em **Automação**:

1. Toca em **+** e escolhe **Hora do dia**.
2. Define a hora (`07:00`, `08:00` … `23:00`) e **Repetir: Diariamente**.
3. Toca em **Seguinte**, escolhe a ação **Executar atalho** e seleciona **Suplementos**.
4. Escolhe **Executar imediatamente** (não **Pedir antes de executar**) e desativa **Notificar ao executar**.
5. Guarda.

São 17 automações, de `07:00` a `23:00`.

O servidor guarda a hora do último pedido: se passarem mais de 3 horas sem pedidos entre as 07:00 e as 23:00, o Claude diz que os lembretes do iPhone pararam.

## Parte 4. "Siri, suplementos" (pedido manual)

Quando um aviso se perdeu, pede tudo o que está pendente hoje:

1. Duplica o atalho **Suplementos** e chama-lhe **Suplementos agora** (dois atalhos com nomes diferentes, para não os confundir).
2. No passo 1 do atalho novo, em vez de `auto`, escreve `manual`.
3. Diz "Siri, suplementos agora" ou toca no atalho no ecrã principal.

Com `manual`, o servidor devolve todos os suplementos pendentes do dia, sem olhar para os atrasos do lembrete, e as respostas gravam-se da mesma forma. Os avisos manuais não adiam nem antecipam os lembretes automáticos.

## Se algo não funcionar

| Sintoma | O que ver |
|---|---|
| A notificação do teste diz outra coisa | Endereço ou token errados (um `401` não tem `message` de sucesso). |
| Nunca aparece nada | Pode ser que não haja nada pendente; corre `Suplementos agora` (manual). |
| O menu não aparece | Desbloqueia o iPhone; a notificação já avisou. Confirma o modo de Foco. |
| `Este aviso já expirou.` | Normal: o aviso era de ontem. |
