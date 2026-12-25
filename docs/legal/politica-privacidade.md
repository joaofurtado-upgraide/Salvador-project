# Política de privacidade do Health Hub

> **Rascunho, não é parecer jurídico.** Deve ser revisto por um jurista antes de ser dado a assinar ou publicado. Os pontos marcados `[A CONFIRMAR]` não estão confirmados nas decisões do projeto.

- Titular dos dados: `[NOME DO TITULAR]`
- Responsável pelo tratamento: `[RESPONSÁVEL PELO TRATAMENTO]`
- Contacto para questões de privacidade: `[CONTACTO]`
- Versão e data: `[VERSÃO]`, `[DATA]`

## 1. O que é o Health Hub

O Health Hub é um serviço pessoal para uma única pessoa, o titular. Junta os dados de saúde do titular num só sítio. O titular fala com o assistente Claude, que consulta esses dados e responde.

O Health Hub dá factos e dados, não diagnósticos. Não substitui um médico.

## 2. Que dados tratamos

Os dados de saúde são uma categoria especial de dados pessoais (artigo 9.º do RGPD). Só os tratamos com o consentimento explícito do titular (ver o documento de consentimento).

| Dados | De onde vêm |
|---|---|
| Sono, HRV, frequência cardíaca em repouso, temperatura, recuperação, esforço (Strain), atividade e treinos da Whoop | Ligação à conta Whoop do titular, se ele a autorizar |
| Sono, Readiness, temperatura (desvio), atividade da Oura | Ligação à conta Oura do titular, se ele a autorizar |
| Análises clínicas: valores, unidades, referências e datas | Documentos que o titular envia ou coloca na pasta de entrada |
| Documentos originais (PDF, fotografias) | O titular |
| Suplementos, medicação e registos de toma | O titular, por voz ou pelos Atalhos do iPhone |
| Medições, notas e perfil (por exemplo, idade, historial, medicação) | O titular |
| Contactos de médicos que o titular indica (para o dossiê) | O titular |
| Texto das conversas que o titular decide registar | O titular |

Dados técnicos que o sistema também guarda:

- as chaves de acesso à Whoop e à Oura (tokens), cifradas na base de dados;
- um registo de operações (quando foi feita uma escrita, por que ferramenta), sem o conteúdo de saúde;
- o estado das sincronizações.

Não tratamos dados de outras pessoas. Não vendemos dados. Não usamos os dados para publicidade, nem para treinar modelos.

## 3. Para que usamos os dados

1. Mostrar e responder sobre os dados do titular (conversa, ecrãs).
2. Sincronizar os dados da Whoop e da Oura, se o titular ligar essas contas.
3. Ler análises e outros documentos e extrair valores. O titular confirma antes de o valor passar a facto.
4. Lembrar a toma de suplementos.
5. Gerar uma frase do dia a partir dos dados.
6. Procurar no arquivo de documentos e notas.
7. Preparar um dossiê em tabelas para levar a um médico, a pedido do titular.
8. Manter o serviço seguro e recuperável (cópias de segurança, registo de operações).

A base legal é o consentimento explícito do titular (artigo 6.º, n.º 1, alínea a), e artigo 9.º, n.º 2, alínea a), do RGPD). Cada ponto do consentimento que envolve um fornecedor externo pode ser aceite ou recusado separadamente.

## 4. Como os dados são guardados: as camadas

| Camada | O que tem | Regra |
|---|---|---|
| Arquivo | Tudo o que entra, tal e qual (leituras das marcas, texto dos documentos, notas) | Só acrescenta. Nada é alterado nem apagado pelo funcionamento normal |
| Factos | Só o que o titular confirmou (valores de análises, medições, suplementos, perfil) | Nada muda sem confirmação do titular |
| Derivados | Resumos e interpretações automáticas (por exemplo, a frase do dia, índices de pesquisa) | Podem ser regenerados. Nunca passam a factos |
| Originais | Os ficheiros enviados (PDF, fotografias) | Guardados no Google Drive do titular (ver secção 5) |
| Cópias de segurança | Cópia cifrada da base de dados | Ver secção 7 |

Os números mostrados vêm de consultas à base de dados, não de uma estimativa da AI.

## 5. Quem recebe dados (subcontratantes) e onde

Usamos os seguintes fornecedores. Cada um só recebe o que é preciso para a sua função.

| Fornecedor | Que dados recebe e para quê | Região | Notas |
|---|---|---|---|
| **Anthropic (conta Claude do titular)** | O que o titular pergunta e as respostas que o Claude dá com os dados que o servidor lhe devolve. Serve a conversa e a voz. | EUA: os dados ficam guardados nos EUA. O tratamento pode passar por servidores nos EUA, na Europa, na Ásia e na Austrália. As contas de consumidor não têm opção de região UE. (Centro de privacidade da Anthropic, artigo de 15/6/2026, visto a 17/12/2026.) | Conta de consumidor. Para quem vive na UE, quem responde pelos dados da conta é a Anthropic Ireland, Limited, com a política de privacidade dela. As conversas ficam no histórico até o titular as apagar; depois de apagadas, saem dos sistemas da Anthropic em até 30 dias. Isto só vale **se a opção de treino for desligada no setup** (ADR 0001); ligada, os dados podem ficar até 5 anos e servir para treino. O responsável desliga-a no setup e o titular pode verificá-la. Mesmo desligada, conversas assinaladas por classificadores de segurança podem ficar guardadas até 2 anos e ser usadas para fins de segurança. A transcrição das conversas de voz fica no histórico; o áudio não é guardado por omissão. Conector "Health Hub": a Anthropic diz que o conteúdo em bruto que chega por conectores, incluindo servidores como o nosso, não entra no treino. Mas as respostas do Claude e o que o titular diz fazem parte da conversa e seguem a opção de treino. O compromisso "não treinamos com dados de saúde" é só para as integrações de saúde dos EUA e não cobre o nosso conector. Por isso a opção de treino fica desligada. (Centro de privacidade da Anthropic, artigos de 16/3/2026 e 1/7/2026, vistos a 17/12/2026.) |
| **Anthropic (API usada pelo nosso servidor)** | Texto ou imagem dos documentos, para ler os valores. Dados do dia, para gerar a frase do dia. | EUA: os dados ficam guardados nos EUA. Por omissão, o pedido pode ser tratado em qualquer região da Anthropic; a única alternativa é "só EUA". A API direta da Anthropic não tem opção UE. (Documentação da API, vista a 17/12/2026.) | Termos comerciais: a Anthropic não treina modelos com estes dados. Apaga os pedidos e as respostas em até 30 dias (nos modelos mais recentes, guarda-os pelo menos 30 dias e depois apaga). Conteúdo assinalado por segurança pode ficar até 2 anos. O acordo de tratamento de dados (DPA) da Anthropic usa cláusulas contratuais-tipo. **Tal como o do Railway, descreve o tratamento como não incluindo categorias especiais de dados.** O titular deve aceitar este ponto de forma expressa (ponto D do consentimento). (Termos comerciais, DPA e centro de privacidade da Anthropic, vistos a 17/12/2026.) |
| **Railway** | Aloja o servidor, a base de dados (todas as camadas) e as cópias de segurança. No plano Pro, o Railway faz cópias nativas do volume da base de dados: diárias, guardadas 6 dias; semanais, guardadas 27 dias; mensais, guardadas 89 dias. Ficam na mesma região do serviço e só se restauram dentro do mesmo projeto. Com a recuperação ao minuto (PITR) ligada, guarda ainda cerca de 4 semanas de histórico da base de dados, na mesma região. As nossas cópias cifradas (secção 7) ficam num bucket privado criado na região `ams` (UE, Amesterdão); a região escolhe-se na criação e não se pode mudar. Os buckets do Railway correm em servidores da Tigris, que só recebe ficheiros já cifrados por nós (`[A CONFIRMAR]` que a Tigris consta da lista de subcontratantes do Railway). | Servidor, base de dados, cópias nativas e buckets: UE, Amesterdão (EU West). O Railway não dá garantia contratual de tratamento só na UE. **Os registos técnicos (logs de aplicação, de deploy, de build e HTTP) ficam sempre nos EUA (US West), durante 90 dias, e não podem ser apagados antes** (resposta do suporte do Railway no fórum, 08/10/2026; a documentação não indica a região). | O acordo de tratamento de dados (DPA) público do Railway declara não incluir categorias especiais de dados e não garante tratamento só na UE (ADR 0003). Por isso: cifra feita por nós, região UE e nada de saúde nos logs. Este ponto é o maior risco de privacidade e o titular deve aceitá-lo de forma expressa. |
| **Google (Workspace do titular, Drive)** | Os originais dos documentos, num Drive partilhado do Workspace do titular, acedido pelo servidor por uma conta de serviço. | Em repouso: região UE, se a política de região do Workspace estiver definida para a Europa (a política cobre o conteúdo dos ficheiros em repouso, não registos nem cache). A edição proposta, Business Standard, só cobre o repouso. **O processamento só fica coberto em Enterprise Plus, Enterprise Essentials Plus e Frontline Plus, ou com um suplemento pago** (não em todas as edições Enterprise). `[A CONFIRMAR]` a edição do Workspace: depende da decisão de quem o cria. `[A CONFIRMAR]` a região dos ficheiros criados por conta de serviço: a Google não o documenta. Por isso, em produção, o servidor grava em nome da conta do titular (ADR 0008). (Ajuda do Google Workspace, páginas de 10/12/2026, vistas a 17/12/2026.) | O Workspace tem acordo de tratamento (CDPA) que cobre categorias especiais de dados. Transferências para fora da UE: cláusulas contratuais-tipo, ou outra solução legal que a Google adote (CDPA, versão de 15/12/2026). A Google consegue tecnicamente ler os ficheiros. |
| **Whoop** | Fornece os dados da conta Whoop do titular, depois de ele autorizar. O servidor recebe-os. | `[A CONFIRMAR]` Tudo indica EUA: os excertos da política de privacidade da Whoop dizem que trata os dados nos EUA, onde tem sede, com cláusulas contratuais-tipo. A página oficial recusou a leitura automática a 17/12/2026. Falta abri-la num browser e confirmar o texto e a data. | O servidor guarda uma cópia dos dados. Os termos da API da Whoop (em vigor desde 6/10/2026) limitam cópias permanentes e uso em AI "salvo autorização expressa do dono dos dados". Os termos não definem "dono dos dados"; lemos que é o titular, e o consentimento dele serve essa autorização. Não treinamos modelos. |
| **Oura** | Fornece os dados da conta Oura do titular, depois de ele autorizar. O servidor recebe-os. | Sem país fixo: a Oura diz ter servidores em vários países e não indica quais. Quem responde pelos dados é a Oura Health Oy (Finlândia). Para os EUA, a Oura invoca o Data Privacy Framework UE-EUA. (Política de privacidade da Oura de 15/6/2026, vista a 17/12/2026.) | Os termos da API da Oura limitam guardar dados e usá-los com modelos de linguagem. Não foi pedida autorização à Oura (decisão de 15/12/2026). O risco é aceite: se a Oura revogar o acesso, a sincronização pára e ficam os dados já guardados. A Oura pode ser desligada a qualquer momento. |
| **Voyage AI** (só se for aceite) | Pedaços de texto dos documentos, para criar a pesquisa por significado. | `[A CONFIRMAR]` (EUA, segundo o ADR 0005) | **Por omissão não é usado.** A pesquisa por significado corre no nosso servidor, sem enviar texto para fora. Só se o titular aceitar este ponto separadamente. |

Não há outros destinatários. Não transferimos dados a terceiros para fins comerciais.

Pode haver transferências para fora da UE (por exemplo, logs do Railway nos EUA e fornecedores americanos). Mecanismos de transferência, por fornecedor (vistos a 17/12/2026):

- **Anthropic:** cláusulas contratuais-tipo no acordo de tratamento de dados da API; na conta Claude, decisões de adequação e cláusulas contratuais-tipo (política de privacidade em vigor desde 10/12/2026).
- **Google:** cláusulas contratuais-tipo, ou outra solução legal que a Google adote (CDPA, versão de 15/12/2026).
- **Oura:** Data Privacy Framework UE-EUA (política de privacidade de 15/6/2026).
- **Whoop:** `[A CONFIRMAR]` cláusulas contratuais-tipo, segundo excertos da política de privacidade; falta ler a página oficial num browser.
- **Railway:** cláusulas contratuais-tipo da UE, incorporadas no acordo de tratamento de dados (DPA) público, secção 9. O DPA só vincula depois de assinado por DocuSign (secção 14): `[A CONFIRMAR]` que o titular da conta o assinou. O DPA admite o Data Privacy Framework só se o destinatário estiver certificado, e não diz que o Railway esteja.
- **Voyage AI:** `[A CONFIRMAR]` o mecanismo de transferência (só se aplica se aceitar o ponto opcional).

## 6. Segurança

- Ligação cifrada (HTTPS) entre as peças.
- Chaves de acesso à Whoop e à Oura cifradas na base de dados (AES-256-GCM).
- Cópias de segurança cifradas por nós antes de saírem do servidor.
- Cada escrita é feita só depois de o titular confirmar, ferramenta a ferramenta.
- Está previsto que as contas do Railway, da Cloudflare e do Google tenham 2FA e o mínimo de membros (`docs/producao.md`, lista de preparação da produção). `[A CONFIRMAR]` que está feito antes dos dados reais.
- Os registos técnicos têm só códigos, tamanhos e durações. **Nunca dados de saúde.**
- Incidentes com dados pessoais: o responsável avisa o titular, e a CNPD se for obrigatório, `[A CONFIRMAR]` o prazo e o procedimento.

## 7. Quanto tempo guardamos os dados (retenção)

Não há prazo automático de apagamento do arquivo e dos factos. Ficam enquanto o titular usar o serviço, ou até pedir o apagamento.

| O quê | Quanto tempo |
|---|---|
| Arquivo | Enquanto o serviço existir. Só acrescenta. |
| Factos | Enquanto o titular os mantiver. |
| Derivados | Podem ser regenerados e apagados sem perda de factos. |
| Originais no Drive | Enquanto estiverem no Drive. Um ficheiro enviado para o lixo do Drive é apagado de vez ao fim de 30 dias. |
| Cópias de segurança | Os 30 diários mais recentes e 12 mensais (o mais antigo de cada mês, nos 12 meses mais recentes). O resto é apagado automaticamente. Um dado apagado da base de dados pode, por isso, continuar em cópias de segurança até 12 meses. Além destas, o Railway (plano Pro) guarda cópias nativas do volume: as diárias durante 6 dias, as semanais durante 27 dias e as mensais durante 89 dias. Um dado apagado pode, por isso, continuar numa cópia nativa até 89 dias. |
| Tokens da Whoop e da Oura | Até o titular desligar a ligação. |
| Logs | Sem dados de saúde. O Railway guarda os logs 90 dias, em todos os planos, e apaga-os sozinho; não os apaga antes, nem a pedido. No painel só se consultam os últimos 30 dias (plano Pro). Os logs HTTP guardam o endereço IP de quem faz cada pedido. |
| Conversas na conta Claude do titular | Ficam no histórico até o titular as apagar no Claude. Depois de apagadas, saem dos sistemas da Anthropic em até 30 dias, com o treino desligado. Conversas assinaladas por segurança podem ficar até 2 anos. |
| Pedidos do servidor à API da Anthropic (leitura de documentos, frase do dia) | Até 30 dias nos sistemas da Anthropic (nos modelos mais recentes, pelo menos 30 dias e depois apagados). Conteúdo assinalado por segurança: até 2 anos. |

## 8. Os seus direitos

O titular pode, a qualquer momento, pedir ao responsável (`[CONTACTO]`):

- **Acesso:** saber que dados temos e receber uma cópia.
- **Retificação:** corrigir um dado errado.
- **Apagamento:** pedir o apagamento dos dados.
- **Portabilidade:** receber os dados num formato estruturado (os dados estão em tabelas e os originais estão no Drive do titular, em claro).
- **Limitação e oposição:** pedir para parar um tratamento.
- **Revogação do consentimento:** retirar o consentimento, no todo ou em cada ponto, sem dar razões. A revogação não afeta o que foi feito antes.
- **Reclamação:** apresentar queixa à Comissão Nacional de Proteção de Dados (CNPD), www.cnpd.pt.

Respondemos no prazo de um mês, `[A CONFIRMAR]` o procedimento de identificação do titular.

### Como se faz na prática

| Direito | O que acontece hoje |
|---|---|
| Oposição e limitação | O titular diz ao responsável (`[CONTACTO]`) a que tratamento se opõe (por exemplo, a frase do dia, a leitura de documentos, uma das ligações). O responsável desliga essa parte à mão, ver secção 9, e confirma por escrito. Prazo: `[A CONFIRMAR]`. |
| Acesso | O titular vê os dados no Claude e nos ecrãs. Uma cópia completa é feita à mão pelo responsável, a pedido. |
| Retificação | Os factos corrigem-se pelo Claude (com confirmação). O arquivo não se altera por desenho: o responsável acrescenta a correção e, se for preciso, trata o registo à mão. |
| Apagamento | Ver secção 9. |
| Portabilidade | O dossiê em PDF e a exportação à mão pelo responsável. Os originais já estão no Drive do titular. |

## 9. Revogação e apagamento: o que acontece a cada camada

O sistema não tem hoje um botão que apague tudo, nem um interruptor por cada ponto do consentimento. **A revogação e o apagamento são feitos pelo responsável, à mão, a pedido do titular**, num prazo `[A CONFIRMAR]`. Na revogação o responsável desliga a ligação, muda a configuração ou deixa de carregar documentos. O que acontece a cada camada:

| Camada | O que acontece |
|---|---|
| Ligação Whoop ou Oura | O responsável desliga a ligação (e, no caso da Oura, pode usar o interruptor de emergência), e a sincronização pára. O titular pode também retirar a autorização na conta da Whoop ou da Oura. As chaves guardadas deixam de ser usadas. Os dados já guardados continuam, até serem apagados. |
| Leitura por LLM e Voyage | A leitura pela Anthropic não tem interruptor próprio: o responsável deixa de carregar documentos e, se for preciso, altera a configuração do servidor. A Voyage só existe se tiver sido aceite e ligada na configuração do servidor; o responsável desliga-a. Documentos já lidos continuam guardados. |
| Dossiê, frase do dia e Drive | Sem interruptor próprio. O responsável deixa de os usar ou muda a configuração, a pedido. |
| Arquivo | **Apagar o arquivo é feito à mão pelo responsável, a pedido do titular.** O sistema não o faz sozinho. |
| Factos | Apagados à mão pelo responsável, a pedido. Algumas correções fazem-se pelo Claude. |
| Derivados | Apagados ou regenerados sem perda. |
| Originais no Drive | O titular apaga-os no seu Drive. Vão para o lixo e saem ao fim de 30 dias. O responsável pode também apagá-los, a pedido. |
| Cópias de segurança | Não se apagam ficheiro a ficheiro. Saem sozinhas pela retenção (até 12 meses, por causa dos mensais). Se a base for restaurada, o responsável repete o apagamento. |
| Conta Claude | Os dados da conversa são geridos pelo titular no Claude e pela Anthropic. |

O responsável confirma por escrito ao titular quando o apagamento estiver feito, e diz o que ainda existe em cópias de segurança e até quando.

## 10. Alterações a esta política

Se esta política mudar, o titular é avisado e, se for preciso, volta a dar consentimento.
