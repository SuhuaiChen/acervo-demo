// Local stand-in for Google Sheets + Apps Script: the part that runs anywhere (Node and the browser).
// See gas_emulador.mjs for what it reproduces and why. The public demo runs it in the visitor's
// browser (src/demo/planilhaDemo.ts); tests and planilha_local.mjs run it in Node.

const CACHE_LIMIT = 100 * 1024;

const colLetter = (n) => {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};
const colNumber = (letters) => [...letters].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0);
const parseRef = (ref) => {
  const m = ref.replace(/\$/g, "").match(/^([A-Z]+)(\d+)$/);
  return { col: colNumber(m[1]), row: Number(m[2]) };
};
const parseRange = (ref) => {
  const [a, b = a] = ref.split(":");
  const p = parseRef(a);
  const q = parseRef(b);
  return { row: p.row, col: p.col, lastRow: q.row, lastCol: q.col };
};

class Sheet {
  constructor(name, data) {
    this.name = name;
    const rows = data.valores.length;
    const cols = Math.max(1, ...data.valores.map((r) => r.length));
    this.maxCols = cols;
    this.cells = new Map(); // "r,c" -> {v, f, fmt, nf, dv}
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = data.valores[r]?.[c] ?? "";
        const f = data.formulas?.[r]?.[c] ?? "";
        const fmt = data.formatos?.[r]?.[c] ?? "";
        if (v === "" && f === "" && fmt === "") continue;
        this.cells.set(`${r + 1},${c + 1}`, { v, f, fmt, nf: "", dv: null });
      }
    }
    for (const dv of data.validacoes ?? []) {
      const g = parseRange(dv.ref);
      for (let r = g.row; r <= g.lastRow; r++) for (let c = g.col; c <= g.lastCol; c++) this.cell(r, c, true).dv = dv.regra;
    }
    this.filter = data.filtro ? new Filter(this, parseRange(data.filtro)) : null;
  }

  cell(r, c, create = false) {
    const k = `${r},${c}`;
    let cell = this.cells.get(k);
    if (!cell && create) {
      cell = { v: "", f: "", fmt: "", nf: "", dv: null };
      this.cells.set(k, cell);
    }
    return cell;
  }

  value(r, c) {
    const cell = this.cell(r, c);
    if (!cell) return "";
    return cell.f ? this.evaluate(cell.f) : cell.v;
  }

  evaluate(formula) {
    const m = formula.match(/^=TRIM\((.*)\)$/);
    if (!m) return "";
    const parts = m[1].match(/"[^"]*"|\$?[A-Z]+\$?\d+/g) ?? [];
    const text = parts
      .map((p) => (p.startsWith('"') ? p.slice(1, -1) : String(((g) => this.value(g.row, g.col))(parseRef(p)))))
      .join("");
    return text.replace(/\s+/g, " ").trim();
  }

  hasContent(cell) {
    return cell && (cell.f !== "" || (cell.v !== "" && cell.v !== null));
  }

  // --- Apps Script API
  getName() {
    return this.name;
  }
  getLastRow() {
    let last = 0;
    for (const [k, cell] of this.cells) if (this.hasContent(cell)) last = Math.max(last, Number(k.split(",")[0]));
    return last;
  }
  getLastColumn() {
    let last = 0;
    for (const [k, cell] of this.cells) if (this.hasContent(cell)) last = Math.max(last, Number(k.split(",")[1]));
    return last;
  }
  getRange(row, col, numRows = 1, numCols = 1) {
    if (typeof row === "string") {
      const g = parseRange(row);
      return new Range(this, g.row, g.col, g.lastRow - g.row + 1, g.lastCol - g.col + 1);
    }
    if (!(row >= 1 && col >= 1 && numRows >= 1 && numCols >= 1)) throw new Error(`Intervalo inválido ${row},${col},${numRows},${numCols}`);
    return new Range(this, row, col, numRows, numCols);
  }
  getMaxColumns() {
    return this.maxCols;
  }
  insertColumnAfter() {
    this.maxCols++;
    return this;
  }
  getDataRange() {
    return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
  }
  getFilter() {
    return this.filter;
  }
}

class Filter {
  constructor(sheet, g) {
    this.sheet = sheet;
    this.g = g;
    this.criteria = {};
  }
  getRange() {
    const g = this.g;
    return new Range(this.sheet, g.row, g.col, g.lastRow - g.row + 1, g.lastCol - g.col + 1);
  }
  getColumnFilterCriteria(c) {
    return this.criteria[c] ?? null;
  }
  setColumnFilterCriteria(c, k) {
    this.criteria[c] = k;
    return this;
  }
  remove() {
    this.sheet.filter = null;
  }
}

class Range {
  constructor(sheet, row, col, numRows, numCols) {
    Object.assign(this, { sheet, row, col, numRows, numCols });
  }
  getSheet() {
    return this.sheet;
  }
  each(fn) {
    for (let r = 0; r < this.numRows; r++) for (let c = 0; c < this.numCols; c++) fn(this.row + r, this.col + c, r, c);
  }
  getRow() {
    return this.row;
  }
  getColumn() {
    return this.col;
  }
  getNumRows() {
    return this.numRows;
  }
  getNumColumns() {
    return this.numCols;
  }
  getLastRow() {
    return this.row + this.numRows - 1;
  }
  getLastColumn() {
    return this.col + this.numCols - 1;
  }
  getA1Notation() {
    return `${colLetter(this.col)}${this.row}:${colLetter(this.getLastColumn())}${this.getLastRow()}`;
  }
  getValues() {
    const out = Array.from({ length: this.numRows }, () => new Array(this.numCols).fill(""));
    this.each((r, c, i, j) => (out[i][j] = this.sheet.value(r, c)));
    return out;
  }
  getValue() {
    return this.sheet.value(this.row, this.col);
  }
  getFormulas() {
    const out = Array.from({ length: this.numRows }, () => new Array(this.numCols).fill(""));
    this.each((r, c, i, j) => (out[i][j] = this.sheet.cell(r, c)?.f ?? ""));
    return out;
  }
  getFormula() {
    return this.sheet.cell(this.row, this.col)?.f ?? "";
  }
  getNumberFormat() {
    return this.sheet.cell(this.row, this.col)?.nf ?? "";
  }
  setValue(v) {
    this.each((r, c) => {
      const cell = this.sheet.cell(r, c, true);
      cell.f = "";
      // Google Sheets parses numeric-looking text unless the cell is formatted as plain text
      if (typeof v === "string" && cell.nf !== "@" && /^-?\d+(\.\d+)?$/.test(v.trim())) cell.v = Number(v);
      else cell.v = v;
    });
    return this;
  }
  setValues(rows) {
    rows.forEach((row, i) => row.forEach((v, j) => new Range(this.sheet, this.row + i, this.col + j, 1, 1).setValue(v)));
    return this;
  }
  setFormula(f) {
    this.each((r, c) => {
      const cell = this.sheet.cell(r, c, true);
      cell.f = f.startsWith("=") ? f : `=${f}`;
      cell.v = "";
    });
    return this;
  }
  setNumberFormat(nf) {
    this.each((r, c) => (this.sheet.cell(r, c, true).nf = nf));
    return this;
  }
  clearContent() {
    this.each((r, c) => {
      const cell = this.sheet.cell(r, c);
      if (cell) {
        cell.v = "";
        cell.f = "";
      }
    });
    return this;
  }
  copyTo(dest, type) {
    const src = this.sheet;
    for (let i = 0; i < dest.numRows; i++) {
      for (let j = 0; j < dest.numCols; j++) {
        const from = src.cell(this.row + (i % this.numRows), this.col + (j % this.numCols));
        const to = dest.sheet.cell(dest.row + i, dest.col + j, true);
        if (type === "PASTE_FORMAT") {
          to.fmt = from?.fmt ?? "";
          to.nf = from?.nf ?? "";
        } else if (type === "PASTE_DATA_VALIDATION") to.dv = from?.dv ?? null;
        else throw new Error(`copyTo: tipo não suportado no emulador: ${type}`);
      }
    }
  }
  createFilter() {
    if (this.sheet.filter) throw new Error("A aba já tem um filtro.");
    this.sheet.filter = new Filter(this.sheet, { row: this.row, col: this.col, lastRow: this.getLastRow(), lastCol: this.getLastColumn() });
    return this.sheet.filter;
  }
}

class Spreadsheet {
  constructor(data) {
    this.name = data.nome ?? "Planilha";
    this.sheets = Object.entries(data.abas).map(([name, d]) => new Sheet(name, d));
  }
  getId() {
    return "planilha-local";
  }
  getName() {
    return this.name;
  }
  getSheetByName(name) {
    return this.sheets.find((s) => s.name === name) ?? null;
  }
  toast(msg, title) {
    this.toasts = [...(this.toasts ?? []), { title, msg }];
  }
}

/**
 * Build a sandbox running apps-script/Codigo.gs over `data` (output of scripts/dump_planilha.py).
 * Returns { doGet, doPost, ss, props, cache, get(url-like params), post(body) }.
 */
/**
 * Everything Codigo.gs sees (its "sandbox" of Google services), without running it yet.
 * `executar(sandbox)` runs the script and returns its functions: in Node through vm (see
 * gas_emulador.mjs), in the browser through the factory built from Codigo.gs (the public demo).
 */
export function criarAmbienteCom(executar, data, { chave = "chave-de-teste-123", agora } = {}) {
  const ss = new Spreadsheet(data);
  const props = new Map(chave ? [["CHAVE_EQUIPE", chave]] : []);
  const cache = new Map();
  let locked = false;
  // a tiny Google Drive: folders and files in memory, so tests can check what the script stored
  const drive = { folders: new Map(), files: new Map() };
  let seq = 0;
  const driveId = () => `drv${String(++seq).padStart(4, "0")}${"x".repeat(26)}`;
  const DriveApp = {
    Access: { ANYONE_WITH_LINK: "ANYONE_WITH_LINK", PRIVATE: "PRIVATE" },
    Permission: { VIEW: "VIEW", EDIT: "EDIT" },
    createFolder(name) {
      const f = {
        id: driveId(), name, trashed: false, description: "",
        getId() { return this.id; }, isTrashed() { return this.trashed; }, setDescription(d) { this.description = d; return this; },
        getFiles() {
          const list = [...drive.files.values()].filter((x) => x.folder === f.id);
          return { hasNext: () => list.length > 0, next: () => list.shift() };
        },
        createFile(blob) {
          const file = {
            id: driveId(), name: blob.nome, tipo: blob.tipo, bytes: blob.bytes, folder: f.id, trashed: false, sharing: "PRIVATE",
            getId() { return this.id; }, setTrashed(t) { this.trashed = t; return this; }, isTrashed() { return this.trashed; },
            getMimeType() { return this.tipo; },
            setSharing(access, perm) { this.sharing = `${access}:${perm}`; return this; },
          };
          drive.files.set(file.id, file);
          return file;
        },
      };
      drive.folders.set(f.id, f);
      return f;
    },
    getFolderById(id) {
      const f = drive.folders.get(id);
      if (!f) throw new Error("Pasta não encontrada");
      return f;
    },
    getFileById(id) {
      const f = drive.files.get(id);
      if (!f) throw new Error("Arquivo não encontrado");
      return f;
    },
  };
  // records what the menu functions show, so tests can read it
  const ui = {
    shown: [],
    ButtonSet: { OK: "OK", OK_CANCEL: "OK_CANCEL" },
    Button: { OK: "OK", CANCEL: "CANCEL" },
    /** what the person answers to the next confirmation (tests set it) */
    resposta: "OK",
    alert(title, msg, buttons) {
      this.shown.push({ tipo: "alerta", title, msg });
      return buttons === "OK_CANCEL" ? this.resposta : "OK";
    },
    showModalDialog(out, title) {
      this.shown.push({ tipo: "janela", title, html: out.html });
    },
    createMenu(name) {
      const menu = { name, items: [], addItem(label, fn) { this.items.push({ label, fn }); return this; }, addSeparator() { return this; }, addToUi() { ui.menu = menu; } };
      return menu;
    },
  };
  const sandbox = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      getUi: () => ui,
      CopyPasteType: { PASTE_FORMAT: "PASTE_FORMAT", PASTE_DATA_VALIDATION: "PASTE_DATA_VALIDATION" },
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (s) => ({ conteudo: s, tipo: "text/plain", setMimeType(t) { this.tipo = t; return this; }, getContent() { return this.conteudo; } }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => props.set(k, String(v)),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        getAll: (keys) => Object.fromEntries(keys.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
        put: (k, v) => {
          if (String(v).length > CACHE_LIMIT) throw new Error("Argument too large: value");
          cache.set(k, String(v));
        },
        putAll: (items) => {
          for (const [k, v] of Object.entries(items)) {
            if (String(v).length > CACHE_LIMIT) throw new Error("Argument too large: value");
            cache.set(k, String(v));
          }
        },
        remove: (k) => cache.delete(k),
        removeAll: (keys) => keys.forEach((k) => cache.delete(k)),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          if (locked) throw new Error("Lock ocupado (o emulador roda uma requisição por vez)");
          locked = true;
        },
        releaseLock: () => {
          locked = false;
        },
      }),
    },
    Utilities: {
      formatDate: (d) => d.toISOString().slice(0, 10),
      base64Decode: (s) => {
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Error("Could not decode string.");
        const bin = atob(s);
        return Array.from(bin, (ch) => ch.charCodeAt(0));
      },
      newBlob: (bytes, tipo, nome) => ({ bytes, tipo, nome }),
      getUuid: () => crypto.randomUUID(),
    },
    DriveApp,
    HtmlService: {
      createHtmlOutput: (html) => ({ html, setWidth() { return this; }, setHeight() { return this; } }),
    },
    Logger: { log: (...a) => console.log(...a) },
    Date: agora ? class extends Date { constructor(...a) { super(...(a.length ? a : [agora])); } } : Date,
    JSON,
    Number,
    String,
    Object,
    RegExp,
    Math,
    Error,
  };
  const funcoes = executar(sandbox);
  const parse = (out) => JSON.parse(out.getContent());
  return {
    ss,
    props,
    cache,
    isLocked: () => locked,
    get: (params = {}) => parse(funcoes.doGet({ parameter: params })),
    post: (body) => parse(funcoes.doPost({ postData: { contents: JSON.stringify(body), type: "text/plain" } })),
    ui,
    drive,
    run: (name, ...args) => funcoes[name](...args),
  };
}
