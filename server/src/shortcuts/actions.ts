// Blocos do formato interno dos Atalhos da Apple. O formato não está documentado pela Apple: as
// chaves vêm de geradores abertos (Cherri e outros; fontes no ADR 0006).
import type { Plist } from "./plist.js";

type Dict = { [chave: string]: Plist };

/** Referência a um valor: o resultado de uma ação anterior ou uma variável do sistema. */
export type Ref = Dict;

export const ITEM_A_REPETIR: Ref = { Type: "Variable", VariableName: "Repeat Item" };
export const ENTRADA_DO_ATALHO: Ref = { Type: "ExtensionInput" };
export const DATA_ATUAL: Ref = { Type: "CurrentDate" };

/** Texto com variáveis no meio. As posições contam-se em unidades UTF-16, como em JavaScript. */
export function texto(...partes: Array<string | Ref>): Dict {
  let string = "";
  const attachmentsByRange: Dict = {};
  for (const p of partes) {
    if (typeof p === "string") string += p;
    else {
      attachmentsByRange[`{${string.length}, 1}`] = p;
      string += "\uFFFC";
    }
  }
  return { Value: { string, attachmentsByRange }, WFSerializationType: "WFTextTokenString" };
}

const anexo = (ref: Ref): Dict => ({ Value: ref, WFSerializationType: "WFTextTokenAttachment" });

export type Campo =
  { chave: string; texto: Array<string | Ref> } | { chave: string; ficheiro: Ref };

function campos(lista: Campo[]): Dict {
  return {
    Value: {
      WFDictionaryFieldValueItems: lista.map((c) =>
        "ficheiro" in c
          ? {
              WFItemType: 5,
              WFKey: texto(c.chave),
              WFValue: {
                Value: anexo(c.ficheiro),
                WFSerializationType: "WFTokenAttachmentParameterState",
              },
            }
          : { WFItemType: 0, WFKey: texto(c.chave), WFValue: texto(...c.texto) },
      ),
    },
    WFSerializationType: "WFDictionaryFieldValue",
  };
}

export interface Pedido {
  url: string;
  cabecalhos: Campo[];
  json?: Campo[];
  formulario?: Campo[];
}

/** Junta as ações por ordem e dá um identificador estável a cada uma (o ficheiro sai sempre igual). */
export class Construtor {
  readonly acoes: Dict[] = [];
  private contador = 0;

  private uuid(): string {
    this.contador += 1;
    return `00000000-0000-4000-8000-${String(this.contador).padStart(12, "0")}`;
  }

  private acao(id: string, parametros: Dict): void {
    this.acoes.push({
      WFWorkflowActionIdentifier: `is.workflow.actions.${id}`,
      WFWorkflowActionParameters: parametros,
    });
  }

  private comResultado(id: string, nome: string, parametros: Dict): Ref {
    const UUID = this.uuid();
    this.acao(id, { UUID, ...parametros });
    return { Type: "ActionOutput", OutputUUID: UUID, OutputName: nome };
  }

  textoFixo(conteudo: string): Ref {
    return this.comResultado("gettext", "Text", { WFTextActionText: conteudo });
  }

  data(formato: Dict): Ref {
    return this.comResultado("format.date", "Formatted Date", {
      WFDate: texto(DATA_ATUAL),
      ...formato,
    });
  }

  pedir(p: Pedido): Ref {
    const corpo: Dict = p.json
      ? { WFHTTPMethod: "POST", WFHTTPBodyType: "JSON", WFJSONValues: campos(p.json) }
      : p.formulario
        ? { WFHTTPMethod: "POST", WFHTTPBodyType: "Form", WFFormValues: campos(p.formulario) }
        : { WFHTTPMethod: "GET" };
    return this.comResultado("downloadurl", "Contents of URL", {
      WFURL: texto(p.url),
      ShowHeaders: true,
      WFHTTPHeaders: campos(p.cabecalhos),
      ...corpo,
    });
  }

  valor(origem: Ref, chave: string): Ref {
    return this.comResultado("getvalueforkey", "Dictionary Value", {
      WFInput: anexo(origem),
      WFGetDictionaryValueType: "Value",
      WFDictionaryKey: chave,
    });
  }

  notificar(titulo: string, ...corpo: Ref[]): void {
    this.acao("notification", {
      WFNotificationActionTitle: titulo,
      WFNotificationActionBody: texto(...corpo),
      WFNotificationActionSound: true,
    });
  }

  /** Corre as ações de dentro só se a referência tiver valor. */
  seExistir(ref: Ref, dentro: () => void): void {
    const GroupingIdentifier = this.uuid();
    this.acao("conditional", {
      GroupingIdentifier,
      WFControlFlowMode: 0,
      WFCondition: 100,
      WFInput: { Type: "Variable", Variable: anexo(ref) },
    });
    dentro();
    this.acao("conditional", { GroupingIdentifier, WFControlFlowMode: 2, UUID: this.uuid() });
  }

  repetir(lista: Ref, dentro: (item: Ref) => void): void {
    const GroupingIdentifier = this.uuid();
    this.acao("repeat.each", { GroupingIdentifier, WFControlFlowMode: 0, WFInput: anexo(lista) });
    dentro(ITEM_A_REPETIR);
    this.acao("repeat.each", { GroupingIdentifier, WFControlFlowMode: 2, UUID: this.uuid() });
  }

  menu(aviso: Ref, opcoes: Array<{ titulo: string; dentro: () => void }>): void {
    const GroupingIdentifier = this.uuid();
    this.acao("choosefrommenu", {
      GroupingIdentifier,
      WFControlFlowMode: 0,
      WFMenuPrompt: texto(aviso),
      WFMenuItems: opcoes.map((o) => o.titulo),
    });
    for (const o of opcoes) {
      this.acao("choosefrommenu", {
        GroupingIdentifier,
        WFControlFlowMode: 1,
        WFMenuItemTitle: o.titulo,
      });
      o.dentro();
    }
    this.acao("choosefrommenu", { GroupingIdentifier, WFControlFlowMode: 2, UUID: this.uuid() });
  }
}
