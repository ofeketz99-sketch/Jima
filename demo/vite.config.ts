import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import sourceLens from "../packages/vite-plugin-sourcelens/src/index";

export default defineConfig({
  root: new URL(".", import.meta.url).pathname,
  plugins: [sourceLens(), react()],
  build: { outDir: "../demo-dist", emptyOutDir: true },
});
