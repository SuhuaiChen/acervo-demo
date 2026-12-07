// Staff review model: workbook -> records, validation, raw comparison, export.
// Mirrors the conventions of scripts/import_catalog.py (header row 2, data from row 3,
// review sheet keyed by "Linha", colour derived from the CDD's first digit).

import { CLASS_BY_CODE, CDD_PATTERN, colorForCdd } from "../lib/catalog";
import { type CellWrite, type SheetData, type Workbook, cellText, openWorkbook, readSheet, rowStyles, writeWorkbook } from "./xlsx";

export const CATALOG_SHEET = "Catálogo";
export const REVIEW_SHEET = "Revisão humana";
export const SOURCES_SHEET = "Fontes e critérios";
const HEADER_ROW = 2;
const FIRST_ROW = 3;

export const FIELDS = [
  { key: "recipiente", col: "B", header: "Recipiente", label: "Recipiente", editable: true },
  { key: "titulo", col: "C", header: "Título", label: "Título", editable: true },
  { key: "autor", col: "D", header: "Autor", label: "Autor", editable: true },
  { key: "cor", col: "E", header: "COR", label: "Cor", editable: false },
  { key: "cdd", col: "F", header: "Classificação CDD", label: "Classificação CDD", editable: true },
  { key: "notacao", col: "G", header: "Notação do Autor", label: "Notação do autor", editable: true },
  { key: "ano", col: "H", header: "Ano", label: "Ano", editable: true },
  { key: "exemplar", col: "I", header: "Exemplar", label: "Exemplar", editable: true },
  { key: "idioma", col: "J", header: "Idioma", label: "Idioma", editable: true },
  { key: "assunto", col: "K", header: "Assunto", label: "Assunto", editable: true },
  { key: "editora", col: "L", header: "Editora", label: "Editora", editable: true },
  { key: "setor", col: "M", header: "Setor (opcional)", label: "Setor (opcional)", editable: true },
] as const;
export type FieldKey = (typeof FIELDS)[number]["key"];
export const FIELD_BY_KEY = Object.fromEntries(FIELDS.map((f) => [f.key, f])) as Record<FieldKey, (typeof FIELDS)[number]>;
const CORE_KEYS: FieldKey[] = FIELDS.filter((f) => f.col <= "L").map((f) => f.key);

export const LANGUAGE_CODES: Record<string, string> = { "": "Português (em branco)", ing: "Inglês", esp: "Espanhol", ale: "Alemão" };
export const SECTION_CODES: Record<string, string> = { "": "Sem setor", I: "Infantil", IJ: "Infantojuvenil", HQ: "Quadrinhos e mangá", DID: "Didáticos" };

// Review sheet column headers that mirror catalog fields
export const REVIEW_MIRROR: Record<string, FieldKey> = {
  Recipiente: "recipiente", Título: "titulo", Autor: "autor", Editora: "editora", Cor: "cor", CDD: "cdd", Notação: "notacao", Idioma: "idioma", Assunto: "assunto",
};

export type Values = Record<FieldKey, string | null>;

export interface ReviewEntry {
  sheetRow: number;
  instructions: string | null;
  conferido: string | null; // value of "Conferido?" in the file
}

export interface SourceEntry {
  confianca: string | null;
  evidencia: string | null;
  entrada: string | null;
  linhaCutter: string | null;
}

export interface StaffRecord {
  row: number;
  original: Values; // as stored in the uploaded file (text form)
  numericCells: FieldKey[]; // cells stored as numbers (e.g. CDD 813.0)
  formulaN: string | null; // optional label formula in column N
  review: ReviewEntry | null;
  source: SourceEntry | null;
  raw: Values | null; // same row in the original (pre-enrichment) workbook, if loaded
  isNew?: boolean; // added in this tool, not yet in the file
}

/** Connected Google Sheet (apps-script/Codigo.gs), when the records were read from it instead of a file. */
export interface PlanilhaInfo {
  url: string;
  id: string;
  nome: string;
  versao: number;
  lidoEm: string;
  site: string | null;
  /** row -> the cover photo the team sent (public thumbnail address) */
  capas: Record<number, string>;
}

export interface LoadedWorkbook {
  fileName: string;
  fingerprint: string;
  /** the .xlsx being edited; null when connected to the Google Sheet (no file to export) */
  wb: Workbook | null;
  planilha?: PlanilhaInfo;
  records: StaffRecord[];
  problems: string[];
  reviewColumns: Record<string, string>; // header -> column letter in "Revisão humana"
  reviewMissing: number[]; // review rows pointing to no catalog record
  lastRow: number; // last catalog row with data in the file
  templateRow: number | null; // a plain (not highlighted) data row whose formatting new rows copy
  /** false when column M is not "Setor (opcional)" (the sheet lets people delete M and N): no Setor field, nothing written to M or N */
  setorOk?: boolean;
}

const clean = (v: string | null) => (v === null ? "" : v.replace(/\s+/g, " ").trim());

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function readCatalogRows(sheet: SheetData | null, problems: string[], fileName: string) {
  if (!sheet) throw new Error(`${fileName}: aba "${CATALOG_SHEET}" não encontrada. Use a planilha no modelo da biblioteca.`);
  for (const f of FIELDS) {
    if (f.col > "L") continue;
    const got = clean(cellText(sheet.cells.get(`${f.col}${HEADER_ROW}`)));
    if (got !== f.header) problems.push(`${fileName}: cabeçalho ${f.col}${HEADER_ROW} é "${got}", esperado "${f.header}".`);
  }
  // "Setor (opcional)" may have been deleted from the sheet; then column M holds something else
  // (the photo link, for instance) and must not be read as the sector
  const setorHeader = clean(cellText(sheet.cells.get(`${FIELD_BY_KEY.setor.col}${HEADER_ROW}`)));
  const setorOk = setorHeader === FIELD_BY_KEY.setor.header;
  if (!setorOk && setorHeader) problems.push(`${fileName}: a coluna ${FIELD_BY_KEY.setor.col} é "${setorHeader}", não "${FIELD_BY_KEY.setor.header}". O campo Setor fica vazio na ferramenta.`);
  const rows: { row: number; values: Values; numeric: FieldKey[]; formulaN: string | null }[] = [];
  for (let r = FIRST_ROW; r <= sheet.maxRow; r++) {
    const values = {} as Values;
    const numeric: FieldKey[] = [];
    for (const f of FIELDS) {
      if (f.key === "setor" && !setorOk) {
        values.setor = null;
        continue;
      }
      const cell = sheet.cells.get(`${f.col}${r}`);
      values[f.key] = cellText(cell);
      if (cell?.numeric) numeric.push(f.key);
    }
    if (CORE_KEYS.every((k) => clean(values[k]) === "")) continue; // formatted empty row
    rows.push({ row: r, values, numeric, formulaN: setorOk ? sheet.cells.get(`N${r}`)?.formula ?? null : null });
  }
  return Object.assign(rows, { setorOk });
}

function headerMap(sheet: SheetData | null, test: (headers: Record<string, string>) => boolean) {
  if (!sheet) return null;
  for (let r = 1; r <= Math.min(sheet.maxRow, 60); r++) {
    if (clean(cellText(sheet.cells.get(`A${r}`))) !== "Linha") continue;
    const headers: Record<string, string> = {};
    for (const cell of sheet.cells.values()) {
      const m = cell.ref.match(/^([A-Z]+)(\d+)$/)!;
      if (Number(m[2]) === r && cell.value !== null) headers[clean(cellText(cell))] = m[1];
    }
    if (test(headers)) return { row: r, headers };
  }
  return null;
}

export async function loadWorkbook(bytes: Uint8Array, fileName: string, rawBytes?: Uint8Array, rawName?: string): Promise<LoadedWorkbook> {
  const wb = openWorkbook(bytes);
  const rawSheet = rawBytes ? readSheet(openWorkbook(rawBytes), CATALOG_SHEET) : undefined;
  return buildLoaded({
    fileName,
    fingerprint: await sha256(bytes),
    wb,
    sheet: (name) => readSheet(wb, name),
    rawSheet,
    rawName,
  });
}

export interface LoadSource {
  fileName: string;
  fingerprint: string;
  wb: Workbook | null;
  sheet: (name: string) => SheetData | null;
  /** catalog sheet of the original (pre-enrichment) workbook, when loaded; null = file without the sheet */
  rawSheet?: SheetData | null;
  rawName?: string;
  planilha?: PlanilhaInfo;
}

export function buildLoaded(src: LoadSource): LoadedWorkbook {
  const { fileName, wb } = src;
  const problems: string[] = [];
  const rows = readCatalogRows(src.sheet(CATALOG_SHEET), problems, fileName);
  if (!rows.length) problems.push(`${fileName}: nenhum registro encontrado a partir da linha ${FIRST_ROW}.`);

  // Revisão humana
  const reviewSheet = src.sheet(REVIEW_SHEET);
  const reviewHeader = headerMap(reviewSheet, (h) => "O que conferir" in h);
  const reviews = new Map<number, ReviewEntry>();
  if (reviewSheet && reviewHeader) {
    const { headers } = reviewHeader;
    for (let r = reviewHeader.row + 1; r <= reviewSheet.maxRow; r++) {
      const linha = Number(cellText(reviewSheet.cells.get(`A${r}`)));
      if (!Number.isInteger(linha) || linha <= 0) continue;
      reviews.set(linha, {
        sheetRow: r,
        instructions: cellText(reviewSheet.cells.get(`${headers["O que conferir"]}${r}`)),
        conferido: headers["Conferido?"] ? cellText(reviewSheet.cells.get(`${headers["Conferido?"]}${r}`)) : null,
      });
    }
  } else if (reviewSheet) problems.push(`Aba "${REVIEW_SHEET}" sem a linha de cabeçalho esperada (Linha … O que conferir).`);

  // Fontes e critérios
  const sourcesSheet = src.sheet(SOURCES_SHEET);
  const srcHeader = headerMap(sourcesSheet, (h) => "Confiança" in h);
  const sources = new Map<number, SourceEntry>();
  if (sourcesSheet && srcHeader) {
    const h = srcHeader.headers;
    const get = (name: string, r: number) => (h[name] ? cellText(sourcesSheet.cells.get(`${h[name]}${r}`)) : null);
    for (let r = srcHeader.row + 1; r <= sourcesSheet.maxRow; r++) {
      const linha = Number(cellText(sourcesSheet.cells.get(`A${r}`)));
      if (!Number.isInteger(linha) || linha <= 0) continue;
      sources.set(linha, {
        confianca: get("Confiança", r),
        evidencia: get("Fonte / evidência", r),
        entrada: get("Entrada usada na notação", r),
        linhaCutter: get("Linha da tabela Cutter", r),
      });
    }
  }

  // Optional original workbook for comparison
  let rawRows = new Map<number, Values>();
  if (src.rawSheet !== undefined) {
    const rawList = readCatalogRows(src.rawSheet, problems, src.rawName ?? "original");
    rawRows = new Map(rawList.map((r) => [r.row, r.values]));
    const a = rows.map((r) => r.row).join();
    const b = rawList.map((r) => r.row).join();
    if (a !== b) problems.push("As linhas preenchidas da planilha original e da enriquecida não coincidem: a comparação por número de linha pode não corresponder ao mesmo livro.");
  }

  const rowSet = new Set(rows.map((r) => r.row));
  const reviewMissing = [...reviews.keys()].filter((r) => !rowSet.has(r));
  if (reviewMissing.length) problems.push(`Itens da "${REVIEW_SHEET}" apontam para linhas sem livro no Catálogo: ${reviewMissing.join(", ")}.`);

  const records: StaffRecord[] = rows.map((r) => ({
    row: r.row,
    original: r.values,
    numericCells: r.numeric,
    formulaN: r.formulaN,
    review: reviews.get(r.row) ?? null,
    source: sources.get(r.row) ?? null,
    raw: rawRows.get(r.row) ?? null,
  }));

  const plain = [...records].reverse().find((r) => !r.review);
  return {
    fileName,
    fingerprint: src.fingerprint,
    wb,
    planilha: src.planilha,
    setorOk: rows.setorOk,
    records,
    problems,
    reviewColumns: reviewHeader?.headers ?? {},
    reviewMissing,
    lastRow: rows.length ? rows[rows.length - 1].row : FIRST_ROW - 1,
    templateRow: plain?.row ?? null,
  };
}

// ------------------------------------------------------------------ editing state

export interface EditState {
  edits: Record<number, Partial<Record<FieldKey, string>>>;
  /** value each edited field had when it was first edited: lets the Google Sheet refuse to overwrite a later change */
  base?: Record<number, Partial<Record<FieldKey, string | null>>>;
  checked: Record<number, boolean>; // only entries that differ from the file are kept
  changedAt: Record<number, string>;
  added: number[]; // rows of books added in this tool (after the file's last row)
  /**
   * The book's title when someone first changed anything in that row. The sheet checks it before
   * writing, so a change kept on the phone never lands on another book that took the row meanwhile.
   */
  titulos?: Record<number, string | null>;
  /** "Conferido?" as it was when the box was first clicked (same purpose as base) */
  conferidoBase?: Record<number, string | null>;
  /** books added here: a random name each, so the sheet recognizes a book sent twice */
  refs?: Record<number, string>;
}

/** Forget the pinned title and "Conferido?" of a row nobody is changing any more. */
export function tidyRow(state: EditState, row: number): EditState {
  if (row in state.edits || row in state.checked) return state;
  if (!(row in (state.titulos ?? {})) && !(row in (state.conferidoBase ?? {}))) return state;
  const next = { ...state, titulos: { ...(state.titulos ?? {}) }, conferidoBase: { ...(state.conferidoBase ?? {}) } };
  delete next.titulos[row];
  delete next.conferidoBase[row];
  return next;
}

const pinTitle = (state: EditState, rec: StaffRecord): EditState =>
  rec.isNew || rec.row in (state.titulos ?? {}) ? state : { ...state, titulos: { ...(state.titulos ?? {}), [rec.row]: rec.original.titulo } };
export const emptyState = (): EditState => ({ edits: {}, checked: {}, changedAt: {}, added: [] });

const EMPTY_VALUES = Object.fromEntries(FIELDS.map((f) => [f.key, null])) as Values;

/** File records plus the books added in this tool, in row order. */
export function allRecords(loaded: LoadedWorkbook, state: EditState): StaffRecord[] {
  const added = [...(state.added ?? [])].sort((a, b) => a - b).map<StaffRecord>((row) => ({
    row, original: EMPTY_VALUES, numericCells: [], formulaN: null, review: null, source: null, raw: null, isNew: true,
  }));
  return [...loaded.records, ...added];
}

export function addRecord(loaded: LoadedWorkbook, state: EditState, recipiente: string): { state: EditState; row: number } {
  const used = [loaded.lastRow, ...(state.added ?? [])];
  const row = Math.max(...used) + 1;
  const ref = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const next: EditState = {
    ...state,
    added: [...(state.added ?? []), row],
    changedAt: { ...state.changedAt, [row]: new Date().toISOString() },
    refs: { ...(state.refs ?? {}), [row]: ref },
  };
  next.edits = { ...state.edits, [row]: recipiente ? { recipiente } : {} };
  return { state: next, row };
}

/** Remove a book added in this tool (books that came from the file cannot be removed here). */
export function removeAdded(state: EditState, row: number): EditState {
  const next: EditState = { ...state, added: (state.added ?? []).filter((r) => r !== row), edits: { ...state.edits }, changedAt: { ...state.changedAt }, refs: { ...(state.refs ?? {}) } };
  delete next.edits[row];
  delete next.changedAt[row];
  delete next.refs![row];
  return next;
}

export function currentValues(rec: StaffRecord, state: EditState): Values {
  const edits = state.edits[rec.row] ?? {};
  const v = { ...rec.original };
  for (const [k, val] of Object.entries(edits) as [FieldKey, string][]) v[k] = val.trim() === "" ? null : val.trim();
  if ("cdd" in edits) v.cor = colorForCdd(v.cdd);
  return v;
}

export function isChecked(rec: StaffRecord, state: EditState): boolean {
  if (rec.row in state.checked) return state.checked[rec.row];
  return clean(rec.review?.conferido ?? null) !== "";
}

/** Apply a field edit. Values equal to the file's are dropped so the state only holds real changes. */
export function setField(state: EditState, rec: StaffRecord, key: FieldKey, value: string): EditState {
  // kept as typed (a space typed between words must survive the keystroke); trimmed on blur and on use
  const edits = { ...(state.edits[rec.row] ?? {}) };
  const base = { ...(state.base?.[rec.row] ?? {}) };
  if (value === (rec.original[key] ?? "")) {
    delete edits[key];
    delete base[key];
  } else {
    if (!(key in edits) && !rec.isNew) base[key] = rec.original[key];
    edits[key] = value;
  }
  const next = { ...state, edits: { ...state.edits }, base: { ...(state.base ?? {}) }, changedAt: { ...state.changedAt, [rec.row]: new Date().toISOString() } };
  if (Object.keys(edits).length || rec.isNew) next.edits[rec.row] = edits;
  else delete next.edits[rec.row];
  if (Object.keys(base).length) next.base![rec.row] = base;
  else delete next.base![rec.row];
  return tidyRow(pinTitle(next, rec), rec.row);
}

export function setChecked(state: EditState, rec: StaffRecord, value: boolean): EditState {
  const fileValue = clean(rec.review?.conferido ?? null) !== "";
  const checked = { ...state.checked };
  if (value === fileValue) delete checked[rec.row];
  else checked[rec.row] = value;
  let next: EditState = { ...state, checked, changedAt: { ...state.changedAt, [rec.row]: new Date().toISOString() } };
  if (!(rec.row in (state.conferidoBase ?? {}))) next.conferidoBase = { ...(state.conferidoBase ?? {}), [rec.row]: rec.review?.conferido ?? null };
  next = pinTitle(next, rec);
  return tidyRow(next, rec.row);
}

export function resetRecord(state: EditState, rec: StaffRecord): EditState {
  if (rec.isNew) return removeAdded(state, rec.row);
  const next: EditState = { ...state, edits: { ...state.edits }, base: { ...(state.base ?? {}) }, checked: { ...state.checked }, changedAt: { ...state.changedAt } };
  delete next.edits[rec.row];
  delete next.base![rec.row];
  delete next.checked[rec.row];
  delete next.changedAt[rec.row];
  return tidyRow(next, rec.row);
}

export const isEdited = (rec: StaffRecord, state: EditState) => !!rec.isNew || rec.row in state.edits || rec.row in state.checked;

// ------------------------------------------------------------------ validation

export interface Issue {
  level: "erro" | "aviso";
  field: FieldKey | null;
  message: string;
}

export function validate(rec: StaffRecord, state: EditState): Issue[] {
  const v = currentValues(rec, state);
  const edits = state.edits[rec.row] ?? {};
  const issues: Issue[] = [];
  if (!clean(v.titulo)) issues.push({ level: "erro", field: "titulo", message: "Título em branco." });
  const cdd = clean(v.cdd);
  if (!cdd) issues.push({ level: "erro", field: "cdd", message: "CDD em branco: o livro fica sem cor de etiqueta." });
  else if (!CDD_PATTERN.test(cdd))
    issues.push({ level: "erro", field: "cdd", message: `CDD "${cdd}" fora do padrão (3 algarismos e até 3 decimais, ex.: 813 ou 869.3). Sem cor até corrigir.` });
  if (!("cdd" in edits)) {
    const derived = colorForCdd(cdd);
    const fileColor = clean(rec.original.cor);
    if (derived && fileColor !== derived)
      issues.push({ level: "aviso", field: "cor", message: `COR na planilha é "${fileColor || "vazia"}", mas pela CDD deveria ser ${derived} (${CLASS_BY_CODE[derived].colorName}). Só é corrigida ao exportar ou enviar se a CDD for editada.` });
    if (rec.numericCells.includes("cdd"))
      issues.push({ level: "aviso", field: "cdd", message: "CDD gravada como número na planilha: zeros à esquerda/direita podem ter se perdido (ex.: 028.5 vira 28.5)." });
  }
  for (const f of FIELDS) {
    const raw = v[f.key];
    if (raw !== null && raw !== clean(raw) && !(f.key in edits))
      issues.push({ level: "aviso", field: f.key, message: `${f.label}: espaços ou tabulações sobrando.` });
  }
  const lang = clean(v.idioma);
  if (!(lang in LANGUAGE_CODES)) issues.push({ level: "aviso", field: "idioma", message: `Idioma "${lang}" não está entre os códigos usados (vazio, ing, esp, ale).` });
  const setor = clean(v.setor);
  if (!(setor in SECTION_CODES)) issues.push({ level: "aviso", field: "setor", message: `Setor "${setor}" não é um dos sugeridos (I, IJ, HQ, DID).` });
  const ano = clean(v.ano);
  if (ano && !/^\d{4}$/.test(ano)) issues.push({ level: "aviso", field: "ano", message: `Ano "${ano}" não tem 4 algarismos.` });
  return issues;
}

// ------------------------------------------------------------------ comparison

export type ChangeKind = "igual" | "preenchido" | "alterado" | "espacos" | "apagado";

export function compare(before: string | null, after: string | null): ChangeKind {
  if ((before ?? "") === (after ?? "")) return "igual";
  if (clean(before) === "") return "preenchido";
  if (clean(after) === "") return "apagado";
  if (clean(before) === clean(after)) return "espacos";
  return "alterado";
}

export const CHANGE_LABEL: Record<ChangeKind, string> = {
  igual: "sem mudança",
  preenchido: "preenchido",
  alterado: "alterado",
  espacos: "só espaços",
  apagado: "apagado",
};

// ------------------------------------------------------------------ export

export interface ExportResult {
  bytes: Uint8Array;
  cells: number;
  warnings: string[];
}

export function buildExport(loaded: LoadedWorkbook, state: EditState): ExportResult {
  const wb = loaded.wb;
  if (!wb) throw new Error("Conectado à planilha Google: não há arquivo .xlsx para exportar. Use “Enviar para a planilha”.");
  const catalog: CellWrite[] = [];
  const review: CellWrite[] = [];
  const warnings: string[] = [];
  const byRow = new Map(allRecords(loaded, state).map((r) => [r.row, r]));

  // New books: every column written with the formatting of a plain data row, plus the label formula.
  const added = [...(state.added ?? [])].sort((a, b) => a - b);
  const styles = loaded.templateRow ? rowStyles(wb, CATALOG_SHEET, loaded.templateRow) : {};
  const tpl = loaded.records.find((r) => r.row === loaded.templateRow && r.formulaN) ?? loaded.records.find((r) => r.formulaN);
  for (const row of added) {
    const rec = byRow.get(row)!;
    const v = currentValues(rec, state);
    if (!clean(v.titulo)) warnings.push(`Linha ${row}: livro novo sem título.`);
    for (const f of FIELDS) {
      if (f.key === "setor" && loaded.setorOk === false) continue;
      const val = f.key === "cor" ? colorForCdd(v.cdd) : v[f.key];
      catalog.push({ ref: `${f.col}${row}`, value: f.key === "ano" && val && /^\d+$/.test(val) ? Number(val) : val, style: styles[f.col] ?? undefined });
    }
    if (tpl?.formulaN) {
      // reuse the sheet's own label formula, pointing at the new row
      const formula = tpl.formulaN.replace(new RegExp(`([A-Z]+)${tpl.row}\\b`, "g"), `$1${row}`);
      catalog.push({ ref: `N${row}`, value: null, formula, style: styles.N ?? undefined });
    }
    if (!colorForCdd(v.cdd)) warnings.push(`Linha ${row}: livro novo sem CDD válida, a COR ficou em branco.`);
  }

  for (const [rowStr, edits] of Object.entries(state.edits)) {
    const rec = byRow.get(Number(rowStr));
    if (!rec || rec.isNew) continue;
    const v = currentValues(rec, state);
    for (const key of Object.keys(edits) as FieldKey[]) {
      const f = FIELD_BY_KEY[key];
      if (!f.editable || (key === "setor" && loaded.setorOk === false)) continue;
      const val = v[key];
      catalog.push({ ref: `${f.col}${rec.row}`, value: key === "ano" && val && /^\d+$/.test(val) ? Number(val) : val });
    }
    if ("cdd" in edits) {
      catalog.push({ ref: `E${rec.row}`, value: v.cor });
      if (!v.cor) warnings.push(`Linha ${rec.row}: CDD inválida ou vazia, a COR foi deixada em branco.`);
    }
    // keep the review sheet's copy of the metadata in step with the catalog
    if (rec.review) {
      for (const [header, key] of Object.entries(REVIEW_MIRROR)) {
        const col = loaded.reviewColumns[header];
        if (col && (key in edits || (key === "cor" && "cdd" in edits))) review.push({ ref: `${col}${rec.review.sheetRow}`, value: v[key] });
      }
    }
  }

  const conferidoCol = loaded.reviewColumns["Conferido?"];
  for (const [rowStr, value] of Object.entries(state.checked)) {
    const rec = byRow.get(Number(rowStr));
    if (!rec?.review) continue;
    if (!conferidoCol) {
      warnings.push(`A aba "${REVIEW_SHEET}" não tem a coluna "Conferido?": a marcação da linha ${rec.row} não foi exportada.`);
      continue;
    }
    review.push({ ref: `${conferidoCol}${rec.review.sheetRow}`, value: value ? "Sim" : null });
  }

  const lastRow = added.length ? added[added.length - 1] : loaded.lastRow;
  const bytes = writeWorkbook(wb, { [CATALOG_SHEET]: catalog, [REVIEW_SHEET]: review }, { sheet: CATALOG_SHEET, fromRow: loaded.lastRow, toRow: lastRow });
  return { bytes, cells: catalog.length + review.length, warnings };
}

/** Audit log of every change, as CSV (UTF-8 with BOM so Excel opens accents correctly). */
export function changeLogCsv(loaded: LoadedWorkbook, state: EditState): string {
  // a value that starts like a formula (=, +, -, @) would run when the file is opened in Excel or
  // LibreOffice: a leading apostrophe keeps it as text
  const esc = (s: string | null | undefined) => {
    const v = s ?? "";
    return `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  };
  const lines = [["Linha", "Título", "Campo", "Valor na planilha", "Novo valor", "Alterado em"].map(esc).join(";")];
  for (const rec of allRecords(loaded, state)) {
    const edits = state.edits[rec.row];
    const at = state.changedAt[rec.row];
    const when = at ? new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";
    const title = rec.isNew ? currentValues(rec, state).titulo : rec.original.titulo;
    if (rec.isNew) lines.push([String(rec.row), title, "(livro novo)", "", "adicionado", when].map(esc).join(";"));
    if (edits) {
      const v = currentValues(rec, state);
      for (const key of Object.keys(edits) as FieldKey[]) lines.push([String(rec.row), title, FIELD_BY_KEY[key].label, rec.original[key], v[key], when].map(esc).join(";"));
      if ("cdd" in edits && (rec.original.cor ?? "") !== (v.cor ?? "")) lines.push([String(rec.row), title, "Cor (derivada da CDD)", rec.original.cor, v.cor, when].map(esc).join(";"));
    }
    if (rec.row in state.checked)
      lines.push([String(rec.row), title, "Conferido?", rec.review?.conferido ?? "", state.checked[rec.row] ? "Sim" : "", when].map(esc).join(";"));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function exportName(fileName: string, ext = "xlsx"): string {
  const base = fileName.replace(/\.xlsx$/i, "");
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return ext === "xlsx" ? `${base}_revisado_${stamp}.xlsx` : `${base}_alteracoes_${stamp}.${ext}`;
}

// ------------------------------------------------------------------ progress files (backup + sharing)

export const PROGRESS_FORMAT = "sonhe-revisao-progresso";

export interface ProgressFile {
  formato: typeof PROGRESS_FORMAT;
  versao: 1;
  planilha: { nome: string; sha256: string };
  salvoEm: string;
  pessoa?: string;
  estado: EditState;
}

export function progressFile(loaded: LoadedWorkbook, state: EditState, pessoa?: string): string {
  const data: ProgressFile = {
    formato: PROGRESS_FORMAT,
    versao: 1,
    planilha: { nome: loaded.fileName, sha256: loaded.fingerprint },
    salvoEm: new Date().toISOString(),
    pessoa: pessoa || undefined,
    estado: state,
  };
  return JSON.stringify(data, null, 1);
}

export function parseProgress(text: string, loaded: LoadedWorkbook): ProgressFile {
  let data: ProgressFile;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Este arquivo não é um progresso de revisão (.json) válido.");
  }
  if (data?.formato !== PROGRESS_FORMAT || !data.estado) throw new Error("Este arquivo não é um progresso de revisão desta ferramenta.");
  if (data.planilha?.sha256 !== loaded.fingerprint)
    throw new Error(
      `Este progresso foi feito sobre outra versão da planilha (${data.planilha?.nome ?? "desconhecida"}). ` +
        "Abra exatamente o mesmo arquivo que a outra pessoa usou e tente de novo.",
    );
  return { ...data, estado: { ...emptyState(), ...data.estado } };
}

export interface Conflict {
  row: number;
  field: FieldKey | "conferido";
  mine: string;
  theirs: string;
}

/**
 * Merge someone else's progress into mine. Non-overlapping changes are combined; the same
 * field changed differently by both people becomes a conflict (mine is kept until resolved).
 * Books added by both people independently are renumbered so neither is lost.
 */
export function mergeProgress(loaded: LoadedWorkbook, mine: EditState, theirs: EditState): { state: EditState; conflicts: Conflict[]; renumbered: number } {
  const merged: EditState = {
    edits: Object.fromEntries(Object.entries(mine.edits).map(([k, v]) => [k, { ...v }])),
    checked: { ...mine.checked },
    changedAt: { ...mine.changedAt },
    added: [...(mine.added ?? [])],
  };
  const conflicts: Conflict[] = [];
  const mineAdded = new Set(mine.added ?? []);
  let renumbered = 0;
  const rowMap = new Map<number, number>();
  for (const row of [...(theirs.added ?? [])].sort((a, b) => a - b)) {
    const sameBook = mineAdded.has(row) && JSON.stringify(mine.edits[row] ?? {}) === JSON.stringify(theirs.edits[row] ?? {});
    if (sameBook) {
      rowMap.set(row, row);
      continue;
    }
    if (mineAdded.has(row) || merged.added.includes(row)) {
      const next = Math.max(loaded.lastRow, ...merged.added) + 1;
      rowMap.set(row, next);
      merged.added.push(next);
      renumbered++;
    } else {
      rowMap.set(row, row);
      merged.added.push(row);
    }
  }
  for (const [rowStr, edits] of Object.entries(theirs.edits)) {
    const from = Number(rowStr);
    const row = rowMap.get(from) ?? from;
    const target = (merged.edits[row] ??= {});
    for (const [k, val] of Object.entries(edits) as [FieldKey, string][]) {
      if (!(k in target)) target[k] = val;
      else if (target[k]!.trim() !== val.trim()) conflicts.push({ row, field: k, mine: target[k]!, theirs: val });
    }
    if (theirs.changedAt[from] && (!merged.changedAt[row] || theirs.changedAt[from] > merged.changedAt[row])) merged.changedAt[row] = theirs.changedAt[from];
  }
  for (const [rowStr, val] of Object.entries(theirs.checked)) {
    const row = Number(rowStr);
    if (!(row in merged.checked)) merged.checked[row] = val;
    else if (merged.checked[row] !== val) conflicts.push({ row, field: "conferido", mine: merged.checked[row] ? "Sim" : "não", theirs: val ? "Sim" : "não" });
  }
  return { state: merged, conflicts, renumbered };
}

export function resolveConflict(state: EditState, c: Conflict, useTheirs: boolean): EditState {
  if (!useTheirs) return state;
  if (c.field === "conferido") return { ...state, checked: { ...state.checked, [c.row]: c.theirs === "Sim" } };
  return { ...state, edits: { ...state.edits, [c.row]: { ...(state.edits[c.row] ?? {}), [c.field]: c.theirs } } };
}

export { openWorkbook };
