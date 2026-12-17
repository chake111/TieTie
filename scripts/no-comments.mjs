import { basename, extname } from "node:path";
import { parsers as markup } from "prettier/plugins/html";
import { parsers as yaml } from "prettier/plugins/yaml";
import tseslint from "typescript-eslint";

const message =
  "禁止写入注释或工具指令。请用清晰的命名表达意图，将说明放入文档。";

export const commentRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type !== "Shebang")
            context.report({ loc: comment.loc, message });
        }
      },
    };
  },
};

function hashComment(text, shell) {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.at(i);
    if (c === "\\" && quote !== "'") {
      i++;
    } else if (quote) {
      if (c === quote) quote = "";
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === "#") {
      if (shell && i === 0 && /^#!\/\S+/.test(text)) continue;
      if (!shell || i === 0 || /[\s;|&()]/.test(text.at(i - 1))) return i;
    }
  }
  return -1;
}

function yamlComment(node) {
  if (node.type === "comment") return node.position.start.offset;
  if (
    node.type === "mappingItem" &&
    node.children[0]?.children[0]?.value === "run"
  ) {
    const value = node.children[1]?.children[0];
    if (typeof value?.value === "string" && hashComment(value.value, true) >= 0)
      return value.position.start.offset;
  }
  for (const child of Object.values(node)) {
    if (!child || typeof child !== "object") continue;
    const offset = yamlComment(child);
    if (offset >= 0) return offset;
  }
  return -1;
}

function cssComment(text) {
  for (const match of text.matchAll(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*/gs,
  )) {
    if (match[0] === "/*") return match.index;
  }
  return -1;
}

function htmlComment(node) {
  if (node.kind === "comment") return node.sourceSpan.start.offset;
  for (const attr of node.attrs ?? []) {
    if (!attr.valueSpan) continue;
    const offset =
      attr.name === "style"
        ? cssComment(attr.value)
        : /^on[a-z]+$/i.test(attr.name)
          ? scriptComment(attr.value)
          : -1;
    if (offset >= 0) return attr.valueSpan.start.offset + offset;
  }
  for (const child of node.children ?? []) {
    if (
      child.kind === "text" &&
      (node.name === "script" || node.name === "style")
    ) {
      const offset =
        node.name === "style"
          ? cssComment(child.value)
          : scriptComment(child.value);
      if (offset >= 0) return child.sourceSpan.start.offset + offset;
    }
    const offset = htmlComment(child);
    if (offset >= 0) return offset;
  }
  return -1;
}

function scriptComment(text) {
  const { ast } = tseslint.parser.parseForESLint(text, {
    filePath: "embedded.js",
    range: true,
    comment: true,
  });
  return ast.comments[0]?.range[0] ?? -1;
}

function findComment(text, file) {
  const ext = extname(file);
  if (ext === ".css") return cssComment(text);
  if ([".html", ".htm", ".svg", ".xml"].includes(ext))
    return htmlComment(markup.html.parse(text, { parser: "html" }));
  if (ext === ".json" || ext === ".jsonc")
    return scriptComment("(" + text + "\n)") - 1;
  if (ext === ".ini" && /^\s*;/m.test(text)) return text.indexOf(";");
  if (!text.includes("#")) return -1;
  if (ext === ".yml" || ext === ".yaml")
    return yamlComment(yaml.yaml.parse(text, { parser: "yaml" }));
  if (
    [
      ".gitignore",
      ".dockerignore",
      ".prettierignore",
      ".gitattributes",
    ].includes(basename(file))
  )
    return text.search(/^[ \t]*#/m);
  return hashComment(
    text,
    ext === ".sh" || ext === ".bash" || basename(file).startsWith("Dockerfile"),
  );
}

const pending = new Map();

export const textProcessor = {
  preprocess(text, file) {
    const offset = findComment(text, file);
    if (offset < 0) return [];
    const prefix = text.slice(0, offset);
    pending.set(file, {
      ruleId: "tietie/no-comments",
      severity: 2,
      message,
      line: prefix.split("\n").length,
      column: offset - prefix.lastIndexOf("\n"),
    });
    return [];
  },
  postprocess(_, file) {
    const issue = pending.get(file);
    pending.delete(file);
    return issue ? [issue] : [];
  },
};
