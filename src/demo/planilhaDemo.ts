// The public demo: the Google Sheet's own script (apps-script/Codigo.gs) running in the visitor's
// browser against a pretend sheet (public/demo/planilha.json, made by scripts/criar_demo.py).
// What the visitor sends (corrections, new books, photos, removals) is kept in this browser as a
// list and replayed on every visit, so the team tool and the site both see it. Nothing is sent anywhere.
import criarCodigo from "virtual:codigo-gs";
import { type Ambiente, criarAmbienteCom } from "../../scripts/gas_nucleo.mjs";
import { CHAVE_ENVIOS, raizDoSite } from "./chave";

const CHAVE = "demonstracao-publica";
const ESCRITA = new Set(["salvar", "retirar", "capa", "tirarCapa"]);

let ambiente: Promise<Ambiente> | null = null;

const envios = (): Record<string, unknown>[] => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_ENVIOS()) ?? "[]");
  } catch {
    return [];
  }
};

function abrir(): Promise<Ambiente> {
  ambiente ??= (async () => {
    const res = await fetch(new URL("demo/planilha.json", raizDoSite()));
    if (!res.ok) throw new Error("A planilha de demonstração não foi encontrada.");
    const amb = criarAmbienteCom(criarCodigo, await res.json(), { chave: CHAVE });
    amb.props.set("ENDERECO_SITE", raizDoSite().href);
    for (const corpo of envios()) amb.post(corpo); // o que o visitante já tinha feito
    return amb;
  })();
  ambiente.catch(() => (ambiente = null));
  return ambiente;
}

/** Photos live in the pretend Drive: the site gets them as data: addresses instead of Drive thumbnails. */
function comFotos<T>(amb: Ambiente, resposta: T): T {
  const texto = JSON.stringify(resposta).replace(/https:\/\/drive\.google\.com\/thumbnail\?id=([-\w]{25,})&sz=w\d+/g, (url, id: string) => {
    const f = amb.drive.files.get(id);
    if (!f || f.trashed) return url;
    let bin = "";
    for (let i = 0; i < f.bytes.length; i += 0x8000) bin += String.fromCharCode(...f.bytes.slice(i, i + 0x8000));
    return `data:${f.tipo};base64,${btoa(bin)}`;
  });
  return JSON.parse(texto);
}

/** What the team tool would POST to the sheet's web app. */
export async function demoPost(body: Record<string, unknown>): Promise<unknown> {
  const amb = await abrir();
  const corpo = { ...body, chave: CHAVE };
  const res = amb.post(corpo);
  if (res.ok !== false && ESCRITA.has(String(body.acao))) {
    try {
      localStorage.setItem(CHAVE_ENVIOS(), JSON.stringify([...envios(), corpo]));
    } catch {
      throw new Error("Acabou o espaço da demonstração neste aparelho. Toque em “Recomeçar a demonstração”.");
    }
  }
  return comFotos(amb, res);
}

/** The public catalogue as the demo sheet has it now. */
export async function demoCatalogo(): Promise<{ livros: unknown[]; atualizadoEm?: string }> {
  const amb = await abrir();
  return comFotos(amb, amb.get({ acao: "catalogo" })) as { livros: unknown[]; atualizadoEm?: string };
}
