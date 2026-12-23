// @ts-check
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  {
    ignores: [
      "node_modules/**",
      "contracts/lib/**",
      "contracts/out/**",
      "contracts/cache/**",
      // The website has its own ESLint config (Next.js rules) and runs it in its own CI job.
      "apps/web/**",
      // The web app likewise has its own config and CI job.
      "apps/dapp/**",
      // Cloudflare Pages Functions: a two-line wrapper around apps/web/api, which apps/web lints.
      "functions/**",
      "dist/**",
      ".wrangler/**",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.mjs"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "no-console": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  {
    files: ["**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // A program a developer copies and runs: it prints to the terminal and uses Node's globals.
    files: ["examples/paid-service/**/*.mjs"],
    languageOptions: {
      globals: { Buffer: "readonly", Request: "readonly", URL: "readonly", console: "readonly" },
    },
    rules: { "no-console": "off" },
  },
  {
    // Partner integration examples: command-line programs run with Node.js, without a build.
    files: ["examples/partners/**/*.mjs", "examples/visa-check-before-paying/**/*.mjs"],
    languageOptions: {
      globals: {
        AbortController: "readonly",
        TextEncoder: "readonly",
        URL: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        fetch: "readonly",
        process: "readonly",
        setTimeout: "readonly",
      },
    },
    rules: { "no-console": "off" },
  },
  {
    files: [
      "**/test/**/*.ts",
      "**/test-fork/**/*.ts",
      "**/test-anvil/**/*.ts",
      "**/test-docker/**/*.ts",
    ],
    rules: {
      // node:test's describe/it return promises that the runner awaits.
      "@typescript-eslint/no-floating-promises": "off",
    },
  },
);
