import { describe, expect, it } from "vitest";
import { estadoReferencia, estadoToma, varCorReferencia } from "../src/core/cores.js";
import {
  estadoDocumento,
  LIMITE_UPLOAD_BYTES,
  ligacaoSegura,
  resumoMarcadores,
  tipoDocumento,
  validarFicheiro,
} from "../src/core/documentos.js";
import { classificarErro } from "../src/core/erros.js";
import { tipoDoFicheiro } from "../src/core/tipo-ficheiro.js";

describe("cor dos marcadores: só face à referência", () => {
  it("cada ref_status tem rótulo, símbolo e classe próprios", () => {
    expect(estadoReferencia("high")).toMatchObject({
      classe: "ref-alto",
      rotulo: "Acima da referência",
    });
    expect(estadoReferencia("low")).toMatchObject({
      classe: "ref-baixo",
      rotulo: "Abaixo da referência",
    });
    expect(estadoReferencia("normal")).toMatchObject({ classe: "ref-normal" });
    expect(estadoReferencia("unknown")).toMatchObject({
      classe: "ref-sem",
      rotulo: "Sem referência",
    });
    const simbolos = ["low", "normal", "high", "unknown"].map((s) => estadoReferencia(s).simbolo);
    expect(new Set(simbolos).size).toBe(4);
  });

  it("não há estado 'ótimo': o desconhecido cai em 'sem referência'", () => {
    expect(estadoReferencia("optimal").classe).toBe("ref-sem");
    expect(estadoReferencia(undefined).classe).toBe("ref-sem");
    expect(varCorReferencia("high")).toBe("--ref-alto");
  });

  it("tomas", () => {
    expect(estadoToma("taken").rotulo).toBe("Tomou");
    expect(estadoToma("not_taken").simbolo).toBe("✗");
    expect(estadoToma("???").rotulo).toBe("Sem resposta");
  });
});

describe("erros da plataforma por código", () => {
  it("reautenticação", () => {
    const e = classificarErro({ code: "needs_reauth" });
    expect(e.categoria).toBe("reauth");
    expect(e.mensagem).toContain("claude.ai");
    expect(e.retira).toBe(true);
  });

  it("sem conector leva para a demo", () => {
    for (const code of [
      "server_not_connected",
      "selection_required",
      "server_not_found",
      "not_granted",
      "capability_disabled",
      "capability_removed",
      "held_export",
    ]) {
      expect(classificarErro({ code }).categoria).toBe("sem_conector");
    }
  });

  it("autorização, secção indisponível e demasiado grande", () => {
    expect(classificarErro({ code: "approval_required" })).toMatchObject({
      categoria: "aprovacao",
      retira: true,
    });
    expect(classificarErro({ code: "not_in_manifest" }).categoria).toBe("indisponivel");
    expect(classificarErro({ code: "blocked_by_policy" })).toMatchObject({
      categoria: "indisponivel",
      retira: true,
    });
    expect(classificarErro({ code: "response_too_large" }).categoria).toBe("grande");
  });

  it("transitórios mantêm os dados e dizem se repetem", () => {
    const e = classificarErro({ code: "server_unavailable", retryable: true, retryAfterMs: 800 });
    expect(e).toMatchObject({
      categoria: "transitorio",
      retira: false,
      retryable: true,
      retryAfterMs: 800,
    });
  });

  it("tool_error mostra a mensagem do servidor", () => {
    expect(classificarErro({ code: "tool_error", message: "Dados inválidos." }).mensagem).toBe(
      "Dados inválidos.",
    );
  });

  it("código desconhecido conta como upstream_error", () => {
    const e = classificarErro({ code: "coisa_nova" });
    expect(e.code).toBe("upstream_error");
    expect(e.categoria).toBe("transitorio");
    expect(classificarErro(undefined).code).toBe("upstream_error");
  });
});

describe("documentos", () => {
  it("estados", () => {
    expect(estadoDocumento({ kind: "document", status: "confirmed" }).rotulo).toBe("Confirmado");
    expect(estadoDocumento({ kind: "document", status: "pending" }).rotulo).toBe(
      "Lido, por confirmar",
    );
    expect(estadoDocumento({ kind: "document", status: "read_error" }).classe).toBe("est-erro");
    expect(estadoDocumento({ kind: "note", status: null }).rotulo).toBe("Nota");
  });

  it("tipos e resumo de marcadores", () => {
    expect(tipoDocumento("analises")).toBe("Análises");
    expect(tipoDocumento("exame_imagem")).toBe("Exame imagem");
    expect(
      resumoMarcadores({ markers_source: "confirmados", marker_count: 33, out_of_range_count: 2 }),
    ).toBe("33 marcadores, 2 fora da referência");
    expect(
      resumoMarcadores({ markers_source: "extraidos", marker_count: 1, out_of_range_count: 0 }),
    ).toBe("1 marcador (lidos automaticamente, por confirmar)");
    expect(resumoMarcadores({ markers_source: null, marker_count: 0, out_of_range_count: 0 })).toBe(
      "",
    );
  });

  it("valida o ficheiro: tamanho até 16 MiB e tipo", () => {
    expect(validarFicheiro({ size: 5_000_000, type: "application/pdf" })).toBeNull();
    expect(validarFicheiro({ size: LIMITE_UPLOAD_BYTES, type: "image/jpeg" })).toBeNull();
    expect(validarFicheiro({ size: LIMITE_UPLOAD_BYTES + 1, type: "application/pdf" })).toContain(
      "Atalho «Guardar no Health Hub»",
    );
    expect(validarFicheiro({ size: 10, type: "application/zip" })).toContain("PDF");
    expect(validarFicheiro({ size: 0, type: "application/pdf" })).toContain("vazio");
    expect(validarFicheiro(undefined)).toContain("nenhum");
    expect(validarFicheiro({ size: 10, type: "" })).toBeNull();
  });

  it("tipo pelo nome quando o browser não o dá", () => {
    expect(tipoDoFicheiro({ name: "IMG_1.HEIC", type: "" })).toBe("image/heic");
    expect(tipoDoFicheiro({ name: "a.pdf", type: "application/pdf" })).toBe("application/pdf");
    expect(tipoDoFicheiro({ name: "x", type: "" })).toBe("application/octet-stream");
  });

  it("só abre ligações https", () => {
    expect(ligacaoSegura("https://drive.google.com/file/d/1")).toBe(true);
    expect(ligacaoSegura("javascript:alert(1)")).toBe(false);
    expect(ligacaoSegura("http://x")).toBe(false);
    expect(ligacaoSegura(null)).toBe(false);
  });
});
