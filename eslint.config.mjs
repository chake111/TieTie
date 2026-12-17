import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import security from "eslint-plugin-security";
import tseslint from "typescript-eslint";
import { commentRule, textProcessor } from "./scripts/no-comments.mjs";

const trustedPaths = {
  "apps/server/scripts/backup-sqlite.mjs": [
    "rename(snapshot, destination)",
    "readdir(directory)",
  ],
  "apps/server/src/storage.ts": ["mkdirSync(directory)"],
  "apps/server/src/storage/sqlite-store.ts": ["statSync(path)"],
  "apps/server/src/http/routes.test.ts": [
    'mkdirSync(join(root, "assets"))',
    "writeFileSync(join(root, name))",
  ],
  "scripts/smoke.mjs": ["writeFileSync(appEnv)"],
  "tests/e2e/helpers/compose.ts": [
    "writeFile(appEnv)",
    "writeFile(overlay)",
    "rmdir(folder)",
  ],
};

const fsCheck = security.rules["detect-non-literal-fs-filename"];
const checkedPaths = {
  ...fsCheck,
  create(context) {
    const checks = fsCheck.create(context);
    const paths = new Set(context.options[0]);
    return {
      ...checks,
      CallExpression(node) {
        const name = node.callee.name;
        const args = node.arguments.slice(0, name === "rename" ? 2 : 1);
        const targets = args.map((arg) => context.sourceCode.getText(arg));
        if (!paths.delete(`${name}(${targets.join(", ")})`))
          checks.CallExpression(node);
      },
    };
  },
  meta: {
    ...fsCheck.meta,
    schema: [{ type: "array", items: { type: "string" } }],
  },
};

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
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    linterOptions: { noInlineConfig: true },
    plugins: {
      tietie: {
        rules: { "no-comments": commentRule, "checked-paths": checkedPaths },
      },
    },
    rules: { "tietie/no-comments": "error" },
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
  ...Object.entries(trustedPaths).map(([file, paths]) => ({
    files: [file],
    rules: {
      "security/detect-non-literal-fs-filename": "off",
      "tietie/checked-paths": ["error", paths],
    },
  })),
  {
    files: ["tests/e2e/helpers/board.ts"],
    rules: {
      "no-empty-pattern": ["error", { allowObjectPatternsAsParameters: true }],
    },
  },
  {
    files: [
      "**/*.{css,html,htm,svg,xml,json,jsonc,yml,yaml,toml,sh,bash,ini,conf}",
      "**/{Dockerfile,Dockerfile.*,Caddyfile,CODEOWNERS,.env.example,.gitignore,.prettierignore,.dockerignore,.gitattributes,.npmrc,.editorconfig}",
    ],
    processor: textProcessor,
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
    files: ["apps/web/src/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      "no-restricted-syntax": [
        "error",
        {
          selector: [
            "Identifier[name='useEffect']:not(ImportSpecifier > .local)",
            "ImportSpecifier[imported.value='useEffect']",
            "ExportSpecifier[local.value='useEffect']",
            "MemberExpression[property.value='useEffect']",
            "MemberExpression[property.quasis.0.value.cooked='useEffect'][property.expressions.length=0]",
            "ObjectPattern > Property[key.value='useEffect']",
          ].join(", "),
          message:
            "禁止使用 useEffect。请在渲染时计算派生值，在事件处理器中执行操作，或为外部状态使用 useSyncExternalStore。",
        },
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
