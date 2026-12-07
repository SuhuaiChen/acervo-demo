import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  addRecord, allRecords, buildExport, changeLogCsv, compare, currentValues, emptyState, isChecked, loadWorkbook, mergeProgress,
  parseProgress, progressFile, resolveConflict, setChecked, setField, validate,
} from "../src/staff/model";
import { extendRangesXml, openWorkbook, patchSheetXml, readSheet, rowStyles } from "../src/staff/xlsx";

const root = new URL("..", import.meta.url).pathname.replace(/%20/g, " ");
const ENRICHED = join(root, "Catalogo_livros.xlsx");
const RAW = join(root, "raw.xlsx");
const haveFiles = existsSync(ENRICHED) && existsSync(RAW); // workbooks are git-ignored
const read = (p: string) => new Uint8Array(readFileSync(p));

describe("patchSheetXml", () => {
  const xml = '<worksheet><sheetData><row r="1"><c r="A1" s="3" t="s"><v>0</v></c><c r="C1" s="4"/></row><row r="3"><c r="B3"><v>1</v></c></row></sheetData></worksheet>';
  it("replaces a cell keeping its style", () => {
    const out = patchSheetXml(xml, [{ ref: "A1", value: "Ação & <cia>" }]);
    expect(out).toContain('<c r="A1" s="3" t="inlineStr"><is><t>Ação &amp; &lt;cia&gt;</t></is></c>');
    expect(out).toContain('<c r="C1" s="4"/>');
  });
  it("inserts missing cells in column order and missing rows in row order", () => {
    const out = patchSheetXml(xml, [{ ref: "B1", value: 5 }, { ref: "A2", value: "x" }]);
    expect(out).toContain('<c r="A1" s="3" t="s"><v>0</v></c><c r="B1"><v>5</v></c><c r="C1" s="4"/>');
    expect(out).toContain('</row><row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c></row><row r="3">');
  });
  it("clears a value but keeps the styled cell", () => {
    expect(patchSheetXml(xml, [{ ref: "A1", value: null }])).toContain('<c r="A1" s="3"/>');
  });
  it("does not confuse A1 with AA1 or A10", () => {
    const x = '<sheetData><row r="1"><c r="AA1" s="1"><v>9</v></c></row><row r="10"><c r="A10" s="2"><v>8</v></c></row></sheetData>';
    const out = patchSheetXml(x, [{ ref: "A1", value: 1 }]);
    expect(out).toContain('<row r="1"><c r="A1"><v>1</v></c><c r="AA1" s="1"><v>9</v></c></row>');
    expect(out).toContain('<c r="A10" s="2"><v>8</v></c>');
  });
});

describe("extendRangesXml", () => {
  it("moves only range ends at the old last row", () => {
    const xml = '<autoFilter ref="B2:L351"><sortState ref="B2:L351"><sortCondition ref="C2:C351"/></sortState></autoFilter><dataValidation sqref="M3:M351 P3510"/><mergeCell ref="M1:N351"/>';
    const out = extendRangesXml(xml, 351, 353);
    expect(out).toContain('<autoFilter ref="B2:L353"><sortState ref="B2:L353"><sortCondition ref="C2:C353"/>');
    expect(out).toContain('sqref="M3:M353 P3510"');
    expect(out).toContain('<mergeCell ref="M1:N351"/>'); // not a table range
  });
});

describe.skipIf(!haveFiles)("staff model with the real workbooks", async () => {
  const loaded = await loadWorkbook(read(ENRICHED), "Catalogo_livros.xlsx", read(RAW), "raw.xlsx");
  const rec = (row: number) => loaded.records.find((r) => r.row === row)!;

  it("parses every record, review entry and source", () => {
    expect(loaded.records).toHaveLength(349);
    expect(loaded.records.filter((r) => r.review)).toHaveLength(49);
    expect(loaded.records.filter((r) => r.source)).toHaveLength(349);
    expect(loaded.records.every((r) => r.raw)).toBe(true);
    expect(loaded.problems).toEqual([]);
    expect(new Set(loaded.records.map((r) => r.original.recipiente)).size).toBe(10);
  });

  it("reads shared strings, numbers and tabs from the original workbook", () => {
    const r6 = rec(6).raw!;
    expect(r6.cdd).toBe("813"); // stored as 813.0
    expect(r6.cor).toBe("AM\t");
    expect(compare(r6.cor, rec(6).original.cor)).toBe("espacos");
    expect(compare(rec(3).raw!.cdd, rec(3).original.cdd)).toBe("preenchido");
    expect(compare(r6.notacao, rec(6).original.notacao)).toBe("alterado");
  });

  it("the file passes validation (no errors)", () => {
    const errors = loaded.records.flatMap((r) => validate(r, emptyState()).filter((i) => i.level === "erro"));
    expect(errors).toEqual([]);
  });

  it("derives the colour from an edited CDD and flags invalid ones", () => {
    let s = setField(emptyState(), rec(5), "cdd", "028.5");
    expect(currentValues(rec(5), s).cor).toBe("BR");
    s = setField(s, rec(5), "cdd", "81");
    expect(currentValues(rec(5), s).cor).toBeNull();
    expect(validate(rec(5), s).some((i) => i.level === "erro" && i.field === "cdd")).toBe(true);
    // typing the original value back removes the edit
    s = setField(s, rec(5), "cdd", rec(5).original.cdd!);
    expect(s.edits[5]).toBeUndefined();
  });

  it("keeps spaces typed while editing (a space between words must survive the keystroke)", () => {
    // typing "A Cabana 2" one key at a time
    let s = emptyState();
    for (const typed of ["A Cabana ", "A Cabana 2"]) s = setField(s, rec(5), "titulo", typed);
    expect(s.edits[5]).toEqual({ titulo: "A Cabana 2" });
    s = setField(s, rec(5), "titulo", "A Cabana 2 ");
    expect(currentValues(rec(5), s).titulo).toBe("A Cabana 2"); // used for export/send: trimmed
    s = setField(s, rec(5), "titulo", "A Cabana");
    expect(s.edits[5]).toBeUndefined();
    expect(s.base?.[5]).toBeUndefined();
  });

  it("exports only the edited cells and preserves everything else", () => {
    const reviewed = loaded.records.find((r) => r.review)!;
    let s = emptyState();
    s = setField(s, rec(5), "cdd", "028.5");
    s = setField(s, rec(5), "titulo", "A Cabana — edição revisada");
    s = setField(s, rec(7), "ano", "2010");
    s = setField(s, reviewed, "notacao", "K19x");
    s = setChecked(s, reviewed, true);
    expect(isChecked(reviewed, s)).toBe(true);

    const result = buildExport(loaded, s);
    expect(result.warnings).toEqual([]);

    // zip entries other than the two patched sheets are byte-identical
    const before = unzipSync(read(ENRICHED));
    const after = unzipSync(result.bytes);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    const patched = new Set([loaded.wb!.sheetPaths["Catálogo"], loaded.wb!.sheetPaths["Revisão humana"]]);
    for (const path of Object.keys(before)) if (!patched.has(path)) expect(Buffer.compare(Buffer.from(before[path]), Buffer.from(after[path]))).toBe(0);

    // values re-read with our reader
    const wb2 = openWorkbook(result.bytes);
    const cat = readSheet(wb2, "Catálogo")!;
    expect(cat.cells.get("F5")!.value).toBe("028.5");
    expect(cat.cells.get("E5")!.value).toBe("BR");
    expect(cat.cells.get("H7")!.value).toBe(2010);
    expect(cat.cells.get("N5")!.formula).toBe('TRIM(M5&" "&F5&" "&G5)');

    // independent check with openpyxl: exact set of changed cells, styles/comments/validation intact
    // SONHE_EXPORT_SAMPLE=/path/file.xlsx keeps a copy for manual checks (e.g. opening in Excel)
    const out = process.env.SONHE_EXPORT_SAMPLE ?? join(mkdtempSync(join(tmpdir(), "sonhe-")), "export.xlsx");
    writeFileSync(out, result.bytes);
    const report = JSON.parse(execFileSync("python3", [join(root, "scripts/verify_export.py"), ENRICHED, out, "--json"]).toString());
    expect(report.structural).toEqual([]);
    const changed = (sheet: string) => report.value_changes[sheet].map((c: { ref: string }) => c.ref).sort();
    expect(changed("Catálogo")).toEqual(["C5", "E5", "F5", "G" + reviewed.row, "H7"].sort());
    const rr = reviewed.review!.sheetRow;
    expect(changed("Revisão humana")).toEqual([`H${rr}`, `L${rr}`].sort());
    expect(report.value_changes["Fontes e critérios"]).toBeUndefined();

    const csv = changeLogCsv(loaded, s);
    expect(csv).toContain('"Cor (derivada da CDD)"');
    expect(csv).toContain('"Conferido?"');
  });

  it("adds new books with the sheet's formatting, label formula and extended filter/validation", () => {
    let { state: s, row } = addRecord(loaded, emptyState(), "Recipiente de teste");
    expect(row).toBe(352);
    const recNew = () => allRecords(loaded, s).find((r) => r.row === row)!;
    s = setField(s, recNew(), "titulo", "Livro Novo de Teste");
    s = setField(s, recNew(), "cdd", "869.3");
    s = setField(s, recNew(), "ano", "2021");
    const second = addRecord(loaded, s, "");
    s = second.state;
    s = setField(s, allRecords(loaded, s).find((r) => r.row === 353)!, "titulo", "Outro livro");
    s = setField(s, allRecords(loaded, s).find((r) => r.row === 353)!, "cdd", "741.5");

    const result = buildExport(loaded, s);
    expect(result.warnings).toEqual([]);
    if (process.env.SONHE_EXPORT_SAMPLE_ADDED) writeFileSync(process.env.SONHE_EXPORT_SAMPLE_ADDED, result.bytes);
    const wb2 = openWorkbook(result.bytes);
    const cat = readSheet(wb2, "Catálogo")!;
    expect(cat.cells.get("B352")!.value).toBe("Recipiente de teste");
    expect(cat.cells.get("C352")!.value).toBe("Livro Novo de Teste");
    expect(cat.cells.get("E352")!.value).toBe("AM");
    expect(cat.cells.get("H352")!.value).toBe(2021);
    expect(cat.cells.get("E353")!.value).toBe("RX");
    expect(cat.cells.get("N352")!.formula).toBe('TRIM(M352&" "&F352&" "&G352)');
    expect(rowStyles(wb2, "Catálogo", 352)).toMatchObject(
      Object.fromEntries(Object.entries(rowStyles(loaded.wb!, "Catálogo", loaded.templateRow!)).filter(([c]) => c >= "B" && c <= "N" && c.length === 1)),
    );
    const xml = new TextDecoder().decode(wb2.files[wb2.sheetPaths["Catálogo"]]);
    expect(xml).toContain('<autoFilter ref="B2:L353">');
    expect(xml).toContain('sqref="M3:M353"');
    expect(new TextDecoder().decode(wb2.files["xl/workbook.xml"])).toContain("'Catálogo'!$B$2:$L$353");

    // the re-opened export sees the new books as ordinary records
    return loadWorkbook(result.bytes, "x.xlsx").then((again) => {
      expect(again.records).toHaveLength(351);
      expect(again.records.at(-1)!.original.titulo).toBe("Outro livro");
    });
  });

  it("saves and merges progress from two people, reporting conflicts", () => {
    let a = setField(emptyState(), rec(5), "autor", "Young, William Paul");
    a = setField(a, rec(6), "cdd", "823");
    a = addRecord(loaded, a, "Recipiente A").state; // row 352 for person A
    let b = setField(emptyState(), rec(6), "cdd", "813.6"); // conflict with A
    b = setField(b, rec(7), "editora", "Intrínseca Ltda"); // only B
    b = setChecked(b, loaded.records.find((r) => r.review)!, true);
    b = addRecord(loaded, b, "Recipiente B").state; // also row 352, different book

    const file = parseProgress(progressFile(loaded, b, "Voluntária B"), loaded);
    expect(file.pessoa).toBe("Voluntária B");
    const { state, conflicts, renumbered } = mergeProgress(loaded, a, file.estado);
    expect(renumbered).toBe(1);
    expect(state.added.sort()).toEqual([352, 353]);
    expect(state.edits[353].recipiente).toBe("Recipiente B");
    expect(state.edits[5].autor).toBe("Young, William Paul");
    expect(state.edits[7].editora).toBe("Intrínseca Ltda");
    expect(conflicts).toEqual([{ row: 6, field: "cdd", mine: "823", theirs: "813.6" }]);
    expect(resolveConflict(state, conflicts[0], true).edits[6].cdd).toBe("813.6");

    expect(() => parseProgress(progressFile({ ...loaded, fingerprint: "outro" }, b), loaded)).toThrow(/outra versão/);
  });
});

describe("arquivo .csv das alterações", () => {
  it("um valor que parece fórmula fica como texto ao abrir no Excel", () => {
    const loaded = { records: [], lastRow: 2 } as unknown as Parameters<typeof changeLogCsv>[0];
    const { state, row } = addRecord(loaded, emptyState(), "");
    const csv = changeLogCsv(loaded, setField(state, { row, isNew: true, original: {} } as never, "titulo", '=HYPERLINK("http://x";"clique")'));
    expect(csv).toContain(`"'=HYPERLINK(""http://x"";""clique"")"`);
    expect(csv).not.toMatch(/;"=HYPERLINK/);
  });
});

describe.runIf(haveFiles)("planilha sem a coluna Setor (a nota da planilha permite apagar M e N)", () => {
  it("a ferramenta não mostra Setor e não escreve na coluna M, que agora é outra", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sem-setor-"));
    const copia = join(dir, "sem_m.xlsx");
    execFileSync("python3", ["-c", `import openpyxl,sys; wb=openpyxl.load_workbook(sys.argv[1]); wb["Catálogo"].delete_cols(13); wb.save(sys.argv[2])`, ENRICHED, copia]);
    const loaded = await loadWorkbook(read(copia), "sem_m.xlsx");
    expect(loaded.setorOk).toBe(false);
    expect(loaded.problems.join(" ")).toMatch(/O campo Setor fica vazio/);
    const r5 = loaded.records.find((r) => r.row === 5)!;
    expect(r5.original.setor).toBeNull();
    const before = readSheet(openWorkbook(read(copia)), "Catálogo")!.cells.get("M5");
    const s = setField(setField(emptyState(), r5, "setor", "I"), r5, "ano", "2008");
    const out = readSheet(openWorkbook(buildExport(loaded, s).bytes), "Catálogo")!;
    expect(out.cells.get("M5")).toEqual(before); // a fórmula da etiqueta continua lá
    expect(out.cells.get("H5")?.value).toBe(2008);
  });
});
