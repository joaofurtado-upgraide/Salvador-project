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

## Registo

Passar os resultados para o ADR 0002 (cinco verificações) e para o ADR 0001 (condição 3, voz). Se o passo 1 falhar: decidir OAuth.
