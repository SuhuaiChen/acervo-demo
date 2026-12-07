// Catalog types, library conventions and loading.
// Conventions mirror the workbook's "Fontes e critérios" sheet (see PROJECT.md §4).

export interface Book {
  id: string; // stable id derived from the spreadsheet row, e.g. "R006"
  linha: number;
  titulo: string;
  autor: string | null; // null when the sheet says "N/A"
  editora: string | null;
  ano: number | string | null;
  exemplar: string | null;
  idioma: string | null; // null = blank in the sheet = Portuguese
  assuntos: string[];
  cdd: string | null;
  cor: ColorCode | null; // derived from a valid CDD; null if invalid/missing
  notacao: string | null;
  setor: string | null; // optional suggested section (I, IJ, HQ, DID)
  emRevisao: boolean; // flagged in "Revisão humana"
  /** photo of the cover sent by the library team (a Google Drive thumbnail address), when there is one */
  capa?: string;
}

export interface CoverInfo {
  src: string;
  /** catalogue title the cover was matched to; the cover is hidden if the row now holds another book */
  titulo?: string;
  /** larger image for the book page (remote covers) */
  srcGrande?: string;
  w?: number;
  h?: number;
  /** "edicao" = matches the catalogued edition; "representativa" = another edition; "foto" = the library's own copy, photographed by the team */
  tipo: "edicao" | "representativa" | "foto";
  /** "permitido" = approved for public use; "demo" = private demo build only */
  uso?: "permitido" | "demo";
  fonte?: string;
  pagina?: string; // source page to credit / link back
  remota?: boolean; // displayed from the source's own server (e.g. covers.openlibrary.org)
}

export interface Catalog {
  total: number;
  livros: Book[];
  capas: Record<string, CoverInfo>;
  /** where the book data came from: the file published with the site, or the live Google Sheet */
  fonte: CatalogSource;
}

export type CatalogSource =
  | { tipo: "arquivo" }
  | { tipo: "planilha"; em: string }
  | { tipo: "planilha-indisponivel"; erro: string }
  /** the public demo, with the changes the visitor made in the team tool on this device */
  | { tipo: "demonstracao" };

export type ColorCode = "BR" | "LA" | "AZ" | "CZ" | "VD" | "PR" | "RX" | "AM" | "VM";

export interface ColorClass {
  code: ColorCode;
  name: string; // category
  colorName: string; // colour of the physical label
  range: string;
  swatch: string; // provisional: check against the physical labels
}

export const CLASSES: ColorClass[] = [
  { code: "BR", name: "Generalidades", colorName: "branco", range: "000", swatch: "#ffffff" },
  { code: "LA", name: "Filosofia, psicologia e religião", colorName: "laranja", range: "100–299", swatch: "#e57a2e" },
  { code: "AZ", name: "Ciências sociais", colorName: "azul", range: "300", swatch: "#2c64b0" },
  { code: "CZ", name: "Línguas", colorName: "cinza", range: "400", swatch: "#8b8f94" },
  { code: "VD", name: "Ciências e matemática", colorName: "verde", range: "500", swatch: "#2f8a4c" },
  { code: "PR", name: "Tecnologia", colorName: "preto", range: "600", swatch: "#1d1d1f" },
  { code: "RX", name: "Artes e recreação", colorName: "roxo", range: "700", swatch: "#7046a6" },
  { code: "AM", name: "Literatura", colorName: "amarelo", range: "800", swatch: "#f0c02a" },
  { code: "VM", name: "História e geografia", colorName: "vermelho", range: "900", swatch: "#c7372f" },
];
export const CLASS_BY_CODE = Object.fromEntries(CLASSES.map((c) => [c.code, c])) as Record<ColorCode, ColorClass>;

/** Summarised CDD: three digits, optional point and up to three decimals (no "B"). */
export const CDD_PATTERN = /^\d{3}(\.\d{1,3})?$/;
const COLOR_BY_DIGIT: Record<string, ColorCode> = {
  "0": "BR", "1": "LA", "2": "LA", "3": "AZ", "4": "CZ", "5": "VD", "6": "PR", "7": "RX", "8": "AM", "9": "VM",
};
/** Library rule: the label colour follows the first digit of a valid CDD. Invalid/missing -> null. */
export function colorForCdd(cdd: string | null | undefined): ColorCode | null {
  const c = (cdd ?? "").trim();
  return CDD_PATTERN.test(c) ? COLOR_BY_DIGIT[c[0]] : null;
}

/** Filter value for records whose CDD is invalid or missing. */
export const NONE = "nenhum";
/** Filter value for blank language (= Portuguese by workbook convention). */
export const PORTUGUESE = "por";

export const LANGUAGES: Record<string, string> = {
  [PORTUGUESE]: "Português",
  ing: "Inglês",
  esp: "Espanhol",
  ale: "Alemão",
};

/** "etiqueta amarela": the colour name agreeing with "etiqueta" */
export function labelPhrase(c: ColorClass): string {
  const fem: Record<string, string> = { branco: "branca", preto: "preta", roxo: "roxa", amarelo: "amarela", vermelho: "vermelha" };
  return `etiqueta ${fem[c.colorName] ?? c.colorName}`;
}

export const SECTIONS: { code: string; name: string; short: string }[] = [
  { code: "I", name: "Infantil", short: "Infantil" },
  { code: "IJ", name: "Infantojuvenil", short: "Infantojuvenil" },
  { code: "HQ", name: "Quadrinhos e mangá", short: "Quadrinhos" },
  { code: "DID", name: "Didáticos", short: "Didáticos" },
];
export const SECTION_BY_CODE = Object.fromEntries(SECTIONS.map((s) => [s.code, s]));

export const languageKey = (b: Book) => b.idioma ?? PORTUGUESE;
export const languageName = (b: Book) => LANGUAGES[languageKey(b)] ?? b.idioma ?? "";
export const sectionKey = (b: Book) => b.setor ?? NONE;
export const classKey = (b: Book) => b.cor ?? NONE;

export const authorLabel = (b: Book) => b.autor ?? "Autoria não indicada";

const ptCollator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });
export const compareText = (a: string, b: string) => ptCollator.compare(a, b);

export async function loadCatalog(): Promise<Catalog> {
  const res = await fetch("data/catalog.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`catalog.json: HTTP ${res.status}`);
  const data = (await res.json()) as { total: number; livros: Book[] };
  if (!Array.isArray(data.livros)) throw new Error("catalog.json sem lista de livros");
  // Covers are optional: a missing or broken manifest just means "no cover yet" placeholders.
  let capas: Record<string, CoverInfo> = {};
  try {
    const c = await fetch("data/covers.json", { cache: "no-cache" });
    if (c.ok) capas = (await c.json()) as Record<string, CoverInfo>;
  } catch {
    /* no covers yet */
  }
  return { total: data.livros.length, livros: data.livros, capas, fonte: { tipo: "arquivo" } };
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Address of the Google Sheet web app the site reads live, or null.
 * Set in config.json ("planilha"). On a local preview only, ?planilha=… in the address overrides it,
 * so the review tool can be tried against a test sheet without rebuilding.
 */
export async function liveSourceUrl(): Promise<string | null> {
  const override = new URLSearchParams(location.search).get("planilha");
  if (override && LOCAL_HOSTS.has(location.hostname)) return override;
  try {
    const res = await fetch("config.json", { cache: "no-cache" });
    if (!res.ok) return null;
    const cfg = (await res.json()) as { planilha?: string };
    return typeof cfg.planilha === "string" && /^https:\/\/script\.google(usercontent)?\.com\//.test(cfg.planilha) ? cfg.planilha : null;
  } catch {
    return null;
  }
}

export const isBook = (b: unknown): b is Book =>
  !!b && typeof b === "object" && typeof (b as Book).id === "string" && typeof (b as Book).titulo === "string" &&
  (b as Book).titulo.trim() !== "" && Array.isArray((b as Book).assuntos);

/**
 * The books worth showing from a sheet answer. One half-filled row must not take the whole catalogue
 * offline, so a bad entry is skipped; an answer where most entries are bad is not a catalogue at all.
 */
export function validBooks(livros: unknown): Book[] | null {
  if (!Array.isArray(livros)) return null;
  if (!livros.length) return []; // a new library's sheet, still without books
  const ok = livros.filter(isBook);
  return ok.length && ok.length >= livros.length / 2 ? ok : null;
}

/** Read the catalogue from the Google Sheet web app (same shape as catalog.json). */
export async function loadLiveBooks(url: string, timeoutMs = 15000): Promise<{ livros: Book[]; em: string }> {
  const u = new URL(url);
  u.searchParams.set("acao", "catalogo");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(u, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { ok?: boolean; erro?: string; livros?: unknown[]; atualizadoEm?: string };
    if (data.ok === false) throw new Error(data.erro ?? "erro na planilha");
    const livros = validBooks(data.livros);
    if (!livros) throw new Error("resposta sem livros válidos");
    return { livros, em: data.atualizadoEm ?? new Date().toISOString() };
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error("a planilha demorou para responder");
    // fetch() rejects with a TypeError (browser wording, often in English) when there is no connection
    if (e instanceof TypeError) throw new Error("sem conexão com a planilha");
    if (e instanceof SyntaxError) throw new Error("a resposta não veio da planilha");
    throw e instanceof Error ? e : new Error(String(e));
  } finally {
    clearTimeout(timer);
  }
}

const titleWords = (t: string) =>
  new Set(t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 || /\d/.test(w)));

/** Same book? Tolerates small corrections (a typo, a subtitle added) but not another book in the row. */
export function sameTitle(a: string, b: string): boolean {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / Math.min(x.size, y.size) >= 0.5;
}

/** Only Google Drive thumbnails are accepted as team photos (the sheet's script makes these addresses). */
export const isTeamPhoto = (url: unknown): url is string =>
  typeof url === "string" &&
  (/^https:\/\/drive\.google\.com\/thumbnail\?id=[-\w]{25,}&sz=w\d+$/.test(url) ||
    // the public demo keeps its photos in the visitor's browser
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(url));

/**
 * Keep only covers whose book is still the one the cover was matched to. Covers are keyed by
 * spreadsheet row; if someone inserts or deletes rows in the sheet, a row can hold another book.
 */
export function coversForBooks(capas: Record<string, CoverInfo>, livros: Book[]): Record<string, CoverInfo> {
  const out: Record<string, CoverInfo> = {};
  for (const b of livros) {
    // a photo of the library's own copy wins over any cover found online
    if (isTeamPhoto(b.capa)) {
      out[b.id] = { src: b.capa, srcGrande: b.capa.replace(/sz=w\d+$/, "sz=w1200"), tipo: "foto", remota: true, fonte: "equipe da biblioteca" };
      continue;
    }
    const c = capas[b.id];
    if (c && (!c.titulo || sameTitle(c.titulo, b.titulo))) out[b.id] = c;
  }
  return out;
}
