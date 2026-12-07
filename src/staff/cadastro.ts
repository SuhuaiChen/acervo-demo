// Helpers for registering a book: what a volunteer would otherwise look up by hand.
// Everything here works from the book in hand and from the catalogue itself; the only thing that
// goes out is the ISBN, to BrasilAPI (free, no account), when the volunteer taps "Buscar".
import { CDD_PATTERN } from "../lib/catalog";
import { normalize } from "../lib/search";
import { type LoadedWorkbook, type StaffRecord } from "./model";

const clean = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim();

/**
 * A CDD as copied from the ficha catalográfica (e.g. "B869.3", "869,3", "1. Ficção 813.54")
 * -> the catalogue's form: 3 digits and at most 3 decimals. null when there is no CDD in it.
 */
export function normalizeCdd(input: string): string | null {
  const m = /(\d{3})(?:[.,](\d+))?/.exec(input.replace(/\s+/g, ""));
  if (!m) return null;
  const dec = (m[2] ?? "").slice(0, 3).replace(/0+$/, "");
  const out = dec ? `${m[1]}.${dec}` : m[1];
  return CDD_PATTERN.test(out) ? out : null;
}

const ARTICLES = new Set(["a", "o", "as", "os", "um", "uma", "uns", "umas", "the", "an", "el", "la", "los", "las", "le", "les", "der", "die", "das"]);
const UNITS = ["zero", "um", "dois", "tres", "quatro", "cinco", "seis", "sete", "oito", "nove"];
const TEENS = ["dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

/** First word of a number said in Portuguese: 21 -> "vinte", 1984 -> "mil", 365 -> "trezentos". */
function numberWord(n: number): string {
  if (n < 10) return UNITS[n];
  if (n < 20) return TEENS[n - 10];
  if (n < 100) return TENS[Math.floor(n / 10)];
  if (n === 100) return "cem";
  if (n < 1000) return HUNDREDS[Math.floor(n / 100)];
  if (n < 2000) return "mil";
  if (n < 1_000_000) return numberWord(Math.floor(n / 1000));
  return "milhoes";
}

/** Letter of the title that follows the author's number ("A Cabana" -> "c"): the first word that is not an article. */
export function titleLetter(titulo: string): string {
  const words = clean(titulo).split(/[\s:]+/).filter(Boolean);
  let w = words.find((x) => !ARTICLES.has(normalize(x))) ?? words[0] ?? "";
  if (/^\d/.test(w)) w = numberWord(Number(/^\d+/.exec(w)![0]));
  return /[a-z]/.exec(normalize(w))?.[0] ?? "";
}

/** "Sobrenome, Nome" -> the entry word the Cutter table is read with ("Young"); the first author only. */
export function entryName(autor: string): string {
  const first = clean(autor).split(/;| e (?=[A-ZÀ-Ý])/)[0] ?? "";
  return clean(first.split(",")[0]);
}

/** "George Orwell" -> "Orwell, George" (the sheet writes authors surname first). */
export function invertName(nome: string): string {
  const n = clean(nome);
  if (!n || n.includes(",")) return n;
  const parts = n.split(" ");
  return parts.length < 2 ? n : `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(" ")}`;
}

/** The author's Cutter part ("Y78") already used in the catalogue for this same author, if any. */
export function knownCutter(records: StaffRecord[], autor: string): { prefixo: string; exemplo: StaffRecord } | null {
  const key = normalize(entryName(autor));
  if (!key) return null;
  const counts = new Map<string, StaffRecord[]>();
  for (const r of records) {
    if (normalize(entryName(r.original.autor ?? "")) !== key) continue;
    const p = /^[A-Z]\d+/.exec(clean(r.original.notacao))?.[0];
    if (p) counts.set(p, [...(counts.get(p) ?? []), r]);
  }
  const best = [...counts.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  return best ? { prefixo: best[0], exemplo: best[1][0] } : null;
}

/** Author notation from the Cutter part and the title: "Y78" + "A Cabana" -> "Y78c". */
export function notationFrom(prefixo: string, titulo: string): string {
  return prefixo ? prefixo + titleLetter(titulo) : "";
}

/** The Cutter table page for this author's letter (tabelacutter.com, free to consult). */
export function cutterTableLink(autor: string): string | null {
  const letter = /[a-z]/.exec(normalize(entryName(autor)))?.[0];
  return letter ? `https://www.tabelacutter.com/tabela/${letter}` : null;
}

/** Other books by the same author already in the catalogue (to reuse their classification). */
export function sameAuthor(records: StaffRecord[], autor: string): StaffRecord[] {
  const key = normalize(clean(autor));
  if (key.length < 3) return [];
  return records.filter((r) => r.original.titulo && normalize(clean(r.original.autor)) === key && clean(r.original.cdd));
}

/** Books already in the catalogue with this title (another copy of the same book?). */
export function sameTitle(records: StaffRecord[], titulo: string): StaffRecord[] {
  const key = normalize(clean(titulo)).replace(/[^a-z0-9]+/g, " ").trim();
  if (key.length < 3) return [];
  return records.filter((r) => normalize(clean(r.original.titulo)).replace(/[^a-z0-9]+/g, " ").trim() === key);
}

export interface CommonClass {
  cdd: string;
  assunto: string;
  livros: number;
}

/** The classes this library uses most, named by the subject most of their books have. */
export function commonClasses(loaded: LoadedWorkbook, max = 12): CommonClass[] {
  const by = new Map<string, Map<string, number>>();
  for (const r of loaded.records) {
    const cdd = clean(r.original.cdd);
    if (!CDD_PATTERN.test(cdd)) continue;
    const assunto = clean(r.original.assunto).split(/[;:]/)[0].trim();
    const m = by.get(cdd) ?? new Map<string, number>();
    m.set(assunto, (m.get(assunto) ?? 0) + 1);
    by.set(cdd, m);
  }
  return [...by.entries()]
    .map(([cdd, m]) => {
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      const assunto = [...m.entries()].filter(([a]) => a).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      return { cdd, assunto, livros: total };
    })
    .filter((c) => c.livros >= 2 && c.assunto)
    .sort((a, b) => b.livros - a.livros)
    .slice(0, max);
}

/**
 * Subject most books with this CDD have in the catalogue (or, failing that, with its 3-digit class):
 * 823.912 -> "Ficção inglesa". Empty when the catalogue has no such class.
 */
export function subjectFor(loaded: LoadedWorkbook, cdd: string): string {
  const exact = clean(cdd);
  const base = exact.slice(0, 3);
  for (const match of [(c: string) => c === exact, (c: string) => c.slice(0, 3) === base]) {
    const counts = new Map<string, number>();
    for (const r of loaded.records) {
      const c = clean(r.original.cdd);
      const a = clean(r.original.assunto).split(/[;:]/)[0].trim();
      if (a && CDD_PATTERN.test(c) && match(c)) counts.set(a, (counts.get(a) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) return best[0];
  }
  return "";
}

/** Next copy number for a book that is already in the catalogue: "ex.2", "ex.3"… */
export function nextCopy(copies: StaffRecord[]): string {
  const nums = copies.map((r) => Number(/(\d+)/.exec(clean(r.original.exemplar))?.[1] ?? 1));
  return `ex.${Math.max(1, ...nums) + 1}`;
}

// ------------------------------------------------------------------ Cutter-Sanborn (tabelacutter.com)

export interface CutterResult {
  codigo: string;
  /** things to check, in the service's words (e.g. a name not written "Sobrenome, Nome") */
  avisos: string[];
}

/**
 * Author notation from the 3-figure Cutter-Sanborn table, by the free tabelacutter.com API (Even3;
 * no key, open to browsers, 60 lookups a minute). The same table the catalogue was made with.
 * Sends the author and the title; with no author, the title is the entry.
 */
export async function cutterFor(autor: string, titulo: string, timeoutMs = 8000): Promise<CutterResult> {
  const a = clean(autor);
  const t = clean(titulo);
  const params = new URLSearchParams(a ? { entrada: a, complemento: t } : { entrada: t });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`https://www.tabelacutter.com/api/v1/cutter?${params}`, { signal: ctrl.signal });
  } catch {
    throw new Error("Não foi possível consultar a tabela Cutter agora (sem internet?).");
  } finally {
    clearTimeout(timer);
  }
  const d = (await res.json().catch(() => ({}))) as { codigo?: string; avisos?: string[]; erro?: string };
  if (res.status === 429) throw new Error("Muitas consultas seguidas à tabela Cutter. Espere um minuto e tente de novo.");
  if (!res.ok || !d.codigo) throw new Error(d.erro ? `A tabela Cutter não aceitou: ${d.erro}` : "A tabela Cutter não respondeu.");
  return { codigo: d.codigo, avisos: d.avisos ?? [] };
}

// ------------------------------------------------------------------ ISBN

/** Digits of a valid ISBN-10 or ISBN-13 (checksum included), else null. */
export function cleanIsbn(input: string): string | null {
  const s = input.replace(/[^0-9Xx]/g, "").toUpperCase();
  if (s.length === 13 && /^\d{13}$/.test(s)) {
    const sum = [...s].reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? s : null;
  }
  if (s.length === 10 && /^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((acc, d, i) => acc + (d === "X" ? 10 : Number(d)) * (10 - i), 0);
    return sum % 11 === 0 ? s : null;
  }
  return null;
}

export interface IsbnResult {
  titulo: string;
  autor: string;
  editora: string;
}

/** Title, first author and publisher for an ISBN (BrasilAPI: data from the CBL and other free sources). */
export async function lookupIsbn(isbn: string, timeoutMs = 10000): Promise<IsbnResult | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`https://brasilapi.com.br/api/isbn/v1/${isbn}`, { signal: ctrl.signal });
  } catch {
    throw new Error("Não foi possível buscar agora (sem internet?). Preencha os campos abaixo.");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("A busca pelo ISBN não respondeu. Preencha os campos abaixo.");
  const d = (await res.json()) as { title?: string; subtitle?: string | null; authors?: string[]; publisher?: string };
  const titulo = clean([d.title, d.subtitle].filter(Boolean).join(": "));
  if (!titulo) return null;
  return { titulo, autor: d.authors?.[0] ? invertName(d.authors[0]) : "", editora: clean(d.publisher) };
}
