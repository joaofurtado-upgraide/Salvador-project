# Health Hub (Salvador-project)

"Médico pessoal de bolso" para **uma única pessoa**: ele fala por voz com o Claude, que conhece os dados de saúde dele (Whoop, Oura, análises, suplementos, medições).
O projeto é **pessoal e surpresa**. O utilizador final é o pai da namorada do Salvador.

## Pessoas

- **Salvador**: chefe do João e intermediário. Responde a perguntas de configuração e decisões que só ele pode tomar. Nunca se pergunta nada diretamente ao utilizador final antes do setup.
- **João**: developer.
- **Félix**: validou a 04/12/2026 que Claude + MCP é viável (secção 10 dos requisitos).

## Língua

Português de Portugal em tudo: conversa, docs, ADRs, issues, commits.

## Fontes de verdade

- `docs/adr/0000-resumo.md`: arquitetura, decisões do João, âmbito do MVP e riscos. **Começa por aqui.**
- `docs/adr/0001` a `0008`: uma decisão de arquitetura por ficheiro (modelo em `docs/adr/README.md`). As notas "Atualização (decisão do João)" prevalecem sobre o texto original.
- `docs/requisitos.md`: goals (G), cenários (SC), requisitos de sistema e de qualidade (QR), iterações e prioridades. As issues usam estes IDs no título (`[C1]`, `[INF-2]`…).
- `docs/adr/perguntas-salvador.md`: só as perguntas essenciais para o Salvador.
- Requisitos: `docs/Health Hub - Documento completo v2.pdf`. Só local: está no `.gitignore` porque tem dados pessoais.

## Como trabalhamos

- **Research = agente com modelo Fable**, sempre. Cada research termina num ADR (novo ou atualizado) com opções, trade-offs, decisão e fontes. Não fazer research inline.
- **Decisões:** o agente propõe ("Proposta"), o João decide ("Aceite"). Registar a decisão no ADR e no `0000-resumo.md`.
- **Perguntas muito específicas de configuração** vão para `perguntas-salvador.md`, curtas e só as essenciais. Mais tarde vão para uma issue com a label `pergunta-salvador`.
- **Desenvolvimento seguido em issues do GitHub** (#1–#36), uma por requisito, com labels `prioridade:P0–P3` e `área:*`, uma milestone por iteração (0 a 4) e dependências na secção "Depende de". Trabalhar por iteração e por prioridade. Não criar issues nem fazer commits sem o João pedir.
- **Mostrar resumos e decisões no terminal**, com recomendação, não só em ficheiros.
- **Folha de horas:** atualizar `docs/horas-salvador.xlsx` no fim de cada sessão, uma linha por sessão, no formato da folha da LiveAura. As horas vêm do registo da sessão; as esperas por agentes não contam como pausa.

## Plano atual

MVP validado num ambiente **staging** no Railway, no iPhone e na conta Claude do João, com dados gerados. Não há demo de Natal. O setup com o utilizador final vem depois do MVP validado. O âmbito está em `0000-resumo.md`.

## Stack (decidida)

- **Servidor:** TypeScript, SDK MCP oficial 2.x com Hono. Um único `POST /mcp` em Streamable HTTP sem estado, mais REST `/v1` para os Atalhos. Chave fixa em cabeçalho, com OAuth como plano B.
- **Railway (UE, Amesterdão):** serviços `api` (nunca adormece) e `jobs` (cron de 15 em 15 minutos, decide pela hora de Lisboa), mais Postgres oficial com pgvector.
- **Originais:** Google Drive partilhado do Workspace do utilizador, acedido por conta de serviço, atrás da interface `OriginalStore` (drivers `drive` e `s3`). A cópia para o R2 está por reavaliar.
- **LLM:** API da Anthropic para ler documentos e para a frase do dia. O modelo é configurável.
- **Ecrãs:** um artefacto do Claude que lê do servidor pelo conector, que se chama exatamente "Health Hub".
- **iPhone:** Atalhos para os suplementos e para "Guardar no Health Hub".

## Regras do produto que o código tem de respeitar

- **Brain em duas camadas.** O `arquivo` só acrescenta (tudo tal e qual). Os `factos` só têm o que ele confirmou. Interpretações da AI (como a frase do dia) ficam em `derivados`, nunca em factos.
- **Nada muda sem confirmação.** Ferramentas de leitura têm `readOnlyHint`. Cada escrita é uma ferramenta própria, configurada como "Always ask" (exceto o `build_dossier`, que só grava um derivado regenerável: "Always allow", ADR 0009).
- **Factos, não diagnósticos.** O dossiê para o médico só leva dados em tabelas, cada um com a origem.
- **Valores numéricos vêm de SQL, não do RAG.** O RAG (híbrido, dentro do projeto) serve o texto livre do arquivo.
- **Scores de marca não se misturam.** Recovery, Readiness e Strain ficam separados. A média só se aplica a medidas físicas comparáveis, e a temperatura entra como desvio.
- **Nada de dados de saúde em logs.**

## Privacidade e segurança

- **O repositório no GitHub é público** até o João decidir o contrário. Nunca fazer commit de dados pessoais, do PDF dos requisitos, de documentos reais nem de segredos (`.env`).
- **Dados reais só em produção**, depois do setup. O staging usa sempre dados gerados.
- `railway up` e `railway variables set` só com pedido explícito do João.
