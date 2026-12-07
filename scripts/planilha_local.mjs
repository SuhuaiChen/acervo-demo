// Local stand-in for the published Google Sheet web app, for trying the whole chain on one computer:
//
//   ferramenta de revisão  ->  "planilha" (este servidor, rodando apps-script/Codigo.gs)  ->  site do acervo
//
//   npm run planilha:local            (porta 8787; a chave da equipe é mostrada ao iniciar)
//
// The sheet starts as a copy of Catalogo_livros.xlsx (read only, never written) and lives in memory:
// stopping the server discards every change. Answers like the real web app: GET ?acao=catalogo,
// POST {chave, acao}. Only listens on 127.0.0.1.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { criarAmbiente } from "./gas_emulador.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const PORT = Number(args.porta ?? 8787);
const ARQUIVO = args.arquivo ?? "Catalogo_livros.xlsx";
const SITE = args.site ?? "http://localhost:4173/";
const CHAVE = args.chave ?? randomBytes(6).toString("hex");

const dados = JSON.parse(execFileSync("python3", ["scripts/dump_planilha.py", ARQUIVO], { maxBuffer: 64 * 1024 * 1024 }).toString());
const env = criarAmbiente(dados, { chave: CHAVE });
env.props.set("ENDERECO_SITE", SITE);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST",
  "Cache-Control": "no-store",
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const send = (obj, status = 200) => {
    res.writeHead(status, { ...cors, "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(obj));
  };
  if (req.method === "OPTIONS") {
    // the real web app does not answer preflight requests: the clients must not need one
    res.writeHead(405, cors);
    res.end();
    return;
  }
  if (url.pathname !== "/exec") return send({ ok: false, erro: "Use /exec" }, 404);
  if (req.method === "GET") {
    const r = env.get(Object.fromEntries(url.searchParams));
    console.log(new Date().toLocaleTimeString("pt-BR"), "GET", url.searchParams.get("acao") ?? "catalogo", r.ok === false ? `-> ${r.erro}` : "");
    return send(r);
  }
  if (req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let corpo;
      try {
        corpo = JSON.parse(body || "{}");
      } catch {
        return send({ ok: false, erro: "Corpo da requisição não é JSON" });
      }
      const acao = corpo.acao;
      const r = env.post(corpo);
      const resumo = r.ok === false ? `-> ${r.erro}` : acao === "salvar" ? `-> ${r.gravados} gravado(s), ${r.conflitos.length} conflito(s), ${r.novos.length} novo(s)` : "";
      console.log(new Date().toLocaleTimeString("pt-BR"), "POST", acao, resumo);
      send(r);
    });
    return;
  }
  send({ ok: false, erro: "Método não suportado" }, 405);
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Planilha local (cópia de ${ARQUIVO}, só na memória) em http://127.0.0.1:${PORT}/exec`);
  console.log(`Chave da equipe: ${CHAVE}`);
  console.log(`Site do acervo ligado a ela: ${SITE}?planilha=http://127.0.0.1:${PORT}/exec`);
});
