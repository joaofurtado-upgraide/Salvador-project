// FonteDemo: responde só às chamadas de `data/calls.json` com as respostas gravadas em
// `data/dataset.json` (as mesmas das ferramentas, sobre dados gerados). Serve de fallback
// quando o conector não está disponível e para desenvolver e testar os ecrãs.
import { datasetKey } from "../core/canonico.js";
import { diferencaDias } from "../core/datas.js";
import { erroFonte } from "../core/erros.js";

const LIGACAO_INDISPONIVEL = {
  available: false,
  url: null,
  expires_at: null,
  message_pt: "Na demonstração não há ficheiros originais.",
};

export class FonteDemo {
  kind = "demo";

  /** @param dataset `{ anchor, responses }` de dataset.json. @param hoje dia local de hoje. */
  constructor(dataset, { hoje }) {
    this.dataset = dataset;
    this.hojeReal = hoje;
  }

  /** O "hoje" das chamadas: a âncora do dataset (só ela tem respostas). */
  today() {
    return this.dataset.anchor;
  }

  /** Dias a somar às datas mostradas para a demo parecer de hoje (só apresentação). */
  shiftDays() {
    return diferencaDias(this.hojeReal, this.dataset.anchor);
  }

  #responder(tool, args) {
    if (tool === "get_document_link") {
      return { document_id: args?.id ?? "", ...LIGACAO_INDISPONIVEL };
    }
    const r = this.dataset.responses[datasetKey(tool, args)];
    if (r === undefined) throw erroFonte({ code: "demo_sem_resposta" });
    return structuredClone(r);
  }

  watch(tool, args, handler) {
    let ativo = true;
    queueMicrotask(() => {
      if (!ativo) return;
      try {
        handler({ type: "data", data: this.#responder(tool, args), storedAt: null });
      } catch (e) {
        handler({ type: "error", error: erroFonte(e) });
      }
    });
    return () => {
      ativo = false;
    };
  }

  async fetch(tool, args) {
    return this.#responder(tool, args);
  }

  async call() {
    throw erroFonte({ code: "demo_so_leitura" });
  }

  invalidate() {}

  async suportaFicheiros() {
    return false;
  }

  async upload() {
    throw erroFonte({ code: "demo_so_leitura" });
  }
}
