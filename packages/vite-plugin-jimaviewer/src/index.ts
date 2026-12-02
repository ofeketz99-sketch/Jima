import { parse } from "@babel/parser";
import traverseModule from "@babel/traverse";
import generateModule from "@babel/generator";
import * as t from "@babel/types";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

const traverse = (traverseModule as unknown as { default?: typeof traverseModule }).default ?? traverseModule;
const generate = (generateModule as unknown as { default?: typeof generateModule }).default ?? generateModule;

export interface JimaViewerPluginOptions {
  include?: RegExp;
  attribute?: string;
  /**
   * Directory that GitHub paths are relative to. Defaults to the nearest
   * folder containing `.git` above the Vite root, so a site living in
   * `web/` is recorded as `web/src/App.tsx`, not `src/App.tsx`.
   */
  repositoryRoot?: string;
}

function findRepositoryRoot(start: string): string {
  let current = resolve(start);
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(start);
    current = parent;
  }
}

export default function jimaViewer(options: JimaViewerPluginOptions = {}): Plugin {
  let config: ResolvedConfig;
  let repositoryRoot = "";
  const include = options.include ?? /\.[jt]sx$/u;
  const attribute = options.attribute ?? "data-jimaviewer";
  return {
    name: "jimaviewer-source-map",
    enforce: "pre",
    configResolved(value) {
      config = value;
      repositoryRoot = options.repositoryRoot ? resolve(options.repositoryRoot) : findRepositoryRoot(value.root);
    },
    transform(code, id) {
      const cleanId = id.split("?")[0];
      if (!include.test(cleanId) || cleanId.includes(`${sep}node_modules${sep}`)) return null;
      const ast = parse(code, { sourceType: "module", plugins: ["jsx", "typescript", "decorators-legacy"] });
      const projectPath = relative(repositoryRoot || config.root, cleanId).split(sep).join("/");
      let changed = false;
      traverse(ast, {
        JSXOpeningElement(path) {
          if (!t.isJSXIdentifier(path.node.name) || !/^[a-z]/u.test(path.node.name.name)) return;
          if (path.node.attributes.some((item) => t.isJSXAttribute(item) && t.isJSXIdentifier(item.name) && item.name.name === attribute)) return;
          const loc = path.node.loc?.start;
          if (!loc) return;
          path.node.attributes.push(t.jsxAttribute(t.jsxIdentifier(attribute), t.stringLiteral(`${projectPath}:${loc.line}:${loc.column}`)));
          changed = true;
        },
      });
      if (!changed) return null;
      const output = generate(ast, { retainLines: true, sourceMaps: true, sourceFileName: projectPath }, code);
      return { code: output.code, map: output.map };
    },
  };
}
