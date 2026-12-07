// Local stand-in for Google Sheets + Apps Script, to run apps-script/Codigo.gs without a Google account.
//
// It implements only what Codigo.gs uses (SpreadsheetApp, ContentService, CacheService, LockService,
// PropertiesService, Utilities, Logger, and a small DriveApp for cover photos) and reproduces the behaviours that matter for data safety:
//   - setValue("028.5") becomes the NUMBER 28.5 unless the cell's number format is "@" (plain text),
//     exactly like Google Sheets, so a missing setNumberFormat("@") shows up as a test failure;
//   - formulas like =TRIM(M3&" "&F3&" "&G3) are evaluated;
//   - getLastRow/getLastColumn ignore formatted-but-empty cells;
//   - the cache refuses values over 100 KB, like the real CacheService.
//
// Used by tests/planilha.test.ts and by scripts/planilha_local.mjs (local HTTP server).

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { criarAmbienteCom } from "./gas_nucleo.mjs";

export function criarAmbiente(data, { codigo = "apps-script/Codigo.gs", ...opcoes } = {}) {
  return criarAmbienteCom((sandbox) => {
    vm.createContext(sandbox);
    vm.runInContext(readFileSync(codigo, "utf8"), sandbox, { filename: codigo });
    return sandbox;
  }, data, opcoes);
}
