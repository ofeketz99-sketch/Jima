import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, "dist");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

await Promise.all([
  build({ entryPoints: [resolve(root, "src/background.ts")], outfile: resolve(out, "background.js"), bundle: true, format: "esm", platform: "browser", target: "chrome120", sourcemap: true, legalComments: "none" }),
  build({ entryPoints: [resolve(root, "src/content.ts")], outfile: resolve(out, "content.js"), bundle: true, format: "iife", platform: "browser", target: "chrome120", sourcemap: true, legalComments: "none" }),
  build({ entryPoints: [resolve(root, "src/popup.ts")], outfile: resolve(out, "popup.js"), bundle: true, format: "esm", platform: "browser", target: "chrome120", sourcemap: true, legalComments: "none" }),
  build({ entryPoints: [resolve(root, "src/auth.ts")], outfile: resolve(out, "auth.js"), bundle: true, format: "esm", platform: "browser", target: "chrome120", sourcemap: true, legalComments: "none" }),
]);

await Promise.all([
  cp(resolve(root, "manifest.json"), resolve(out, "manifest.json")),
  cp(resolve(root, "src/popup.html"), resolve(out, "popup.html")),
  cp(resolve(root, "src/auth.html"), resolve(out, "auth.html")),
  cp(resolve(root, "src/popup.css"), resolve(out, "popup.css")),
  cp(resolve(root, "src/icons"), resolve(out, "icons"), { recursive: true }),
]);

const manifest = JSON.parse(await readFile(resolve(out, "manifest.json"), "utf8"));
manifest.version_name = "0.1.1 MVP";
await writeFile(resolve(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Built unpacked extension at ${out}`);
