# 0000. Resumo da arquitetura

- Estado: Proposta
- Data: 2026-12-14
- Resume os ADR 0001 a 0007 depois da revisão cruzada. As perguntas em aberto estão em [perguntas-salvador.md](perguntas-salvador.md).

## Decisões do João (2026-12-14)

Estas decisões prevalecem sobre o texto original dos ADR.

1. **Arquitetura geral aceite:** Claude, conector MCP, servidor no Railway e Atalhos (0001).
2. **Não há demo de Natal com dados fictícios.** Em vez dela, um **MVP** que valida as funcionalidades principais num ambiente de **staging** no Railway, testado no iPhone e na conta Claude do João, com dados gerados. O setup com o utilizador final vem depois do MVP validado (0001, 0003, 0007).
3. **Servidor em TypeScript** (0002).
4. **O RAG fica dentro do âmbito do projeto:** primeiro a pesquisa de texto, depois o RAG híbrido com avaliação (0005).
5. **Os termos da Oura ficam para o Salvador responder** (perguntas-salvador.md, 0004). A 15/12/2026 o Salvador confirmou a restrição da Oura e o fluxo OAuth da Whoop, que já usa; os passos ficaram no 0004. Depois da research sobre um MCP pessoal de wearables (post no Reddit), o João aceitou: manter a opção A com a Oura dependente de autorização escrita; afinar o pedido à Oura (secção 2(a)(i) e base dos serviços alojados); o conector "Health Hub" é sempre adicionado por nós no setup; testes de contrato às datas da API da Oura na iteração 4.
6. **Originais no Google Drive** do Workspace do utilizador, com o bucket como plano B (0008). A cópia diária para o R2 não se implementa já: reavalia-se mais à frente se é necessária.

Ficam como propostas por omissão, sem objeção: chave fixa no conector com OAuth como plano B (0002); frase do dia gerada quando chegam os dados da noite, o mais tardar às 11:00 (0004); restantes decisões dos ADR 0003, 0004 e 0006.

### Âmbito do MVP (aceite a 2026-12-14, data antecipada)

Validado em staging com o iPhone e a conta Claude do João, com dados gerados.

1. **Servidor base:** MCP em TypeScript com chave fixa, Postgres com o esquema de duas camadas, e dados gerados: 3 meses de Whoop e Oura, 2 análises e 8 suplementos.
2. **Conversa:** C1 (perguntar sobre os dados), C3 (registar por voz) e C4 (mudar suplementos), com "Always ask" na escrita, verificado no iPhone.
3. **Suplementos:** S1 e S2 (lista e histórico) e S3 e S4 (Atalho de hora a hora com "Tomei / Não tomei" e lembrete).
4. **Documentos:**
   - D3: upload pelo atalho "Guardar no Health Hub".
   - D4: leitura de análises com confirmação por documento.
   - `search_archive` com pesquisa de texto; o RAG híbrido vem a seguir, dentro do projeto.
5. **Frase do dia (D5):** gerada pelo LLM.
6. **Artefacto:** os ecrãs E1 a E4 (Hoje, Métrica, Análises, Suplementos), a ler do staging.
7. **Fora do MVP:**
   - Whoop e Oura reais.
   - Dossiê em PDF (E6).
   - Pasta `Entrada` do Drive para o histórico (setup).
   - Cópia para o R2 (a reavaliar).
   - No MVP, os originais vão para um Drive partilhado de teste (driver `drive`, ADR 0008); sem Workspace de teste, driver `s3`.

Por decidir: passar o repositório a privado antes do primeiro commit dos ADR e da criação das issues.

## Arquitetura decidida

```mermaid
flowchart LR
  subgraph IOS["iPhone e iPad"]
    C["Claude: conversa e voz"]
    A["Artefacto: ecrãs (demo embutida ou ao vivo)"]
    S["Atalhos: Suplementos e Guardar no Health Hub"]
  end
  subgraph RW["Railway, EU West, domínio próprio"]
    API["api: POST /mcp e REST /v1 (TypeScript, sempre ligada)"]
    J["jobs: cron de 15 em 15 minutos"]
    PG[("Postgres: arquivo, factos, derivados, sistema")]
  end
  W["API da Whoop"]
  O["API da Oura"]
  L["API da Anthropic: leitura de documentos e frase do dia"]
  D[("Google Drive partilhado (Workspace dele): originais")]
  R[("Cloudflare R2, UE: cópia diária (a reavaliar)")]
  C -->|"MCP, chave em cabeçalho"| API
  A -->|"MCP através do claude.ai"| API
  S -->|"REST, token próprio"| API
  API --> PG
  API --> D
  API --> L
  J --> PG
  J -->|"OAuth, polling"| W
  J -->|"OAuth, polling"| O
  J --> L
  J --> D
  J -.-> R
```

O artefacto não fala com o servidor por `fetch`: tudo passa pelo conector, incluindo o upload do botão "+". Os originais abrem-se pela ligação do Drive (ADR 0008).

## Uma linha por ADR

| ADR | Decisão |
|---|---|
| 0001 | Claude como interface (conversa, voz, artefacto), servidor próprio ligado por conector MCP remoto, Atalhos por REST. Conta Claude em plano Pro no mínimo; a lógica vive no servidor. |
| 0002 | TypeScript com o SDK MCP oficial 2.x e Hono; Streamable HTTP sem estado num único `POST /mcp`; chave fixa em cabeçalho, com OAuth como plano B. 15 ferramentas de leitura em "Always allow" e 15 de escrita em "Always ask". |
| 0003 | Railway em Amesterdão: `api` sem adormecer, Postgres oficial (já traz pgvector) e `jobs`; ambiente `staging` para o MVP. Originais no Drive (0008), com o bucket como plano B; cópia para o R2 a reavaliar. Plano Hobby no staging, Pro antes do primeiro dado real. |
| 0004 | Integração direta com as APIs da Whoop e da Oura, por polling (05:00, janela das 06:30 às 11:00, 13:00). Média só em medidas físicas comparáveis; scores de marca separados. Demo com gerador determinístico. A Oura real depende dos termos. |
| 0005 | Leitura: o LLM lê o PDF ou a imagem e devolve JSON por schema; código determinístico verifica e converte unidades. Pesquisa: texto do Postgres primeiro; RAG híbrido (tsvector + pgvector) a seguir, dentro do projeto, com avaliação e flag. |
| 0006 | Atalhos do iPhone com `GET /v1/due`, `POST /v1/intake` e `POST /v1/documents`; aviso em dois passos; toda a lógica no servidor. Plano B: Web Push. Fora da demo. |
| 0007 | Um artefacto que lê do servidor de staging pelo MCP desde o início; o dataset embutido fica só para desenvolvimento da UI. Upload por `upload_document`, dossiê em PDF com pdfmake. |
| 0008 | Originais num Drive partilhado do Workspace do utilizador, acedido por conta de serviço; Postgres como índice (SHA-256 e id do Drive); bucket como plano B; R2 a reavaliar. |

## Os 5 maiores riscos

1. **Termos da API da Oura.** O acordo em vigor desde 8/6/2026 proíbe usar a API para dar dados a um modelo de AI e limita o que se pode guardar, mesmo com consentimento do utilizador. Sem autorização escrita da Oura, a parte Oura não pode ser ligada. Não afeta a demo. Ação: escrever à Oura esta semana; plano alternativo só com a Whoop (0004).
2. **iPhone por validar.** O Félix testou em Android. Falta confirmar na app iOS: conector e voz em português, autorização de escrita durante a voz, e o artefacto a chamar o conector (a documentação só o descreve na web e no desktop). Ação: teste do primeiro dia num iPhone; o modo demo embutido é a rede de segurança (0001, 0002, 0007).
3. **Prazo.** Faltam menos de 10 dias e as estimativas somadas (artefacto 5 a 6 dias, servidor e ferramentas 2 a 3, dados fictícios e testes) passam esse número para uma pessoa. A parte de conversa da demo precisa do servidor e do conector ligados; só o artefacto é independente. Ação: fechar as perguntas A1 a A6 e B1 já e dar prioridade ao artefacto em modo demo.
4. **A confirmação de escrita depende de definições na conta dele.** Com a conversa em modo Auto, ou com um "Always allow" dado por engano, o toque de confirmação desaparece sem aviso. Ação: "Always ask" explícito em cada escrita, verificação no setup, registo de auditoria (0002).
5. **Dados de saúde em fornecedores americanos sem garantias à medida.** Conta Claude de consumidor (retenção de 30 dias), DPA do Railway sem categorias especiais e logs nos EUA, termos da Whoop que limitam cópias permanentes. Ação: consentimento escrito, região UE, encriptação nossa, nada de saúde nos logs (0001, 0003, 0004). Não é parecer jurídico.

A seguir a estes: um valor de análise mal lido que passe as verificações (0005), a fiabilidade das automações dos Atalhos (0006) e a opção de chave fixa não existir na conta dele (0002).

## Mudanças a fazer ao documento de requisitos

1. **Fluxo 4, D3 e E5 (botão "+").** O artefacto não consegue fazer `POST /documents`. O upload segue pelo conector, com a ferramenta `upload_document`, até 16 MiB por ficheiro e ainda por validar no iPhone. Acima disso usa-se o Atalho. Responde ao ponto "tamanho máximo de upload" da secção 11.
2. **D5, E1, fluxo 6 e fluxo "A manhã".** A frase do dia deixa de ser às 7h: os dados da noite só existem depois de ele acordar e abrir a app Oura. É gerada quando a noite chega, o mais tardar às 11:00; até lá o ecrã Hoje mostra a frase da véspera.
3. **D1 e fluxo 1 (regra de fonte).** A temperatura só entra na média como desvio face ao normal dele; a Whoop dá temperatura absoluta. Fases do sono, passos e energia mostram-se por marca. O cartão "recuperação" é o Recovery da Whoop.
4. **Fluxo 3 e secção 10 (confirmação).** "Permitir sempre na leitura, pedir na escrita" não é o comportamento por omissão. A escrita tem de ser posta em "Always ask" de forma explícita, e ele responde sempre "Allow once".
5. **Secção 9 (ferramentas MCP).** A lista passa de 14 para 30 ferramentas. Entram, entre outras, `upload_document`, `get_dossier_data`, `get_document_link`, `log_intake`, `get_status`, `add_note` e `get_profile`.
6. **Secção 10 (planos).** Os conectores existem em todos os planos, mas o produto exige Pro: no Free a voz fica limitada e os artefactos não chamam conectores.
7. **Fluxo 7.** O ditado do artefacto não existe no iPhone; a voz é a da conversa. A "tarefa agendada que atualiza o artefacto" deixa de ser precisa.
8. **Secção 9 (segurança e dados).** A cópia de segurança diária exige o plano Pro do Railway e uma cópia externa. Os originais são encriptados por nós e abertos pela API. Entidades novas: perfil e medicação, notas, treinos, versões de suplementos; o documento ganha os estados "por ler", "rejeitado" e "erro de leitura".
9. **S3 e fluxo 5.** No iOS 18 a 26 são 17 automações criadas à mão; no iOS 27.2 vão dentro do atalho. O aviso passa a ter dois passos, e o mesmo atalho corre por voz.
10. **Secção 11 (por confirmar).** Acrescentar: autorização da Oura para uso dos dados com AI; como a pasta do Google Drive chega ao servidor no setup.

## Sem ADR, por decidir

- Frase do dia: prompt, modelo, custo e como se avalia. Nenhum ADR a trata; só a hora ficou decidida.
- Política de privacidade e texto do consentimento, que a Whoop, a Oura e o 0003 pedem.
