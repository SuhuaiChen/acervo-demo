// Accent-insensitive client-side search and faceted filtering.
// No dependency: 349 (or ~2,000) records are searched in well under a millisecond.

import { type Book, classKey, compareText, languageKey, sectionKey } from "./catalog";

/** Lowercase, strip accents, keep letters/digits and decimal points inside numbers. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
}

const STOPWORDS = new Set(["a", "o", "as", "os", "e", "de", "da", "do", "das", "dos", "um", "uma", "em", "no", "na", "the", "of", "and"]);

interface Field {
  tokens: string[];
  weight: number;
}
export interface IndexedBook {
  book: Book;
  fields: Field[];
  title: string; // normalized title for phrase matching
}

export function indexBooks(books: Book[]): IndexedBook[] {
  return books.map((book) => ({
    book,
    title: tokenize(book.titulo).join(" "),
    fields: [
      { tokens: tokenize(book.titulo), weight: 5 },
      { tokens: tokenize(book.autor ?? ""), weight: 4 },
      { tokens: tokenize(book.assuntos.join(" ")), weight: 2 },
      { tokens: tokenize(book.editora ?? ""), weight: 1 },
      { tokens: tokenize(`${book.cdd ?? ""} ${book.notacao ?? ""}`), weight: 1 },
    ],
  }));
}

export function queryTokens(query: string): string[] {
  const tokens = tokenize(query);
  const meaningful = tokens.filter((t) => !STOPWORDS.has(t));
  return meaningful.length ? meaningful : tokens;
}

/** Score a record; 0 means "does not match". Every query token must prefix-match a word. */
function score(entry: IndexedBook, tokens: string[], phrase: string): number {
  let total = 0;
  for (const q of tokens) {
    let best = 0;
    for (const f of entry.fields) {
      for (const t of f.tokens) {
        if (t === q) best = Math.max(best, f.weight * 2);
        else if (t.startsWith(q)) best = Math.max(best, f.weight);
      }
    }
    if (best === 0) return 0;
    total += best;
  }
  if (phrase && entry.title.includes(phrase)) total += 10;
  if (phrase && entry.title.startsWith(phrase)) total += 5;
  return total;
}

export interface Filters {
  classes: string[]; // ColorCode or NONE
  sections: string[]; // section code or NONE
  languages: string[]; // language code, PORTUGUESE for blank
  cddPrefix?: string; // e.g. "869" = literature in Portuguese
}

export const emptyFilters = (): Filters => ({ classes: [], sections: [], languages: [] });

export function matchesFilters(book: Book, f: Filters, skip?: keyof Filters): boolean {
  if (f.cddPrefix && !(book.cdd ?? "").startsWith(f.cddPrefix)) return false;
  if (skip !== "classes" && f.classes.length && !f.classes.includes(classKey(book))) return false;
  if (skip !== "sections" && f.sections.length && !f.sections.includes(sectionKey(book))) return false;
  if (skip !== "languages" && f.languages.length && !f.languages.includes(languageKey(book))) return false;
  return true;
}

export type SortKey = "relevancia" | "titulo" | "autor" | "cdd";

export function bookSorter(key: Exclude<SortKey, "relevancia">) {
  return (a: Book, b: Book): number => {
    if (key === "autor") {
      // records without an author go last
      if (!a.autor !== !b.autor) return a.autor ? -1 : 1;
      return compareText(a.autor ?? "", b.autor ?? "") || compareText(a.titulo, b.titulo);
    }
    if (key === "cdd") {
      return compareText(a.cdd ?? "~", b.cdd ?? "~") || compareText(a.notacao ?? "", b.notacao ?? "") || compareText(a.titulo, b.titulo);
    }
    return compareText(a.titulo, b.titulo) || a.linha - b.linha;
  };
}

/** Text search + filters. Without a query, results follow `sort` (title by default). */
export function searchBooks(index: IndexedBook[], query: string, filters: Filters, sort: SortKey = "relevancia"): Book[] {
  const tokens = queryTokens(query);
  const phrase = tokenize(query).join(" ");
  const hits: { book: Book; s: number }[] = [];
  for (const entry of index) {
    if (!matchesFilters(entry.book, filters)) continue;
    const s = tokens.length ? score(entry, tokens, phrase) : 1;
    if (s > 0) hits.push({ book: entry.book, s });
  }
  const effective = sort === "relevancia" && !tokens.length ? "titulo" : sort;
  if (effective === "relevancia") {
    const byTitle = bookSorter("titulo");
    hits.sort((a, b) => b.s - a.s || byTitle(a.book, b.book));
  } else {
    const sorter = bookSorter(effective);
    hits.sort((a, b) => sorter(a.book, b.book));
  }
  return hits.map((h) => h.book);
}

/** Counts per facet value, computed as if that facet's own selection were cleared. */
export function facetCounts(index: IndexedBook[], query: string, filters: Filters, facet: keyof Filters, keyOf: (b: Book) => string): Map<string, number> {
  const tokens = queryTokens(query);
  const phrase = tokenize(query).join(" ");
  const counts = new Map<string, number>();
  for (const entry of index) {
    if (!matchesFilters(entry.book, filters, facet)) continue;
    if (tokens.length && score(entry, tokens, phrase) === 0) continue;
    const k = keyOf(entry.book);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

/** Key used to group probable duplicate records (same title and author). */
export const duplicateKey = (b: Book) => `${tokenize(b.titulo).join(" ")}|${tokenize(b.autor ?? "").join(" ")}`;

// ------------------------------------------------------------------ typo tolerance

/** Optimal string alignment distance (Levenshtein + adjacent transposition), capped. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2: number[] = new Array(b.length + 1).fill(0);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2.splice(0, prev2.length, ...prev);
    prev = cur;
  }
  return prev[b.length];
}

/**
 * When a query finds nothing, suggest a corrected query using words that exist in the catalogue
 * (e.g. "machdo" -> "machado", "potter harr" stays). Returns null if no confident correction.
 */
export function suggestQuery(index: IndexedBook[], query: string): string | null {
  const vocab = new Map<string, number>();
  for (const e of index) for (const f of e.fields) for (const t of f.tokens) if (t.length >= 3) vocab.set(t, (vocab.get(t) ?? 0) + f.weight);
  const tokens = queryTokens(query);
  if (!tokens.length) return null;
  let changed = false;
  const out: string[] = [];
  for (const q of tokens) {
    if ([...vocab.keys()].some((t) => t.startsWith(q))) {
      out.push(q);
      continue;
    }
    if (q.length < 4) return null;
    const max = q.length >= 8 ? 2 : 1;
    let best: [string, number, number] | null = null;
    for (const [t, freq] of vocab) {
      // compare with the whole word and with its prefix of the same length (typo in a partial word)
      const d = Math.min(editDistance(q, t, max), t.length > q.length ? editDistance(q, t.slice(0, q.length), max) : max + 1);
      if (d <= max && (!best || d < best[1] || (d === best[1] && freq > best[2]))) best = [t, d, freq];
    }
    if (!best) return null;
    out.push(best[0]);
    changed = true;
  }
  return changed ? out.join(" ") : null;
}
