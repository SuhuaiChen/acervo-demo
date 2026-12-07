// End-to-end tests of apps-script/Codigo.gs (the Google Sheet link), run in the local
// Google Sheets stand-in with the real workbook's contents. Nothing here touches the internet
// or the source workbooks (they are only read, through scripts/dump_planilha.py).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addRecord, allRecords, currentValues, emptyState, loadWorkbook, setChecked, setField } from "../src/staff/model";
import { buildSaveRequest, keepMyValue, keepSheetValue, loadedFromSheet, rebaseAdded, stateAfterSave } from "../src/staff/planilha";
// @ts-expect-error plain JS helper without type declarations
import { criarAmbiente } from "../scripts/gas_emulador.mjs";

const CHAVE = "chave-de-teste-123";
let dados: unknown;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let env: any;

beforeAll(() => {
  const json = execFileSync("python3", ["scripts/dump_planilha.py", "Catalogo_livros.xlsx"], { maxBuffer: 64 * 1024 * 1024 }).toString();
  dados = JSON.parse(json);
});
beforeEach(() => {
  env = criarAmbiente(structuredClone(dados), { chave: CHAVE });
});

const catalogo = () => env.get({ acao: "catalogo" });
const livro = (id: string) => catalogo().livros.find((b: { id: string }) => b.id === id);
const celula = (aba: string, ref: string) => {
  const sh = env.ss.getSheetByName(aba);
  return { valor: sh.getRange(ref).getValue(), formato: sh.getRange(ref).getNumberFormat() };
};

describe("catálogo público lido da planilha", () => {
  it("é idêntico ao catalog.json gerado pelo importador a partir do mesmo arquivo", () => {
    const esperado = JSON.parse(readFileSync("public/data/catalog.json", "utf8"));
    const lido = catalogo();
    expect(lido.total).toBe(esperado.total);
    expect(lido.livros).toEqual(esperado.livros);
  });

  it("não expõe recipiente, notas de revisão nem fontes", () => {
    const texto = JSON.stringify(catalogo());
    expect(texto).not.toMatch(/Caixa \d|recipiente|O que conferir|Cutter/i);
  });

  it("guarda o catálogo no cache em pedaços menores que 100 KB e serve dali", () => {
    const primeiro = catalogo();
    expect(JSON.stringify(primeiro).length).toBeGreaterThan(90000); // precisa mesmo de mais de um pedaço
    expect(Number(env.cache.get("catalogo:n"))).toBeGreaterThan(1);
    // mudança feita direto na planilha: o cache continua servindo a versão anterior…
    env.ss.getSheetByName("Catálogo").getRange("C5").setValue("Título mudado à mão");
    expect(livro("R005").titulo).toBe("A Cabana");
    // …até uma gravação pela ferramenta limpar o cache
    env.post({ chave: CHAVE, acao: "salvar", linhas: [] });
    expect(livro("R005").titulo).toBe("Título mudado à mão");
  });
});

describe("acesso da equipe", () => {
  it("recusa ler as abas completas sem a chave certa", () => {
    expect(env.post({ acao: "planilha" }).erro).toMatch(/Chave da equipe incorreta/);
    expect(env.post({ acao: "planilha", chave: "errada" }).erro).toMatch(/incorreta/);
    expect(env.get({ acao: "planilha", chave: CHAVE }).erro).toMatch(/Ação desconhecida/); // a chave nunca vai no endereço
  });

  it("recusa tudo enquanto a chave não estiver configurada", () => {
    const semChave = criarAmbiente(structuredClone(dados), { chave: null });
    expect(semChave.post({ acao: "planilha", chave: "" }).erro).toMatch(/ainda não foi criada.*Criar chave nova/);
    expect(semChave.get({ acao: "catalogo" }).total).toBe(349); // o catálogo público continua aberto
  });

  it("entrega as três abas com valores e fórmulas", () => {
    const r = env.post({ acao: "planilha", chave: CHAVE });
    expect(r.ok).toBe(true);
    expect(Object.keys(r.abas)).toEqual(["Catálogo", "Revisão humana", "Fontes e critérios"]);
    expect(r.abas["Catálogo"].valores[4][2]).toBe("A Cabana");
    expect(r.abas["Catálogo"].formulas[4][13]).toBe('=TRIM(M5&" "&F5&" "&G5)');
  });
});

describe("gravação", () => {
  it("grava a CDD como texto (028.5 não vira 28,5), atualiza a COR, a etiqueta e a aba Revisão humana", () => {
    // linha 11 está na Revisão humana (linha 5 daquela aba)
    const antes = livro("R011");
    const r = env.post({
      chave: CHAVE, acao: "salvar",
      linhas: [{ linha: 11, tituloAntes: antes.titulo, campos: { cdd: { antes: "869.1", depois: "028.50" } }, conferido: { antes: "", depois: "Sim" } }],
    });
    expect(r).toMatchObject({ ok: true, gravados: 2, conflitos: [] });
    expect(celula("Catálogo", "F11")).toEqual({ valor: "028.50", formato: "@" });
    expect(celula("Catálogo", "E11").valor).toBe("BR");
    expect(celula("Catálogo", "N11").valor).toBe("028.50 K19c");
    expect(celula("Revisão humana", "G5").valor).toBe("028.50");
    expect(celula("Revisão humana", "F5").valor).toBe("BR");
    expect(celula("Revisão humana", "L5").valor).toBe("Sim");
    expect(livro("R011")).toMatchObject({ cdd: "028.50", cor: "BR" });
  });

  it("grava o ano como número e apaga um campo esvaziado", () => {
    const b = livro("R005");
    env.post({ chave: CHAVE, acao: "salvar", linhas: [{ linha: 5, tituloAntes: b.titulo, campos: { ano: { antes: "", depois: "2008" }, editora: { antes: "Sextante", depois: "" } } }] });
    expect(celula("Catálogo", "H5").valor).toBe(2008);
    expect(livro("R005")).toMatchObject({ ano: 2008, editora: null });
  });

  it("não sobrescreve um campo que outra pessoa mudou depois de você abrir: devolve como conflito", () => {
    const b = livro("R005");
    env.ss.getSheetByName("Catálogo").getRange("L5").setValue("Editora Sextante"); // outra pessoa, direto na planilha
    const r = env.post({ chave: CHAVE, acao: "salvar", linhas: [{ linha: 5, tituloAntes: b.titulo, campos: { editora: { antes: "Sextante", depois: "Arqueiro" }, ano: { antes: "", depois: "2008" } } }] });
    expect(r.gravados).toBe(1);
    expect(r.conflitos).toEqual([{ linha: 5, campo: "editora", seu: "Arqueiro", planilha: "Editora Sextante" }]);
    expect(celula("Catálogo", "L5").valor).toBe("Editora Sextante");
  });

  it("não grava nada numa linha que agora é outro livro", () => {
    const r = env.post({ chave: CHAVE, acao: "salvar", linhas: [{ linha: 5, tituloAntes: "Outro livro", campos: { autor: { antes: "Young, William P.", depois: "X" } } }] });
    expect(r.gravados).toBe(0);
    expect(r.conflitos[0]).toMatchObject({ linha: 5, campo: "linha", planilha: "A Cabana" });
    expect(celula("Catálogo", "D5").valor).toBe("Young, William P.");
  });

  it("aceita a CDD numérica vista como 028.5 ou como 28.5", () => {
    const sh = env.ss.getSheetByName("Catálogo");
    sh.getRange("F5").setValue(28.5); // número, como algumas células do arquivo original
    for (const visto of ["028.5", "28.5"]) {
      sh.getRange("F5").setNumberFormat("").setValue(28.5);
      const r = env.post({ chave: CHAVE, acao: "salvar", linhas: [{ linha: 5, tituloAntes: "A Cabana", campos: { cdd: { antes: visto, depois: "028.5" } } }] });
      expect(r.conflitos).toEqual([]);
      expect(celula("Catálogo", "F5").valor).toBe("028.5");
    }
  });

  it("acrescenta livros novos depois do último, com formatação, validação, fórmula da etiqueta e filtro", () => {
    const r = env.post({
      chave: CHAVE, acao: "salvar",
      novos: [
        { valores: { recipiente: "Recipiente de teste", titulo: "Livro Novo de Teste", autor: "Silva, Ana", cdd: "869.3", notacao: "S586l", ano: "2021", setor: "IJ" } },
        { valores: { titulo: "" } }, // sem título: ignorado
        { valores: { titulo: "Segundo Novo", cdd: "500" } },
      ],
    });
    expect(r.novos).toEqual([
      { linha: 352, id: "R352", titulo: "Livro Novo de Teste" },
      { linha: 353, id: "R353", titulo: "Segundo Novo" },
    ]);
    const sh = env.ss.getSheetByName("Catálogo");
    expect(sh.getRange("E352").getValue()).toBe("AM");
    expect(sh.getRange("H352").getValue()).toBe(2021);
    expect(sh.getRange("N352").getFormula()).toBe('=TRIM(M352&" "&F352&" "&G352)');
    expect(sh.getRange("N352").getValue()).toBe("IJ 869.3 S586l");
    expect(sh.cell(352, 13).dv).toBe('list:"I,IJ,HQ,DID"'); // lista de setores
    expect(sh.cell(352, 3).fmt).toBe(sh.cell(351, 3).fmt); // mesma formatação da linha anterior
    expect(sh.getFilter().getRange().getA1Notation()).toBe("B2:L353");
    const novo = livro("R352");
    expect(novo).toMatchObject({ titulo: "Livro Novo de Teste", cor: "AM", setor: "IJ", ano: 2021, emRevisao: false });
    expect(JSON.stringify(novo)).not.toContain("Recipiente de teste");
    expect(catalogo().total).toBe(351);
  });

  it("mantém o filtro com os critérios que já tinha", () => {
    const filtro = env.ss.getSheetByName("Catálogo").getFilter();
    filtro.setColumnFilterCriteria(5, { oculta: ["VM"] });
    env.post({ chave: CHAVE, acao: "salvar", novos: [{ valores: { titulo: "X" } }] });
    const novo = env.ss.getSheetByName("Catálogo").getFilter();
    expect(novo.getRange().getA1Notation()).toBe("B2:L352");
    expect(novo.getColumnFilterCriteria(5)).toEqual({ oculta: ["VM"] });
  });

  it("ignora campos que não podem ser editados (COR, etiqueta) e libera a trava mesmo com erro", () => {
    const r = env.post({ chave: CHAVE, acao: "salvar", linhas: [{ linha: 5, tituloAntes: "A Cabana", campos: { cor: { antes: "AM", depois: "VM" }, etiqueta: { antes: "", depois: "x" } } }] });
    expect(r.gravados).toBe(0);
    expect(celula("Catálogo", "E5").valor).toBe("AM");
    env.ss.getSheetByName = () => null; // planilha sem a aba: erro dentro da trava
    expect(env.post({ chave: CHAVE, acao: "salvar", linhas: [] }).erro).toMatch(/não encontrada/);
    expect(env.isLocked()).toBe(false);
  });

  it("conta a versão a cada gravação", () => {
    expect(env.post({ chave: CHAVE, acao: "salvar" }).versao).toBe(1);
    expect(env.post({ chave: CHAVE, acao: "salvar" }).versao).toBe(2);
    expect(env.post({ chave: CHAVE, acao: "planilha" }).versao).toBe(2);
  });
});

// ------------------------------------------------------------------ review tool <-> sheet

describe("ferramenta de revisão conectada à planilha", () => {
  const abrir = () => loadedFromSheet("http://127.0.0.1:8787/exec", env.post({ acao: "planilha", chave: CHAVE }));

  it("lê da planilha exatamente os mesmos registros que lê do arquivo .xlsx", async () => {
    const doArquivo = await loadWorkbook(new Uint8Array(readFileSync("Catalogo_livros.xlsx")), "Catalogo_livros.xlsx");
    const daPlanilha = abrir();
    const resumo = (l: typeof daPlanilha) => l.records.map((r) => ({ row: r.row, original: r.original, review: r.review && { instructions: r.review.instructions, conferido: r.review.conferido, sheetRow: r.review.sheetRow }, source: r.source }));
    expect(resumo(daPlanilha)).toEqual(resumo(doArquivo));
    expect(daPlanilha.reviewColumns).toEqual(doArquivo.reviewColumns);
    expect(daPlanilha.lastRow).toBe(351);
    expect(daPlanilha.problems).toEqual(doArquivo.problems);
    expect(daPlanilha.wb).toBeNull();
    expect(daPlanilha.planilha).toMatchObject({ id: "planilha-local", versao: 0 });
  });

  it("envia correções, conferência e livro novo; o site passa a mostrar tudo", () => {
    let loaded = abrir();
    let state = emptyState();
    const r11 = loaded.records.find((r) => r.row === 11)!;
    const r5 = loaded.records.find((r) => r.row === 5)!;
    state = setField(state, r11, "titulo", "Instapoetas: Versos de Bolso");
    state = setChecked(state, r11, true);
    state = setField(state, r5, "ano", "2008");
    const add = addRecord(loaded, state, "Recipiente de teste");
    state = add.state;
    const novo = allRecords(loaded, state).find((r) => r.row === add.row)!;
    state = setField(state, novo, "titulo", "Livro Cadastrado na Ferramenta");
    state = setField(state, novo, "cdd", "741.5");
    state = setField(state, novo, "autor", "Souza, Maria");

    const req = buildSaveRequest(loaded, state);
    expect(req.linhas).toEqual([
      { linha: 5, tituloAntes: "A Cabana", campos: { ano: { antes: "", depois: "2008" } } },
      { linha: 11, tituloAntes: "Coleção Instapoetas", campos: { titulo: { antes: "Coleção Instapoetas", depois: "Instapoetas: Versos de Bolso" } }, conferido: { antes: "", depois: "Sim" } },
    ]);
    const res = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(res).toMatchObject({ gravados: 4, conflitos: [], novos: [{ linha: 352, id: "R352" }] });
    state = stateAfterSave(state, req, res);
    expect(state.edits).toEqual({});
    expect(state.checked).toEqual({});
    expect(state.added).toEqual([]);

    loaded = abrir();
    const r11b = loaded.records.find((r) => r.row === 11)!;
    expect(r11b.original.titulo).toBe("Instapoetas: Versos de Bolso");
    expect(r11b.review?.conferido).toBe("Sim");
    expect(loaded.records.find((r) => r.row === 352)?.original).toMatchObject({ recipiente: "Recipiente de teste", cor: "RX", cdd: "741.5" });
    // the public site reads the same sheet
    expect(livro("R011").titulo).toBe("Instapoetas: Versos de Bolso");
    expect(livro("R352")).toMatchObject({ titulo: "Livro Cadastrado na Ferramenta", autor: "Souza, Maria", cor: "RX" });
  });

  it("conflito: a outra pessoa mudou o mesmo campo; dá para manter o seu ou o da planilha", () => {
    let loaded = abrir();
    const r5 = loaded.records.find((r) => r.row === 5)!;
    let state = setField(emptyState(), r5, "editora", "Arqueiro");
    env.ss.getSheetByName("Catálogo").getRange("L5").setValue("Editora Sextante"); // outra pessoa
    // recarregar a planilha não esconde o conflito: o "antes" é o valor de quando você editou
    loaded = abrir();
    let req = buildSaveRequest(loaded, state);
    expect(req.linhas[0].campos.editora).toEqual({ antes: "Sextante", depois: "Arqueiro" });
    let res = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(res.conflitos).toEqual([{ linha: 5, campo: "editora", seu: "Arqueiro", planilha: "Editora Sextante" }]);
    state = stateAfterSave(state, req, res);
    expect(state.edits[5]).toEqual({ editora: "Arqueiro" }); // continua pendente

    // manter o da planilha
    expect(keepSheetValue(state, res.conflitos[0]).edits[5]).toBeUndefined();
    // manter o seu: o próximo envio grava
    state = keepMyValue(state, res.conflitos[0]);
    req = buildSaveRequest(loaded, state);
    res = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(res.conflitos).toEqual([]);
    expect(livro("R005").editora).toBe("Arqueiro");
  });

  it("livros adicionados aqui mudam de número se outra pessoa acrescentou livros antes", () => {
    let loaded = abrir();
    const add = addRecord(loaded, emptyState(), "");
    let state = setField(add.state, allRecords(loaded, add.state).find((r) => r.row === 352)!, "titulo", "Meu Novo");
    env.post({ chave: CHAVE, acao: "salvar", novos: [{ valores: { titulo: "Novo de Outra Pessoa" } }] }); // ocupa a 352
    loaded = abrir();
    state = rebaseAdded(loaded, state);
    expect(state.added).toEqual([353]);
    expect(currentValues(allRecords(loaded, state).find((r) => r.row === 353)!, state).titulo).toBe("Meu Novo");
    expect(loaded.records.find((r) => r.row === 352)?.original.titulo).toBe("Novo de Outra Pessoa");
    expect(state.edits[352]).toBeUndefined();
  });
});

describe("quem edita direto na planilha", () => {
  const editar = (ref: string, valor: unknown) => {
    const sh = env.ss.getSheetByName("Catálogo");
    const r = sh.getRange(ref);
    r.setValue(valor);
    env.run("onEdit", { range: r });
  };

  it("o site vê a mudança na hora (o cache é limpo a cada edição)", () => {
    expect(livro("R005").titulo).toBe("A Cabana");
    editar("C5", "A Cabana (edição de bolso)");
    expect(livro("R005").titulo).toBe("A Cabana (edição de bolso)");
  });

  it("digitar a CDD preenche a COR e mantém o zero do começo", () => {
    editar("F5", "028.5"); // o Google transforma em número 28.5
    const sh = env.ss.getSheetByName("Catálogo");
    expect(sh.getRange("F5").getValue()).toBe("028.5");
    expect(sh.getRange("F5").getNumberFormat()).toBe("@");
    expect(sh.getRange("E5").getValue()).toBe("BR");
    editar("F5", "869.3");
    expect(sh.getRange("E5").getValue()).toBe("AM");
    expect(livro("R005")).toMatchObject({ cdd: "869.3", cor: "AM" });
  });

  it("editar outras colunas não mexe na COR", () => {
    const sh = env.ss.getSheetByName("Catálogo");
    sh.getRange("E5").setValue("XX");
    editar("D5", "Young, William Paul");
    expect(sh.getRange("E5").getValue()).toBe("XX");
  });

  it("o menu Biblioteca aparece ao abrir a planilha", () => {
    env.run("onOpen");
    expect(env.ui.menu.items.map((i: { label: string }) => i.label)).toEqual(["Atualizar o site agora", "Conferir a planilha", "Link de acesso para a equipe", "Criar chave nova (tira o acesso de todos)"]);
  });

  it("Conferir a planilha aponta os problemas pela linha, em português", () => {
    env.run("conferirPlanilha");
    expect(env.ui.shown.at(-1)).toMatchObject({ tipo: "alerta", title: "Tudo certo" });
    const sh = env.ss.getSheetByName("Catálogo");
    sh.getRange("F6").setNumberFormat("@").setValue("81");
    sh.getRange("C7").setValue("");
    sh.getRange("F8").setNumberFormat("").setValue(28.5);
    sh.getRange("E9").setValue("VM");
    const problemas = env.run("problemasDaPlanilha_");
    expect([...new Set(problemas.map((p: { linha: number }) => p.linha))]).toEqual([6, 7, 8, 9]);
    const de = (l: number) => problemas.filter((p: { linha: number }) => p.linha === l).map((p: { problema: string }) => p.problema).join(" | ");
    expect(de(6)).toMatch(/CDD "81" fora do padrão/);
    expect(de(7)).toMatch(/sem título/);
    expect(de(8)).toMatch(/perdeu o zero/); // e, por isso, a COR também não bate
    expect(de(9)).toMatch(/A COR está VM, mas pela CDD deveria ser/);
    env.run("conferirPlanilha");
    expect(env.ui.shown.at(-1).html).toContain("<b>Linha 6:</b>");
  });

  it("Atualizar o site agora avisa quantos livros foram publicados", () => {
    env.run("atualizarSite");
    expect(env.ss.toasts.at(-1)).toMatchObject({ title: "Site atualizado" });
    expect(env.ss.toasts.at(-1).msg).toMatch(/^349 livros publicados/);
  });

  it("o link de acesso da equipe leva a chave e o endereço do site", () => {
    env.run("linkDaEquipe");
    expect(env.ui.shown.at(-1).title).toBe("Ainda não dá para gerar o link");
    env.props.set("ENDERECO_SITE", "https://exemplo.github.io/acervo");
    expect(env.run("linkDeAcesso_")).toBe(`https://exemplo.github.io/acervo/equipe/#acesso=${CHAVE}`);
    env.run("linkDaEquipe");
    expect(env.ui.shown.at(-1).html).toContain(`equipe/#acesso=${CHAVE}`);
  });
});

describe("retirar um livro do acervo", () => {
  it("apaga os dados da linha, mantém a linha e a fórmula da etiqueta, e o site deixa de mostrar o livro", () => {
    const sh = env.ss.getSheetByName("Catálogo");
    const formula = sh.getRange("N5").getFormula();
    expect(livro("R005")).toBeTruthy();
    const total = catalogo().total;
    const r = env.post({ chave: CHAVE, acao: "retirar", linha: 5, tituloAntes: "A Cabana" });
    expect(r).toMatchObject({ ok: true, retirado: { linha: 5, id: "R005", titulo: "A Cabana" } });
    expect(livro("R005")).toBeUndefined();
    expect(catalogo().total).toBe(total - 1);
    expect(sh.getRange("C5").getValue()).toBe("");
    expect(sh.getRange("N5").getFormula()).toBe(formula);
    // os livros de baixo continuam com o mesmo código
    expect(livro("R006").titulo).toBe(celula("Catálogo", "C6").valor);
    expect(env.isLocked()).toBe(false);
  });

  it("não retira se a linha mudou de livro, nem uma linha já vazia, e exige a chave", () => {
    expect(env.post({ chave: CHAVE, acao: "retirar", linha: 5, tituloAntes: "Outro livro" })).toMatchObject({ ok: false, erro: expect.stringMatching(/agora tem "A Cabana"/) });
    expect(livro("R005")).toBeTruthy();
    expect(env.post({ chave: "errada", acao: "retirar", linha: 5, tituloAntes: "A Cabana" })).toMatchObject({ ok: false });
    env.post({ chave: CHAVE, acao: "retirar", linha: 5, tituloAntes: "A Cabana" });
    expect(env.post({ chave: CHAVE, acao: "retirar", linha: 5, tituloAntes: "A Cabana" })).toMatchObject({ ok: false, erro: expect.stringMatching(/já foi retirado/) });
    expect(env.post({ chave: CHAVE, acao: "retirar", linha: 2, tituloAntes: "Título" })).toMatchObject({ ok: false });
    expect(env.isLocked()).toBe(false);
  });

  it("um livro marcado para conferir sai também da aba Revisão humana, sem deixar aviso na ferramenta", () => {
    const titulo = celula("Catálogo", "C11").valor;
    let loaded = loadedFromSheet("http://local/exec", env.post({ chave: CHAVE, acao: "planilha" }));
    expect(loaded.records.find((r) => r.row === 11)?.review).toBeTruthy();
    expect(env.post({ chave: CHAVE, acao: "retirar", linha: 11, tituloAntes: titulo }).ok).toBe(true);
    loaded = loadedFromSheet("http://local/exec", env.post({ chave: CHAVE, acao: "planilha" }));
    expect(loaded.problems).toEqual([]);
    expect(loaded.records.filter((r) => r.review).length).toBe(48);
  });

  it("a ferramenta deixa de listar o livro retirado e o novo livro entra no fim, não na linha vazia", () => {
    env.post({ chave: CHAVE, acao: "retirar", linha: 5, tituloAntes: "A Cabana" });
    const loaded = loadedFromSheet("http://local/exec", env.post({ chave: CHAVE, acao: "planilha" }));
    expect(loaded.records.find((r) => r.row === 5)).toBeUndefined();
    const { state, row } = addRecord(loaded, emptyState(), "");
    const novo = setField(state, allRecords(loaded, state).find((r) => r.row === row)!, "titulo", "Livro novo");
    const res = env.post({ chave: CHAVE, acao: "salvar", ...buildSaveRequest(loaded, novo) });
    expect(res.novos[0].linha).toBeGreaterThan(351);
  });
});

describe("fotos de capa", () => {
  // o começo de um JPEG de verdade (FF D8 FF), seguido de qualquer coisa
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("foto de teste")]);
  const foto = JPEG.toString("base64");
  const enviar = (extra: Record<string, unknown> = {}) =>
    env.post({ chave: CHAVE, acao: "capa", linha: 5, tituloAntes: "A Cabana", tipo: "image/jpeg", imagem: foto, ...extra });

  it("guarda a foto numa pasta do Drive, visível por link, e o site mostra a miniatura", () => {
    const r = enviar();
    expect(r).toMatchObject({ ok: true, linha: 5, capa: expect.stringMatching(/^https:\/\/drive\.google\.com\/thumbnail\?id=[-\w]{25,}&sz=w800$/) });
    const [arquivo] = [...env.drive.files.values()];
    expect(arquivo).toMatchObject({ name: "R005 A Cabana.jpg", tipo: "image/jpeg", sharing: "ANYONE_WITH_LINK:VIEW", trashed: false });
    expect(Buffer.from(arquivo.bytes).equals(JPEG)).toBe(true);
    expect(env.drive.folders.get(env.props.get("PASTA_CAPAS_ID")).name).toBe("Capas do acervo");
    // a coluna nova, com o link do arquivo
    expect(celula("Catálogo", "O2").valor).toBe("Capa (foto)");
    expect(celula("Catálogo", "O5").valor).toBe(`https://drive.google.com/file/d/${arquivo.id}/view`);
    expect(livro("R005").capa).toBe(r.capa);
    expect(livro("R006").capa).toBeUndefined();
    // a ferramenta da equipe recebe as fotos
    expect(env.post({ chave: CHAVE, acao: "planilha" }).capas).toEqual({ 5: r.capa });
  });

  it("trocar a foto manda a antiga para a lixeira; tirar a foto limpa a célula", () => {
    enviar();
    enviar();
    const files = [...env.drive.files.values()];
    expect(files.map((f) => f.trashed)).toEqual([true, false]);
    expect(env.drive.folders.size).toBe(1);
    expect(env.post({ chave: CHAVE, acao: "tirarCapa", linha: 5, tituloAntes: "A Cabana" })).toMatchObject({ ok: true });
    expect(files[1].trashed).toBe(true);
    expect(celula("Catálogo", "O5").valor).toBe("");
    expect(livro("R005").capa).toBeUndefined();
  });

  it("retirar o livro também manda a foto para a lixeira", () => {
    enviar();
    env.post({ chave: CHAVE, acao: "retirar", linha: 5, tituloAntes: "A Cabana" });
    expect([...env.drive.files.values()][0].trashed).toBe(true);
    expect(celula("Catálogo", "O5").valor).toBe("");
  });

  it("recusa outro tipo de arquivo, foto vazia ou grande demais, linha que mudou de livro e chave errada", () => {
    expect(enviar({ tipo: "text/html" })).toMatchObject({ ok: false, erro: expect.stringMatching(/JPEG/) });
    expect(enviar({ imagem: "" })).toMatchObject({ ok: false, erro: expect.stringMatching(/vazia/) });
    expect(enviar({ imagem: "%%%" })).toMatchObject({ ok: false, erro: expect.stringMatching(/incompleta/) });
    expect(enviar({ imagem: Buffer.alloc(600 * 1024 + 1).toString("base64") })).toMatchObject({ ok: false, erro: expect.stringMatching(/grande demais/) });
    // uma página da web com o tipo "image/jpeg" não passa: o começo do arquivo é que vale
    expect(enviar({ imagem: Buffer.from("<html><script>alert(1)</script>").toString("base64") })).toMatchObject({ ok: false, erro: expect.stringMatching(/não é uma foto/) });
    expect(enviar({ tipo: "image/png" })).toMatchObject({ ok: false, erro: expect.stringMatching(/não é uma foto/) });
    expect([...env.drive.files.values()]).toHaveLength(0);
    expect(enviar({ tituloAntes: "Outro" })).toMatchObject({ ok: false });
    expect(enviar({ chave: "errada" })).toMatchObject({ ok: false });
    expect(env.drive.files.size).toBe(0);
    expect(env.isLocked()).toBe(false);
  });

  it("só fotos da pasta Capas do acervo viram imagem no site; outro arquivo do Drive nem vai para a lixeira", () => {
    enviar();
    const sh = env.ss.getSheetByName("Catálogo");
    const colar = (ref: string, v: string) => {
      sh.getRange(ref).setValue(v);
      env.run("onEdit", { range: sh.getRange(ref) });
    };
    colar("O6", "https://exemplo.com/imagens/capa-grande-do-livro-numero-um.jpg");
    expect(livro("R006").capa).toBeUndefined();
    // um arquivo de outra pasta (por exemplo, a própria planilha ou uma foto de evento)
    const outro = env.drive.folders.get(env.props.get("PASTA_CAPAS_ID")).createFile({ nome: "x", tipo: "image/jpeg", bytes: [] });
    env.drive.files.get(outro.id).folder = "outra-pasta";
    colar("O7", `https://drive.google.com/file/d/${outro.id}/view?usp=sharing`);
    expect(livro("R007").capa).toBeUndefined();
    const titulo7 = sh.getRange("C7").getValue();
    expect(env.post({ chave: CHAVE, acao: "tirarCapa", linha: 7, tituloAntes: titulo7 }).ok).toBe(true);
    expect(env.drive.files.get(outro.id).trashed).toBe(false);
    // a foto enviada pela ferramenta, copiada para outra linha, aparece
    colar("O8", sh.getRange("O5").getValue());
    expect(livro("R008").capa).toBe(livro("R005").capa);
  });

  it("no máximo 60 fotos por hora", () => {
    for (let i = 0; i < 60; i++) expect(enviar().ok).toBe(true);
    expect(enviar()).toMatchObject({ ok: false, erro: expect.stringMatching(/Muitas fotos/) });
  });
});

describe("chave da equipe pelo menu", () => {
  it("cria uma chave longa e aleatória; a antiga para de funcionar; mostra o link novo", () => {
    env.props.set("ENDERECO_SITE", "https://exemplo.github.io/acervo/");
    env.ui.resposta = "CANCEL";
    env.run("chaveNova");
    expect(env.props.get("CHAVE_EQUIPE")).toBe(CHAVE);
    env.ui.resposta = "OK";
    env.run("chaveNova");
    const nova = env.props.get("CHAVE_EQUIPE");
    expect(nova).toMatch(/^[0-9a-f]{32}$/);
    expect(env.post({ chave: CHAVE, acao: "planilha" })).toMatchObject({ ok: false });
    expect(env.post({ chave: nova, acao: "planilha" }).ok).toBe(true);
    expect(env.ui.shown.at(-1).html).toContain(`https://exemplo.github.io/acervo/equipe/#acesso=${nova}`);
  });

  it("Conferir a planilha avisa quando a coluna da foto tem algo que não é do Drive", () => {
    env.post({ chave: CHAVE, acao: "capa", linha: 5, tituloAntes: "A Cabana", tipo: "image/jpeg", imagem: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64") });
    env.ss.getSheetByName("Catálogo").getRange("O6").setValue("foto no meu celular");
    const p = env.run("problemasDaPlanilha_");
    expect(p).toEqual([expect.objectContaining({ linha: 6, problema: expect.stringMatching(/não é uma foto da pasta/) })]);
  });
});

describe("auditoria: cenários de dados", () => {
  const abrir = () => loadedFromSheet("http://local/exec", env.post({ chave: CHAVE, acao: "planilha" }));
  const sh = () => env.ss.getSheetByName("Catálogo");
  const ultimo = () => abrir().records.at(-1)!;

  it("uma mudança guardada no celular não cai em outro livro que ocupou a linha depois", () => {
    let loaded = abrir();
    const rec = ultimo();
    const state = setField(emptyState(), rec, "idioma", "ing"); // não enviada
    expect(env.post({ chave: CHAVE, acao: "retirar", linha: rec.row, tituloAntes: rec.original.titulo }).ok).toBe(true);
    // alguém escreve outro livro direto na linha vazia
    sh().getRange(`C${rec.row}`).setValue("O Pequeno Príncipe");
    env.run("onEdit", { range: sh().getRange(`C${rec.row}`) });
    loaded = abrir();
    const res = env.post({ chave: CHAVE, acao: "salvar", ...buildSaveRequest(loaded, state) });
    expect(res.conflitos).toEqual([expect.objectContaining({ linha: rec.row, campo: "linha", planilha: "O Pequeno Príncipe" })]);
    expect(sh().getRange(`J${rec.row}`).getValue()).toBe("");
  });

  it("título corrigido por outra pessoa: dá para dizer que é o mesmo livro e gravar", () => {
    const r5 = abrir().records.find((r) => r.row === 5)!;
    let state = setField(emptyState(), r5, "ano", "2008");
    sh().getRange("C5").setValue("A cabana");
    let loaded = abrir();
    let req = buildSaveRequest(loaded, state);
    let res = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(res.conflitos).toEqual([expect.objectContaining({ campo: "linha", seu: "A Cabana", planilha: "A cabana" })]);
    state = keepMyValue(stateAfterSave(state, req, res), res.conflitos[0]);
    req = buildSaveRequest(loaded, state);
    res = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(res.conflitos).toEqual([]);
    expect(livro("R005").ano).toBe(2008);
  });

  it("um livro começado pela planilha, ainda sem título, fica fora do site e o resto continua", () => {
    const total = catalogo().total;
    sh().getRange("B360").setValue("Recipiente de teste");
    env.run("onEdit", { range: sh().getRange("B360") });
    const c = catalogo();
    expect(c.total).toBe(total);
    expect(c.livros.every((b: { titulo: string }) => b.titulo)).toBe(true);
  });

  it("retirar o último livro não deixa o próximo livro novo pegar o mesmo código; as fontes dele são apagadas", () => {
    const rec = ultimo();
    const fontes = () => JSON.stringify(env.post({ chave: CHAVE, acao: "planilha" }).abas["Fontes e critérios"].valores.filter((r: unknown[]) => Number(r[0]) === rec.row));
    expect(fontes()).not.toBe("[]");
    env.post({ chave: CHAVE, acao: "retirar", linha: rec.row, tituloAntes: rec.original.titulo });
    expect(fontes()).toBe("[]");
    const res = env.post({ chave: CHAVE, acao: "salvar", novos: [{ valores: { titulo: "Livro Novo" } }] });
    expect(res.novos[0].linha).toBe(rec.row + 1);
  });

  it("enviar de novo o mesmo livro novo (resposta perdida) não duplica", () => {
    const loaded = abrir();
    const add = addRecord(loaded, emptyState(), "");
    const state = setField(add.state, allRecords(loaded, add.state).find((r) => r.row === add.row)!, "titulo", "Livro de Teste Enviado Duas Vezes");
    const req = buildSaveRequest(loaded, state);
    const a = env.post({ chave: CHAVE, acao: "salvar", ...req });
    const b = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(b.novos).toEqual(a.novos);
    expect(catalogo().livros.filter((l: { titulo: string }) => l.titulo === "Livro de Teste Enviado Duas Vezes")).toHaveLength(1);
  });

  it("um campo cuja coluna sumiu da planilha volta como aviso, não como gravado", () => {
    const r5 = abrir().records.find((r) => r.row === 5)!;
    const state = setField(emptyState(), r5, "setor", "I");
    sh().getRange("M2").setValue("");
    const res = env.post({ chave: CHAVE, acao: "salvar", ...buildSaveRequest(abrir(), state) });
    expect(res.conflitos).toEqual([expect.objectContaining({ campo: "setor", planilha: expect.stringMatching(/não tem mais a coluna/) })]);
  });
});

describe("planilha modelo para outra biblioteca", () => {
  it("vazia, funciona do começo: o primeiro livro novo entra na linha 3 com etiqueta, e o site mostra", () => {
    const vazio = JSON.parse(execFileSync("python3", ["scripts/dump_planilha.py", "modelo/Catalogo_modelo.xlsx"], { maxBuffer: 64 * 1024 * 1024 }).toString());
    const e = criarAmbiente(vazio, { chave: CHAVE });
    expect(e.get({ acao: "catalogo" }).total).toBe(0);
    const loaded = loadedFromSheet("http://local/exec", e.post({ chave: CHAVE, acao: "planilha" }));
    expect(loaded.problems).toEqual([expect.stringMatching(/nenhum registro encontrado/)]); // vazia: só o aviso de que ainda não há livros
    const res = e.post({ chave: CHAVE, acao: "salvar", novos: [{ valores: { titulo: "Primeiro Livro", autor: "Lima, Ana", cdd: "028.5", notacao: "L732p" } }] });
    expect(res.novos).toEqual([{ linha: 3, id: "R003", titulo: "Primeiro Livro" }]);
    expect(e.get({ acao: "catalogo" }).livros).toEqual([expect.objectContaining({ id: "R003", cdd: "028.5", cor: "BR" })]);
    expect(e.ss.getSheetByName("Catálogo").getRange("N3").getFormula()).toMatch(/M3.*F3.*G3/);
    expect(e.run("problemasDaPlanilha_")).toEqual([]);
  });
});

describe("auditoria, rodada 5", () => {
  const abrir = () => loadedFromSheet("http://local/exec", env.post({ chave: CHAVE, acao: "planilha" }));
  it("depois de gravar o próprio título novo, o resto das mudanças do livro não vira 'outro livro'", () => {
    const r5 = abrir().records.find((r) => r.row === 5)!;
    let state = setField(setField(emptyState(), r5, "titulo", "A Cabana (ed. revista)"), r5, "editora", "Arqueiro");
    env.ss.getSheetByName("Catálogo").getRange("L5").setValue("Outra Editora"); // outra pessoa
    let loaded = abrir();
    let req = buildSaveRequest(loaded, state);
    let res = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(res.conflitos).toEqual([expect.objectContaining({ campo: "editora" })]);
    state = keepMyValue(stateAfterSave(state, req, res), res.conflitos[0]);
    loaded = abrir();
    req = buildSaveRequest(loaded, state);
    res = env.post({ chave: CHAVE, acao: "salvar", ...req });
    expect(res.conflitos).toEqual([]);
    expect(livro("R005")).toMatchObject({ titulo: "A Cabana (ed. revista)", editora: "Arqueiro" });
  });

  it("a contagem de fotos recomeça a cada hora cheia, e envio recusado não conta", () => {
    const foto = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString("base64");
    const enviar = (tituloAntes = "A Cabana") => env.post({ chave: CHAVE, acao: "capa", linha: 5, tituloAntes, tipo: "image/jpeg", imagem: foto });
    for (let i = 0; i < 5; i++) expect(enviar("Outro Livro").ok).toBe(false); // linha mudou: não conta
    for (let i = 0; i < 60; i++) expect(enviar().ok).toBe(true);
    expect(enviar().erro).toMatch(/Muitas fotos/);
    const agora = Date.now;
    Date.now = () => agora() + 3600000; // a hora seguinte
    try {
      expect(enviar().ok).toBe(true);
    } finally {
      Date.now = agora;
    }
  });

  it("coluna que sumiu: 'manter o meu' não fica tentando para sempre", () => {
    const r5 = abrir().records.find((r) => r.row === 5)!;
    const state = setField(emptyState(), r5, "setor", "I");
    env.ss.getSheetByName("Catálogo").getRange("M2").setValue("");
    const res = env.post({ chave: CHAVE, acao: "salvar", ...buildSaveRequest(abrir(), state) });
    expect(res.conflitos[0]).toMatchObject({ campo: "setor", semColuna: true });
    expect(keepMyValue(state, res.conflitos[0])).toBe(state);
    expect(keepSheetValue(state, res.conflitos[0]).edits[5]).toBeUndefined();
  });
});
