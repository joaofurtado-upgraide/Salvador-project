# Atalhos do iPhone

Os Atalhos falam com o servidor pelo REST `/v1` (contrato em `docs/adr/0006-atalhos-iphone.md`). O Atalho não decide nada: mostra o texto que o servidor manda e devolve a resposta.

| Ficheiro | O que é |
|---|---|
| `instalar.md` | **Começar aqui.** Gerar os Atalhos por comando, assiná-los num Mac e instalá-los; lista do dia do setup. |
| `instalar-no-mac.sh` | Assina e abre os Atalhos gerados. |
| `suplementos.md` | Como montar o Atalho "Suplementos" (lembretes de hora a hora e "Siri, suplementos"), passo a passo. |
| `guardar.md` | Como montar o Atalho "Guardar no Health Hub" (folha de partilha: PDF e fotografias de análises), passo a passo. |

## Token

O token dos Atalhos é diferente da chave do conector e só vale em `/v1`.

1. `pnpm --filter @health-hub/server key:new --kind shortcuts` imprime o token (`hh_sc_…`) e o hash.
2. O hash vai para `SHORTCUTS_TOKEN_SHA256` na `api` (um segundo hash, separado por vírgula, serve para a rotação). Sem esta variável o servidor recusa arrancar em `staging` e `production`.
3. O token vai para o cofre do João e para o cabeçalho `Authorization` do Atalho. **Nunca fica neste repositório**, nem em capturas de ecrã partilhadas.
4. Limite: 120 pedidos por hora por token (as 17 automações usam cerca de 17).

Para testar o token no iPhone, o Atalho pode chamar `GET /v1/ping`: responde `Health Hub ligado.`

## Como o servidor decide

- **Hora e dia locais:** Europe/Lisbon. Se vier `X-Device-Time` válido (ISO 8601 com fuso), usa-se só o desvio desse fuso; o instante é sempre o do servidor.
- **`GET /v1/due?source=auto`** (omissão): devolve o que está pendente e já passou da hora do bloco, respeitando o atraso do lembrete de cada suplemento. O servidor regista cada aviso emitido; repetir o pedido na mesma hora dá o mesmo `prompt_id`.
- **`GET /v1/due?source=manual`**: devolve tudo o que está pendente hoje, sem olhar para atrasos. Não conta para os atrasos.
- **`POST /v1/intake`** `{prompt_id, answer: taken|not_taken, answered_at?}`: grava as tomas do aviso. Repetir não grava de novo (`replayed: true`). Um aviso de outro dia dá `404` com `error.code = "prompt_expired"`.
- **05:00:** o que ficou sem resposta no dia anterior passa a "sem resposta".
