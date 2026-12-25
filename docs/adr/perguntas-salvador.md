# Perguntas para o Salvador

- Data: 2026-12-14
- Só as essenciais: perguntas que só o Salvador pode responder e cuja resposta muda o que construímos.
- O utilizador final é o pai da namorada do Salvador, e o projeto é surpresa: nada se pergunta diretamente ao utilizador antes do setup.
- O MVP é validado em staging com o iPhone e a conta Claude do João, por isso nenhuma destas perguntas bloqueia o MVP. Todas são precisas antes do setup real.
- As restantes perguntas dos ADR (hábitos, modos Foco, unidades, laboratórios, contas Whoop e Oura, etc.) ficam para o setup, respondidas ao vivo com o utilizador. Estão nas secções "Perguntas para o Salvador" de cada ADR.

## Antes do setup real

| # | Pergunta | Porquê | ADR |
|---|---|---|---|
| 1 | Que plano Claude tem a conta dele (Free, Pro, Max)? Se não tiver Pro, oferecemos o Pro? | Sem Pro, a voz fica limitada e o artefacto não lê do servidor. | 0001, 0007 |
| 2 | Que iPhone e iPad tem, e com que versão de iOS (basta um palpite)? | Com iOS 27.2 ou mais recente os Atalhos instalam-se sem criar 17 automações à mão. | 0001, 0006 |
| 6 | Os termos da Oura proíbem enviar os dados dela a AI sem autorização escrita da Oura. Escrevemos à Oura a pedir autorização, e em nome de quem? Se recusarem, avançamos só com a Whoop? | Sem autorização, a Oura não pode ser ligada. | 0004 |
| 7 | As subscrições Whoop e Oura estão ativas? | Sem subscrição, as APIs não devolvem dados. | 0004 |
| 9 | Vais mesmo criar o Google Workspace para ele, e quando? Propomos a edição Business Standard (13,60 € por mês sem IVA). Com que domínio? | Com Workspace, os originais passam para o Google Drive dele; sem ele, ficam no bucket do Railway. O Business Standard é a edição mais barata com região de dados na UE. | 0008 |
| 10 | Quem fica como super administrador do Workspace e quem paga: ele, tu ou nós? | O super administrador aceita o contrato de dados da Google, autoriza o servidor e consegue aceder a todos os ficheiros. | 0008 |
| 11 | A conta Claude dele já existe? Se sim, entra com email e código, com Google ou com Apple? Se for criada de novo, propomos "Continuar com Google" com a conta do Workspace. | Com uma só identidade no iPhone (Claude e Drive) ele não gere palavras-passe separadas. Se a conta já existir, o setup segue o método que ela usa. | 0009 |
| 12 | Quem consegue entrar na conta Claude dele num computador quando for preciso manutenção (trocar a chave, rever permissões), e a quem deve ele ligar quando alguma coisa não funcionar? | O nome dessa pessoa entra nas mensagens do artefacto, e a manutenção do conector faz-se na conta dele. | 0009 |
