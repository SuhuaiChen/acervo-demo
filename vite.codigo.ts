// "virtual:codigo-gs": apps-script/Codigo.gs (the Google Sheet's script) as a module, so the public
// demo runs the very same code in the visitor's browser, against a pretend sheet (src/demo/).
// The script is wrapped in a function that receives the Google services; no eval is needed.
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

const ID = "virtual:codigo-gs";
const SERVICOS = ["SpreadsheetApp", "ContentService", "PropertiesService", "CacheService", "LockService", "Utilities", "DriveApp", "HtmlService", "Logger", "Date"];

export function codigoGs(): Plugin {
  const arquivo = new URL("./apps-script/Codigo.gs", import.meta.url);
  return {
    name: "codigo-gs",
    resolveId: (id) => (id === ID ? "\0" + ID : null),
    load(id) {
      if (id !== "\0" + ID) return null;
      this.addWatchFile(arquivo.pathname);
      const codigo = readFileSync(arquivo, "utf8");
      return `export default function criar(g) {\n  const { ${SERVICOS.join(", ")} } = g;\n${codigo}\n  return { doGet, doPost, onEdit };\n}\n`;
    },
  };
}
