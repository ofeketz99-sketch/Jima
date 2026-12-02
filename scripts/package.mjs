import { mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const artifacts = resolve(root, "artifacts");
await mkdir(artifacts, { recursive: true });
const archive = resolve(artifacts, "jimaviewer-v0.1.1.zip");
await rm(archive, { force: true });
execFileSync("zip", ["-qr", archive, "."], { cwd: resolve(root, "dist"), stdio: "inherit" });
console.log(archive);
