// Erros da plataforma (McpError) por código: nunca um banner genérico único.
// `categoria` diz ao ecrã o que fazer; `retira` diz se os dados já mostrados deixam de valer.

const SEM_CONECTOR =
  "O conector Health Hub não está ligado a este artefacto. A mostrar a demonstração.";

const POR_CODIGO = {
  needs_reauth: {
    categoria: "reauth",
    retira: true,
    mensagem: "Volta a ligar o Health Hub em claude.ai → Definições → Conectores.",
  },
  server_not_connected: { categoria: "sem_conector", retira: true, mensagem: SEM_CONECTOR },
  selection_required: { categoria: "sem_conector", retira: false, mensagem: SEM_CONECTOR },
  server_not_found: { categoria: "sem_conector", retira: false, mensagem: SEM_CONECTOR },
  not_granted: { categoria: "sem_conector", retira: false, mensagem: SEM_CONECTOR },
  capability_disabled: { categoria: "sem_conector", retira: false, mensagem: SEM_CONECTOR },
  capability_removed: { categoria: "sem_conector", retira: false, mensagem: SEM_CONECTOR },
  held_export: { categoria: "sem_conector", retira: false, mensagem: SEM_CONECTOR },
  approval_required: {
    categoria: "aprovacao",
    retira: true,
    mensagem: "Esta leitura precisa da tua autorização.",
  },
  not_in_manifest: {
    categoria: "indisponivel",
    retira: false,
    mensagem: "Esta secção não está disponível neste artefacto.",
  },
  blocked_by_policy: {
    categoria: "indisponivel",
    retira: true,
    mensagem: "Esta secção está bloqueada pela política da tua conta.",
  },
  server_unavailable: {
    categoria: "transitorio",
    retira: false,
    mensagem: "O servidor não respondeu. Tenta outra vez daqui a pouco.",
  },
  upstream_error: {
    categoria: "transitorio",
    retira: false,
    mensagem: "O servidor não respondeu. Tenta outra vez daqui a pouco.",
  },
  tool_error: {
    categoria: "ferramenta",
    retira: false,
    mensagem: "O servidor não conseguiu responder.",
  },
  response_too_large: {
    categoria: "grande",
    retira: false,
    mensagem: "Há dados a mais para mostrar de uma vez. Escolhe um período mais curto.",
  },
  // Só da fonte demo e das nossas verificações.
  demo_sem_resposta: {
    categoria: "indisponivel",
    retira: false,
    mensagem: "A demonstração não tem estes dados.",
  },
  demo_so_leitura: {
    categoria: "demo",
    retira: false,
    mensagem: "Na demonstração não se grava nada. Liga o conector Health Hub para o fazer.",
  },
};

/** Normaliza um erro (McpError ou outro) para `{ code, categoria, retira, mensagem, … }`. */
export function classificarErro(erro) {
  const code = typeof erro?.code === "string" ? erro.code : "upstream_error";
  const base = POR_CODIGO[code] ?? POR_CODIGO.upstream_error;
  const mensagem =
    base.categoria === "ferramenta" && typeof erro?.message === "string" && erro.message
      ? erro.message
      : base.mensagem;
  return {
    code: POR_CODIGO[code] ? code : "upstream_error",
    categoria: base.categoria,
    retira: base.retira,
    mensagem,
    retryable: erro?.retryable === true,
    retryAfterMs: typeof erro?.retryAfterMs === "number" ? erro.retryAfterMs : null,
  };
}

/** Erro com os campos da classificação, para ser lançado e apanhado pelos ecrãs. */
export function erroFonte(erro) {
  const c = erro && erro.categoria && erro.mensagem ? erro : classificarErro(erro);
  return Object.assign(new Error(c.mensagem), c);
}
