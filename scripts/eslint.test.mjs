import { ESLint } from "eslint";
import { beforeAll, expect, it } from "vitest";

const eslint = new ESLint();

beforeAll(async () => {
  await eslint.calculateConfigForFile("apps/web/src/App.tsx");
});

it.each([
  ["tsx", 'import { useEffect } from "react"'],
  ["ts", 'import { useEffect as run } from "react"'],
  ["jsx", "React.useEffect(() => {}, [])"],
  ["js", 'const run = React["useEffect"]'],
  ["mjs", 'export { useEffect as run } from "react"'],
  ["cjs", 'const { useEffect: run } = require("react")'],
  ["mts", "const run = React[`useEffect`]"],
  ["cts", "useEffect(() => {}, [])"],
])("rejects useEffect in .%s source: %s", async (extension, code) => {
  const [result] = await eslint.lintText(code, {
    filePath: `apps/web/src/components/Example.${extension}`,
  });
  expect(result.messages).toContainEqual(
    expect.objectContaining({
      ruleId: "no-restricted-syntax",
      severity: 2,
      message: expect.stringContaining("useEffect"),
    }),
  );
});

it("allows other React hooks and mentions of useEffect in text", async () => {
  const [result] = await eslint.lintText(
    `export { useEffectEvent, useLayoutEffect, useSyncExternalStore } from "react";
     export const label = "useEffect";`,
    { filePath: "apps/web/src/example.ts" },
  );
  expect(result.messages).toEqual([]);
});

it.each([
  ["apps/web/src/example.tsx", "export const x = <div>{/* hidden */}</div>"],
  [
    "apps/server/src/example.ts",
    "// eslint-disable-next-line no-console\nconsole.log(0)",
  ],
  ["packages/shared/src/example.ts", "/** API */ export const x = 1"],
  ["scripts/example.mjs", "export const x = 1 // note"],
  ["tests/example.ts", "// @vitest-environment jsdom"],
  ["app.css", "a { color: /* note */ red }"],
  ["index.html", "<!-- note -->"],
  ["index.html", "<style>/* note */</style>"],
  ["index.html", '<div style="color: red /* note */"></div>'],
  ["index.html", '<button onclick="return true /* note */"></button>'],
  ["index.html", "<script>// note\n</script>"],
  ["icon.svg", "<svg><!-- note --></svg>"],
  ["deploy/run.sh", "#!/bin/sh\necho ok # note"],
  ["deploy/Caddyfile", "# note"],
  ["deploy/Dockerfile", "FROM node\n# note"],
  [".github/workflows/ci.yml", "name: CI # note"],
  [".github/workflows/ci.yml", "run: |\n  echo ok # note"],
  ["pnpm-workspace.yaml", "# note\npackages: []"],
  ["tsconfig.json", "{ /* note */ }"],
  ["tsconfig.json", "{} // note"],
  [".env.example", "KEY=abc # note"],
  [".gitignore", "# note"],
  [".gitleaks.toml", "[extend] # note"],
])("rejects comments in %s (%s)", async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toContainEqual(
    expect.objectContaining({ ruleId: "tietie/no-comments", severity: 2 }),
  );
});

it.each([
  ["example.ts", 'export const url = "https://example.org/#id"'],
  ["example.css", 'a { color: #fff; content: "/*" }'],
  ["example.html", '<a href="#id">https://example.org</a>'],
  ["example.sh", '#!/bin/sh\necho "$#" "${#name}" "# literal"'],
  ["example.yaml", 'label: "# literal"\npaths: ["src/**"]'],
  ["example.json", '{"path":"apps/*","url":"https://example.org"}'],
])("preserves literals in %s", async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toEqual([]);
});

it("still rejects additional dynamic paths in storage code", async () => {
  const [result] = await eslint.lintText(
    'import { mkdirSync } from "node:fs"; mkdirSync(directory); mkdirSync(directory); mkdirSync(input)',
    { filePath: "apps/server/src/storage.ts" },
  );
  expect(
    result.messages.filter(({ ruleId }) => ruleId === "tietie/checked-paths"),
  ).toHaveLength(2);
});
