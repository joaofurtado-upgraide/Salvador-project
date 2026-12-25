import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  {
    ignores: ["**/dist/", "**/node_modules/", "**/coverage/", ".superpowers/", "docs/"],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      "no-console": "error",
      // Escrever direto no stdout/stderr contorna a lista de chaves permitidas do logger (QR3).
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[property.name='write'][object.type='MemberExpression'][object.object.name='process'][object.property.name=/^(stdout|stderr)$/]",
          message: "Usar o logger (server/src/log.ts); só as CLIs de operador escrevem direto.",
        },
      ],
    },
  },
  {
    // Único sítio onde o console é permitido (QR3).
    files: ["server/src/log.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    // Logger e ferramentas de operador (mostram texto ao humano que corre o comando).
    files: [
      "server/src/log.ts",
      "server/src/mcp/key-new.ts",
      "server/src/oauth/connect.ts",
      "server/src/shortcuts/build.ts",
      "server/src/sync/backfill.ts",
      "server/src/db/cli.ts",
      "server/src/seed/cli.ts",
      "server/src/start.ts",
      "server/src/seed/dataset-cli.ts",
      "server/src/eval/archive-eval-cli.ts",
      "server/src/ops/backup.ts",
      "server/src/ops/restore.ts",
    ],
    rules: {
      "no-restricted-syntax": "off",
    },
  },
  {
    // Artefacto: módulos ES do browser (sem build). Globais do browser e das bibliotecas por CDN.
    files: ["artifact/src/**/*.js"],
    languageOptions: {
      sourceType: "module",
      globals: {
        window: "readonly",
        document: "readonly",
        fetch: "readonly",
        FileReader: "readonly",
        queueMicrotask: "readonly",
        structuredClone: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        getComputedStyle: "readonly",
      },
    },
  },
  {
    // Testes do artefacto (Vitest + jsdom).
    files: ["artifact/test/**/*.js", "artifact/vitest.config.js"],
    languageOptions: {
      globals: {
        window: "readonly",
        document: "readonly",
        File: "readonly",
        HashChangeEvent: "readonly",
        Event: "readonly",
        setTimeout: "readonly",
        queueMicrotask: "readonly",
        structuredClone: "readonly",
      },
    },
  },
  prettier,
);
