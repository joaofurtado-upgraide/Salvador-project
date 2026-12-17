# 0008. Armazenamento dos originais: Google Drive (Workspace do utilizador) vs bucket

- Estado: Aceite (R2 a reavaliar)
- Data: 2026-12-14
- Requisitos relacionados: D2, D3, D4, E5, E6; fluxo 4 (upload), fluxo 8 (setup, passo 4); secção 9 (documento, segurança mínima); secção 11 (tamanho máximo de upload). Altera os ADR 0003, 0005, 0006 e 0007.

## Contexto

O ADR 0003 guarda os ficheiros originais (PDF de análises, fotos de papel, exames) num bucket do Railway, encriptados por nós antes do upload, com cópia diária para o Cloudflare R2. Os originais abrem-se por uma ligação assinada para a nossa `api`, que os desencripta.

Duas coisas mudaram a 14/12/2026:

1. O Salvador está a pensar criar um **Google Workspace só para o utilizador final**. O João propõe guardar os originais no **Google Drive** desse Workspace em vez do bucket.
2. O MVP vai ser antecipado. O que se escolher tem de caber num prazo curto e ser validado em staging, com o iPhone e a conta Claude do João.

O que já estava em aberto e este ADR pode fechar: os requisitos preveem "uma pasta no Google Drive para carregar o histórico de análises de uma vez, no setup", e o resumo (0000) regista que ninguém decidiu como essa pasta chega ao servidor.

Restrições que se mantêm: um utilizador, em Portugal, só iPhone e iPad, não escreve; dados de saúde (art. 9.º do RGPD); volume minúsculo (menos de 5 GB ao fim de anos); "o brain é sagrado" (o arquivo guarda tudo tal e qual; o original é imutável e identifica-se pelo SHA-256).

### O que a pesquisa confirmou (documentação oficial, 14/12/2026)

**Edições e preço do Workspace** (por utilizador e por mês, sem IVA, plano flexível; cerca de 16 % menos com compromisso anual; 14 dias de teste grátis; 1 a 300 utilizadores):

| | Business Starter | Business Standard | Business Plus | Enterprise Plus |
|---|---|---|---|---|
| Preço | 6,80 € | 13,60 € | 21,10 € | Sob consulta |
| Armazenamento (partilhado) | 30 GB | 2 TB | 5 TB | 5 TB ou mais |
| Drives partilhados | Sim | Sim | Sim | Sim |
| Controlos de partilha dos Drives partilhados | Não ("all shared drive sharing settings are set to allow") | Sim | Sim | Sim |
| Região dos dados em repouso (UE ou EUA) | Não | Sim | Sim | Sim, e também do processamento |
| Vault (retenção e eDiscovery) | Não | Não | Sim | Sim |
| Encriptação do lado do cliente (CSE) | Não | Não | Não | Sim |
| Gemini no painel lateral do Drive | Não | Sim | Sim | Sim |

Os Drives partilhados e várias funções de segurança exigem a inscrição com um email profissional ou um domínio verificado. A página de preços anuncia até 50 % de desconto nos primeiros 3 meses para clientes novos.

**Contrato e RGPD.** O Workspace é coberto pelo Cloud Data Processing Addendum (CDPA) da Google. A definição de dados pessoais do cliente inclui expressamente "any special categories of personal data or sensitive data defined under Applicable Privacy Law". Tem cláusulas contratuais-tipo para transferências, aviso de 30 dias para novos subcontratantes e apagamento num máximo de 180 dias. O CDPA aceita-se na consola de administração (Conta > Definições da conta > Legal e conformidade), por um super administrador. Para comparação: o DPA do Railway declara "Special Categories of Data: None" e não dá compromisso de tratamento na UE (ADR 0003).

**Região de dados.** A política de região cobre, para o Drive, o "original file content uploaded to Drive", em repouso. Não cobre registos nem conteúdo em cache. O processamento só fica coberto nas edições Enterprise. A regra de aplicação é: "Google Drive stores files in the region designated by the data region policy of the file creator." A documentação não diz o que acontece a ficheiros criados por uma conta de serviço, que não é um utilizador com licença.

**Encriptação.** A Google encripta os ficheiros do Drive em trânsito e em repouso com AES-256, com chaves dela. A CSE (chaves do cliente, a Google não consegue ler) só existe em Enterprise Plus, Frontline Plus e Education Standard e Plus; exige um serviço de chaves externo, e uma aplicação só lê os ficheiros se falar com esse serviço.

**O Drive não é um backup.** Um ficheiro no lixo é apagado ao fim de 30 dias. Depois de sair do lixo, um administrador ainda o recupera durante 25 dias, mas só por intervalo de datas e não ficheiro a ficheiro. As versões antigas de ficheiros que não são do Google (PDF, imagens) podem ser apagadas ao fim de 30 dias ou de 100 versões, salvo "Manter para sempre". O Vault só existe a partir do Business Plus e é uma ferramenta de retenção, não de restauro. Uma subscrição suspensa por falta de pagamento corta o acesso ao Drive e é cancelada ao fim de 60 dias; depois os dados são apagados.

**API do Drive.**

- Uma conta de serviço não tem quota de armazenamento e não pode ser dona de ficheiros: "They must upload into shared drives or use OAuth 2.0 to act on behalf of a human user."
- Num Drive partilhado os ficheiros são da organização, não de uma pessoa. Limite de 1 000 000 de itens.
- Cada ficheiro binário traz `md5Checksum`, `sha1Checksum` e `sha256Checksum` nos metadados, além de `webViewLink`, `headRevisionId`, `trashed` e `appProperties` (pares chave e valor privados da aplicação).
- Alterações: `changes.list` com `driveId`, `supportsAllDrives=true` e `includeItemsFromAllDrives=true` devolve só o que mudou nesse Drive partilhado desde o último token.
- Notificações push (`changes.watch`): exigem um endereço HTTPS com certificado válido; o canal dura no máximo 1 semana (1 dia em `files.watch`) e não se renova sozinho; a notificação vem vazia, por isso é sempre preciso chamar `changes.list` a seguir.
- Quotas: 1 000 000 de unidades por minuto por projeto. `changes.list` custa 100 unidades, `files.create` 50, um download 200. Sem limite diário de pedidos. Máximo de 750 GB de uploads por dia e 5 TB por ficheiro. Uploads acima de 5 MB devem ser retomáveis (`uploadType=resumable`).
- Preço: o nível Standard da API é gratuito. A partir de 01/04/2027 só paga quem aderir ao nível Scaled.
- Âmbitos OAuth: `drive.file` é não sensível mas só vê ficheiros criados ou abertos pela aplicação; `drive` é restrito. Uma aplicação OAuth externa em modo de teste recebe tokens que expiram em 7 dias.

**Papéis num Drive partilhado.** Gestor: tudo, incluindo apagar de vez e gerir membros. Gestor de conteúdo: acrescenta, edita, move e manda para o lixo. Colaborador: acrescenta e edita, mas não move nem apaga. Comentador e Leitor: só leem.

**Novidade com data marcada.** A Google publicou a 24/11/2026 a "Workspace AI Tools Addendum", em vigor a 01/02/2027. Obriga as ferramentas "driven by an AI Agent" a usar os servidores MCP da Google em vez da API, e proíbe tratar os dados obtidos para lá de tarefas ativas autorizadas pelo utilizador e conservá-los depois de o acesso ser desligado. O guia de quotas diz que "internal agentic use cases aren't required to use MCP" e define uso interno como projetos da própria organização, com conta de serviço ou OAuth interno, que não partilham o acesso com terceiros. A adenda em si não tem essa exceção escrita.

**Conector Google Drive do Claude.** Existe em todos os planos, incluindo no iPhone. É a Google que o constrói e opera. Depois de ligado, o Claude pesquisa e lê ficheiros (PDF e imagens incluídos) sem pedir autorização; as ferramentas que alteram (criar, partilhar, mover, lixo) começam em "Needs approval", mas em modo Auto podem correr sem pergunta. A Google limita o que o conector muda em ficheiros que não criou. Há ainda uma função beta de envio de ficheiros da conversa para aplicações ligadas: só funciona com conectores do diretório e exclui expressamente os conectores personalizados, como o nosso.

## Opções consideradas

### Opção A — Bucket do Railway, como no ADR 0003

Os originais ficam no bucket, encriptados por nós (age), com cópia diária para o R2. O Google Drive, se existir, serve só para o Salvador juntar o histórico; no setup descarrega-se a pasta e um script envia os ficheiros para `POST /v1/documents`.

- Prós: nada muda nos ADR aceites. Os fornecedores de armazenamento só veem texto cifrado. Uma plataforma, credenciais injetadas, sem dependência da Google. É o caminho mais curto para o MVP.
- Contras: os ficheiros dele ficam como blobs cifrados numa conta que não é dele; para os ver precisa do nosso servidor a funcionar e das nossas chaves. Gestão de chaves é trabalho nosso (perder as duas chaves é perder os originais). O bucket não tem versões nem backups. O DPA do Railway exclui categorias especiais. Mantém-se um endpoint público que serve originais desencriptados por ligação assinada. O carregamento do histórico continua a ser um passo manual.
- Custo/esforço: 0 € a mais. MVP: 0,5 a 1 dia (cliente S3 e ligação assinada). Antes dos dados reais: mais 1 dia (encriptação age, cópia para o R2, teste de restauro).
- Risco para o MVP: baixo.

### Opção B — Google Drive como único armazenamento

Os originais vivem num Drive partilhado do Workspace do utilizador e o servidor lê e escreve pela API. Não há bucket nem cópia externa: confia-se no lixo de 30 dias, nas versões e no restauro pelo administrador.

- Prós: os ficheiros são dele, em claro, num sítio que ele e a família sabem abrir, com exportação nativa. Se deixarmos de existir, ele fica com tudo. Sem gestão de chaves para os originais. Contrato (CDPA) que cobre categorias especiais e região UE em repouso. A pasta do histórico deixa de ser um problema: é o próprio armazenamento. Abrir um original passa a ser uma ligação do Drive, protegida pela sessão Google dele, sem endpoint nosso a servir ficheiros.
- Contras: **não cumpre "cópia de segurança diária"**. Um ficheiro apagado ou substituído deixa de ser recuperável ao fim de 30 a 55 dias; uma subscrição por pagar leva ao apagamento em cerca de 60 dias; uma conta bloqueada deixa o servidor sem originais. A Google consegue tecnicamente ler os ficheiros. Mais um fornecedor americano na cadeia. Ele pode mover, renomear ou apagar ficheiros à mão.
- Custo/esforço: 13,60 € por mês (Business Standard). MVP: 1,5 a 2 dias.
- Risco para o MVP: médio (depende de haver um Workspace de teste no primeiro dia).

### Opção C — Híbrido: Drive como casa visível dos originais, índice no Postgres, cópia encriptada no R2

Igual à opção B, mais duas coisas que já existiam no 0003: o Postgres continua a ser o índice (um registo por original, com o SHA-256 e agora o identificador do ficheiro no Drive) e a cópia diária encriptada por nós para o R2 mantém-se, feita a partir do Drive. O bucket do Railway deixa de guardar originais.

- Prós: todos os da opção B. A cópia no R2 cobre o que o Drive não cobre: erro dele, erro nosso, conta suspensa, fim da subscrição. O servidor deteta pelo `changes.list` se um original foi para o lixo ou mudou de conteúdo e repõe-no. Continuam a ser dois sítios e dois fornecedores, como no 0003, só que o principal passa a ser legível pelo dono.
- Contras: os da opção B, menos o do backup. A encriptação na aplicação (camada 3 do 0003) deixa de proteger o armazenamento principal. Mais uma integração para manter (credenciais Google, API, uma adenda nova em fevereiro de 2027). Continua a haver gestão de chaves, mas só para as cópias.
- Custo/esforço: 13,60 € por mês. MVP: 1,5 a 2 dias. Antes dos dados reais: mais 0,5 dia (cópia para o R2 e teste de restauro). Poupa a encriptação age dos originais e, se o teste do iPhone passar, o endpoint de ligações assinadas.
- Risco para o MVP: médio, com plano B barato (a opção A atrás da mesma interface).

Variante que afastámos: bucket como principal e Drive como espelho. São três sítios para os mesmos ficheiros (bucket, Drive, R2) e duas verdades para reconciliar, para um utilizador.

### Comparação

| Critério | A — Bucket | B — Só Drive | C — Drive + índice + R2 |
|---|---|---|---|
| De quem são os ficheiros, na prática | De quem tiver a conta Railway e as chaves | Dele (conta e domínio dele) | Dele |
| Vê os originais sem o nosso servidor | Não | Sim | Sim |
| Quem consegue ler o conteúdo | Só nós (e ele através de nós) | A Google, o super administrador, nós | A Google, o super administrador, nós |
| Contrato para dados de saúde | DPA sem categorias especiais | CDPA inclui categorias especiais | CDPA inclui categorias especiais |
| Região UE | `ams`, sem compromisso | Política de região em repouso (Business Standard) | Igual a B; R2 com jurisdição UE |
| Encriptação | Railway + age nossa | Google (AES-256) | Google no Drive; age nossa no R2 |
| Backup independente | R2 | Nenhum | R2 |
| Deduplicação | SHA-256 nosso | SHA-256 nosso + `sha256Checksum` do Drive | Igual a B |
| Abrir o original no iPhone | Ligação assinada para a `api` | Ligação do Drive | Ligação do Drive (ligação assinada como plano B) |
| Histórico no setup | Script manual | Pasta `Entrada` | Pasta `Entrada` |
| Ficheiros acima de 25 MB | Dependem do limite do Atalho (25 MB, a ajustar) | Pela app Drive | Pela app Drive |
| Custo mensal a mais | 0 € | 13,60 € | 13,60 € |
| Esforço no MVP | 0,5 a 1 dia | 1,5 a 2 dias | 1,5 a 2 dias |

### Sub-decisão: como o servidor acede ao Drive

| | Conta de serviço como membro do Drive partilhado | Conta de serviço com delegação ao nível do domínio (DWD) | OAuth do utilizador (aplicação interna) |
|---|---|---|---|
| Como funciona | O email da conta de serviço é acrescentado ao Drive partilhado com um papel | A conta de serviço age em nome de um utilizador do domínio, sem ecrã de consentimento | Ele autoriza uma vez; o servidor guarda um refresh token |
| Alcance | Só esse Drive partilhado | Todos os dados de todos os utilizadores dentro do âmbito autorizado ("the app has access to the data belonging to all of your users") | Tudo o que essa conta vê no Drive (com o âmbito `drive`) |
| Quem cria os ficheiros | A conta de serviço, que não tem licença nem unidade organizacional | O utilizador | O utilizador |
| Região de dados UE | **Não documentado** para ficheiros criados por contas de serviço | Segue a política do utilizador | Segue a política do utilizador |
| Partilha externa | Provavelmente conta como membro externo (não documentado); o domínio `gserviceaccount.com` não pode ser posto na lista de confiança | Não precisa | Não precisa |
| Separação de papéis | Sim: servidor Gestor de conteúdo, ele Colaborador | Não: o servidor tem o papel dele | Não |
| Configuração | Projeto Google Cloud, chave da conta de serviço | O mesmo, mais um passo do super administrador (até 24 h a propagar) | Ecrã de consentimento interno, fluxo OAuth e guarda de tokens no servidor |
| Fragilidade | Chave a guardar | Chave a guardar | O token cai se ele revogar o acesso ou se um administrador restringir o serviço |

Nota para as duas primeiras: num Google Cloud criado depois de maio de 2024, a criação de chaves de contas de serviço vem bloqueada por omissão (`iam.disableServiceAccountKeyCreation`). É preciso abrir uma exceção para o projeto.

Recomendação: **uma conta de serviço, com um parâmetro opcional que diz em nome de quem age.** O código é o mesmo nos dois modos.

- Em **staging**, membro simples de um Drive partilhado de teste. Não se usa DWD num Workspace que tenha outras pessoas.
- Em **produção**, no Workspace só dele, a conta de serviço age em nome da conta dele por DWD, limitada ao único âmbito `drive`. Assim os ficheiros são criados por um utilizador com licença, a política de região UE aplica-se sem dúvidas e não é preciso abrir a partilha externa. Num Workspace com um só utilizador, o alcance extra da DWD é o "O meu disco" dele, que não usamos. Ele fica como Gestor de conteúdo.
- Se a Google confirmar que a região de dados também cobre ficheiros criados por contas de serviço, passa-se a membro simples (tira-se o parâmetro e a delegação) e ele desce para Colaborador.
- O OAuth do utilizador dá o mesmo resultado que a DWD, mas acrescenta um fluxo de consentimento e um token que pode cair. Fica como alternativa se o super administrador não quiser delegar.

O projeto Google Cloud de produção cria-se **dentro da organização do Workspace dele**, só com a conta de serviço e sem clientes OAuth externos. É a configuração que o guia da Google trata como uso interno.

### Sub-decisão: como o upload chega

| | Atalho → servidor → Drive | Direto para o Drive, o servidor deteta |
|---|---|---|
| Como | `POST /v1/documents` como no ADR 0006; o servidor grava no Drive | Ele (ou a família) põe o ficheiro na pasta `Entrada` pela app Drive ou num computador; o servidor vê-o no `changes.list` |
| Resposta ao utilizador | Imediata: "Guardado" ou "Já existia" | Nenhuma no momento; aparece no Claude quando o servidor o ler |
| Duplicados | SHA-256 antes de gravar | `sha256Checksum` dos metadados, antes de descarregar |
| Limite de tamanho | 25 MB (Atalho) ou 16 MiB (artefacto) | O do Drive (5 TB) |
| Toques no iPhone | Partilhar > "Guardar no Health Hub" | Partilhar ou app Drive, escolher a pasta, enviar |
| Latência | Segundos | Até 15 minutos com polling |

Um Atalho não consegue gravar sozinho no Google Drive de forma fiável. Relatos da comunidade dizem que a ação "Guardar ficheiro" só aceita iCloud Drive; a Apple não o documenta. Chamar a API do Drive a partir do Atalho exigiria tokens OAuth que expiram de hora a hora. A ajuda da Google só descreve o upload feito dentro da app Drive.

Recomendação: **as duas vias, com papéis diferentes.** O Atalho e o botão "+" continuam a ser o caminho do dia a dia e passam pelo servidor, sem mudar os contratos dos ADR 0006 e 0007. A pasta `Entrada` é a via do histórico no setup, dos ficheiros grandes e de quem ajuda a partir de um computador.

Deteção: **polling com `changes.list` no serviço `jobs`**, que já corre de 15 em 15 minutos (cerca de 96 chamadas por dia, 9 600 unidades, contra 1 000 000 por minuto). As notificações push não compensam para um utilizador: o canal tem de ser renovado todas as semanas e a notificação obriga à mesma chamada. Durante o setup o job corre a pedido.

## Decisão

> **Atualização 2026-12-14 (decisão do João):** aceite. Os originais ficam no Drive partilhado do Workspace do utilizador, e o bucket (driver `s3`) fica como plano B. A cópia diária para o R2 **não se implementa já**: reavalia-se mais à frente se é realmente necessária (ver Consequências e riscos 2 e 3). Até lá, a proteção conta com o lixo de 30 dias, as versões e o restauro pelo administrador do Drive.

**Opção C, se o Workspace avançar.** Os originais passam a viver num Drive partilhado chamado "Health Hub", no Google Workspace do utilizador (Business Standard). O Postgres mantém o índice e a cópia diária encriptada para o R2 mantém-se. O bucket do Railway deixa de guardar originais. Sem Workspace, vale o ADR 0003 tal como está.

Porquê: a proposta do João resolve três coisas que o 0003 deixava fracas. Os ficheiros passam a ser dele e legíveis sem nós. O contrato da Google cobre dados de saúde e dá região UE, o que o Railway não faz. E a pasta do histórico deixa de precisar de um mecanismo próprio. O preço é a Google passar a poder ler os originais e mais uma integração para manter. A opção B sozinha não serve porque o Drive não é um backup.

### O que se constrói

1. **Interface `OriginalStore`** (`put`, `get`, `stat`, `link`) com dois drivers: `drive` e `s3`. O resto do servidor não sabe onde estão os ficheiros. O driver `s3` é o plano B.
2. **Estrutura do Drive partilhado:** `Entrada/` (onde se largam ficheiros), `Originais/AAAA/` (o arquivo), `Duplicados/` e `Por tratar/` (tipos não aceites, ficheiros do Google Docs sem checksum). O servidor nunca apaga: move.
3. **Entrada pelo servidor** (Atalho e botão "+"): calcula o SHA-256, verifica duplicados no Postgres, grava em `Originais/AAAA/` com upload retomável, confirma que o `sha256Checksum` devolvido pelo Drive é igual ao seu e guarda `drive_file_id` e `headRevisionId` no registo `document`. Em cada ficheiro escreve `appProperties` com o id do documento e o SHA-256, para o índice poder ser reconstruído a partir do Drive.
4. **Entrada pela pasta:** o `jobs` chama `changes.list` com o `driveId`. Para cada ficheiro novo em `Entrada/`: compara o `sha256Checksum` com o índice; se já existe, move para `Duplicados/`; se não, descarrega, regista com origem `drive`, move para `Originais/AAAA/` e segue para a leitura (ADR 0005).
5. **Vigilância:** o mesmo `changes.list` mostra originais enviados para o lixo ou com conteúdo alterado. O servidor tira-os do lixo ou repõe-nos a partir do R2 e regista o caso no `audit_log`. Renomear e mover não parte nada, porque a referência é o identificador do ficheiro.
6. **Nome legível:** depois da leitura, o servidor renomeia o ficheiro no Drive para data, origem e tipo (por exemplo `2026-11-12 Unilabs análises.pdf`). O hash e o identificador não mudam.
7. **Abrir o original:** `get_document_link` devolve o `webViewLink` guardado no índice, sem chamar a API. No iPhone abre na app Drive ou no Safari, com a sessão Google dele. A ligação assinada para a `api` (ADR 0003) fica como plano B e para o PDF do dossiê.
8. **Cópia para o R2:** o job diário copia os originais que ainda não têm cópia, encriptados com age (chave do servidor e chave de recuperação), como na linha 4 dos backups do 0003. A origem passa a ser o Drive.
9. **Segredos:** a chave da conta de serviço fica numa variável selada do Railway. Nomes de ficheiros e conteúdos nunca vão para os logs.

### Edição e configuração do Workspace

- **Business Standard**, 1 licença: 13,60 € por mês sem IVA. É a edição mais barata com política de região de dados e com controlos de partilha nos Drives partilhados. O Starter não tem nenhum dos dois. O Business Plus acrescenta o Vault, que a cópia no R2 dispensa. A CSE exigiria Enterprise Plus e um serviço de chaves: não se justifica.
- Região de dados em repouso: **Europa**. CDPA aceite na consola. Verificação em dois passos obrigatória.
- No Drive partilhado: desligar "permitir que pessoas que não são membros sejam adicionadas a ficheiros" e o acesso de pessoas de fora da organização (em produção, com DWD, não faz falta).
- Gemini: decidir com o Salvador se fica ligado. A Google diz que não treina modelos com dados do cliente sem autorização, mas o painel do Gemini no Drive é um segundo assistente a ler análises fora das regras do Health Hub (factos confirmados, sem diagnósticos). Proposta: desligado.
- O domínio do Workspace pode ser o mesmo que o ADR 0003 já pede para o servidor.

### Conector Google Drive do Claude: não ligar na v1

Vantagem possível: o Claude leria um original diretamente, e talvez conseguisse guardar no Drive um PDF partilhado na conversa, o que resolveria a limitação que o Félix encontrou (por confirmar: a documentação não diz se o conector do Drive aceita ficheiros da conversa).

Riscos: o Claude passaria a ter duas fontes para a mesma pergunta e podia responder com um número lido à pressa de um PDF em vez do facto confirmado; lê sem pedir autorização tudo o que a conta vê; em modo Auto pode criar e partilhar ficheiros sem pergunta; mais dados de saúde a passar pela conta de consumidor. Contraria o princípio "o brain é sagrado".

Decisão: o conector do Drive fica desligado na conta dele. Testa-se em staging se o envio de ficheiros da conversa para o Drive funciona; se funcionar, reavalia-se com as ferramentas de alteração bloqueadas, exceto criar ficheiros na pasta `Entrada`.

### MVP

- O MVP constrói já o driver `drive`, contra um Drive partilhado de teste com documentos fictícios, em qualquer Workspace com Drives partilhados (o da equipa ou um teste gratuito de 14 dias).
- Limite de tempo: 1 dia para ter upload, download e ligação a funcionar. Se não houver Workspace de teste nesse dia, ou o teste do iPhone falhar, o MVP segue com o driver `s3` (meio dia) e o Drive entra antes do setup.
- Testes do primeiro dia no iPhone: abrir uma ligação do Drive a partir do artefacto e da conversa (abre na app Drive? pede sessão? o que acontece com duas contas Google no telemóvel?); enviar um ficheiro para `Entrada` pela app Drive e pela folha de partilha.
- Antes dos dados reais, no Workspace dele: exceção à política de chaves, DWD com o âmbito `drive`, região Europa, um ficheiro de teste de ponta a ponta e um restauro a partir do R2.

## Consequências

**Fica mais fácil**

- O setup: o Salvador ou a família enchem a pasta `Entrada` antes da sessão, a partir de um computador. Fecha o ponto "carregamento da pasta do Google Drive" do resumo (0000).
- Ficheiros grandes (exames de imagem em PDF) deixam de depender dos limites do Atalho e do artefacto.
- Sair do projeto: ele fica com os originais em claro, organizados por ano e com nomes legíveis.
- O servidor deixa de precisar de encriptar e desencriptar originais em cada leitura. Se a ligação do Drive passar no teste, deixa também de servir originais por um endpoint público.
- Mais tarde, as análises que chegam por email: com uma caixa Gmail no mesmo Workspace, um anexo pode ir para `Entrada` com o botão de guardar no Drive, ou por uma regra automática. Fica fora da v1 ("email ligado" está na lista do que não entra).

**Fica mais difícil**

- Mais um fornecedor com acesso a dados de saúde, e este lê os originais em claro. O texto de consentimento tem de o dizer. A camada 3 do 0003 deixa de existir no armazenamento principal.
- Mais uma conta para gerir: domínio, faturação, super administrador, verificação em dois passos. Se a subscrição ou o domínio caducarem, o acesso ao Drive cai e, ao fim de 60 dias, os dados são apagados. A cópia no R2 é o que nos protege disto.
- Ele tem de ter a sessão dessa conta Google iniciada no iPhone e no iPad para abrir originais. Se já usa outra conta Google, a ligação pode abrir na conta errada.
- O servidor passa a depender da API da Google para ler originais. Se a Google estiver em baixo, a leitura de documentos novos espera; perguntas e ecrãs não são afetados, porque vivem do Postgres.
- A regra "o arquivo nunca se altera" passa a depender de vigilância e reposição, não de ser impossível: ele, como Gestor de conteúdo, consegue mandar um ficheiro para o lixo.
- O ADR 0002 tem de atualizar a descrição de `get_document_link`. A tabela `document` (ADR 0003) ganha `drive_file_id` e `drive_revision_id`.
- Derivados (JPEG convertido de HEIC, PDF desbloqueado) deixam de ter bucket: geram-se a pedido. Se for preciso guardá-los, decide-se onde.

**Riscos em aberto**

- **Adenda de AI da Google (01/02/2027).** O nosso acesso é feito por código determinístico, com conta de serviço num projeto da organização dele, e o Claude nunca recebe acesso genérico ao Drive: enquadra-se no que o guia chama uso interno. Mas a adenda não escreve essa exceção, e a cópia no R2 é "guardar dados obtidos pela API". Reler a adenda e o guia em janeiro, antes dos dados reais. Não é parecer jurídico. Se a leitura for desfavorável, o caminho de saída é o driver `s3`.
- **Região de dados e contas de serviço.** Não documentado. Em produção contornamos com a DWD; confirmar com o suporte da Google se dá para simplificar.
- **Conta de serviço como membro externo.** Não documentado. Só afeta o staging; no Starter todas as partilhas vêm abertas.
- **Ligação do Drive no iPhone.** Não encontrámos documentação sobre o comportamento com várias contas. É um teste do primeiro dia.
- **Super administrador.** Quem administra o Workspace consegue aceder a todos os ficheiros e repor a palavra-passe da conta. Se for o Salvador ou nós, isso tem de estar no consentimento (ver perguntas).
- **Enquadramento RGPD (não é parecer jurídico).** O CDPA melhora a posição dos originais, mas os marcadores extraídos continuam no Postgres do Railway, com as limitações descritas no 0003.

**Adiamos**

- Ingestão por Gmail.
- Notificações push do Drive.
- Vault e CSE.
- Dar acesso de leitura ao Drive partilhado a familiares ou médicos.
- Guardar os dossiês gerados numa pasta do Drive.

## Perguntas para o Salvador

1. Vais mesmo criar o Google Workspace para ele, e quando? Propomos a edição Business Standard (13,60 € por mês sem IVA), que é a mais barata com região de dados na UE. Com que domínio?
2. Quem fica como super administrador do Workspace e quem paga: ele, tu ou nós? O super administrador aceita o contrato de dados, autoriza o servidor e consegue aceder a todos os ficheiros.
3. Ele aceita que os documentos originais fiquem no Google Drive, legíveis por ele e encriptados pela Google (que tecnicamente os consegue ler), em vez de encriptados por nós num sítio que só o servidor abre?
4. Ele vai usar essa conta nova no iPhone e no iPad (app Drive com sessão iniciada)? Já tem outra conta Google no telemóvel?

## Fontes

Todas consultadas a 2026-12-14.

Google Workspace: edições, preço e administração

- [Preços do Google Workspace (pt-PT)](https://workspace.google.com/intl/pt-PT/pricing): 6,80 €, 13,60 € e 21,10 €; 14 dias de teste; desconto de lançamento.
- [Comparar edições Business](https://knowledge.workspace.google.com/admin/getting-started/editions/compare-business-editions): armazenamento, Drives partilhados, região de dados, Vault, Gemini.
- [Escolher a localização geográfica dos dados](https://knowledge.workspace.google.com/admin/compliance/choose-a-geographic-location-for-your-data) e [dados cobertos pelas regiões de dados](https://knowledge.workspace.google.com/admin/compliance/data-covered-by-data-regions): edições, o que o Drive cobre, regra do criador do ficheiro.
- [Sobre a encriptação do lado do cliente](https://knowledge.workspace.google.com/admin/security/about-client-side-encryption) e [ficheiros CSE na API do Drive](https://developers.google.com/workspace/cse/guides/handle-cse-files): edições e o que uma aplicação tem de fazer.
- [Ficheiros encriptados no Drive](https://support.google.com/drive/answer/10519333): AES-256 por omissão (visto no resumo da pesquisa, página não aberta).
- [Gerir Drives partilhados como administrador](https://knowledge.workspace.google.com/admin/drive/manage-shared-drives-as-an-admin): definições de partilha, exceção do Business Starter.
- [Como funciona o acesso nos Drives partilhados](https://support.google.com/a/users/answer/12380484): tabela de papéis.
- [Partilha externa só com domínios de confiança](https://knowledge.workspace.google.com/admin/domains/allow-external-sharing-with-only-trusted-domains): contas de serviço não entram na lista.
- [Delegação ao nível do domínio](https://knowledge.workspace.google.com/admin/apps/control-api-access-with-domain-wide-delegation): alcance, super administrador, 24 horas.
- [Apagar ou restaurar um Drive partilhado e os seus ficheiros](https://knowledge.workspace.google.com/admin/drive/delete-or-restore-a-shared-drive-and-its-files-for-your-users): 25 dias, por intervalo de datas.
- [Lixo do Drive](https://support.google.com/drive/answer/2375102) (30 dias) e [versões de ficheiros](https://support.google.com/drive/answer/2409045) (30 dias ou 100 versões).
- [Reter ficheiros do Drive com o Vault](https://knowledge.workspace.google.com/vault/retention/retain-drive-files-with-vault) (visto no resumo da pesquisa).
- [Cancelar o Google Workspace](https://knowledge.workspace.google.com/admin/billing/cancel-google-workspace) e [restaurar uma subscrição suspensa](https://support.google.com/a/answer/6136055): 60 dias (vistos no resumo da pesquisa).
- [Privacy Hub da AI generativa no Workspace](https://knowledge.workspace.google.com/admin/generative-ai/generative-ai-in-google-workspace-privacy-hub) (visto no resumo da pesquisa).

Google: contrato

- [Cloud Data Processing Addendum](https://cloud.google.com/terms/data-processing-addendum): definição de dados pessoais do cliente, transferências, subcontratantes, apagamento. Lidos os primeiros 100 000 caracteres.
- [Conformidade de privacidade no Workspace](https://support.google.com/a/answer/2888485): onde se aceita o CDPA (visto no resumo da pesquisa).
- [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools) (alterada a 24/11/2026) e [níveis de utilização e quotas das APIs do Workspace](https://developers.google.com/workspace/guides/quota-usage-tiers): requisito MCP, proibições, uso interno, datas.

API do Google Drive

- [Limites de utilização](https://developers.google.com/workspace/drive/api/guides/limits): unidades por método, quotas, 750 GB por dia, 5 TB, níveis Standard e Scaled.
- [Drives partilhados](https://developers.google.com/workspace/drive/api/guides/about-shareddrives) e [suporte de Drives partilhados na aplicação](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives): contas de serviço sem quota, 1 000 000 de itens, `driveId` no `changes.list`.
- [Recurso `files`](https://developers.google.com/workspace/drive/api/reference/rest/v3/files): checksums, `webViewLink`, `appProperties`.
- [Acompanhar alterações](https://developers.google.com/workspace/drive/api/guides/manage-changes) e [notificações push](https://developers.google.com/workspace/drive/api/guides/push).
- [Uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads): simples, multipart e retomável.
- [Âmbitos da API do Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).
- [OAuth 2.0 nas APIs da Google](https://developers.google.com/identity/protocols/oauth2) e [audiência da aplicação OAuth](https://support.google.com/cloud/answer/15549945): expiração de tokens, modo de teste, aplicações internas.
- [Políticas de organização e chaves de contas de serviço](https://docs.cloud.google.com/iam/docs/troubleshoot-org-policies) (visto no resumo da pesquisa).

Claude

- [Conector Google Drive (docs Claude)](https://claude.com/docs/connectors/google/drive): o que lê e altera, permissões, modo Auto, planos.
- [Enviar ficheiros para aplicações ligadas (Centro de Ajuda)](https://support.claude.com/en/articles/18534325-send-files-to-connected-apps-and-save-files-from-them): beta, só conectores do diretório.
- [Usar conectores (Centro de Ajuda)](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities): conectores web no iOS (visto no resumo da pesquisa).

iPhone

- [Enviar ficheiros para o Google Drive no iPhone e iPad](https://support.google.com/drive/answer/2424368?co=GENIE.Platform%3DiOS): só descreve o upload dentro da app.
- [Apple, Guia dos Atalhos: ações de partilha](https://support.apple.com/en-ie/guide/shortcuts/apdaf74d75a5/ios): não diz que serviços a ação "Guardar ficheiro" aceita.
- Relatos da comunidade Apple sobre "Guardar ficheiro" e Google Drive: [iOS 15](https://discussions.apple.com/thread/253208725) e [iOS 18](https://discussions.apple.com/thread/256042925) (vistos no resumo da pesquisa).

Notas: as estimativas de esforço são nossas. Os pontos marcados como "não documentado" são ausência de evidência na documentação oficial, não confirmação do contrário. O que diz respeito ao Railway e ao R2 vem do ADR 0003.

## Verificação de fornecedores (17/12/2026)

Verificação das afirmações sobre a Google que estavam `[A CONFIRMAR]` em `docs/legal/politica-privacidade.md`. Só fontes da própria Google, lidas a 17/12/2026. Não é parecer jurídico.

### Factos

| Afirmação | Veredicto | O que a fonte diz | Fonte |
|---|---|---|---|
| A política de região cobre o conteúdo dos ficheiros do Drive em repouso, não registos nem cache | Confirmado | Coberto: "Original file content uploaded to Drive". Registos e conteúdo em cache ficam de fora. O que não está coberto pode ser guardado ou tratado em qualquer sítio onde a Google ou os subcontratantes tenham instalações. | [G1] [G3] |
| Business Standard tem região de dados em repouso | Confirmado | Está no nível "Fundamental Data Regions", só em repouso, com Business Plus, Enterprise Standard e Frontline Starter e Standard. | [G1] [G2] |
| "Só as edições Enterprise cobrem o processamento" | Impreciso, corrigido | O processamento só fica coberto em **Enterprise Plus, Enterprise Essentials Plus e Frontline Plus**, ou com os suplementos "Enterprise Data Regions" e "Assured Controls". A edição Enterprise Standard **não** cobre o processamento. | [G1] [G2] |
| Regiões disponíveis | Confirmado | Estados Unidos, Europa ou sem preferência. Aplica-se por unidade organizacional ou por grupo. | [G2] |
| Região dos ficheiros criados por uma conta de serviço | Inconclusivo | A Google continua a não o dizer. Há três regras oficiais que apontam em sentidos diferentes: (1) "Google Drive stores files in the region designated by the data region policy of the file creator"; (2) quem não tem uma edição suportada não fica coberto, mesmo com a política aplicada à sua unidade organizacional (uma conta de serviço não tem licença); (3) um Drive partilhado pode ser atribuído a uma unidade organizacional e "the data in those shared drives follows your data region policies". A regra 3 é nova face à pesquisa de 14/12 e sugere que a política do Drive partilhado pode valer seja quem for o criador, mas a página não o afirma. | [G1] [G2] [G4] |
| O CDPA cobre categorias especiais de dados | Confirmado | "Customer Personal Data" inclui "any special categories of personal data or sensitive data defined under Applicable Privacy Law". O CDPA foi alterado a 15/12/2026, depois da pesquisa de 14/12; a definição mantém-se. | [G5] |
| Mecanismo de transferência | Confirmado | Sem requisito para países adequados. Para os restantes: a solução alternativa que a Google adotar (por exemplo, um quadro de proteção de dados reconhecido) ou, na falta dela, cláusulas contratuais-tipo. Apagamento num máximo de 180 dias. | [G5] |
| Lixo do Drive: 30 dias | Confirmado | "Files you move to the Trash are deleted forever after 30 days." | [G6] |

### Impacto

- **Política de privacidade:** a linha da Google foi corrigida (edições que cobrem o processamento) e ficou com o mecanismo de transferência. Continuam `[A CONFIRMAR]` a edição do Workspace (depende do Salvador) e a região dos ficheiros criados por conta de serviço.
- **Texto deste ADR:** a frase "O processamento só fica coberto nas edições Enterprise" (secção "Região de dados") está imprecisa; a tabela de edições, que diz Enterprise Plus, está certa.
- **Sub-decisão do acesso ao Drive:** mantém-se. A delegação ao nível do domínio em produção continua a ser a única configuração que cumpre as três regras ao mesmo tempo: o criador é um utilizador com licença e o Drive partilhado está numa unidade organizacional com a política Europa.

### Propostas para o João

Nenhuma muda a decisão aceite.

1. **Proposta: acrescentar um passo à preparação da produção.** Definir a política de região "Europa" na unidade organizacional de topo e confirmar, em Aplicações > Google Workspace > Drive e Documentos > Gerir Drives partilhados, que o Drive "Health Hub" está nessa unidade. Por omissão as políticas do topo aplicam-se a todos os Drives partilhados [G4]. Custa dois minutos e cobre a regra 3.
2. **Proposta: manter a pergunta ao suporte da Google**, agora mais precisa: "num Drive partilhado atribuído a uma unidade organizacional com região Europa, um ficheiro criado por uma conta de serviço membro fica na Europa?". Se a resposta for sim, pode simplificar-se para membro simples, como este ADR já previa.
3. **Proposta: não subir de edição só pelo processamento.** Cobrir o processamento exige Enterprise Plus ou um suplemento pago; para um utilizador e ficheiros que o servidor só lê e grava, o ganho não justifica. O consentimento passa a dizer com clareza que só o repouso fica na UE.

### Fontes da verificação

Todas lidas a 2026-12-17.

- [G1] [Dados cobertos pelas regiões de dados](https://knowledge.workspace.google.com/admin/compliance/data-covered-by-data-regions) — Ajuda do Google Workspace, atualizada a 10/12/2026
- [G2] [Escolher a localização geográfica dos dados](https://knowledge.workspace.google.com/admin/compliance/choose-a-geographic-location-for-your-data) — Ajuda do Google Workspace, atualizada a 10/12/2026
- [G3] [Termos específicos dos serviços do Google Workspace](https://workspace.google.com/terms/service-terms/) — secção das regiões de dados, alterados a 12/10/2026 (lidos os primeiros 100 000 caracteres)
- [G4] [Gerir políticas de dados de Drives partilhados específicos](https://knowledge.workspace.google.com/admin/drive/manage-data-policies-for-specific-shared-drives) — Ajuda do Google Workspace, atualizada a 10/12/2026
- [G5] [Cloud Data Processing Addendum](https://cloud.google.com/terms/data-processing-addendum) — Google, alterado a 15/12/2026; definições e transferências confirmadas no texto da página
- [G6] [Lixo do Drive](https://support.google.com/drive/answer/2375102) — Ajuda do Google Drive (a parte sobre Drives partilhados veio truncada)

Não verificado: se o suplemento "Enterprise Data Regions" se pode juntar a uma edição Business; o comportamento real de um ficheiro criado por conta de serviço (só um teste ou o suporte da Google respondem).
