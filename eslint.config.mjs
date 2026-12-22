import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".runtime/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Local agent tooling and data directories:
    ".workbuddy/**",
    ".codex/**",
    ".agents/**",
    ".zcode/**",
    "data/**",
    "commander-test-decks-100/**",
  ]),
]);

export default eslintConfig;
