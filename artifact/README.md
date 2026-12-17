# Artefacto "Health Hub"

Os ecrãs do Health Hub (Hoje, Métrica, Análises, Suplementos, Documentos) num artefacto do claude.ai. Lê do servidor pelo conector MCP chamado exatamente **"Health Hub"** e, sem conector, mostra uma demonstração com dados gerados (etiqueta "Demo" sempre visível).

Módulos ES sem build: o `index.html` carrega `src/main.js`. As únicas dependências do browser são Chart.js 4.6.3 e `chartjs-plugin-annotation` 3.1.0, do cdnjs, com versão exata e SRI (a CSP do artefacto só deixa o cdnjs, o jsDelivr e o unpkg).

## Estrutura

| Ficheiro | Função |
|---|---|
| `index.html` | página (`<title>`, `claude:search`, `viewport-fit=cover`, scripts UMD) |
| `src/main.js`, `src/app.js` | arranque, casca (separadores, avisos) e navegação por hash (`#hoje`, `#metrica-hrv`, `#analises`, `#suplementos`, `#documentos`) |
| `src/fonte/fonte-mcp.js` | **o único módulo que fala com a plataforma** (`claude.use("mcp")`, `watchTool`, `callTool`, `listTools`, `invalidate`) |
| `src/fonte/fonte-demo.js` | `FonteDemo`: responde com `data/dataset.json` |
| `src/ecras/*.js` | um ecrã por ficheiro |
| `src/core/*.js` | lógica de apresentação pura e testada (formatação, cores, períodos, erros, séries dos gráficos) |
| `src/ui/*.js` | DOM sem `innerHTML`, secções com estados, módulo do Chart.js |
| `data/dataset.json`, `data/calls.json` | dataset embutido e as chamadas que os ecrãs fazem (gerados por `pnpm --filter @health-hub/server dataset:build`) |

A interface `FonteDeDados` (`kind`, `today()`, `shiftDays()`, `watch`, `fetch`, `call`, `invalidate`, `suportaFicheiros`, `upload`) separa os ecrãs da plataforma: trocar para outra fonte não toca nos ecrãs.

## Desenvolvimento

```
pnpm --filter @health-hub/artifact test    # Vitest + jsdom (sem conector, sem rede)
```

Os testes usam a `FonteDemo`, um conector simulado e um duplo do Chart.js (o jsdom não tem canvas). Um teste confirma que `datasetKey` do browser dá o mesmo que `server/src/seed/dataset.ts`.

A demo só sabe responder às chamadas de `data/calls.json`: se um ecrã passar a fazer outra chamada, é preciso acrescentá-la a esse ficheiro e regenerar o dataset (o teste "só pede ao servidor chamadas que a demo conhece" falha antes).

## Plataforma (regras do claude.ai, runtime contract 0.2.110)

- **Capacidade `mcp`:** `const mcp = await claude.use("mcp")` devolve o namespace ou `null`. Pode demorar a resolver, por isso o ecrã desenha logo com a demo e passa para o conector quando ele chega. Sem conector (`null`, ou erros `server_not_connected`, `selection_required`, `server_not_found`, `not_granted`, `capability_disabled`, `capability_removed`, `held_export`), fica na demo com um aviso.
- **Leituras:** `mcp.watchTool("Health Hub", tool, input, handler)` (input `null` se não houver argumentos), que devolve a função para cancelar. `result.payload` é o `structuredContent`; `result.cache.storedAt` dá o "Atualizado às…". Erros transitórios (`server_unavailable`, `upstream_error` com `retryable`) repetem uma vez, com atraso aleatório; os dados já mostrados mantêm-se. Recusas (`needs_reauth`, `server_not_connected`, `blocked_by_policy`, `approval_required`) retiram os dados. `approval_required` mostra um botão "Autorizar" que repete as leituras pendentes uma vez por `callTool`. Nas escritas, "Autorizar" repete a mesma escrita com o mesmo ficheiro.
- **Escritas:** `await mcp.callTool("Health Hub", tool, input)`. O artefacto só escreve com `set_today_metrics`, `upload_document` e `build_dossier` (esta só cria o PDF do dossiê, sem efeito clínico). Uma escrita que falha nunca se repete sozinha. Depois de escrever, `mcp.invalidate("Health Hub", tool)` para as leituras refrescarem. **`confirm_document` nunca se chama daqui**: confirmar faz-se na conversa.
- **Upload (botão "+"):** `<input type="file">` e `upload_document`. Se `await mcp.listTools()` der `fileArgs === true`, o ficheiro vai (até 16 MiB) em `content_base64: { $file: { data, name, type } }`. Sem `fileArgs`, o base64 vai inline só até 1 MiB. Acima disso (ou acima de 16 MiB), o ecrã diz para usar o Atalho "Guardar no Health Hub".
- **Dados nunca são markup:** tudo entra no DOM como texto (`textContent`); ligações vindas dos dados só abrem se começarem por `https://`.
- **Armazenamento:** `localStorage` guarda só o ecrã e o período escolhidos (com `try/catch`). Nada de dados de saúde.
- **Hash:** só `#nome` simples, nunca `#/caminho` nem query string.
- **Datas:** o "hoje" é a data local do dispositivo (nunca `toISOString()`). Na demo, as chamadas usam a âncora do dataset e as datas mostradas deslocam-se até hoje.

## Por confirmar (não está no resumo da plataforma)

- `callTool` em ferramentas só de leitura (`get_document_link`, botão "Autorizar" das leituras).
- Que o `$file` de `content_base64` se aplique também a base64 passado a `upload_document` por este conector (o resumo só dá o formato do argumento-ficheiro).
- Que o UMD do plugin de anotações exija `Chart.register` (verificado no código do cdnjs, não na documentação da plataforma).
- Que `mcp.invalidate` faça `watchTool` voltar a pedir os dados.
- O `src/estilos.css` ao lado do `index.html` numa publicação por ficheiros.
- Que o iPhone (app e Safari) dê acesso ao `mcp` (ADR 0007, ponto 10).

## Publicar no claude.ai (depois do staging, com o conector criado)

Não faz parte desta tarefa. Passos:

1. No claude.ai, adicionar o conector personalizado com o nome **exatamente** `Health Hub` (não renomear nem duplicar). Exige plano Pro, Max, Team ou Enterprise.
2. Publicar a partir de ficheiros, **na conta do utilizador** (quem vê de fora não tem `mcp`): `index.html`, `src/**` e `data/dataset.json`. Os caminhos relativos mantêm-se (`src/main.js`, `data/dataset.json`).
3. Declarar a capacidade `mcp` com o manifesto mínimo (o mesmo que `MANIFESTO` em `src/fonte/fonte-mcp.js`):

```json
{
  "mcp": {
    "servers": [
      {
        "server": "Health Hub",
        "tools": [
          "get_today", "list_metrics", "get_daily_insight", "get_metrics", "get_labs",
          "get_supplements", "get_supplement_changes", "get_intakes", "get_measurements",
          "list_documents", "search_archive", "get_document", "get_document_link", "get_status",
          "set_today_metrics", "upload_document", "build_dossier"
        ]
      }
    ]
  }
}
```

4. Na primeira abertura o Claude pede a aprovação de cada ferramenta *(por confirmar no claude.ai)*. Manter "Pedir sempre" nas três escritas.
5. Testar no iPhone (app do Claude e Safari): abrir, aprovar, ver os 4 cartões, enviar um PDF pelo "+", abrir um original (ADR 0007, ponto 10).

## Dossiê (E6)

O botão "Dossiê" do ecrã Análises chama `build_dossier` (últimos 12 meses, todas as secções, língua pt) e mostra a ligação assinada de 15 minutos, aberta por um `<a href>` (só se for `https://`). O PDF é gerado **no servidor** (pdfmake, `server/src/domain/dossier/pdf.ts`): partilhar o template com o artefacto exigiria um passo de build que o artefacto não tem, e a plataforma só dá `downloads.save` com os bytes na página, que a CSP não deixa buscar. Escolher secções, período ou médico faz-se na conversa (`get_dossier_data` e `build_dossier`).

`get_dossier_data` e `confirm_document` ficam de fora do manifesto: o primeiro é para a conversa; o segundo nunca.
