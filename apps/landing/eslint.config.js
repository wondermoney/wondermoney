import * as astroEslintParser from "astro-eslint-parser";
import eslintPluginAstro from "eslint-plugin-astro";
import globals from "globals";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import typescriptParser from "@typescript-eslint/parser";

export default [
  js.configs.recommended,
  ...eslintPluginAstro.configs["flat/recommended"],
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: ["**/*.astro"],
    languageOptions: {
      parser: astroEslintParser,
      parserOptions: {
        parser: "@typescript-eslint/parser",
        extraFileExtensions: [".astro"],
      },
    },
  },
  {
    files: ["**/*.{js,jsx,astro}"],
    rules: {
      "no-mixed-spaces-and-tabs": ["error", "smart-tabs"],
    },
  },
  {
    // Define the configuration for `<script>` tag.
    // Script in `<script>` is assigned a virtual file name with the `.js` extension.
    files: ["**/*.{ts,tsx}", "**/*.astro/*.js"],
    languageOptions: {
      parser: typescriptParser,
    },
    rules: {
      // Note: you must disable the base rule as it can report incorrect errors
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/triple-slash-reference": "off",
    },
  },
  {
    // Recharts comes through src/components/shared/charts.tsx, whose series draw at once.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/shared/charts.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "recharts",
              message: "Import Recharts from @/components/shared/charts, whose series draw without an entry animation.",
            },
          ],
        },
      ],
    },
  },
  {
    // A bare "pt" is Brazil to Intl ("1.234,5"); the site writes numbers as in Portugal ("1234,5").
    files: ["src/**/*.{ts,tsx,astro}"],
    ignores: ["src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.object.name='Intl'][callee.property.name='NumberFormat'][arguments.0.name=/^(locale|lang)$/]",
          message: "Use numberFormatter from @/lib/numberFormat, which writes Portuguese numbers as in Portugal.",
        },
        {
          selector: "CallExpression[callee.property.name='toLocaleString'][arguments.0.name=/^(locale|lang)$/]",
          message: "Use formatNumber or numberFormatter from @/lib/numberFormat, which write Portuguese numbers as in Portugal.",
        },
      ],
    },
  },
  {
    ignores: [
      "dist",
      "node_modules",
      ".github",
      "types.generated.d.ts",
      ".astro",
      // Vendored Hairline kernel and figure scripts in the skill's own format (globals HL and
      // hairline); the skill's validator checks them, src/lib/hairline/README.md has the details.
      "src/lib/hairline/kernel.js",
      "src/lib/hairline/figures/**",
    ],
  },
];
