// Lint rules for the whole repo. Kept small on purpose: catch unused/undefined names and risky
// comparisons, not style (no Prettier, to avoid a noisy whole-repo diff).
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

const shared = {
  eqeqeq: ["error", "always", { null: "ignore" }],
  "no-console": ["error", { allow: ["warn", "error"] }],
  "no-unreachable": "error",
  "no-unused-vars": ["error", { args: "after-used", argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
};

export default [
  { ignores: ["node_modules/**", "public/vendor/**", "worker-configuration.d.ts", ".wrangler/**", "data/**", "reference/**", "inspiration/**"] },
  js.configs.recommended,

  // Worker (TypeScript). The compiler already checks undefined names, so no-undef stays off here.
  { ...tseslint.configs.base, files: ["src/**/*.ts", "test/**/*.ts"] },
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    languageOptions: { globals: { ...globals.node, ...globals.serviceworker } },
    rules: {
      ...shared,
      "no-unused-vars": "off",
      "no-undef": "off",
      "@typescript-eslint/no-unused-vars": ["error", { args: "after-used", argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },

  // Browser code.
  {
    files: ["public/**/*.js"],
    languageOptions: { sourceType: "module", globals: { ...globals.browser } },
    rules: shared,
  },

  // Node scripts and plain-JS tests.
  {
    files: ["scripts/**/*.mjs", "test/**/*.mjs", "eslint.config.mjs"],
    languageOptions: { sourceType: "module", globals: { ...globals.node } },
    rules: { ...shared, "no-console": "off" },
  },
];
