// FonteMcp: o ÚNICO módulo que fala com a plataforma de artefactos do claude.ai
// (`claude.use("mcp")`, watchTool, callTool, listTools, invalidate). Tudo o resto do artefacto
// usa a interface FonteDeDados:
//   kind, today(), shiftDays(), watch(tool, args, handler) -> unsubscribe,
//   fetch(tool, args), call(tool, args), invalidate(tool), suportaFicheiros(), upload(ficheiro).
// Regras da plataforma: ver README.md ("Plataforma").
import { classificarErro, erroFonte } from "../core/erros.js";
import { LIMITE_BASE64_INLINE, LIMITE_UPLOAD_BYTES, MENSAGEM_ATALHO } from "../core/documentos.js";
import { tipoDoFicheiro } from "../core/tipo-ficheiro.js";

/** O conector chama-se exatamente assim (o artefacto encontra-o pelo nome). */
export const SERVIDOR = "Health Hub";

/** Leituras do manifesto do ADR 0007 (ponto 3) mais get_today. */
export const FERRAMENTAS_LEITURA = [
  "get_today",
  "list_metrics",
  "get_daily_insight",
  "get_metrics",
  "get_labs",
  "get_supplements",
  "get_supplement_changes",
  "get_intakes",
  "get_measurements",
  "list_documents",
  "search_archive",
  "get_document",
  "get_document_link",
  "get_status",
];

/**
 * As únicas escritas do artefacto. `build_dossier` só cria o PDF do dossiê (sem efeito clínico).
 * `confirm_document` faz-se só na conversa.
 */
export const FERRAMENTAS_ESCRITA = ["set_today_metrics", "upload_document", "build_dossier"];

/** Capacidade a declarar depois de publicar (`declare_capabilities`). */
export const MANIFESTO = {
  mcp: {
    servers: [{ server: SERVIDOR, tools: [...FERRAMENTAS_LEITURA, ...FERRAMENTAS_ESCRITA] }],
  },
};

/** Invalidações depois de uma escrita, para as leituras refrescarem. */
const INVALIDA = {
  set_today_metrics: ["get_today"],
  upload_document: ["list_documents"],
};

/**
 * Pede à plataforma a capacidade `mcp`. Devolve o namespace, ou `null` se não houver.
 * Pode demorar muito a dar `null`: quem chama deve desenhar já com a demo.
 */
export async function obterMcp(janela) {
  try {
    const mcp = await janela.claude?.use?.("mcp");
    return mcp ?? null;
  } catch {
    return null;
  }
}

function lerBase64(ficheiro) {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onerror = () => reject(erroFonte({ code: "upstream_error" }));
    leitor.onload = () => resolve(String(leitor.result).replace(/^data:[^,]*,/, ""));
    leitor.readAsDataURL(ficheiro);
  });
}

export class FonteMcp {
  kind = "mcp";

  /**
   * @param mcp namespace devolvido por `claude.use("mcp")`.
   * @param hoje dia local de hoje (YYYY-MM-DD).
   * @param opcoes `aleatorio` (atraso das repetições) e `temporizador` (para testes).
   */
  constructor(mcp, { hoje, aleatorio = Math.random, temporizador = setTimeout } = {}) {
    this.mcp = mcp;
    this.hojeReal = hoje;
    this.aleatorio = aleatorio;
    this.temporizador = temporizador;
    this.fileArgs = null;
  }

  today() {
    return this.hojeReal;
  }

  shiftDays() {
    return 0;
  }

  #exigir(lista, tool) {
    if (!lista.includes(tool)) throw erroFonte({ code: "not_in_manifest" });
  }

  /**
   * Leitura "ao vivo" (watchTool). O handler recebe `{type:"data", data, storedAt}` ou
   * `{type:"error", error}`. Erros transitórios repetem-se uma vez, com atraso aleatório.
   */
  watch(tool, args, handler) {
    try {
      this.#exigir(FERRAMENTAS_LEITURA, tool);
    } catch (e) {
      queueMicrotask(() => handler({ type: "error", error: classificarErro(e) }));
      return () => {};
    }
    const entrada = args && Object.keys(args).length > 0 ? args : null;
    let cancelado = false;
    let desligar = null;
    let temporizadorId = null;
    let tentativas = 0;
    let geracao = 0;

    const parar = () => {
      desligar?.();
      desligar = null;
    };

    const iniciar = () => {
      const minha = ++geracao;
      let semRetorno = false;
      const aoReceber = (ev) => {
        if (cancelado || minha !== geracao) return;
        if (ev?.type === "data") {
          handler({
            type: "data",
            data: ev.result?.payload,
            storedAt: ev.result?.cache?.storedAt ?? null,
          });
          return;
        }
        const e = classificarErro(ev?.error);
        if (e.categoria === "transitorio" && e.retryable && tentativas < 1) {
          tentativas++;
          semRetorno = true;
          parar();
          const espera = e.retryAfterMs ?? 500 + this.aleatorio() * 1000;
          temporizadorId = this.temporizador(() => {
            if (!cancelado) iniciar();
          }, espera);
          return;
        }
        handler({ type: "error", error: e });
      };
      try {
        const u = this.mcp.watchTool(SERVIDOR, tool, entrada, aoReceber);
        if (semRetorno || cancelado || minha !== geracao) u?.();
        else desligar = u;
      } catch (err) {
        handler({ type: "error", error: classificarErro(err) });
      }
    };
    iniciar();

    return () => {
      cancelado = true;
      if (temporizadorId !== null) clearTimeout(temporizadorId);
      parar();
    };
  }

  /** Leitura pontual por gesto do utilizador (abrir um original, autorizar uma leitura). */
  async fetch(tool, args) {
    this.#exigir(FERRAMENTAS_LEITURA, tool);
    try {
      const r = await this.mcp.callTool(SERVIDOR, tool, args ?? {});
      return r?.payload;
    } catch (e) {
      throw erroFonte(e);
    }
  }

  /** Escrita (só as de FERRAMENTAS_ESCRITA). Nunca se repete sozinha. */
  async call(tool, args) {
    this.#exigir(FERRAMENTAS_ESCRITA, tool);
    let r;
    try {
      r = await this.mcp.callTool(SERVIDOR, tool, args);
    } catch (e) {
      throw erroFonte(e);
    }
    for (const t of INVALIDA[tool] ?? []) this.invalidate(t);
    return r?.payload;
  }

  invalidate(tool) {
    try {
      this.mcp.invalidate?.(SERVIDOR, tool);
    } catch {
      // Sem cache para invalidar: as leituras refrescam no próximo intervalo.
    }
  }

  /** `fileArgs` (argumentos-ficheiro até 16 MiB) só existe em algumas vistas. */
  async suportaFicheiros() {
    if (this.fileArgs === null) {
      try {
        const { fileArgs } = await this.mcp.listTools();
        this.fileArgs = fileArgs === true;
      } catch {
        this.fileArgs = false;
      }
    }
    return this.fileArgs;
  }

  /**
   * Envia um ficheiro por `upload_document`. Com `fileArgs`, o argumento `content_base64` leva
   * `{ $file: { data, name, type } }` (até 16 MiB); sem, só cabe base64 inline até 1 MiB.
   * Acima disso: mensagem a mandar usar o Atalho.
   */
  async upload(ficheiro) {
    if (ficheiro.size > LIMITE_UPLOAD_BYTES) {
      throw erroFonte({ code: "tool_error", message: MENSAGEM_ATALHO });
    }
    const tipo = tipoDoFicheiro(ficheiro);
    const base = { filename: ficheiro.name, mime_type: tipo };
    if (await this.suportaFicheiros()) {
      return this.call("upload_document", {
        ...base,
        content_base64: { $file: { data: ficheiro, name: ficheiro.name, type: tipo } },
      });
    }
    const tamanhoBase64 = Math.ceil(ficheiro.size / 3) * 4;
    if (tamanhoBase64 > LIMITE_BASE64_INLINE) {
      throw erroFonte({ code: "tool_error", message: MENSAGEM_ATALHO });
    }
    return this.call("upload_document", { ...base, content_base64: await lerBase64(ficheiro) });
  }
}
