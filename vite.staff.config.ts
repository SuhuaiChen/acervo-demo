import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { codigoGs } from "./vite.codigo";

// Local staff review tool: built as ONE self-contained HTML file (dist-staff/revisao.html)
// that can be opened by double-click, offline. It is never part of the public site build.
export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [react(), viteSingleFile(), codigoGs()],
  build: {
    outDir: "dist-staff",
    emptyOutDir: true,
    rollupOptions: { input: "revisao.html" },
  },
});
