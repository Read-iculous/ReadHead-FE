import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist-extension", "dist-web", "coverage", "node_modules"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // K3: spike / prototype code (FE-40 pretext harness, gaze spike) has its
    // own build (vite.spike.config.ts, tools/) and must never be pulled into
    // the shipped extension or portal bundles.
    files: ["src/extension/**/*.{ts,tsx}", "src/web/**/*.{ts,tsx}", "src/shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/spike", "@/spike/*", "**/spike/**", "**/tools/gaze-spike/**"],
              message: "Spike code is not part of the product build (K3).",
            },
          ],
        },
      ],
    },
  },
  {
    // Node-side config files, E2E specs, scripts and spike tools run outside the browser.
    files: ["*.config.ts", "*.config.js", "scripts/**/*", "e2e/**/*", "tools/**/*"],
    languageOptions: {
      globals: globals.node,
    },
  },
);
