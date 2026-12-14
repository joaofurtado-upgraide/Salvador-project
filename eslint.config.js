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
      "server/src/db/cli.ts",
      "server/src/seed/cli.ts",
    ],
    rules: {
      "no-restricted-syntax": "off",
    },
  },
  prettier,
);
