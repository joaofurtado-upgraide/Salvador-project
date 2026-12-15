// Única coisa que fica no localStorage: o ecrã e o período escolhidos. Nunca dados de saúde.
// O localStorage pode faltar ou lançar (frame em sandbox): tudo em try/catch.
import { periodoValido } from "./periodos.js";
import { ECRAS } from "./rotas.js";

const CHAVE_ECRA = "hh.ecra";
const CHAVE_PERIODO = "hh.periodo";

export function criarPreferencias(armazem) {
  const ler = (k) => {
    try {
      return armazem?.getItem(k) ?? null;
    } catch {
      return null;
    }
  };
  const gravar = (k, v) => {
    try {
      armazem?.setItem(k, v);
    } catch {
      // Sem armazenamento: perde-se só a conveniência.
    }
  };
  return {
    ecra() {
      const e = ler(CHAVE_ECRA);
      return ECRAS.some((x) => x.id === e) ? e : "hoje";
    },
    gravarEcra(id) {
      if (ECRAS.some((x) => x.id === id)) gravar(CHAVE_ECRA, id);
    },
    periodo() {
      return periodoValido(ler(CHAVE_PERIODO));
    },
    gravarPeriodo(id) {
      gravar(CHAVE_PERIODO, periodoValido(id));
    },
  };
}
