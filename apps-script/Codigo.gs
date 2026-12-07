/**
 * Biblioteca Sonhe — liga a planilha Google ao site do acervo e à ferramenta de revisão.
 *
 * Este código fica DENTRO da planilha (Extensões > Apps Script) e é publicado como
 * "app da Web". Não tem custo. Ele oferece:
 *
 *   GET  ?acao=catalogo              catálogo público (sem recipiente, sem notas de revisão), para o site
 *   POST {chave, acao:"planilha"}    as três abas completas, para a ferramenta de revisão
 *   POST {chave, acao:"salvar", …}   grava correções, "Conferido?" e livros novos
 *   POST {chave, acao:"retirar", linha, tituloAntes}           tira o livro do acervo (a linha fica vazia)
 *   POST {chave, acao:"capa", linha, tituloAntes, imagem, tipo} foto da capa (pasta "Capas do acervo" no Drive)
 *   POST {chave, acao:"tirarCapa", linha, tituloAntes}         tira a foto
 *
 * A chave vai sempre no corpo do POST, nunca no endereço (que fica em históricos e registros).
 *
 * A chave da equipe é criada pelo menu Biblioteca › Criar chave nova (fica em Propriedades do
 * script > CHAVE_EQUIPE). ENDERECO_SITE = endereço do site do acervo (para o link de acesso).
 * Sem ela, nada pode ser alterado. O histórico de versões da planilha registra cada gravação.
 * Na planilha aparece o menu "Biblioteca": atualizar o site, conferir a planilha e
 * gerar o link de acesso da equipe.
 *
 * Guia completo: docs/PLANILHA_GOOGLE.md
 */

const CONFIG = {
  CATALOGO: "Catálogo",
  REVISAO: "Revisão humana",
  FONTES: "Fontes e critérios",
  LINHA_CABECALHO: 2,
  PRIMEIRA_LINHA: 3,
  // o site vê mudanças feitas direto na planilha em até 1 minuto (e na hora, pelo onEdit abaixo)
  CACHE_SEGUNDOS: 60,
  // fotos de capa: pasta no Google Drive da conta dona da planilha
  PASTA_CAPAS: "Capas do acervo",
  // a ferramenta reduz a foto no celular (uns 100 KB); isto é só um limite de segurança
  CAPA_MAX_BYTES: 600 * 1024, // a ferramenta envia uns 100 KB
  ENVIOS_POR_HORA: 60,
};

// chave interna -> cabeçalho na linha 2 da aba Catálogo
const COLUNAS = {
  recipiente: "Recipiente",
  titulo: "Título",
  autor: "Autor",
  cor: "COR",
  cdd: "Classificação CDD",
  notacao: "Notação do Autor",
  ano: "Ano",
  exemplar: "Exemplar",
  idioma: "Idioma",
  assunto: "Assunto",
  editora: "Editora",
  setor: "Setor (opcional)",
  etiqueta: "Etiqueta (opcional)",
  // criada sozinha na primeira foto enviada: link do arquivo no Google Drive da biblioteca
  capa: "Capa (foto)",
};
const COLUNAS_PRINCIPAIS = ["recipiente", "titulo", "autor", "cor", "cdd", "notacao", "ano", "exemplar", "idioma", "assunto", "editora"];
const EDITAVEIS = ["recipiente", "titulo", "autor", "cdd", "notacao", "ano", "exemplar", "idioma", "assunto", "editora", "setor"];
// cabeçalho na aba Revisão humana -> campo do Catálogo copiado para lá
const ESPELHO_REVISAO = {
  Recipiente: "recipiente", Título: "titulo", Autor: "autor", Editora: "editora", Cor: "cor",
  CDD: "cdd", Notação: "notacao", Idioma: "idioma", Assunto: "assunto",
};
const COR_POR_ALGARISMO = { 0: "BR", 1: "LA", 2: "LA", 3: "AZ", 4: "CZ", 5: "VD", 6: "PR", 7: "RX", 8: "AM", 9: "VM" };
const CDD_VALIDA = /^\d{3}(\.\d{1,3})?$/;
const SEM_AUTOR = ["N/A"];

// ------------------------------------------------------------------ entrada HTTP

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    const acao = p.acao || "catalogo";
    if (acao === "catalogo") return json_(catalogoComCache_());
    return json_({ ok: false, erro: "Ação desconhecida: " + acao });
  } catch (err) {
    return json_({ ok: false, erro: mensagem_(err) });
  }
}

function doPost(e) {
  try {
    const corpo = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    exigirChave_(corpo.chave);
    if (corpo.acao === "planilha") return json_(dadosEquipe_());
    if (corpo.acao === "salvar") return json_(salvar_(corpo));
    if (corpo.acao === "retirar") return json_(retirar_(corpo));
    if (corpo.acao === "capa") return json_(enviarCapa_(corpo));
    if (corpo.acao === "tirarCapa") return json_(tirarCapa_(corpo));
    return json_({ ok: false, erro: "Ação desconhecida: " + corpo.acao });
  } catch (err) {
    return json_({ ok: false, erro: mensagem_(err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function mensagem_(err) {
  return err && err.message ? err.message : String(err);
}

function exigirChave_(chave) {
  const certa = PropertiesService.getScriptProperties().getProperty("CHAVE_EQUIPE");
  if (!certa || String(certa).length < 8) {
    throw new Error("A chave da equipe ainda não foi criada. Na planilha, use o menu Biblioteca › Criar chave nova.");
  }
  if (chave !== certa) throw new Error("Chave da equipe incorreta.");
}

// ------------------------------------------------------------------ texto e regras (iguais ao importador)

function limpar_(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) v = Utilities.formatDate(v, "America/Sao_Paulo", "yyyy-MM-dd");
  const t = String(v).replace(/\s+/g, " ").trim();
  return t === "" ? null : t;
}

function texto_(v) {
  return limpar_(v) || "";
}

function cddTexto_(v) {
  if (v === "" || v === null || v === undefined) return null;
  if (typeof v === "number") {
    const s = String(v);
    const partes = s.split(".");
    return partes[0].length < 3 ? ("000" + partes[0]).slice(-3) + (partes[1] ? "." + partes[1] : "") : s;
  }
  return limpar_(v);
}

function corDaCdd_(cdd) {
  return cdd && CDD_VALIDA.test(cdd) ? COR_POR_ALGARISMO[cdd.charAt(0)] : null;
}

function idRegistro_(linha) {
  return "R" + ("00" + linha).slice(-Math.max(3, String(linha).length));
}

// ------------------------------------------------------------------ leitura

function planilha_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function aba_(nome) {
  const sh = planilha_().getSheetByName(nome);
  if (!sh) throw new Error('Aba "' + nome + '" não encontrada na planilha.');
  return sh;
}

/** cabeçalho -> número da coluna (1 = A), lido da linha 2 do Catálogo */
function colunasCatalogo_(sh) {
  const cab = sh.getRange(CONFIG.LINHA_CABECALHO, 1, 1, sh.getLastColumn()).getValues()[0];
  const col = {};
  Object.keys(COLUNAS).forEach(function (k) {
    const i = cab.map(texto_).indexOf(COLUNAS[k]);
    if (i >= 0) col[k] = i + 1;
  });
  ["titulo", "cdd", "cor"].forEach(function (k) {
    if (!col[k]) throw new Error('Coluna "' + COLUNAS[k] + '" não encontrada na linha ' + CONFIG.LINHA_CABECALHO + " do Catálogo.");
  });
  return col;
}

function linhaVazia_(valores, col) {
  return COLUNAS_PRINCIPAIS.every(function (k) {
    return !col[k] || texto_(valores[col[k] - 1]) === "";
  });
}

function ultimaLinhaComLivro_(sh, col) {
  const ultima = sh.getLastRow();
  if (ultima < CONFIG.PRIMEIRA_LINHA) return CONFIG.PRIMEIRA_LINHA - 1;
  const valores = sh.getRange(CONFIG.PRIMEIRA_LINHA, 1, ultima - CONFIG.PRIMEIRA_LINHA + 1, sh.getLastColumn()).getValues();
  for (let i = valores.length - 1; i >= 0; i--) if (!linhaVazia_(valores[i], col)) return CONFIG.PRIMEIRA_LINHA + i;
  return CONFIG.PRIMEIRA_LINHA - 1;
}

/** {linha do Catálogo -> linha na aba Revisão humana} e o mapa de cabeçalhos dessa aba */
function revisao_() {
  const sh = planilha_().getSheetByName(CONFIG.REVISAO);
  const vazio = { aba: null, linhas: {}, colunas: {} };
  if (!sh || sh.getLastRow() < 1) return vazio;
  const valores = sh.getDataRange().getValues();
  for (let r = 0; r < Math.min(valores.length, 60); r++) {
    if (texto_(valores[r][0]) !== "Linha") continue;
    const colunas = {};
    valores[r].forEach(function (v, i) {
      if (texto_(v)) colunas[texto_(v)] = i + 1;
    });
    if (!colunas["O que conferir"]) continue;
    const linhas = {};
    for (let k = r + 1; k < valores.length; k++) {
      const n = Number(valores[k][0]);
      if (Number.isInteger(n) && n > 0) linhas[n] = k + 1;
    }
    return { aba: sh, linhas: linhas, colunas: colunas };
  }
  return vazio;
}

/** Mesmo formato de public/data/catalog.json (scripts/import_catalog.py). */
function catalogoPublico_() {
  const sh = aba_(CONFIG.CATALOGO);
  const col = colunasCatalogo_(sh);
  const ultima = sh.getLastRow();
  const livros = [];
  const rev = revisao_();
  const fotos = col.capa ? fotosDaPasta_() : {};
  if (ultima >= CONFIG.PRIMEIRA_LINHA) {
    const valores = sh.getRange(CONFIG.PRIMEIRA_LINHA, 1, ultima - CONFIG.PRIMEIRA_LINHA + 1, sh.getLastColumn()).getValues();
    valores.forEach(function (v, i) {
      if (linhaVazia_(v, col)) return;
      // um livro ainda sem título (alguém começou a preencher pela planilha) fica fora do site até ter título
      if (!limpar_(v[col.titulo - 1])) return;
      const linha = CONFIG.PRIMEIRA_LINHA + i;
      const get = function (k) {
        return col[k] ? v[col[k] - 1] : "";
      };
      const cdd = cddTexto_(get("cdd"));
      const autor = limpar_(get("autor"));
      const ano = get("ano");
      const assunto = limpar_(get("assunto"));
      livros.push({
        id: idRegistro_(linha),
        linha: linha,
        titulo: limpar_(get("titulo")),
        autor: autor && SEM_AUTOR.indexOf(autor) >= 0 ? null : autor,
        editora: limpar_(get("editora")),
        ano: typeof ano === "number" && Number.isInteger(ano) ? ano : limpar_(ano),
        exemplar: limpar_(get("exemplar")),
        idioma: limpar_(get("idioma")),
        assuntos: assunto ? assunto.split(";").map(function (s) { return s.trim(); }).filter(String) : [],
        cdd: cdd,
        cor: corDaCdd_(cdd),
        // só quando há foto (sem foto, o campo nem aparece)
        capa: capaPublica_(get("capa"), fotos) || undefined,
        notacao: limpar_(get("notacao")),
        setor: limpar_(get("setor")),
        emRevisao: Object.prototype.hasOwnProperty.call(rev.linhas, linha),
      });
    });
  }
  return { total: livros.length, livros: livros, fonte: "planilha", atualizadoEm: new Date().toISOString() };
}

/** O cache do Apps Script aceita até 100 KB por item: o catálogo é guardado em pedaços. */
function catalogoComCache_() {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get("catalogo:n") || 0);
  if (n > 0) {
    const chaves = [];
    for (let i = 0; i < n; i++) chaves.push("catalogo:" + i);
    const partes = cache.getAll(chaves);
    if (chaves.every(function (k) { return partes[k] !== undefined && partes[k] !== null; })) {
      return JSON.parse(chaves.map(function (k) { return partes[k]; }).join(""));
    }
  }
  const dados = catalogoPublico_();
  const texto = JSON.stringify(dados);
  const tamanho = 90000;
  const itens = {};
  let i = 0;
  for (let pos = 0; pos < texto.length; pos += tamanho) itens["catalogo:" + i++] = texto.slice(pos, pos + tamanho);
  itens["catalogo:n"] = String(i);
  cache.putAll(itens, CONFIG.CACHE_SEGUNDOS);
  return dados;
}

function limparCache_() {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get("catalogo:n") || 0);
  const chaves = ["catalogo:n"];
  for (let i = 0; i < n; i++) chaves.push("catalogo:" + i);
  cache.removeAll(chaves);
}

function dadosEquipe_() {
  const ss = planilha_();
  const abas = {};
  [CONFIG.CATALOGO, CONFIG.REVISAO, CONFIG.FONTES].forEach(function (nome) {
    const sh = ss.getSheetByName(nome);
    if (!sh) return;
    const r = sh.getDataRange();
    abas[nome] = { valores: r.getValues(), formulas: r.getFormulas() };
  });
  const props = PropertiesService.getScriptProperties();
  // foto de capa de cada linha (miniatura pública), para a ferramenta mostrar
  const capas = {};
  const cat = abas[CONFIG.CATALOGO];
  if (cat && cat.valores.length >= CONFIG.LINHA_CABECALHO) {
    const c = cat.valores[CONFIG.LINHA_CABECALHO - 1].map(texto_).indexOf(COLUNAS.capa);
    if (c >= 0) {
      const fotos = fotosDaPasta_();
      for (let r = CONFIG.PRIMEIRA_LINHA - 1; r < cat.valores.length; r++) {
        const url = capaPublica_(cat.valores[r][c], fotos);
        if (url) capas[r + 1] = url;
      }
    }
  }
  return {
    ok: true,
    capas: capas,
    planilha: { id: ss.getId(), nome: ss.getName() },
    // endereço do site do acervo (opcional), para a ferramenta mostrar o link "Ver no acervo"
    site: props.getProperty("ENDERECO_SITE") || null,
    versao: Number(props.getProperty("VERSAO") || 0),
    lidoEm: new Date().toISOString(),
    abas: abas,
  };
}

// ------------------------------------------------------------------ gravação

function gravar_(sh, linha, coluna, valor, campo) {
  const r = sh.getRange(linha, coluna);
  const t = valor === null || valor === undefined ? "" : String(valor);
  if (t === "") {
    r.clearContent();
  } else if (campo === "ano" && /^\d{1,4}$/.test(t)) {
    r.setValue(Number(t));
  } else {
    // texto puro: sem isso o Google transforma "028.5" em 28,5 e "813.10" em 813,1
    r.setNumberFormat("@");
    r.setValue(t);
  }
}

/**
 * corpo = {
 *   linhas: [{ linha, tituloAntes, campos: { cdd: { antes, depois }, … }, conferido?: { antes, depois } }],
 *   novos:  [{ valores: { titulo, autor, … } }]
 * }
 * "antes" é o valor que a pessoa viu ao abrir. Se a planilha mudou nesse meio-tempo,
 * o campo NÃO é gravado e volta como conflito para a pessoa decidir.
 */
function salvar_(corpo) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = aba_(CONFIG.CATALOGO);
    const col = colunasCatalogo_(sh);
    const rev = revisao_();
    const res = { ok: true, gravados: 0, conflitos: [], novos: [] };
    const ultimaCol = sh.getLastColumn();

    (corpo.linhas || []).forEach(function (item) {
      const linha = Number(item.linha);
      if (!Number.isInteger(linha) || linha < CONFIG.PRIMEIRA_LINHA) return;
      const atual = sh.getRange(linha, 1, 1, ultimaCol).getValues()[0];
      // a linha ainda é o mesmo livro? (alguém pode ter inserido ou apagado linhas)
      if (texto_(atual[col.titulo - 1]) !== texto_(item.tituloAntes)) {
        res.conflitos.push({ linha: linha, campo: "linha", seu: texto_(item.tituloAntes), planilha: texto_(atual[col.titulo - 1]) });
        return;
      }
      const linhaRev = rev.linhas[linha];
      Object.keys(item.campos || {}).forEach(function (campo) {
        if (EDITAVEIS.indexOf(campo) < 0) return;
        const mud = item.campos[campo];
        if (!col[campo]) {
          // alguém apagou ou renomeou a coluna: avisar, em vez de dar como gravado
          res.conflitos.push({ linha: linha, campo: campo, seu: texto_(mud.depois), planilha: "(a planilha não tem mais a coluna “" + COLUNAS[campo] + "”)", semColuna: true });
          return;
        }
        const bruto = atual[col[campo] - 1];
        const naPlanilha = campo === "cdd" ? cddTexto_(bruto) || "" : texto_(bruto);
        // um número (CDD 28.5) pode ter sido visto como "28.5" ou como "028.5": as duas formas valem
        const formas = [naPlanilha, texto_(bruto)];
        if (formas.indexOf(texto_(mud.antes)) < 0 && formas.indexOf(texto_(mud.depois)) < 0) {
          res.conflitos.push({ linha: linha, campo: campo, seu: texto_(mud.depois), planilha: naPlanilha });
          return;
        }
        gravar_(sh, linha, col[campo], mud.depois, campo);
        res.gravados++;
        if (campo === "cdd") gravar_(sh, linha, col.cor, corDaCdd_(texto_(mud.depois)) || "", "cor");
        if (linhaRev) espelhar_(rev, linhaRev, campo, mud.depois);
        if (linhaRev && campo === "cdd") espelhar_(rev, linhaRev, "cor", corDaCdd_(texto_(mud.depois)) || "");
      });
      if (item.conferido && linhaRev && rev.colunas["Conferido?"]) {
        const c = rev.aba.getRange(linhaRev, rev.colunas["Conferido?"]);
        const agora = texto_(c.getValue());
        if (agora !== texto_(item.conferido.antes) && agora !== texto_(item.conferido.depois)) {
          res.conflitos.push({ linha: linha, campo: "conferido", seu: texto_(item.conferido.depois), planilha: agora });
        } else {
          gravar_(rev.aba, linhaRev, rev.colunas["Conferido?"], item.conferido.depois, "conferido");
          res.gravados++;
        }
      }
    });

    const novos = corpo.novos || [];
    if (novos.length) {
      const props = PropertiesService.getScriptProperties();
      const cache = CacheService.getScriptCache();
      // depois do último livro, e também depois de qualquer livro já retirado do fim: um código
      // (R351) nunca volta a ser usado por outro livro
      const antes = Math.max(ultimaLinhaComLivro_(sh, col), Number(props.getProperty("ULTIMA_LINHA") || 0));
      let ultima = antes;
      const modelo = antes >= CONFIG.PRIMEIRA_LINHA ? antes : null;
      novos.forEach(function (novo) {
        const valores = novo.valores || {};
        if (!texto_(valores.titulo)) return;
        // o mesmo livro enviado de novo (o celular perdeu a resposta da primeira vez): não duplica
        const ref = /^[-\w]{8,64}$/.test(String(novo.ref || "")) ? "novo:" + novo.ref : null;
        const ja = ref ? Number(cache.get(ref) || 0) : 0;
        if (ja && texto_(sh.getRange(ja, col.titulo).getValue()) === texto_(valores.titulo)) {
          res.novos.push({ linha: ja, id: idRegistro_(ja), titulo: texto_(valores.titulo) });
          return;
        }
        const linha = ++ultima;
        if (modelo) {
          const origem = sh.getRange(modelo, 1, 1, ultimaCol);
          const destino = sh.getRange(linha, 1, 1, ultimaCol);
          origem.copyTo(destino, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
          origem.copyTo(destino, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
        }
        EDITAVEIS.forEach(function (campo) {
          if (col[campo] && texto_(valores[campo])) gravar_(sh, linha, col[campo], valores[campo], campo);
        });
        gravar_(sh, linha, col.cor, corDaCdd_(cddTexto_(valores.cdd)) || "", "cor");
        if (col.etiqueta && modelo) {
          const f = sh.getRange(modelo, col.etiqueta).getFormula();
          if (f) sh.getRange(linha, col.etiqueta).setFormula(f.replace(new RegExp("([A-Z]+)" + modelo + "\\b", "g"), "$1" + linha));
        }
        res.novos.push({ linha: linha, id: idRegistro_(linha), titulo: texto_(valores.titulo) });
        res.gravados++;
        if (ref) cache.put(ref, String(linha), 21600);
      });
      if (ultima > antes) {
        estenderFiltro_(sh, antes, ultima);
        props.setProperty("ULTIMA_LINHA", String(ultima));
      }
    }

    const props = PropertiesService.getScriptProperties();
    const versao = Number(props.getProperty("VERSAO") || 0) + 1;
    props.setProperty("VERSAO", String(versao));
    res.versao = versao;
    limparCache_();
    return res;
  } finally {
    lock.releaseLock();
  }
}

function espelhar_(rev, linhaRev, campo, valor) {
  Object.keys(ESPELHO_REVISAO).forEach(function (cab) {
    if (ESPELHO_REVISAO[cab] === campo && rev.colunas[cab]) gravar_(rev.aba, linhaRev, rev.colunas[cab], valor, campo);
  });
}

/** O filtro da linha 2 deve cobrir também os livros novos. */
function estenderFiltro_(sh, antes, depois) {
  const filtro = sh.getFilter();
  if (!filtro) return;
  const r = filtro.getRange();
  if (r.getLastRow() !== antes) return;
  const criterios = {};
  for (let c = r.getColumn(); c <= r.getLastColumn(); c++) {
    const k = filtro.getColumnFilterCriteria(c);
    if (k) criterios[c] = k;
  }
  filtro.remove();
  const novo = sh.getRange(r.getRow(), r.getColumn(), depois - r.getRow() + 1, r.getNumColumns()).createFilter();
  Object.keys(criterios).forEach(function (c) {
    novo.setColumnFilterCriteria(Number(c), criterios[c]);
  });
}

/** Teste rápido pelo editor: Executar > testarConexao (mostra o resumo no registro de execução). */
function testarConexao() {
  const dados = catalogoPublico_();
  Logger.log(dados.total + " livros lidos da aba Catálogo. Chave configurada: " +
    (PropertiesService.getScriptProperties().getProperty("CHAVE_EQUIPE") ? "sim" : "NÃO"));
}

// ------------------------------------------------------------------ quem edita direto na planilha

/**
 * Gatilho simples: roda sozinho a cada edição feita à mão na planilha.
 * - o site passa a ver a mudança na próxima vez que alguém abrir a página (limpa o cache);
 * - quem digita uma CDD no Catálogo ganha a COR certa ao lado, sem precisar lembrar a tabela.
 */
function onEdit(e) {
  try {
    limparCache_();
  } catch (err) {
    // sem cache disponível: o site vê a mudança em até CACHE_SEGUNDOS
  }
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  if (sh.getName() !== CONFIG.CATALOGO) return;
  let col;
  try {
    col = colunasCatalogo_(sh);
  } catch (err) {
    return;
  }
  const primeira = e.range.getColumn();
  const ultima = primeira + e.range.getNumColumns() - 1;
  if (col.cdd < primeira || col.cdd > ultima) return;
  for (let r = e.range.getRow(); r < e.range.getRow() + e.range.getNumRows(); r++) {
    if (r < CONFIG.PRIMEIRA_LINHA) continue;
    const celula = sh.getRange(r, col.cdd);
    const bruto = celula.getValue();
    const cdd = cddTexto_(bruto);
    // o Google transforma "028.5" digitado em 28,5: volta a ser texto, com o zero
    if (typeof bruto === "number" && cdd) celula.setNumberFormat("@").setValue(cdd);
    const cor = corDaCdd_(cdd);
    if (cor || !cdd) sh.getRange(r, col.cor).setValue(cor || "");
  }
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Biblioteca")
    .addItem("Atualizar o site agora", "atualizarSite")
    .addItem("Conferir a planilha", "conferirPlanilha")
    .addSeparator()
    .addItem("Link de acesso para a equipe", "linkDaEquipe")
    .addItem("Criar chave nova (tira o acesso de todos)", "chaveNova")
    .addToUi();
}

/** Menu: o site mostra a planilha como está agora. */
function atualizarSite() {
  limparCache_();
  const dados = catalogoComCache_();
  SpreadsheetApp.getActiveSpreadsheet().toast(
    dados.total + " livros publicados. Quem abrir o site agora já vê esta versão.", "Site atualizado", 8);
}

/** Problemas que deixam o livro errado no site, em português simples. */
function problemasDaPlanilha_() {
  const sh = aba_(CONFIG.CATALOGO);
  const col = colunasCatalogo_(sh);
  const ultima = ultimaLinhaComLivro_(sh, col);
  const out = [];
  if (ultima < CONFIG.PRIMEIRA_LINHA) return out;
  const valores = sh.getRange(CONFIG.PRIMEIRA_LINHA, 1, ultima - CONFIG.PRIMEIRA_LINHA + 1, sh.getLastColumn()).getValues();
  const fotos = col.capa ? fotosDaPasta_() : {};
  valores.forEach(function (v, i) {
    const linha = CONFIG.PRIMEIRA_LINHA + i;
    const get = function (k) { return col[k] ? v[col[k] - 1] : ""; };
    if (linhaVazia_(v, col)) {
      out.push({ linha: linha, problema: "Linha vazia (livro retirado do acervo ou ainda não preenchido). Pode deixar assim: livros novos entram no fim. Não apague a linha: os livros abaixo mudariam de número." });
      return;
    }
    if (!texto_(get("titulo"))) out.push({ linha: linha, problema: "Livro sem título: não aparece no site até ter título." });
    const cdd = cddTexto_(get("cdd"));
    if (!cdd) out.push({ linha: linha, problema: "Sem CDD: o livro fica sem cor de etiqueta." });
    else if (!CDD_VALIDA.test(cdd)) out.push({ linha: linha, problema: 'CDD "' + cdd + '" fora do padrão (3 algarismos e até 3 decimais, como 813 ou 869.3).' });
    else if (typeof get("cdd") === "number" && /^0/.test(cdd)) out.push({ linha: linha, problema: "A CDD " + cdd + " foi guardada como número e perdeu o zero do começo. Digite de novo com um apóstrofo antes: '" + cdd });
    const cor = corDaCdd_(cdd);
    if (cor && texto_(get("cor")) && texto_(get("cor")) !== cor) out.push({ linha: linha, problema: "A COR está " + texto_(get("cor")) + ", mas pela CDD deveria ser " + cor + "." });
    if (texto_(get("capa")) && !capaPublica_(get("capa"), fotos)) out.push({ linha: linha, problema: "Capa (foto) não é uma foto da pasta “Capas do acervo”: o site não mostra. Use a ferramenta da equipe para enviar a foto." });
  });
  return out;
}

/** Menu: lista os problemas numa janela, com o número da linha. */
function conferirPlanilha() {
  const lista = problemasDaPlanilha_();
  const ui = SpreadsheetApp.getUi();
  if (!lista.length) {
    ui.alert("Tudo certo", "Nenhum problema encontrado na aba " + CONFIG.CATALOGO + ".", ui.ButtonSet.OK);
    return;
  }
  const html = "<style>body{font:15px/1.5 system-ui,sans-serif;margin:0 4px}li{margin:0 0 8px}b{white-space:nowrap}</style>" +
    "<p>" + lista.length + " ponto(s) para corrigir na aba " + CONFIG.CATALOGO + ":</p><ul>" +
    lista.map(function (p) { return "<li><b>Linha " + p.linha + ":</b> " + escapar_(p.problema) + "</li>"; }).join("") + "</ul>";
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(520).setHeight(420), "Conferir a planilha");
}

function escapar_(t) {
  return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
}

/** O endereço que a equipe abre no celular: entra na ferramenta já conectada, sem digitar nada. */
function linkDeAcesso_() {
  const props = PropertiesService.getScriptProperties();
  const site = props.getProperty("ENDERECO_SITE");
  const chave = props.getProperty("CHAVE_EQUIPE");
  if (!site) throw new Error("Falta o endereço do site: em Extensões › Apps Script › Configurações do projeto, adicione a propriedade ENDERECO_SITE.");
  if (!chave) throw new Error("Ainda não há chave da equipe: use Biblioteca › Criar chave nova.");
  return site.replace(/\/?$/, "/") + "equipe/#acesso=" + encodeURIComponent(chave);
}

/** Menu: mostra o link para copiar e mandar à equipe (WhatsApp, e-mail). */
function linkDaEquipe() {
  const ui = SpreadsheetApp.getUi();
  let link;
  try {
    link = linkDeAcesso_();
  } catch (err) {
    ui.alert("Ainda não dá para gerar o link", mensagem_(err), ui.ButtonSet.OK);
    return;
  }
  const html = "<style>body{font:15px/1.5 system-ui,sans-serif;margin:0 4px}textarea{width:100%;height:84px;font:14px/1.4 monospace}" +
    "button{font:inherit;padding:8px 16px;margin-top:8px}</style>" +
    "<p>Mande este link só para quem vai revisar o catálogo. Quem abrir entra na ferramenta já conectado à planilha.</p>" +
    "<textarea id=l readonly>" + escapar_(link) + "</textarea>" +
    "<button onclick=\"var t=document.getElementById('l');t.select();document.execCommand('copy');this.textContent='Copiado'\">Copiar o link</button>" +
    "<p>Para tirar o acesso de alguém, use Biblioteca › Criar chave nova e mande o link novo para quem continua.</p>";
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(520).setHeight(330), "Link de acesso para a equipe");
}

// ------------------------------------------------------------------ retirar um livro, fotos de capa

/** A linha ainda tem o mesmo livro? (alguém pode ter mudado o título ou mexido nas linhas) */
function mesmoLivro_(sh, col, linha, tituloAntes) {
  if (!Number.isInteger(linha) || linha < CONFIG.PRIMEIRA_LINHA || linha > sh.getLastRow()) {
    throw new Error("Linha " + linha + " não existe no Catálogo.");
  }
  const agora = texto_(sh.getRange(linha, col.titulo).getValue());
  if (!agora) throw new Error("A linha " + linha + " já está vazia: o livro já foi retirado.");
  if (agora !== texto_(tituloAntes)) {
    throw new Error("A linha " + linha + ' agora tem "' + agora + '". Atualize a lista (Ver mudanças de outras pessoas) e tente de novo.');
  }
}

function comTrava_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
    limparCache_();
  }
}

/**
 * Tira o livro do acervo: apaga os dados da linha, mas mantém a linha (o número da linha é o
 * código do livro, R005 = linha 5), a formatação e a fórmula da etiqueta. A foto vai para a
 * lixeira do Drive e as linhas do livro nas abas Revisão humana e Fontes e critérios são
 * esvaziadas. O código do livro (R005) não volta a ser usado. Tudo pode ser
 * recuperado em Arquivo › Histórico de versões.
 */
function retirar_(corpo) {
  return comTrava_(function () {
    const sh = aba_(CONFIG.CATALOGO);
    const col = colunasCatalogo_(sh);
    const linha = Number(corpo.linha);
    mesmoLivro_(sh, col, linha, corpo.tituloAntes);
    const titulo = texto_(sh.getRange(linha, col.titulo).getValue());
    // guarda até onde já houve livros, para que um livro novo não pegue o código deste
    const props = PropertiesService.getScriptProperties();
    props.setProperty("ULTIMA_LINHA", String(Math.max(Number(props.getProperty("ULTIMA_LINHA") || 0), ultimaLinhaComLivro_(sh, col))));
    if (col.capa) lixeira_(texto_(sh.getRange(linha, col.capa).getValue()));
    COLUNAS_PRINCIPAIS.concat(["setor", "capa"]).forEach(function (k) {
      if (col[k]) sh.getRange(linha, col[k]).clearContent();
    });
    // o que havia para conferir neste livro deixa de valer
    const rev = revisao_();
    const linhaRev = rev.linhas[linha];
    if (linhaRev) rev.aba.getRange(linhaRev, 1, 1, rev.aba.getLastColumn()).clearContent();
    // e as fontes da catalogação deste livro (aba Fontes e critérios)
    const fontes = planilha_().getSheetByName(CONFIG.FONTES);
    if (fontes && fontes.getLastRow() > 0) {
      const a = fontes.getRange(1, 1, fontes.getLastRow(), 1).getValues();
      let tabela = false;
      for (let r = 0; r < a.length; r++) {
        if (texto_(a[r][0]) === "Linha") tabela = true;
        else if (tabela && Number(a[r][0]) === linha) fontes.getRange(r + 1, 1, 1, fontes.getLastColumn()).clearContent();
      }
    }
    return { ok: true, retirado: { linha: linha, id: idRegistro_(linha), titulo: titulo } };
  });
}

/** O código de um arquivo do Drive: de um link do Drive (…/file/d/ID/…, ?id=ID) ou o código sozinho. */
function idDoDrive_(texto) {
  const t = String(texto || "").trim();
  if (/^[-\w]{25,}$/.test(t)) return t;
  const m = t.match(/^https:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|(?:open|uc|thumbnail)\?(?:[^#]*&)?id=)([-\w]{25,})/);
  return m ? m[1] : null;
}

/**
 * As fotos que a ferramenta guardou na pasta "Capas do acervo" (imagens fora da lixeira), por ID.
 * Só elas chegam ao site e só elas vão para a lixeira: um link para qualquer outro arquivo do Drive
 * colado na coluna "Capa (foto)" é ignorado, e o arquivo não é tocado.
 */
function fotosDaPasta_() {
  const fotos = {};
  const id = PropertiesService.getScriptProperties().getProperty("PASTA_CAPAS_ID");
  if (!id) return fotos;
  try {
    const it = DriveApp.getFolderById(id).getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (!f.isTrashed() && /^image\//.test(f.getMimeType())) fotos[f.getId()] = true;
    }
  } catch (err) {
    // pasta apagada: nenhuma foto
  }
  return fotos;
}

/** Miniatura pública de uma foto da pasta "Capas do acervo"; qualquer outra coisa: null. */
function capaPublica_(valor, fotos) {
  const id = idDoDrive_(valor);
  return id && fotos[id] ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w800" : null;
}

function lixeira_(valor) {
  const id = idDoDrive_(valor);
  if (!id || !fotosDaPasta_()[id]) return; // só fotos da pasta de capas
  try {
    DriveApp.getFileById(id).setTrashed(true);
  } catch (err) {
    // já apagado: só a célula é limpa
  }
}

/** O começo do arquivo diz se é mesmo uma imagem, qualquer que seja o tipo declarado. */
function tipoDaImagem_(bytes) {
  const b = function (i) { return bytes[i] & 0xff; };
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "image/png";
  if (String.fromCharCode(b(0), b(1), b(2), b(3)) === "RIFF" && String.fromCharCode(b(8), b(9), b(10), b(11)) === "WEBP") return "image/webp";
  return null;
}

/**
 * No máximo CONFIG.ENVIOS_POR_HORA fotos em cada hora do relógio (das 14h às 15h, das 15h às 16h…):
 * protege o espaço do Drive se a chave vazar. A contagem recomeça a cada hora cheia.
 */
function contarEnvio_() {
  const cache = CacheService.getScriptCache();
  const chave = "envios-de-foto:" + Math.floor(Date.now() / 3600000);
  const n = Number(cache.get(chave) || 0);
  if (n >= CONFIG.ENVIOS_POR_HORA) throw new Error("Muitas fotos enviadas nesta hora. Tente de novo depois da próxima hora cheia.");
  cache.put(chave, String(n + 1), 3700);
}

function pastaCapas_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty("PASTA_CAPAS_ID");
  if (id) {
    try {
      const pasta = DriveApp.getFolderById(id);
      if (!pasta.isTrashed()) return pasta;
    } catch (err) {
      // a pasta foi apagada: cria outra
    }
  }
  const nova = DriveApp.createFolder(CONFIG.PASTA_CAPAS);
  nova.setDescription("Fotos de capa enviadas pela ferramenta da equipe. Cada arquivo começa com o código do livro (R005 = linha 5 do Catálogo).");
  props.setProperty("PASTA_CAPAS_ID", nova.getId());
  return nova;
}

/** A coluna "Capa (foto)": criada na primeira coluna livre depois do cabeçalho, se ainda não existe. */
function colunaCapa_(sh, col) {
  if (col.capa) return col.capa;
  const cab = sh.getRange(CONFIG.LINHA_CABECALHO, 1, 1, sh.getMaxColumns()).getValues()[0];
  let livre = cab.length;
  for (let i = cab.length - 1; i >= 0; i--) {
    if (texto_(cab[i])) break;
    livre = i;
  }
  const c = livre + 1;
  if (c > sh.getMaxColumns()) sh.insertColumnAfter(sh.getMaxColumns());
  sh.getRange(CONFIG.LINHA_CABECALHO, c).setValue(COLUNAS.capa);
  col.capa = c;
  return c;
}

function enviarCapa_(corpo) {
  const tipo = String(corpo.tipo || "");
  if (["image/jpeg", "image/webp", "image/png"].indexOf(tipo) < 0) throw new Error("A foto deve ser JPEG, WebP ou PNG.");
  let bytes;
  try {
    bytes = Utilities.base64Decode(String(corpo.imagem || ""));
  } catch (err) {
    throw new Error("A foto chegou incompleta. Tente de novo.");
  }
  if (!bytes.length) throw new Error("A foto chegou vazia. Tente de novo.");
  if (bytes.length > CONFIG.CAPA_MAX_BYTES) throw new Error("A foto é grande demais. Use a ferramenta da equipe, que diminui a foto antes de enviar.");
  if (tipoDaImagem_(bytes) !== tipo) throw new Error("O arquivo não é uma foto JPEG, WebP ou PNG.");
  return comTrava_(function () {
    const sh = aba_(CONFIG.CATALOGO);
    const col = colunasCatalogo_(sh);
    const linha = Number(corpo.linha);
    mesmoLivro_(sh, col, linha, corpo.tituloAntes);
    contarEnvio_(); // só envios que vão mesmo ser gravados contam
    const c = colunaCapa_(sh, col);
    const celula = sh.getRange(linha, c);
    const antiga = texto_(celula.getValue());
    const titulo = texto_(sh.getRange(linha, col.titulo).getValue());
    const ext = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" }[tipo];
    const nome = idRegistro_(linha) + " " + titulo.replace(/[\\/:*?"<>|]/g, " ").slice(0, 80) + "." + ext;
    const arquivo = pastaCapas_().createFile(Utilities.newBlob(bytes, tipo, nome));
    // o site precisa ver a foto sem login
    arquivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    celula.setValue("https://drive.google.com/file/d/" + arquivo.getId() + "/view");
    if (antiga && idDoDrive_(antiga) !== arquivo.getId()) lixeira_(antiga);
    const fotos = {};
    fotos[arquivo.getId()] = true;
    return { ok: true, linha: linha, capa: capaPublica_(arquivo.getId(), fotos) };
  });
}

function tirarCapa_(corpo) {
  return comTrava_(function () {
    const sh = aba_(CONFIG.CATALOGO);
    const col = colunasCatalogo_(sh);
    const linha = Number(corpo.linha);
    mesmoLivro_(sh, col, linha, corpo.tituloAntes);
    if (!col.capa) return { ok: true, linha: linha };
    const celula = sh.getRange(linha, col.capa);
    lixeira_(texto_(celula.getValue()));
    celula.clearContent();
    return { ok: true, linha: linha };
  });
}

/** Uma chave longa e aleatória: impossível de adivinhar, e ninguém precisa inventar ou digitar. */
function gerarChave_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "").slice(0, 32);
}

/** Menu: troca a chave da equipe. Os links antigos param de funcionar na hora. */
function chaveNova() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty("CHAVE_EQUIPE")) {
    const r = ui.alert(
      "Criar chave nova?",
      "Os links de acesso que a equipe tem hoje param de funcionar. Depois, mande o link novo para quem continua na equipe.",
      ui.ButtonSet.OK_CANCEL);
    if (r !== ui.Button.OK) return;
  }
  props.setProperty("CHAVE_EQUIPE", gerarChave_());
  linkDaEquipe();
}

