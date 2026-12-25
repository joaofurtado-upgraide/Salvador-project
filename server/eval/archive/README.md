# Avaliação do arquivo (RAG-2)

Corpus e perguntas fictícios. Correr: `pnpm --filter @health-hub/server eval:archive --mode text`.

Métricas (só sobre as perguntas com resposta, exceto a última):

- `hit_at_1`: média de "algum documento esperado está em 1.º lugar".
- `recall_at_k` (1, 5, 10): média da fração dos documentos esperados que estão nos primeiros k.
- `mrr`: média de 1 / posição do primeiro documento relevante (0 se nenhum).
- `no_answer_false_positive_rate`: nas perguntas sem resposta, fração em que a pesquisa devolveu algo (menos é melhor).

Perguntas falhadas: `missed` (nem todos os esperados no top 5) e `false_positive` (devolveu algo sem haver resposta).

Critério de relevância: uma menção relevante ao tema conta como acerto (por exemplo, "PCR" num pedido de análises).

O conjunto inclui de propósito muitos casos semânticos (paráfrases, PT sobre EN e EN sobre PT), onde a pesquisa por texto é fraca: serve para medir o ganho da pesquisa híbrida, não para a favorecer nem para a penalizar nos casos exatos.

São 55 perguntas (a spec previa 30 a 40): as 15 perguntas sem resposta `n06` a `n20` foram acrescentadas para calibrar o limiar de distância (ver abaixo, ruling do limiar no ADR 0005). A CLI só corre numa base vazia.

## Perguntas n06 a n20 (calibração do limiar de distância)

As 15 perguntas sem resposta `n06` a `n20` foram escritas antes de qualquer distância ser calculada ou vista, para o limiar de distância do ramo vetorial (ADR 0005) não ser ajustado a elas. Foram escolhidas para testar fraquezas da pesquisa por texto: assuntos de saúde que não existem no corpus, alguns vizinhos de temas que existem (radiografia ao tórax e pneumologia, fratura do pulso e ortopedia), em português e em inglês. Ao ler o resultado, lembrar que o conjunto não é neutro: serve para medir falsos positivos, não para representar perguntas reais.

O resultado inclui `debug.distances` (distância de cosseno do melhor pedaço de cada documento devolvido, e se veio do texto), só para calibração: nunca vai na resposta da ferramenta. As corridas `hybrid-*` gravam também o modelo, a revisão, o `dtype` e a versão do transformers.
