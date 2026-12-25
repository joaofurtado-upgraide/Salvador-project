# Atalho "Guardar no Health Hub"

Guarda no Health Hub uma análise (PDF) ou fotografias de um documento, a partir da folha de partilha do iPhone. O servidor guarda o ficheiro tal como chegou, lê-o e avisa no Claude quando estiver pronto para confirmares. O Atalho não decide nada: mostra o texto que o servidor manda.

Os nomes das ações estão como aparecem na app Atalhos em português. Se a tua versão do iOS usar outro nome, procura pela ação equivalente. **Nunca escrevas o token neste ficheiro nem em capturas de ecrã.**

## O que precisas

- O endereço do servidor (`https://<domínio da api>`), o mesmo do conector.
- O token dos Atalhos (`hh_sc_…`), guardado no cofre do João (ver `shortcuts/README.md`). É o mesmo do Atalho "Suplementos".

## Criar o Atalho

1. Abre a app **Atalhos** e toca em **+**. Dá-lhe o nome `Guardar no Health Hub`.
2. Toca no ícone de definições do atalho (**i**) e ativa **Mostrar na folha de partilha**. Em **Tipos aceites**, deixa só **PDF** e **Imagens** (as fotografias do rolo e as capturas de ecrã contam como imagens).
3. Acrescenta a ação **Obter conteúdo do URL**.
   - URL: `https://<domínio da api>/v1/documents`
   - Toca em **Mostrar mais**. Método: **POST**.
   - **Cabeçalhos**: `Authorization` com o texto `Bearer ` seguido do token.
   - **Corpo do pedido**: **Formulário**. Toca em **Adicionar novo campo**, escolhe **Ficheiro**, chave `file`, e escolhe a variável **Entrada do atalho**.
4. Acrescenta **Obter valor do dicionário**: valor para a chave `message`, no **Conteúdo do URL**.
5. Acrescenta **Mostrar notificação** com esse valor.

O servidor responde `Guardado. Vou ler e aviso no Claude.` ou, se o ficheiro já tinha sido guardado, `Já existia.`. Se o PDF tiver palavra-passe, guarda-o na mesma e diz que não o consegue ler.

## Várias fotografias do mesmo documento

Seleciona as fotografias todas de uma vez e partilha-as para o Atalho: o campo `file` leva todas e o servidor trata-as como **um só documento**, pela ordem em que chegam (até 20 ficheiros e 64 MiB no total por pedido). Não precisas de mais nada.

O servidor só começa a ler 2 minutos depois da última fotografia do documento, para dar tempo a juntar as páginas todas.

## Limites e erros

- Cada ficheiro: até 25 MB. PDF, JPEG, PNG, WebP e HEIC/HEIF. O tipo é confirmado pelo conteúdo, não pelo nome.
- Outro tipo de ficheiro: `415`. Ficheiro grande de mais: `413`. Token errado: `401`.
- O limite de 120 pedidos por hora é partilhado com o Atalho "Suplementos".

## Testar

1. Partilha um PDF de teste para o Atalho. Esperado: `Guardado. Vou ler e aviso no Claude.`
2. Partilha o mesmo PDF outra vez. Esperado: `Já existia.`
