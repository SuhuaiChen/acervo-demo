// Review tool <-> Google Sheet (apps-script/Codigo.gs, published as a web app).
//
// The sheet is read with the same code that reads an .xlsx file (buildLoaded), so records,
// review notes and validation behave identically. Edits stay in this browser until the person
// sends them; each sent field carries the value it had when it was first edited ("antes"), and
// the sheet refuses to overwrite a field that someone else changed in the meantime.
//
// Requests are "simple" CORS requests (GET, or POST with a text/plain body): the Apps Script web
// app does not answer preflight requests. The team key goes in the POST body, never in the URL.

import { type Cell, type SheetData } from "./xlsx";
import {
  type EditState, type FieldKey, type LoadedWorkbook, type PlanilhaInfo,
  FIELDS, allRecords, buildLoaded, currentValues, isChecked, tidyRow,
} from "./model";
import { DEMO_URL } from "../demo/chave";

export interface SheetPayload {
  valores: unknown[][];
  formulas: string[][];
}

export interface SheetResponse {
  ok: true;
  planilha: { id: string; nome: string };
  site: string | null;
  versao: number;
  lidoEm: string;
  abas: Record<string, SheetPayload>;
  /** row -> cover photo (older versions of the sheet's script do not send it) */
  capas?: Record<string, string>;
}

export interface SaveLine {
  linha: number;
  tituloAntes: string;
  campos: Partial<Record<FieldKey, { antes: string; depois: string }>>;
  conferido?: { antes: string; depois: string };
}
export interface SaveNew {
  /** row number this book has in the browser (the sheet assigns the real one) */
  local: number;
  /** random name kept on the phone: sending the same book twice does not add it twice */
  ref?: string;
  valores: Partial<Record<FieldKey, string>>;
}
export interface SaveRequest {
  linhas: SaveLine[];
  novos: SaveNew[];
}
export interface SaveConflict {
  linha: number;
  campo: FieldKey | "conferido" | "linha";
  seu: string;
  planilha: string;
  /** the sheet no longer has this column: the change cannot be written anywhere */
  semColuna?: boolean;
}
export interface SaveResponse {
  ok: true;
  gravados: number;
  conflitos: SaveConflict[];
  novos: { linha: number; id: string; titulo: string }[];
  versao: number;
}

const colLetter = (n: number) => {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** Google Sheets values (as returned by getValues/getFormulas) -> the same SheetData an .xlsx gives. */
export function sheetFromValues(name: string, data: SheetPayload): SheetData {
  const cells = new Map<string, Cell>();
  let maxRow = 0;
  data.valores.forEach((row, r) => {
    row.forEach((v, c) => {
      const formula = data.formulas?.[r]?.[c] || "";
      if ((v === "" || v === null || v === undefined) && !formula) return;
      const ref = `${colLetter(c + 1)}${r + 1}`;
      const value = typeof v === "number" || typeof v === "boolean" ? v : v === "" || v === null || v === undefined ? null : String(v);
      cells.set(ref, { ref, value, numeric: typeof v === "number", formula: formula ? formula.replace(/^=/, "") : null });
      maxRow = Math.max(maxRow, r + 1);
    });
  });
  return { name, path: "", cells, maxRow };
}

export function loadedFromSheet(url: string, data: SheetResponse): LoadedWorkbook {
  const capas: Record<number, string> = {};
  for (const [row, src] of Object.entries(data.capas ?? {})) capas[Number(row)] = src;
  const planilha: PlanilhaInfo = { url, id: data.planilha.id, nome: data.planilha.nome, versao: data.versao, lidoEm: data.lidoEm, site: data.site, capas };
  return buildLoaded({
    fileName: data.planilha.nome,
    // stable across reloads, so edits not yet sent survive a reload of the sheet
    fingerprint: `planilha:${data.planilha.id}`,
    wb: null,
    sheet: (name) => (data.abas[name] ? sheetFromValues(name, data.abas[name]) : null),
    planilha,
  });
}

// ------------------------------------------------------------------ HTTP

export function checkUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error("Endereço inválido. Cole o endereço do app da Web que termina em /exec.");
  }
  // a sheet on this computer only from a page on this computer (tests); never from the published site
  const pageLocal = typeof location !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const local = pageLocal && u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
  const google = u.protocol === "https:" && u.hostname === "script.google.com" && /^\/(a\/macros\/[^/]+|macros)\/s\/[-\w]+\/exec$/.test(u.pathname);
  if (!local && !google) {
    throw new Error("O endereço deve ser o do app da Web do Google Apps Script (https://script.google.com/macros/s/…/exec).");
  }
  return u.toString();
}

async function post<T>(url: string, body: Record<string, unknown>): Promise<T> {
  // the public demo: the same script, run in this browser against a pretend sheet
  if (url === DEMO_URL) return answer<T>((await (await import("../demo/planilhaDemo")).demoPost(body)) as { ok?: boolean; erro?: string });
  let res: Response;
  try {
    // text/plain keeps this a "simple" request (no preflight, which Apps Script does not answer)
    res = await fetch(url, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "text/plain;charset=utf-8" } });
  } catch {
    throw new Error("Sem resposta da planilha. Confira a conexão com a internet e o endereço do app da Web.");
  }
  if (!res.ok) throw new Error(`A planilha respondeu com erro HTTP ${res.status}.`);
  let data: { ok?: boolean; erro?: string };
  try {
    data = await res.json();
  } catch {
    throw new Error("A resposta não veio da planilha. Confira se o app da Web foi publicado com acesso para “Qualquer pessoa”.");
  }
  return answer<T>(data);
}

function answer<T>(data: { ok?: boolean; erro?: string }): T {
  if (data.ok === false) {
    if (/^Ação desconhecida/.test(data.erro ?? "")) {
      throw new Error("O script da planilha é de uma versão antiga e não sabe fazer isto. Peça para quem cuida da planilha colar o código novo e publicar uma nova versão (guia da planilha, parte “Mudou o código do script?”).");
    }
    throw new Error(data.erro ?? "Erro na planilha.");
  }
  return data as T;
}

export const fetchSheet = (url: string, chave: string) => post<SheetResponse>(url, { acao: "planilha", chave });

/** Which book the request is about: the row and the title it had when the list was read. */
export interface BookRef {
  linha: number;
  tituloAntes: string;
}
export const removeFromSheet = (url: string, chave: string, ref: BookRef) =>
  post<{ ok: true; retirado: { linha: number; id: string; titulo: string } }>(url, { acao: "retirar", chave, ...ref });
export const sendCover = (url: string, chave: string, ref: BookRef, photo: { base64: string; tipo: string }) =>
  post<{ ok: true; linha: number; capa: string }>(url, { acao: "capa", chave, ...ref, imagem: photo.base64, tipo: photo.tipo });
export const removeCover = (url: string, chave: string, ref: BookRef) => post<{ ok: true }>(url, { acao: "tirarCapa", chave, ...ref });

/**
 * A phone photo, made small for the catalogue: at most 1000 px tall, JPEG. Drawing it again also
 * leaves behind what the camera stored in the file (the place where it was taken, the phone).
 */
export async function shrinkPhoto(file: File, maxH = 1000, maxW = 800): Promise<{ base64: string; tipo: string; preview: string; bytes: number }> {
  if (!file.type.startsWith("image/")) throw new Error("Escolha uma foto (JPEG, PNG ou HEIC).");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Este aparelho não conseguiu abrir a foto. Tente tirar a foto de novo pela câmera.");
  }
  const scale = Math.min(1, maxH / bitmap.height, maxW / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const preview = canvas.toDataURL("image/jpeg", 0.82);
  const base64 = preview.slice(preview.indexOf(",") + 1);
  return { base64, tipo: "image/jpeg", preview, bytes: Math.round((base64.length * 3) / 4) };
}
export const saveToSheet = (url: string, chave: string, req: SaveRequest) => post<SaveResponse>(url, { acao: "salvar", chave, ...req });

// ------------------------------------------------------------------ edits -> request -> state

const txt = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim();

export function buildSaveRequest(loaded: LoadedWorkbook, state: EditState): SaveRequest {
  const linhas: SaveLine[] = [];
  const novos: SaveNew[] = [];
  for (const rec of allRecords(loaded, state)) {
    const edits = state.edits[rec.row] ?? {};
    if (rec.isNew) {
      const v = currentValues(rec, state);
      const valores: Partial<Record<FieldKey, string>> = {};
      for (const f of FIELDS) if (f.editable && txt(v[f.key])) valores[f.key] = txt(v[f.key]);
      novos.push({ local: rec.row, ref: state.refs?.[rec.row], valores });
      continue;
    }
    const pinned = state.titulos && rec.row in state.titulos ? state.titulos[rec.row] : undefined;
    const line: SaveLine = { linha: rec.row, tituloAntes: txt(pinned !== undefined ? pinned : state.base?.[rec.row]?.titulo ?? rec.original.titulo), campos: {} };
    for (const key of Object.keys(edits) as FieldKey[]) {
      const base = state.base?.[rec.row]?.[key];
      line.campos[key] = { antes: txt(base !== undefined ? base : rec.original[key]), depois: (edits[key] ?? "").trim() };
    }
    if (rec.row in state.checked && rec.review) {
      const antes = state.conferidoBase && rec.row in state.conferidoBase ? state.conferidoBase[rec.row] : rec.review.conferido;
      line.conferido = { antes: txt(antes), depois: isChecked(rec, state) ? "Sim" : "" };
    }
    if (Object.keys(line.campos).length || line.conferido) linhas.push(line);
  }
  return { linhas, novos };
}

/**
 * State after a send: everything the sheet accepted is dropped (it is now in the sheet);
 * conflicting fields stay as local edits so the person can decide.
 */
export function stateAfterSave(state: EditState, req: SaveRequest, res: SaveResponse): EditState {
  const conflict = new Set(res.conflitos.map((c) => `${c.linha}:${c.campo}`));
  const rowConflict = new Set(res.conflitos.filter((c) => c.campo === "linha").map((c) => c.linha));
  const next: EditState = {
    ...state,
    edits: { ...state.edits },
    base: { ...(state.base ?? {}) },
    checked: { ...state.checked },
    changedAt: { ...state.changedAt },
    added: [...(state.added ?? [])],
  };
  for (const line of req.linhas) {
    if (rowConflict.has(line.linha)) continue;
    const edits = { ...(next.edits[line.linha] ?? {}) };
    const base = { ...(next.base![line.linha] ?? {}) };
    for (const key of Object.keys(line.campos) as FieldKey[]) {
      if (conflict.has(`${line.linha}:${key}`)) continue;
      delete edits[key];
      delete base[key];
    }
    if (Object.keys(edits).length) next.edits[line.linha] = edits;
    else delete next.edits[line.linha];
    if (Object.keys(base).length) next.base![line.linha] = base;
    else delete next.base![line.linha];
    // the sheet now has my new title: later sends of this book's other changes check against it
    if (line.campos.titulo && !conflict.has(`${line.linha}:titulo`) && next.titulos && line.linha in next.titulos) {
      next.titulos = { ...next.titulos, [line.linha]: line.campos.titulo.depois };
    }
    if (line.conferido && !conflict.has(`${line.linha}:conferido`)) delete next.checked[line.linha];
    if (!next.edits[line.linha] && !(line.linha in next.checked)) delete next.changedAt[line.linha];
  }
  // new books: the sheet appended every one that had a title
  const sent = new Set(req.novos.filter((n) => txt(n.valores.titulo)).map((n) => n.local));
  next.added = next.added.filter((r) => !sent.has(r));
  if (sent.size) next.refs = { ...(state.refs ?? {}) };
  for (const r of sent) {
    delete next.edits[r];
    delete next.changedAt[r];
    delete next.refs![r];
  }
  return req.linhas.reduce((s, l) => tidyRow(s, l.linha), next);
}

/** Keep the sheet's value for a conflicting field (drop the local edit). */
export function keepSheetValue(state: EditState, c: SaveConflict): EditState {
  const next: EditState = { ...state, edits: { ...state.edits }, base: { ...(state.base ?? {}) }, checked: { ...state.checked } };
  if (c.campo === "conferido") {
    delete next.checked[c.linha];
    return tidyRow(next, c.linha);
  }
  if (c.campo === "linha") {
    delete next.edits[c.linha];
    delete next.base![c.linha];
    delete next.checked[c.linha];
    return tidyRow(next, c.linha);
  }
  const edits = { ...(next.edits[c.linha] ?? {}) };
  const base = { ...(next.base![c.linha] ?? {}) };
  delete edits[c.campo];
  delete base[c.campo];
  if (Object.keys(edits).length) next.edits[c.linha] = edits;
  else delete next.edits[c.linha];
  if (Object.keys(base).length) next.base![c.linha] = base;
  else delete next.base![c.linha];
  return tidyRow(next, c.linha);
}

/** Keep my value: next send overwrites what is in the sheet now. */
export function keepMyValue(state: EditState, c: SaveConflict): EditState {
  if (c.semColuna) return state;
  // "it is the same book" (only the title was touched up by someone): the edits go to the book as it is now titled
  if (c.campo === "linha") return c.planilha ? { ...state, titulos: { ...(state.titulos ?? {}), [c.linha]: c.planilha } } : state;
  if (c.campo === "conferido") return { ...state, conferidoBase: { ...(state.conferidoBase ?? {}), [c.linha]: c.planilha || null } };
  return { ...state, base: { ...(state.base ?? {}), [c.linha]: { ...(state.base?.[c.linha] ?? {}), [c.campo]: c.planilha } } };
}

/**
 * After reloading the sheet: books added here keep numbers above the sheet's last row
 * (someone else may have appended books meanwhile, taking those row numbers).
 */
export function rebaseAdded(loaded: LoadedWorkbook, state: EditState): EditState {
  const added = [...(state.added ?? [])].sort((a, b) => a - b);
  if (!added.length || added[0] > loaded.lastRow) return state;
  const next: EditState = { ...state, edits: { ...state.edits }, changedAt: { ...state.changedAt }, refs: { ...(state.refs ?? {}) }, added: [] };
  const moved = new Map<number, number>();
  let row = loaded.lastRow;
  for (const old of added) moved.set(old, ++row);
  for (const old of added) {
    delete next.edits[old];
    delete next.changedAt[old];
    delete next.refs![old];
  }
  for (const [old, now] of moved) {
    next.edits[now] = state.edits[old] ?? {};
    if (state.changedAt[old]) next.changedAt[now] = state.changedAt[old];
    if (state.refs?.[old]) next.refs![now] = state.refs[old];
    next.added.push(now);
  }
  return next;
}

/** Values as shown to the person, for conflict tables. */
export const labelFor = (campo: SaveConflict["campo"]) =>
  campo === "conferido" ? "Conferido?" : campo === "linha" ? "Livro da linha" : (FIELDS.find((f) => f.key === campo)?.label ?? campo);

