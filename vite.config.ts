import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { codigoGs } from "./vite.codigo";

// %NOME%, %TITULO% and %DESCRICAO% in index.html come from biblioteca.json (the one settings file)
const site = JSON.parse(readFileSync(new URL("./biblioteca.json", import.meta.url), "utf8"));
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// Content-Security-Policy, added to the built pages only (the dev server needs inline scripts).
// Scripts come only from the site; data only from the site and the sheet's web app (and, for
// tests, this computer); the team page also asks BrasilAPI for a book's ISBN and tabelacutter.com
// for the author notation (they receive only the ISBN, or the author and title).
// The team page holds the key, so it gets the strictest list.
const csp = (equipe: boolean) =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    equipe
      ? "img-src 'self' data: blob: https://drive.google.com https://*.googleusercontent.com"
      : "img-src 'self' data: https:",
    // the stand-in sheet on this computer (npm run planilha:local) only in a test build: npm run build:teste
    `connect-src 'self' https://script.google.com https://script.googleusercontent.com${equipe ? " https://brasilapi.com.br https://www.tabelacutter.com" : ""}${process.env.ACERVO_TESTE_LOCAL ? " http://127.0.0.1:* http://localhost:*" : ""}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
const securityHtml = {
  name: "biblioteca-csp",
  apply: "build" as const,
  transformIndexHtml: (html: string, ctx: { path: string }) =>
    html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp(ctx.path.includes("equipe"))}" />`),
};

const siteHtml = {
  name: "biblioteca-html",
  transformIndexHtml: (html: string) =>
    html
      .replaceAll("%TITULO%", esc(`${site.nome} · ${site.complemento}`))
      .replaceAll("%NOME%", esc(site.nome))
      .replaceAll("%DESCRICAO%", esc(`${site.complemento} da ${site.nome}: livros com busca por título, autor e assunto.`)),
};

// base "./" + hash routing: the build works from any static host or sub-path.
export default defineConfig({
  base: "./",
  plugins: [react(), siteHtml, securityHtml, codigoGs()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // the site, and the team's review tool at equipe/ (it holds no data: it reads the sheet with the team key)
    rollupOptions: { input: { site: "index.html", equipe: "equipe/index.html" } },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
