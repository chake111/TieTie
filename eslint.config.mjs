import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import security from "eslint-plugin-security";
import tseslint from "typescript-eslint";

const logCall = [
  "CallExpression[callee.property.name=/^(trace|debug|info|warn|error|fatal)$/]",
  ":matches([callee.object.name='logger'], [callee.object.property.name=/^(log|logger)$/])",
].join("");
const privateKey =
  "/^(url|rawUrl|referer|referrer|body|roomId|req|request|headers)$/i";

export default [
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      ".local/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  security.configs.recommended,
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    languageOptions: {
      globals: {
        process: "readonly",
        URL: "readonly",
        console: "readonly",
        fetch: "readonly",
        setTimeout: "readonly",
        AbortSignal: "readonly",
      },
    },
  },
  {
    files: ["apps/server/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-console": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: `${logCall} > ObjectExpression > Property:matches([key.name=${privateKey}], [key.value=${privateKey}])`,
          message:
            "Omit request data and use a salted roomHash for correlation.",
        },
      ],
    },
  },
  {
    ...reactHooks.configs.flat.recommended,
    files: ["apps/web/src/**/*.{js,jsx,ts,tsx}"],
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      "no-restricted-syntax": [
        "error",
        {
          selector:
            ":matches(JSXAttribute[name.name='dangerouslySetInnerHTML'], Property[key.name='dangerouslySetInnerHTML'], Property[key.value='dangerouslySetInnerHTML'])",
          message: "Render shared text through React text nodes.",
        },
        {
          selector:
            "MemberExpression:matches([computed=false][property.name=/^(dangerouslySetInnerHTML|innerHTML|outerHTML)$/], [computed=true][property.value=/^(dangerouslySetInnerHTML|innerHTML|outerHTML)$/])",
          message: "Render shared text through React text nodes.",
        },
        {
          selector:
            "CallExpression[arguments.0.value=/^style$/i]:matches([callee.computed=false][callee.property.name='setAttribute'], [callee.computed=true][callee.property.value='setAttribute'])",
          message: "Use stylesheet classes for styles.",
        },
      ],
    },
  },
];
