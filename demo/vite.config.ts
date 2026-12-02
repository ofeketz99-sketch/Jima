import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import jimaViewer from "../packages/vite-plugin-jimaviewer/src/index";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [jimaViewer(), react()],
  build: { outDir: "../demo-dist", emptyOutDir: true },
});
