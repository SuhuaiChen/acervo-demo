// Refreshes the copy of the catalogue published with the site (public/data/catalog.json) from the
// Google Sheet named in public/config.json. The site shows this copy first and whenever the sheet
// does not answer, so it should not get old. Runs before each publish (.github/workflows/publicar.yml).
//
//   node scripts/copia_da_planilha.mjs            (no sheet configured: keeps the current copy)
//
// Only the public catalogue (?acao=catalogo) is read: no key, nothing internal.

import { readFileSync, writeFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync("public/config.json", "utf8"));
if (!cfg.planilha) {
  console.log("Sem planilha em public/config.json: a cópia publicada continua a mesma.");
  process.exit(0);
}

const url = new URL(cfg.planilha);
url.searchParams.set("acao", "catalogo");
let data;
try {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  data = await res.json();
} catch (e) {
  // never fail the publish because the sheet is slow: the previous copy stays
  console.warn(`A planilha não respondeu (${e.message}). A cópia publicada continua a anterior.`);
  process.exit(0);
}

const FIELDS = ["id", "linha", "titulo", "autor", "editora", "ano", "exemplar", "idioma", "assuntos", "cdd", "cor", "notacao", "setor", "emRevisao"];
const todos = Array.isArray(data.livros) ? data.livros : [];
// same rule as the site (src/lib/catalog.ts, validBooks): skip a half-filled row, refuse a list that is mostly bad
const livros = todos.filter((b) => b && typeof b.id === "string" && typeof b.titulo === "string" && b.titulo.trim() && Array.isArray(b.assuntos));
if (!Array.isArray(data.livros) || (todos.length && (!livros.length || livros.length < todos.length / 2))) {
  console.warn("A resposta da planilha não tem uma lista de livros válida. A cópia publicada continua a anterior.");
  process.exit(0);
}
// keep exactly the public fields, in a stable order
const clean = livros.map((b) => {
  const out = Object.fromEntries(FIELDS.map((k) => [k, b[k] ?? (k === "assuntos" ? [] : k === "emRevisao" ? false : null)]));
  // the team's cover photo: only a Google Drive thumbnail, as the sheet's script makes it
  if (typeof b.capa === "string" && /^https:\/\/drive\.google\.com\/thumbnail\?id=[-\w]{25,}&sz=w\d+$/.test(b.capa)) out.capa = b.capa;
  return out;
});
writeFileSync("public/data/catalog.json", JSON.stringify({ total: clean.length, livros: clean }) + "\n");
console.log(`Cópia publicada atualizada: ${clean.length} livros lidos da planilha.`);
