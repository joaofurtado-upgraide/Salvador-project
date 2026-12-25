// Corre uma escrita (set_today_metrics, upload_document) e mostra o resultado num elemento de estado.
// Se a plataforma pedir autorização (`approval_required`), mostra "Autorizar", que repete a mesma
// escrita uma vez por gesto, com os mesmos dados (o ficheiro escolhido fica em memória no fecho).
import { h } from "./dom.js";

export const TEXTO_A_AUTORIZAR = "Esta ação precisa da tua autorização.";

/**
 * @param estado elemento onde se escreve o progresso e o erro.
 * @param acao função assíncrona que faz a escrita.
 * @param aoSucesso recebe o resultado.
 * @param textoProgresso texto durante a escrita.
 * @param aoAcabar chamado quando a escrita não está a decorrer (sucesso ou erro).
 */
export function correrEscrita(estado, acao, { aoSucesso, textoProgresso, aoComecar, aoAcabar }) {
  const tentar = async () => {
    aoComecar?.();
    estado.textContent = textoProgresso;
    try {
      aoSucesso(await acao());
      aoAcabar?.(true);
    } catch (e) {
      if (e?.categoria === "aprovacao") {
        estado.replaceChildren(
          `${TEXTO_A_AUTORIZAR} `,
          h(
            "button",
            { class: "botao botao-principal", type: "button", onclick: tentar },
            "Autorizar",
          ),
        );
      } else {
        estado.textContent = e?.mensagem ?? "Não foi possível concluir.";
      }
      aoAcabar?.(false);
    }
  };
  return tentar();
}
