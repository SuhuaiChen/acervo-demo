import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanIsbn, commonClasses, cutterFor, cutterTableLink, entryName, invertName, knownCutter, nextCopy, normalizeCdd, notationFrom, sameAuthor, sameTitle, subjectFor, titleLetter,
} from "../src/staff/cadastro";
import { FIELDS, type LoadedWorkbook, type StaffRecord, type Values } from "../src/staff/model";

const catalog = JSON.parse(readFileSync("public/data/catalog.json", "utf8")).livros as Record<string, string | null>[];
const empty = Object.fromEntries(FIELDS.map((f) => [f.key, null])) as Values;
const records: StaffRecord[] = catalog.map((b) => ({
  row: Number(b.linha),
  original: { ...empty, titulo: b.titulo, autor: b.autor, cdd: b.cdd, notacao: b.notacao, assunto: (b.assuntos as unknown as string[] | null)?.[0] ?? null, exemplar: b.exemplar },
  numericCells: [], formulaN: null, review: null, source: null, raw: null,
}));
const loaded = { records } as unknown as LoadedWorkbook;

describe("CDD copied from the ficha catalográfica", () => {
  it.each([
    ["869.3", "869.3"], ["B869.3", "869.3"], ["869,3", "869.3"], ["813.54", "813.54"], ["028.5", "028.5"],
    ["153.8523", "153.852"], ["1. Ficção brasileira 869.3", "869.3"], ["813.0", "813"], ["  741.5 ", "741.5"],
  ])("%s -> %s", (input, out) => expect(normalizeCdd(input)).toBe(out));
  it("no CDD in it", () => {
    expect(normalizeCdd("ficção")).toBeNull();
    expect(normalizeCdd("81")).toBeNull();
  });
});

describe("author notation", () => {
  it("title letter skips articles and spells numbers", () => {
    expect(titleLetter("A Cabana")).toBe("c");
    expect(titleLetter("O Pequeno Príncipe")).toBe("p");
    expect(titleLetter("The Great Fire of London")).toBe("g");
    expect(titleLetter("Érase una vez")).toBe("e");
    expect(titleLetter("21 Lições para o Século 21")).toBe("v");
    expect(titleLetter("A")).toBe("a");
    expect(titleLetter("1984")).toBe("m");
    expect(titleLetter("365 Histórias para Dormir")).toBe("t");
    expect(titleLetter("5 Segundos")).toBe("c");
    expect(titleLetter("13 Reasons Why")).toBe("t");
    expect(titleLetter("2001: uma odisseia")).toBe("d");
  });
  it("entry word and name order", () => {
    expect(entryName("Young, William P.")).toBe("Young");
    expect(entryName("Lins, Augusto e Bourroul, Marcela")).toBe("Lins");
    expect(entryName("Ziraldo")).toBe("Ziraldo");
    expect(invertName("George Orwell")).toBe("Orwell, George");
    expect(invertName("Orwell, George")).toBe("Orwell, George");
    expect(cutterTableLink("Young, William P.")).toBe("https://www.tabelacutter.com/tabela/y");
    expect(cutterTableLink("Érico Veríssimo")).toBe("https://www.tabelacutter.com/tabela/e");
  });
  it("reuses the author's number from the catalogue", () => {
    const k = knownCutter(records, "Young, William P.");
    expect(k?.prefixo).toBe("Y78");
    expect(notationFrom(k!.prefixo, "A Travessia")).toBe("Y78t");
    expect(knownCutter(records, "Autor Que Não Existe")).toBeNull();
  });
  it("rebuilds the catalogue's own notations for authors with more than one book", () => {
    let checked = 0;
    const wrong: string[] = [];
    for (const r of records) {
      const others = records.filter((o) => o !== r);
      const k = knownCutter(others, r.original.autor ?? "");
      const own = /^[A-Z]\d+/.exec(r.original.notacao ?? "")?.[0];
      if (!k || !own || k.prefixo !== own || !/^[A-Z]\d+[a-z]$/.test(r.original.notacao ?? "")) continue;
      checked++;
      const made = notationFrom(k.prefixo, r.original.titulo ?? "");
      if (made !== r.original.notacao) wrong.push(`${r.original.titulo}: ${made} vs ${r.original.notacao}`);
    }
    expect(checked).toBeGreaterThan(40);
    expect(wrong.length / checked).toBeLessThan(0.05);
  });
});

describe("suggestions from the catalogue", () => {
  it("common classes are named by their books' subjects", () => {
    const c = commonClasses(loaded);
    expect(c[0]).toEqual({ cdd: "813", assunto: "Ficção americana", livros: 84 });
    expect(c.find((x) => x.cdd === "869.3")?.assunto).toBe("Ficção brasileira");
    expect(c.length).toBeLessThanOrEqual(12);
  });
  it("subject suggested from books with the same class", () => {
    expect(subjectFor(loaded, "869.3")).toBe("Ficção brasileira");
    expect(subjectFor(loaded, "823.912")).toBe("Ficção inglesa");
    expect(subjectFor(loaded, "999")).toBe("");
  });
  it("same title ignores case, accents and punctuation; next copy number", () => {
    const t = sameTitle(records, "a cabana");
    expect(t.map((r) => r.original.titulo)).toEqual(["A Cabana"]);
    expect(nextCopy(t)).toBe("ex.2");
    expect(nextCopy([{ ...t[0], original: { ...t[0].original, exemplar: "ex.3" } }])).toBe("ex.4");
    expect(sameAuthor(records, "Green, John").length).toBeGreaterThan(0);
    expect(sameTitle(records, "ab")).toEqual([]);
  });
});

describe("ISBN", () => {
  it("accepts valid ISBN-13 and ISBN-10 only", () => {
    expect(cleanIsbn("978-85-359-1484-9")).toBe("9788535914849");
    expect(cleanIsbn("9788535914848")).toBeNull();
    expect(cleanIsbn("0-306-40615-2")).toBe("0306406152");
    expect(cleanIsbn("123")).toBeNull();
  });
});

describe("Cutter-Sanborn lookup (tabelacutter.com API)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
  it("sends author and title; the title alone when there is no author", async () => {
    const f = answer(200, { codigo: "Y78c", avisos: [] });
    vi.stubGlobal("fetch", f);
    expect(await cutterFor("Young, William P.", "A Cabana")).toEqual({ codigo: "Y78c", avisos: [] });
    const url = new URL(String((f.mock.calls[0] as unknown[])[0]));
    expect(url.origin + url.pathname).toBe("https://www.tabelacutter.com/api/v1/cutter");
    expect(url.searchParams.get("entrada")).toBe("Young, William P.");
    expect(url.searchParams.get("complemento")).toBe("A Cabana");
    await cutterFor("", "Minecraft: Guia de Construção");
    const url2 = new URL(String((f.mock.calls[1] as unknown[])[0]));
    expect(url2.searchParams.get("entrada")).toBe("Minecraft: Guia de Construção");
    expect(url2.searchParams.has("complemento")).toBe(false);
  });
  it("explains refusals and limits", async () => {
    vi.stubGlobal("fetch", answer(400, { erro: "entrada ausente" }));
    await expect(cutterFor("", "x")).rejects.toThrow("entrada ausente");
    vi.stubGlobal("fetch", answer(429, {}));
    await expect(cutterFor("A", "b")).rejects.toThrow("Espere um minuto");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await expect(cutterFor("A", "b")).rejects.toThrow("sem internet");
  });
});
