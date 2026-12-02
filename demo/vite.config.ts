import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import jimaViewer from "../packages/vite-plugin-jimaviewer/src/index";

export default defineConfig({
  root: new URL(".", import.meta.url).pathname,
  plugins: [jimaViewer(), react()],
  build: { outDir: "../demo-dist", emptyOutDir: true },
});
