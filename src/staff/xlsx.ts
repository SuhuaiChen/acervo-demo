// Minimal XLSX reader and cell patcher (no DOM needed; runs in browsers and Node).
//
// Reading: enough of SpreadsheetML to get cell values (shared strings, inline
// strings, numbers, booleans, formulas' cached values).
// Writing: we never regenerate a workbook. We patch only the <c> elements of the
// cells that changed, keep their style index, and copy every other part of the
// package byte-for-byte. Formatting, comments, formulas, validations, filters and
// sheets that we do not touch are therefore preserved exactly.

import { unzipSync, zipSync, type Zippable } from "fflate";

export type CellValue = string | number | boolean | null;

export interface Cell {
  ref: string;
  value: CellValue;
  /** true when the cell is stored as a number (CDD typed as 813.0, for example) */
  numeric: boolean;
  formula: string | null;
}

export interface SheetData {
  name: string;
  path: string; // zip path, e.g. xl/worksheets/sheet1.xml
  cells: Map<string, Cell>;
  maxRow: number;
}

export interface Workbook {
  files: Record<string, Uint8Array>;
  order: string[]; // original zip entry order
  sheetNames: string[];
  sheetPaths: Record<string, string>;
  sharedStrings: string[];
}

const dec = new TextDecoder("utf-8");
const enc = new TextEncoder();

// ------------------------------------------------------------------ helpers

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()] ?? _;
  });
}

export function encodeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // characters not allowed in XML 1.0
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
}

export function colToIndex(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function splitRef(ref: string): [string, number] {
  const m = ref.match(/^([A-Z]+)(\d+)$/);
  if (!m) throw new Error(`referência inválida: ${ref}`);
  return [m[1], Number(m[2])];
}

/** Text of <t> runs, ignoring phonetic runs (<rPh>). */
function textRuns(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of withoutPhonetic.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) out += m[1] ? decodeXml(m[1]) : "";
  return out;
}

function resolveTarget(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const p of target.split("/")) {
    if (p === "..") parts.pop();
    else if (p !== ".") parts.push(p);
  }
  return parts.join("/");
}

// ------------------------------------------------------------------ reading

export function openWorkbook(bytes: Uint8Array): Workbook {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error("O arquivo não é uma planilha .xlsx válida.");
  }
  const order = Object.keys(files);
  const wbXml = files["xl/workbook.xml"];
  if (!wbXml) throw new Error("O arquivo não é uma planilha .xlsx válida (sem xl/workbook.xml).");
  const workbook = dec.decode(wbXml);
  const rels = dec.decode(files["xl/_rels/workbook.xml.rels"] ?? new Uint8Array());
  const relTargets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) relTargets.set(id, resolveTarget("xl/workbook.xml", target));
  }
  const sheetNames: string[] = [];
  const sheetPaths: Record<string, string> = {};
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], "name");
    const rid = attr(m[0], "r:id");
    if (!name || !rid) continue;
    const path = relTargets.get(rid);
    if (path && files[path]) {
      sheetNames.push(name);
      sheetPaths[name] = path;
    }
  }
  const sharedStrings: string[] = [];
  const sstPath = [...relTargets.values()].find((p) => /sharedStrings\.xml$/.test(p));
  if (sstPath && files[sstPath]) {
    for (const m of dec.decode(files[sstPath]).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) sharedStrings.push(m[1] ? textRuns(m[1]) : "");
  }
  return { files, order, sheetNames, sheetPaths, sharedStrings };
}

const CELL_RE = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

export function readSheet(wb: Workbook, name: string): SheetData | null {
  const path = wb.sheetPaths[name];
  if (!path) return null;
  const xml = dec.decode(wb.files[path]);
  const cells = new Map<string, Cell>();
  let maxRow = 0;
  for (const m of xml.matchAll(CELL_RE)) {
    const attrs = m[1];
    const inner = m[2] ?? "";
    const ref = attr(attrs, "r");
    if (!ref) continue;
    const type = attr(attrs, "t") ?? "n";
    const fm = inner.match(/<f\b[^>]*>([\s\S]*?)<\/f>/);
    const vm = inner.match(/<v>([\s\S]*?)<\/v>/);
    const v = vm ? decodeXml(vm[1]) : null;
    let value: CellValue = null;
    let numeric = false;
    if (type === "s") value = v !== null ? (wb.sharedStrings[Number(v)] ?? "") : null;
    else if (type === "inlineStr") value = inner.includes("<is") ? textRuns(inner) : null;
    else if (type === "str" || type === "e") value = v;
    else if (type === "b") value = v === null ? null : v === "1";
    else if (v !== null && v !== "") {
      value = Number(v);
      numeric = true;
    }
    if (value === "") value = null;
    cells.set(ref, { ref, value, numeric, formula: fm ? decodeXml(fm[1]) : null });
    const row = splitRef(ref)[1];
    if (value !== null && row > maxRow) maxRow = row;
  }
  return { name, path, cells, maxRow };
}

/** Display string for a cell: integers without ".0", text trimmed of nothing (raw). */
export function cellText(cell: Cell | undefined): string | null {
  if (!cell || cell.value === null) return null;
  if (typeof cell.value === "number") return Number.isInteger(cell.value) ? String(cell.value) : String(cell.value);
  if (typeof cell.value === "boolean") return cell.value ? "VERDADEIRO" : "FALSO";
  return cell.value;
}

// ------------------------------------------------------------------ writing

export interface CellWrite {
  ref: string;
  /** null or "" clears the value (the cell and its style stay) */
  value: string | number | null;
  /** formula without "=", e.g. TRIM(M5&" "&F5) — written instead of a value */
  formula?: string;
  /** style index to apply (default: keep the cell's current style) */
  style?: string | null;
}

function cellXml(ref: string, style: string | null, value: string | number | null, formula?: string): string {
  const s = style !== null ? ` s="${style}"` : "";
  if (formula) return `<c r="${ref}"${s}><f>${encodeXml(formula)}</f></c>`;
  if (value === null || value === "") return `<c r="${ref}"${s}/>`;
  if (typeof value === "number") return `<c r="${ref}"${s}><v>${value}</v></c>`;
  const space = /^\s|\s$/.test(value) ? ' xml:space="preserve"' : "";
  return `<c r="${ref}"${s} t="inlineStr"><is><t${space}>${encodeXml(value)}</t></is></c>`;
}

/** Patch cell values in one worksheet XML string. Only the target <c> elements change. */
export function patchSheetXml(xml: string, writes: CellWrite[]): string {
  let out = xml;
  for (const w of writes) {
    const [col, row] = splitRef(w.ref);
    const cellRe = new RegExp(`<c\\b(?=[^>]*\\sr="${w.ref}")([^>]*?)(?:\\/>|>[\\s\\S]*?<\\/c>)`);
    const existing = out.match(cellRe);
    if (existing) {
      const style = w.style !== undefined ? w.style : attr(existing[1], "s");
      out = out.replace(cellRe, () => cellXml(w.ref, style, w.value, w.formula));
      continue;
    }
    // Cell does not exist: insert it in column order inside its row (creating the row if needed).
    const rowRe = new RegExp(`<row\\b(?=[^>]*\\sr="${row}")[^>]*?(?:\\/>|>([\\s\\S]*?)<\\/row>)`);
    const rowMatch = out.match(rowRe);
    const newCell = cellXml(w.ref, w.style ?? null, w.value, w.formula);
    if (rowMatch) {
      const rowXml = rowMatch[0];
      const openTag = rowXml.match(/^<row\b[^>]*?(?=\/?>)/)![0];
      const inner = rowMatch[1] ?? "";
      const cells = [...inner.matchAll(CELL_RE)];
      const target = colToIndex(col);
      const after = cells.find((c) => colToIndex(splitRef(attr(c[1], "r")!)[0]) > target);
      const newInner = after ? inner.slice(0, after.index) + newCell + inner.slice(after.index) : inner + newCell;
      out = out.replace(rowXml, () => `${openTag}>${newInner}</row>`);
    } else {
      const rows = [...out.matchAll(/<row\b[^>]*?\sr="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g)];
      const next = rows.find((r) => Number(r[1]) > row);
      const newRow = `<row r="${row}">${newCell}</row>`;
      if (next) out = out.slice(0, next.index) + newRow + out.slice(next.index);
      else if (out.includes("<sheetData/>")) out = out.replace("<sheetData/>", `<sheetData>${newRow}</sheetData>`);
      else out = out.replace("</sheetData>", `${newRow}</sheetData>`);
    }
  }
  return out;
}

/** Style index of every cell in a row, by column letter. */
export function rowStyles(wb: Workbook, sheetName: string, row: number): Record<string, string> {
  const xml = dec.decode(wb.files[wb.sheetPaths[sheetName]]);
  const m = xml.match(new RegExp(`<row\\b(?=[^>]*\\sr="${row}")[^>]*?>([\\s\\S]*?)<\\/row>`));
  const styles: Record<string, string> = {};
  for (const c of (m?.[1] ?? "").matchAll(CELL_RE)) {
    const ref = attr(c[1], "r");
    const s = attr(c[1], "s");
    if (ref && s !== null) styles[splitRef(ref)[0]] = s;
  }
  return styles;
}

/** Move the last row of ranges that end at `fromRow` (filters, validations, conditional formats). */
export function extendRangesXml(xml: string, fromRow: number, toRow: number): string {
  const bump = (ranges: string) =>
    ranges.replace(new RegExp(`(\\$?[A-Z]+\\$?)${fromRow}\\b`, "g"), (_, col: string) => `${col}${toRow}`);
  return xml.replace(
    /<(autoFilter|sortState|sortCondition|dataValidation|conditionalFormatting)\b[^>]*>/g,
    (tag) => tag.replace(/\s(ref|sqref)="([^"]*)"/g, (_m, name: string, val: string) => ` ${name}="${bump(val)}"`),
  );
}

function extendDefinedNames(xml: string, sheetName: string, fromRow: number, toRow: number): string {
  return xml.replace(/<definedName\b[^>]*>([\s\S]*?)<\/definedName>/g, (whole, body: string) => {
    const target = decodeXml(body);
    if (!target.startsWith(`'${sheetName}'!`) && !target.startsWith(`${sheetName}!`)) return whole;
    const bumped = target.replace(new RegExp(`(\\$?[A-Z]+\\$?)${fromRow}\\b`, "g"), (_, col: string) => `${col}${toRow}`);
    return whole.replace(body, encodeXml(bumped).replace(/&quot;/g, '"'));
  });
}

export interface RangeExtension {
  sheet: string;
  fromRow: number;
  toRow: number;
}

/** Build a new .xlsx: patched sheets re-encoded, every other entry copied unchanged. */
export function writeWorkbook(wb: Workbook, writesBySheet: Record<string, CellWrite[]>, extend?: RangeExtension): Uint8Array {
  const out: Zippable = {};
  for (const path of wb.order) {
    let data = wb.files[path];
    const sheetName = Object.keys(wb.sheetPaths).find((n) => wb.sheetPaths[n] === path);
    const writes = sheetName ? writesBySheet[sheetName] : undefined;
    const extendHere = extend && sheetName === extend.sheet && extend.toRow > extend.fromRow;
    if (writes?.length || extendHere) {
      let xml = dec.decode(data);
      if (writes?.length) xml = patchSheetXml(xml, writes);
      if (extendHere) xml = extendRangesXml(xml, extend.fromRow, extend.toRow);
      data = enc.encode(xml);
    }
    if (path === "xl/workbook.xml" && extend && extend.toRow > extend.fromRow) {
      data = enc.encode(extendDefinedNames(dec.decode(data), extend.sheet, extend.fromRow, extend.toRow));
    }
    out[path] = [data, { level: 6 }];
  }
  return zipSync(out);
}
