// Ecrã Documentos: lista com estado, abrir o original e o botão "+" (upload_document, até 16 MiB).
// Confirmar um documento faz-se só na conversa com o Claude, nunca daqui.
import { diaCurto } from "../core/datas.js";
import {
  estadoDocumento,
  ligacaoSegura,
  resumoMarcadores,
  tipoDocumento,
  validarFicheiro,
} from "../core/documentos.js";
import { h, anexar } from "../ui/dom.js";
import { bytesLegiveis } from "../core/formatar.js";
import { correrEscrita } from "../ui/escrita.js";
import { etiquetaEstado } from "../ui/componentes.js";
import { secao } from "../ui/secao.js";

function painelOriginal(doc, ctx) {
  const caixa = h("div", { class: "painel-original" });
  if (doc.kind === "note") {
    anexar(
      caixa,
      h(
        "p",
        { class: "nota" },
        "Nota guardada na conversa com o Claude. Não tem ficheiro original.",
      ),
    );
    return caixa;
  }
  anexar(caixa, h("p", { class: "estado" }, "A obter a ligação…"));
  ctx.source
    .fetch("get_document_link", { id: doc.id })
    .then((r) => {
      caixa.replaceChildren();
      if (r.available && ligacaoSegura(r.url)) {
        anexar(
          caixa,
          h(
            "a",
            {
              class: "botao botao-principal",
              href: r.url,
              target: "_blank",
              rel: "noopener noreferrer",
            },
            "Abrir o original",
          ),
        );
      } else {
        anexar(caixa, h("p", { class: "nota" }, r.message_pt));
      }
    })
    .catch((e) => caixa.replaceChildren(h("p", { class: "estado estado-erro" }, e.mensagem)));
  if (doc.status === "pending") {
    anexar(
      caixa,
      h(
        "p",
        { class: "nota" },
        "Para confirmar os valores, diz ao Claude na conversa. Aqui não se confirma.",
      ),
    );
  }
  return caixa;
}

function linhaDocumento(doc, ctx) {
  const e = estadoDocumento(doc);
  const marcadores = resumoMarcadores(doc);
  let painel = null;
  const botao = h(
    "button",
    { class: "linha-documento", type: "button", "aria-expanded": "false" },
    h("span", { class: "doc-titulo" }, doc.title),
    h(
      "span",
      { class: "doc-meta" },
      `${tipoDocumento(doc.type)} · ${diaCurto(ctx.dia(doc.date), ctx.dia(ctx.hoje))}`,
    ),
    doc.origin ? h("span", { class: "doc-meta" }, doc.origin) : null,
    marcadores ? h("span", { class: "doc-meta" }, marcadores) : null,
    etiquetaEstado(e.rotulo, e.classe, ""),
  );
  const item = h("li", { class: "documento" }, botao);
  botao.addEventListener("click", () => {
    const aberto = botao.getAttribute("aria-expanded") === "true";
    botao.setAttribute("aria-expanded", aberto ? "false" : "true");
    if (aberto) {
      painel?.remove();
      painel = null;
    } else {
      painel = painelOriginal(doc, ctx);
      item.append(painel);
    }
  });
  return item;
}

export function montarDocumentos(raiz, ctx) {
  const estado = h("p", { class: "estado", role: "status", "aria-live": "polite" });
  const entrada = h("input", {
    type: "file",
    accept: "application/pdf,image/*",
    class: "so-leitor",
    tabindex: "-1",
  });
  let lista = null;

  const adicionar = h(
    "button",
    {
      class: "botao botao-principal botao-mais",
      type: "button",
      "aria-label": "Adicionar um documento",
      onclick: () => entrada.click(),
    },
    h("span", { "aria-hidden": "true" }, "+"),
    " Adicionar",
  );

  function pedirConfirmacao(ficheiro) {
    estado.replaceChildren(
      `Enviar «${ficheiro.name}» (${bytesLegiveis(ficheiro.size)})? `,
      h(
        "button",
        {
          class: "botao botao-principal",
          type: "button",
          onclick: () => {
            correrEscrita(estado, () => ctx.source.upload(ficheiro), {
              textoProgresso: "A enviar…",
              aoComecar: () => (adicionar.disabled = true),
              aoSucesso: (r) => {
                estado.textContent = r?.confirmation_pt ?? "Guardado.";
                lista?.recarregar();
              },
              aoAcabar: () => (adicionar.disabled = false),
            });
          },
        },
        "Enviar",
      ),
      " ",
      h(
        "button",
        {
          class: "botao",
          type: "button",
          onclick: () => (estado.textContent = "Envio cancelado."),
        },
        "Cancelar",
      ),
    );
  }

  entrada.addEventListener("change", () => {
    const ficheiro = entrada.files?.[0];
    entrada.value = "";
    const problema = validarFicheiro(ficheiro);
    if (problema) {
      estado.textContent = problema;
      return;
    }
    pedirConfirmacao(ficheiro);
  });

  anexar(
    raiz,
    h(
      "div",
      { class: "barra-titulo" },
      h("h2", { class: "titulo-ecra" }, "Documentos"),
      adicionar,
      entrada,
    ),
    estado,
  );
  lista = secao(ctx, {
    pedidos: [{ tool: "list_documents", args: {} }],
    render(el, [d]) {
      if (d.documents.length === 0) {
        anexar(
          el,
          h(
            "p",
            { class: "estado" },
            "Ainda não há documentos. Toca em «Adicionar» para enviar o primeiro.",
          ),
        );
        return;
      }
      anexar(
        el,
        h(
          "ul",
          { class: "lista-documentos" },
          d.documents.map((doc) => linhaDocumento(doc, ctx)),
        ),
        d.truncated ? h("p", { class: "nota" }, "Só aparecem os mais recentes.") : null,
      );
    },
  });
  anexar(raiz, lista.el);
}
