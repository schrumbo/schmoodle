import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import svelte from "eslint-plugin-svelte";
import tseslint from "typescript-eslint";

const onlyDocComments = {
  meta: {
    type: "problem",
    messages: { comment: "Only /** doc */ comments on exported API are allowed." },
    schema: [],
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === "Block" && comment.value.startsWith("*")) continue;
          context.report({ loc: comment.loc, messageId: "comment" });
        }
      },
    };
  },
};

export default defineConfig([
  globalIgnores([
    "node_modules",
    "dist",
    "esbuild.config.mjs",
    "vitest.config.mjs",
    "vitest.live.config.mjs",
    ".claude",
    "dev",
    "tests/e2e",
  ]),
  ...obsidianmd.configs.recommended,
  ...svelte.configs.recommended.map((config) => ({
    ...config,
    files: ["**/*.svelte", "**/*.svelte.ts"],
  })),
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.mjs"] },
        extraFileExtensions: [".svelte"],
      },
    },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  {
    files: ["src/**/*.{ts,svelte}", "tests/**/*.ts"],
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      schmoodle: { rules: { "only-doc-comments": onlyDocComments } },
    },
    rules: {
      "schmoodle/only-doc-comments": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    files: ["tests/live/**/*.ts"],
    rules: { "no-restricted-globals": "off" },
  },
  {
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["obsidian", "svelte", "svelte/*", "**/platform/**", "**/ui/**"],
              message: "src/core is platform free; inject what it needs.",
            },
          ],
        },
      ],
    },
  },
]);
