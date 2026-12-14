import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    env: { LOG_LEVEL: "error" },
    // O arranque do contentor (sobretudo no Windows) pode demorar.
    hookTimeout: 300_000,
    testTimeout: 60_000,
  },
});
