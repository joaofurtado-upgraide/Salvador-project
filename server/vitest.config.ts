import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    // Cada ficheiro abre ligações através do port-forward do Docker (no Windows, um
    // proxy em espaço de utilizador que rebenta com rajadas de ligações simultâneas):
    // limitar os ficheiros em paralelo evita os ECONNRESET.
    maxWorkers: 6,
    env: { LOG_LEVEL: "error" },
    // O arranque do contentor (sobretudo no Windows) pode demorar.
    hookTimeout: 300_000,
    testTimeout: 60_000,
  },
});
