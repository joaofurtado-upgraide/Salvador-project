# Decisões de arquitetura (ADRs)

Cada decisão de arquitetura do Health Hub fica registada aqui, num ficheiro `NNNN-titulo.md`.
O research de cada tema é feito por um agente (modelo Fable) que compara opções e trade-offs e propõe uma decisão.
O estado começa em **Proposta** e passa a **Aceite** depois de revista por nós.
Perguntas de configuração muito específicas ficam na secção "Perguntas para o Salvador" de cada ADR e são reunidas numa issue com a label `pergunta-salvador`.

Ponto de partida: o documento de requisitos v2 (14/12/2026), que já propõe Claude + conector MCP + servidor no Railway, validado pelo Félix a 04/12/2026.
Plano (decisão de 14/12/2026): MVP validado num ambiente de staging, com o iPhone e a conta Claude do João; depois, o setup com o utilizador final. Não há demo de Natal com dados fictícios.

| # | Tema | Estado |
|---|------|--------|
| [0000](0000-resumo.md) | Resumo da arquitetura: diagrama, decisões, riscos e mudanças aos requisitos | Proposta |
| 0001 | Arquitetura geral (Claude + MCP vs alternativas) | Aceite |
| 0002 | Servidor MCP: transporte, SDK e autenticação | Aceite (TypeScript) |
| 0003 | Alojamento, base de dados, ficheiros, encriptação e backups | Proposta |
| 0004 | Integração Whoop e Oura | Proposta |
| 0005 | Leitura de documentos e RAG sobre o arquivo | Aceite (RAG no âmbito) |
| 0006 | Atalhos do iPhone (suplementos e upload) | Proposta |
| 0007 | Artefacto: ecrãs, acesso ao servidor e modo demo | Aceite (MVP em staging, sem demo) |
| [0008](0008-armazenamento-originais.md) | Armazenamento dos originais: Google Drive (Workspace do utilizador) vs bucket | Aceite (R2 a reavaliar) |
| [0009](0009-ux-autenticacao.md) | Autenticação e confirmações vistas pela experiência de uso (chave fixa, OAuth com Google, conector do Drive, voz) | Aceite |
| [perguntas-salvador.md](perguntas-salvador.md) | Perguntas para o Salvador, de todos os ADR, sem duplicados e por tema | Proposta |

## Modelo

```markdown
# NNNN. Título

- Estado: Proposta | Aceite | Substituída por NNNN
- Data: AAAA-MM-DD
- Requisitos relacionados: (IDs do documento, ex. D4, E6)

## Contexto
O problema e as restrições (do documento de requisitos e do prazo).

## Opções consideradas
### Opção A — nome
Descrição curta. Prós. Contras. Custo/esforço. Risco para a demo de 24/12.
(2 a 4 opções)

## Decisão
A opção escolhida e porquê.

## Consequências
O que fica mais fácil, o que fica mais difícil, o que adiamos.

## Perguntas para o Salvador
Perguntas específicas de configuração que só ele pode responder (ou "nenhuma").

## Fontes
Links consultados, com data.
```
