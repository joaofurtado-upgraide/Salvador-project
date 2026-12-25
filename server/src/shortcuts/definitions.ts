// Os Atalhos do Health Hub (ADR 0006): só chamam o /v1 e mostram o que o servidor responde.
import { Construtor, ENTRADA_DO_ATALHO, type Campo, type Ref } from "./actions.js";
import type { Plist } from "./plist.js";

export type Ambiente = "staging" | "production";

export interface OpcoesAtalhos {
  ambiente: Ambiente;
  /** Origem do servidor, sem caminho (https://dominio). */
  url: string;
  /** Mete os 17 lembretes no "Suplementos". Exige iOS 27.2 e assinatura num macOS 27. */
  lembretes: boolean;
}

export interface Atalho {
  nome: string;
  plist: { [chave: string]: Plist };
}

const VERSAO = "2";
const HORAS_DOS_LEMBRETES = Array.from({ length: 17 }, (_, i) => i + 7);
/** Versões da app Atalhos: a do iOS 27.2 (gatilhos de hora do dia) e uma anterior ao iOS 27. */
const CLIENTE_27_2 = "5114.0.8.3";
const CLIENTE_ANTERIOR = "2605.0.5";
/**
 * O servidor junta ficheiros com o mesmo `batch_id`, que tem de ser um UUID, e os Atalhos não têm
 * ação para criar um: a data preenche os dígitos de um UUID v4 válido. Em vez da hora usa os
 * milissegundos do dia (A), porque o relógio de 12 horas do iPhone pode acrescentar texto à hora.
 */
export const FORMATO_LOTE = "yyyyMMdd-mmss-4SSS-8000-0000AAAAAAAA";

interface Base {
  c: Construtor;
  cabecalhos: Campo[];
}

function comecar(): Base {
  const c = new Construtor();
  // Tem de ser a primeira ação: a pergunta de importação aponta para o índice 0.
  const token = c.textoFixo("");
  const hora = c.data({ WFDateFormatStyle: "ISO 8601", WFISO8601IncludeTime: true });
  return {
    c,
    cabecalhos: [
      { chave: "Authorization", texto: ["Bearer ", token] },
      { chave: "X-Device-Time", texto: [hora] },
      { chave: "X-Shortcut-Version", texto: [VERSAO] },
    ],
  };
}

/** Mostra a mensagem do servidor. Num erro ela vem em `error.message`; só uma das duas existe. */
function mostrarResposta(c: Construtor, titulo: string, resposta: Ref): void {
  c.notificar(titulo, c.valor(resposta, "message"), c.valor(resposta, "error.message"));
}

function montar(c: Construtor, extra: { [chave: string]: Plist } = {}): Atalho["plist"] {
  return {
    WFWorkflowClientVersion: CLIENTE_ANTERIOR,
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowIcon: { WFWorkflowIconGlyphNumber: 59511, WFWorkflowIconStartColor: 463140863 },
    WFWorkflowTypes: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowImportQuestions: [
      {
        ActionIndex: 0,
        Category: "Parameter",
        ParameterKey: "WFTextActionText",
        Text: "Cola aqui o código de acesso (começa por hh_sc_)",
        DefaultValue: "",
      },
    ],
    WFWorkflowActions: c.acoes,
    ...extra,
  };
}

function teste(url: string): Atalho["plist"] {
  const { c, cabecalhos } = comecar();
  mostrarResposta(c, "Health Hub", c.pedir({ url: `${url}/v1/ping`, cabecalhos }));
  return montar(c);
}

function suplementos(url: string, origem: "auto" | "manual", lembretes: boolean): Atalho["plist"] {
  const { c, cabecalhos } = comecar();
  const pendentes = c.pedir({ url: `${url}/v1/due?source=${origem}`, cabecalhos });
  if (origem === "manual") {
    // A pedido, diz sempre alguma coisa ("Nada para tomar agora.").
    mostrarResposta(c, "Suplementos", pendentes);
  } else {
    // De hora a hora fica em silêncio, exceto num erro: um token errado não pode parecer "nada a tomar".
    const erro = c.valor(pendentes, "error.message");
    c.seExistir(erro, () => c.notificar("Suplementos", erro));
  }
  c.repetir(c.valor(pendentes, "prompts"), (aviso) => {
    const mensagem = c.valor(aviso, "message");
    const id = c.valor(aviso, "prompt_id");
    // Com o iPhone bloqueado o menu pode esperar pelo desbloqueio: a notificação chega primeiro.
    if (origem === "auto") c.notificar("Suplementos", mensagem);
    const responder = (answer: "taken" | "not_taken") => (): void => {
      const resposta = c.pedir({
        url: `${url}/v1/intake`,
        cabecalhos,
        json: [
          { chave: "prompt_id", texto: [id] },
          { chave: "answer", texto: [answer] },
        ],
      });
      mostrarResposta(c, "Suplementos", resposta);
    };
    c.menu(mensagem, [
      { titulo: "Tomei", dentro: responder("taken") },
      { titulo: "Não tomei", dentro: responder("not_taken") },
    ]);
  });
  if (!lembretes) return montar(c);
  return montar(c, {
    WFWorkflowClientVersion: CLIENTE_27_2,
    WFWorkflowTriggers: HORAS_DOS_LEMBRETES.map((hour) => ({
      WFTriggerIdentifier: "WFTimeOfDayTrigger",
      WFTriggerUUID: `00000000-0000-4000-9000-${String(hour).padStart(12, "0")}`,
      WFTriggerMinimumClientVersion: "5114",
      WFTriggerSerializedParameters: { WFTimeComponents: { hour, minute: 0 } },
    })),
  });
}

function guardar(url: string): Atalho["plist"] {
  const { c, cabecalhos } = comecar();
  const lote = c.data({ WFDateFormatStyle: "Custom", WFDateFormat: FORMATO_LOTE });
  c.repetir(ENTRADA_DO_ATALHO, (ficheiro) => {
    const resposta = c.pedir({
      url: `${url}/v1/documents`,
      cabecalhos,
      formulario: [
        { chave: "file", ficheiro },
        { chave: "batch_id", texto: [lote] },
      ],
    });
    mostrarResposta(c, "Health Hub", resposta);
  });
  return montar(c, {
    WFWorkflowTypes: ["ActionExtension"],
    WFWorkflowInputContentItemClasses: ["WFImageContentItem", "WFPDFContentItem"],
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowNoInputBehavior: {
      Name: "WFWorkflowNoInputBehaviorShowError",
      Parameters: { Error: "Abre o PDF ou a fotografia, toca em Partilhar e escolhe este atalho." },
    },
  });
}

export function criarAtalhos({ ambiente, url, lembretes }: OpcoesAtalhos): Atalho[] {
  // O nome do ficheiro é o nome do atalho no iPhone: os de staging nunca se confundem com os reais.
  const sufixo = ambiente === "staging" ? " (teste)" : "";
  return [
    { nome: `Teste Health Hub${sufixo}`, plist: teste(url) },
    { nome: `Suplementos agora${sufixo}`, plist: suplementos(url, "manual", false) },
    { nome: `Suplementos${sufixo}`, plist: suplementos(url, "auto", lembretes) },
    { nome: `Guardar no Health Hub${sufixo}`, plist: guardar(url) },
  ];
}
