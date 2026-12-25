# Consentimento para tratamento de dados de saúde (Health Hub)

> **Rascunho, não é parecer jurídico.** Deve ser revisto por um jurista antes de ser assinado. Os pontos marcados `[A CONFIRMAR]` não estão confirmados nas decisões do projeto.

- Titular dos dados: `[NOME DO TITULAR]`
- Responsável pelo tratamento: `[RESPONSÁVEL PELO TRATAMENTO]`
- Contacto: `[CONTACTO]`
- Data: `[DATA]`

Leia este texto com calma e com a política de privacidade (`politica-privacidade.md`). Pode fazer perguntas antes de assinar.

## O que é

O Health Hub é um serviço só seu. Junta num só sítio os seus dados de saúde: relógios e anéis (Whoop e Oura), análises, suplementos e medições. Fala com o Claude, que consulta esses dados. Dá factos, não diagnósticos.

Os dados de saúde são dados especiais. Só os tratamos se disser que sim. Pode dizer que sim a uns pontos e não a outros.

## O que vamos tratar

Dados da Whoop e da Oura (sono, HRV, frequência cardíaca, temperatura, recuperação, esforço, treinos), valores de análises, os ficheiros dos documentos, suplementos e tomas, medições, notas, o seu perfil e medicação, e contactos de médicos para o dossiê.

Detalhe na política de privacidade, secção 2.

## Para que

Responder às suas perguntas, mostrar-lhe os dados, ler os seus documentos, lembrar os suplementos, gerar uma frase do dia e preparar um dossiê com tabelas para um médico. Nunca para publicidade, venda ou treino de modelos.

## Quem recebe os dados

Anthropic, Railway, Google, Whoop, Oura e, só se aceitar, Voyage AI. Para cada um: que dados e que região, na política de privacidade, secção 5.

Três coisas que deve saber antes de aceitar:

1. **O Railway não dá garantias de tratamento de dados de saúde só na UE.** O servidor e a base de dados estão na UE (Amesterdão), mas os registos técnicos ficam nos EUA, durante 90 dias, e o contrato público do Railway exclui categorias especiais de dados. Por isso cifrámos as chaves e as cópias de segurança, e não pomos dados de saúde nos registos.
2. **As conversas com o Claude passam pela Anthropic, que guarda os dados nos EUA.** Não há opção de região UE. As conversas ficam no seu histórico até as apagar; depois de apagadas, saem dos sistemas da Anthropic em até 30 dias. Isto só vale se a opção de treino da sua conta for desligada no setup (ligada, os dados podem ficar até 5 anos e pode haver treino). O responsável desliga-a no setup. Os documentos que o servidor envia à Anthropic para leitura (ponto D) também ficam guardados nos EUA e podem ser tratados noutras regiões: a Anthropic não treina modelos com eles e apaga-os ao fim de cerca de 30 dias, mas o contrato público dela, como o do Railway, não prevê categorias especiais de dados.
3. **A Oura limita nos seus termos o uso dos dados com AI e o seu armazenamento.** Não pedimos autorização à Oura. Se a Oura retirar o acesso, a sincronização da Oura pára. Os dados já guardados mantêm-se.

## Quanto tempo

Os dados ficam até pedir o apagamento. As cópias de segurança guardam 30 dias diários e 12 meses (um por mês) e saem sozinhas. Quadro completo na política, secção 7.

## Os seus pontos de decisão

Assinale **Aceito** ou **Não aceito** em cada linha. Cada ponto é independente. Se não aceitar, o responsável não liga essa parte no setup e o resto continua a funcionar.

### Obrigatório para usar o Health Hub

| Ponto | Aceito | Não aceito |
|---|---|---|
| **A. Guardar e tratar os meus dados de saúde no servidor do Health Hub** (Railway, UE; registos técnicos nos EUA) e conversar sobre eles com o Claude (Anthropic). Sem isto o serviço não funciona. | [ ] | [ ] |

### Opcionais

| Ponto | Aceito | Não aceito |
|---|---|---|
| **B. Ligar a minha conta Whoop**, copiar os meus dados da Whoop para o servidor e guardá-los. Autorizo a Whoop e o servidor a esta cópia, e a usá-los com AI para me responder. | [ ] | [ ] |
| **C. Ligar a minha conta Oura**, copiar os meus dados da Oura para o servidor e guardá-los. Sei que não há autorização da Oura e que ela pode retirar o acesso. | [ ] | [ ] |
| **D. Ler os meus documentos com a Anthropic** (API do nosso servidor): análises e outros ficheiros são enviados à Anthropic para ler valores. Só passam a factos depois de eu os confirmar. Também usa os meus dados para a frase do dia. | [ ] | [ ] |
| **E. Guardar os originais dos documentos no Google Drive** do meu Workspace, acedido pelo servidor por uma conta de serviço. | [ ] | [ ] |
| **F. Pesquisa por significado com a Voyage AI**: pedaços de texto dos documentos são enviados à Voyage AI (EUA). Por omissão a pesquisa corre só no nosso servidor e este ponto fica por ligar. | [ ] | [ ] |
| **G. Preparar um dossiê em PDF** com os meus dados em tabelas e guardar os contactos dos médicos que eu indicar. | [ ] | [ ] |

## O que pode fazer depois

- **Revogar** o consentimento, em tudo ou em cada ponto, quando quiser, sem explicar. Diga ao responsável (`[CONTACTO]`). A revogação vale daí para a frente.
- **Pedir acesso, correção, apagamento ou uma cópia** dos seus dados.
- **Queixar-se** à Comissão Nacional de Proteção de Dados (CNPD), www.cnpd.pt.

### O que acontece quando revoga

Não há botões nem interruptores por ponto. **A revogação é feita pelo responsável, à mão**, a seguir ao seu pedido, num prazo `[A CONFIRMAR]`. Ele confirma-lhe por escrito.

| Ponto revogado | O que o responsável faz |
|---|---|
| B (Whoop) ou C (Oura) | Desliga a ligação. A sincronização pára. Os dados já guardados ficam, até pedir o apagamento. |
| D (Anthropic, leitura) | Deixa de carregar documentos e, se for preciso, muda a configuração. Os já lidos ficam guardados. |
| E (Drive) | Muda a configuração dos originais. Os que lá estão são seus e continuam no seu Drive. |
| F (Voyage) | Desliga a pesquisa por significado externa. |
| G (dossiê) | Deixa de preparar dossiês. |
| A (tudo) | O serviço deixa de funcionar. Pode pedir o apagamento. |

### O que acontece quando pede o apagamento

- **Arquivo e factos:** o responsável apaga à mão, a pedido. O sistema ainda não tem um botão para isso.
- **Derivados:** apagados.
- **Originais no Drive:** apaga-os no seu Drive. Vão para o lixo e saem ao fim de 30 dias.
- **Cópias de segurança:** não se apagam uma a uma. Saem sozinhas, com um limite de 12 meses.
- O responsável confirma-lhe por escrito quando estiver feito, e diz o que ainda existe em cópias e até quando.

Detalhe na política, secção 9.

## Declaração

Li e percebi este texto e a política de privacidade. Escolhi livremente os pontos acima. Sei que posso revogar o consentimento quando quiser.

Titular: `[NOME DO TITULAR]`

Assinatura: ______________________  Data: `[DATA]`

Responsável pelo tratamento: `[RESPONSÁVEL PELO TRATAMENTO]`

Assinatura: ______________________  Data: `[DATA]`
