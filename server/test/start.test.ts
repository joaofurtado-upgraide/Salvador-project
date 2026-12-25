import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { OperatorError } from "../src/domain/errors.js";
import { STAGING_SEED_ANCHOR, parseService, runStart, type StartSteps } from "../src/start.js";

function passos(falha?: keyof StartSteps): { steps: StartSteps; chamadas: string[] } {
  const chamadas: string[] = [];
  const mk = (nome: keyof StartSteps) => async (): Promise<void> => {
    chamadas.push(nome);
    if (falha === nome) throw new Error("falhou");
  };
  return {
    chamadas,
    steps: {
      migrate: mk("migrate"),
      appRole: mk("appRole"),
      seed: mk("seed"),
      api: mk("api"),
      jobs: mk("jobs"),
    },
  };
}

describe("parseService", () => {
  it("aceita api e jobs", () => {
    expect(parseService("api")).toBe("api");
    expect(parseService("jobs")).toBe("jobs");
  });

  it("falha cedo, a dizer a variável, se faltar ou for desconhecida", () => {
    for (const v of [undefined, "", "worker", "API"]) {
      expect(() => parseService(v)).toThrow(OperatorError);
      expect(() => parseService(v)).toThrow(/HH_SERVICE/);
    }
  });
});

describe("runStart", () => {
  it("api em produção: migra, aplica o papel e arranca a API, sem seed", async () => {
    const { steps, chamadas } = passos();
    await runStart({ service: "api", nodeEnv: "production", steps });
    expect(chamadas).toEqual(["migrate", "appRole", "api"]);
  });

  it("api em staging: migra, papel, seed e depois a API, por esta ordem", async () => {
    const { steps, chamadas } = passos();
    await runStart({ service: "api", nodeEnv: "staging", steps });
    expect(chamadas).toEqual(["migrate", "appRole", "seed", "api"]);
  });

  it("api em desenvolvimento não corre o seed", async () => {
    const { steps, chamadas } = passos();
    await runStart({ service: "api", nodeEnv: "development", steps });
    expect(chamadas).toEqual(["migrate", "appRole", "api"]);
  });

  it("jobs corre só a lógica dos jobs, sem migrar", async () => {
    const { steps, chamadas } = passos();
    await runStart({ service: "jobs", nodeEnv: "staging", steps });
    expect(chamadas).toEqual(["jobs"]);
  });

  it("sem HH_SERVICE ou com valor desconhecido não corre nada", async () => {
    for (const service of [undefined, "ops"]) {
      const { steps, chamadas } = passos();
      await expect(runStart({ service, nodeEnv: "production", steps })).rejects.toThrow(
        /HH_SERVICE/,
      );
      expect(chamadas).toEqual([]);
    }
  });

  it.each(["migrate", "appRole", "seed"] as const)(
    "se o passo %s falha, a API não arranca",
    async (falha) => {
      const { steps, chamadas } = passos(falha);
      await expect(runStart({ service: "api", nodeEnv: "staging", steps })).rejects.toThrow();
      expect(chamadas).not.toContain("api");
      expect(chamadas.at(-1)).toBe(falha);
    },
  );

  it("seed de outro conjunto: aviso e a API arranca", async () => {
    const { steps, chamadas } = passos();
    steps.seed = async () => {
      chamadas.push("seed");
      throw new OperatorError("outro conjunto", { code: "other_dataset" });
    };
    await runStart({ service: "api", nodeEnv: "staging", steps });
    expect(chamadas).toEqual(["migrate", "appRole", "seed", "api"]);
  });

  it("outro erro do seed (mesmo OperatorError sem esse código) impede a API", async () => {
    const { steps, chamadas } = passos();
    steps.seed = async () => {
      chamadas.push("seed");
      throw new OperatorError("A base já tem dados que não vêm do gerador.");
    };
    await expect(runStart({ service: "api", nodeEnv: "staging", steps })).rejects.toThrow();
    expect(chamadas).not.toContain("api");
  });

  it("o seed do staging usa a âncora fixa de 2026-12-16", () => {
    expect(STAGING_SEED_ANCHOR).toBe("2026-12-16");
  });
});

describe("HH_SERVICE na configuração", () => {
  it("aceita api e jobs, rejeita o resto, e é opcional", () => {
    expect(loadConfig({ HH_SERVICE: "api" }).HH_SERVICE).toBe("api");
    expect(loadConfig({ HH_SERVICE: "jobs" }).HH_SERVICE).toBe("jobs");
    expect(loadConfig({}).HH_SERVICE).toBeUndefined();
    expect(() => loadConfig({ HH_SERVICE: "x" })).toThrow();
  });
});
