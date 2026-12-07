import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Book, NONE, PORTUGUESE, coversForBooks, sameTitle } from "../src/lib/catalog";
import { editDistance, emptyFilters, facetCounts, indexBooks, normalize, searchBooks, suggestQuery, tokenize } from "../src/lib/search";

const catalog = JSON.parse(readFileSync(new URL("../public/data/catalog.json", import.meta.url), "utf8")) as { total: number; livros: Book[] };
const books = catalog.livros;
const index = indexBooks(books);
const titles = (q: string, f = emptyFilters()) => searchBooks(index, q, f).map((b) => b.titulo);

describe("normalize/tokenize", () => {
  it("removes accents and case", () => {
    expect(normalize("Ação Çedilha ÉPICO")).toBe("acao cedilha epico");
  });
  it("keeps decimal CDD numbers together", () => {
    expect(tokenize("CDD 741.5; Jr.")).toEqual(["cdd", "741.5", "jr"]);
  });
});

describe("catalog data", () => {
  it("contains every record", () => {
    expect(books).toHaveLength(349);
    expect(catalog.total).toBe(books.length);
    expect(new Set(books.map((b) => b.id)).size).toBe(books.length);
  });
});

describe("search", () => {
  it("is accent-insensitive in both directions", () => {
    expect(titles("memorias de um sargento")).toEqual(titles("Memórias de um Sargento"));
    expect(titles("memorias de um sargento").length).toBeGreaterThanOrEqual(2);
  });
  it("finds authors regardless of name order", () => {
    const r = searchBooks(index, "machado de assis", emptyFilters());
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((b) => (b.autor ?? "").includes("Machado"))).toBe(true);
  });
  it("matches word prefixes", () => {
    expect(titles("harr").some((t) => t.startsWith("Harry Potter"))).toBe(true);
  });
  it("searches subjects and publishers", () => {
    expect(searchBooks(index, "Companhia das Letras", emptyFilters()).length).toBeGreaterThan(1);
    expect(searchBooks(index, "poesia", emptyFilters()).length).toBeGreaterThan(1);
  });
  it("ranks title matches first", () => {
    expect(titles("dom casmurro")[0]).toBe("Dom Casmurro");
  });
  it("keeps duplicates as separate results", () => {
    expect(titles("A Culpa é das Estrelas").filter((t) => t === "A Culpa é das Estrelas")).toHaveLength(2);
  });
  it("returns nothing for nonsense", () => {
    expect(titles("xyzqwv")).toEqual([]);
  });
  it("without query returns all, sorted by title", () => {
    const all = searchBooks(index, "", emptyFilters());
    expect(all).toHaveLength(books.length);
    expect(all[0].titulo.localeCompare(all[1].titulo, "pt-BR", { sensitivity: "base", numeric: true })).toBeLessThanOrEqual(0);
  });
});

describe("filters", () => {
  it("treats blank language as Portuguese", () => {
    const f = { ...emptyFilters(), languages: [PORTUGUESE] };
    const r = searchBooks(index, "", f);
    expect(r.length).toBe(books.filter((b) => b.idioma === null).length);
    expect(r.every((b) => b.idioma === null)).toBe(true);
  });
  it("supports 'no section' without guessing", () => {
    const f = { ...emptyFilters(), sections: [NONE] };
    expect(searchBooks(index, "", f).every((b) => b.setor === null)).toBe(true);
  });
  it("ORs within a facet and ANDs across facets", () => {
    const f = { ...emptyFilters(), sections: ["I", "IJ"], languages: ["ing"] };
    const r = searchBooks(index, "", f);
    expect(r.every((b) => (b.setor === "I" || b.setor === "IJ") && b.idioma === "ing")).toBe(true);
  });
  it("filters by colour class and CDD prefix", () => {
    const rx = searchBooks(index, "", { ...emptyFilters(), classes: ["RX"] });
    expect(rx.length).toBe(books.filter((b) => b.cor === "RX").length);
    const lit = searchBooks(index, "", { ...emptyFilters(), cddPrefix: "869" });
    expect(lit.every((b) => b.cdd!.startsWith("869"))).toBe(true);
  });
  it("facet counts ignore the facet's own selection", () => {
    const f = { ...emptyFilters(), classes: ["AM"] };
    const counts = facetCounts(index, "", f, "classes", (b) => b.cor ?? NONE);
    expect(counts.get("RX")).toBe(books.filter((b) => b.cor === "RX").length);
  });
});

describe("typo tolerance", () => {
  it("computes edit distance with transpositions", () => {
    expect(editDistance("machado", "machdo")).toBe(1);
    expect(editDistance("casmurro", "camsurro")).toBe(1);
    expect(editDistance("abc", "xyz", 1)).toBe(2);
  });
  it("suggests corrections only when nothing matches", () => {
    expect(suggestQuery(index, "machdo de asis")).toBe("machado assis");
    expect(suggestQuery(index, "harry poter")).toBe("harry potter");
    expect(suggestQuery(index, "dom casmurro")).toBeNull(); // already fine
    expect(suggestQuery(index, "qwxzy")).toBeNull();
  });
});


describe("capas ligadas ao livro certo quando o catálogo vem da planilha", () => {
  it("aceita pequenas correções no título", () => {
    expect(sameTitle("Harry Potter e o Prisioneiro de Azkaban", "Harry Potter e o Prisioneiro de Askaban")).toBe(true);
    expect(sameTitle("A Cabana", "A cabana")).toBe(true);
    expect(sameTitle("Instapoetas", "Coleção Instapoetas: Versos de Bolso")).toBe(true);
    expect(sameTitle("1984", "1984")).toBe(true);
  });
  it("recusa a capa quando a linha passou a ter outro livro", () => {
    expect(sameTitle("A Cabana", "A Culpa é das Estrelas")).toBe(false);
    expect(sameTitle("Diário de um Banana: A Gota d'Água (vol. 3)", "Dez Dias no Cortiço")).toBe(false);
    const capa = { src: "x.webp", tipo: "edicao" as const, titulo: "A Cabana" };
    const livro = (titulo: string) => ({ id: "R005", linha: 5, titulo, autor: null, editora: null, ano: null, exemplar: null, idioma: null, assuntos: [], cdd: null, cor: null, notacao: null, setor: null, emRevisao: false });
    expect(coversForBooks({ R005: capa }, [livro("A Cabana")])).toHaveProperty("R005");
    expect(coversForBooks({ R005: capa }, [livro("Outro Livro Qualquer")])).toEqual({});
  });
});

describe("fotos da equipe", () => {
  const base = { id: "R005", linha: 5, titulo: "A Cabana", autor: null, editora: null, ano: null, exemplar: null, idioma: null, assuntos: [], cdd: null, cor: null, notacao: null, setor: null, emRevisao: false };
  const foto = "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345&sz=w800";
  const online = { R005: { src: "covers/R005.webp", tipo: "edicao" as const, titulo: "A Cabana" } };

  it("a foto do exemplar da biblioteca tem prioridade sobre a capa encontrada na internet", () => {
    const c = coversForBooks(online, [{ ...base, capa: foto }]).R005;
    expect(c).toMatchObject({ src: foto, tipo: "foto", srcGrande: foto.replace("w800", "w1200") });
  });

  it("sem foto, continua a capa encontrada; endereço que não é do Drive é ignorado", () => {
    expect(coversForBooks(online, [base]).R005.src).toBe("covers/R005.webp");
    expect(coversForBooks(online, [{ ...base, capa: "https://exemplo.com/x.jpg" }]).R005.src).toBe("covers/R005.webp");
    expect(coversForBooks({}, [{ ...base, capa: "javascript:alert(1)" }]).R005).toBeUndefined();
  });
});

describe("livros vindos da planilha", () => {
  const ok = { id: "R005", titulo: "A Cabana", assuntos: [] };
  it("um livro sem título não derruba o catálogo inteiro: só ele fica de fora", async () => {
    const { validBooks } = await import("../src/lib/catalog");
    expect(validBooks([ok, { id: "R360", titulo: null, assuntos: [] }, { id: "R361", titulo: "  ", assuntos: [] }, ok, ok])).toHaveLength(3);
  });
  it("uma resposta que não é um catálogo continua recusada", async () => {
    const { validBooks } = await import("../src/lib/catalog");
    expect(validBooks([])).toEqual([]); // planilha nova, ainda sem livros: é uma resposta válida
    expect(validBooks("<html>")).toBeNull();
    expect(validBooks([ok, {}, {}, {}])).toBeNull();
  });
});
