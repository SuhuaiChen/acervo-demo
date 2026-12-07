// Google Sheet connection UI for the review tool: connect form, send/reload panel, conflicts.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { type EditState, type LoadedWorkbook } from "./model";
import {
  type SaveConflict, buildSaveRequest, checkUrl, fetchSheet, keepMyValue, keepSheetValue, labelFor, loadedFromSheet,
  rebaseAdded, saveToSheet, stateAfterSave,
} from "./planilha";

export interface Connection {
  url: string;
  chave: string;
}

/**
 * Storage names carry the site's folder, so two libraries published from one GitHub organization
 * (org.github.io/biblioteca-a/ and org.github.io/biblioteca-b/) do not mix their keys or edits by
 * accident. This is NOT a security boundary: every page on org.github.io shares the browser's
 * storage, so the organization must publish nothing but the catalogue (docs/PUBLICAR.md).
 */
export const storageName = (name: string) =>
  `acervo${typeof location === "undefined" ? "" : location.pathname.replace(/(equipe\/)?([\w-]+\.html)?$/, "")}:${name}`;
const URL_KEY = storageName("planilha-url");
const CHAVE_KEY = storageName("chave");

/** Pages served from this computer (tests, someone working on the code). */
export const onThisComputer = () => typeof location !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

/**
 * The access link the sheet's "Biblioteca" menu makes: <site>/equipe/#acesso=<chave>.
 * The part after # never leaves the phone (browsers do not send it to the server). It is read once,
 * kept in this browser and removed from the address bar, so it is not left in a screenshot or shared by accident.
 * A link never chooses where the key is sent: on the published site the key only ever goes to the
 * sheet in the site's config.json. "&planilha=<url>" is honoured only on this computer, for tests.
 */
export function readAccessLink(): { chave: string; planilha?: string } | null {
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const chave = h.get("acesso")?.trim();
  if (!chave) return null;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  const planilha = (onThisComputer() && h.get("planilha")?.trim()) || undefined;
  localStorage.setItem(CHAVE_KEY, chave);
  sessionStorage.removeItem(CHAVE_KEY);
  // forget any address typed or received before: the next connection uses the site's own sheet
  if (planilha) localStorage.setItem(URL_KEY, planilha);
  else localStorage.removeItem(URL_KEY);
  return { chave, planilha };
}

/** The sheet the public site reads (config.json next to the site), if this tool is hosted with it. */
export async function siteSheetUrl(): Promise<string | null> {
  for (const path of ["../config.json", "./config.json"]) {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (!res.ok) continue;
      const cfg = (await res.json()) as { planilha?: string };
      return cfg.planilha || null;
    } catch {
      /* opened from a file, or no site next to it */
    }
  }
  return null;
}

/** A team key is kept on this device (from an access link, or typed with "Lembrar"). */
export const hasStoredKey = () => !!(localStorage.getItem(CHAVE_KEY) || sessionStorage.getItem(CHAVE_KEY));

/** "Sair": this device forgets the key, so the next person has to use the link again. */
export function forgetKey() {
  localStorage.removeItem(CHAVE_KEY);
  sessionStorage.removeItem(CHAVE_KEY);
}

/** Link to the public site; a local preview is pointed at this same sheet. */
export function siteLink(loaded: LoadedWorkbook, path = "/"): string | null {
  const p = loaded.planilha;
  if (!p?.site) return null;
  try {
    const u = new URL(p.site);
    if (["localhost", "127.0.0.1"].includes(u.hostname) && /^https?:/.test(p.url)) u.searchParams.set("planilha", p.url);
    u.hash = `#${path}`;
    return u.toString();
  } catch {
    return null;
  }
}

export function ConnectForm({ onConnected, siteUrl }: {
  onConnected: (l: LoadedWorkbook, c: Connection) => void;
  /** the sheet of the site this tool is hosted with: no address to type */
  siteUrl: string | null;
}) {
  // hosted with the site, the site's sheet is the only one; a typed address is for the .xlsx-free
  // copy of the tool opened from a file, or for tests on this computer
  const [url, setUrl] = useState(() => (siteUrl && !onThisComputer() ? "" : localStorage.getItem(URL_KEY) ?? ""));
  const [chave, setChave] = useState(() => sessionStorage.getItem(CHAVE_KEY) ?? localStorage.getItem(CHAVE_KEY) ?? "");
  const [lembrar, setLembrar] = useState(() => !!localStorage.getItem(CHAVE_KEY));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const urlId = useId();
  const keyId = useId();
  const rememberId = useId();
  const tried = useRef(false);
  const address = (onThisComputer() ? url.trim() || siteUrl : siteUrl || url.trim()) || "";

  const connect = async (key = chave) => {
    setBusy(true);
    setError(null);
    try {
      const clean = checkUrl(address);
      const data = await fetchSheet(clean, key.trim());
      if (url.trim()) localStorage.setItem(URL_KEY, clean);
      if (lembrar || localStorage.getItem(CHAVE_KEY) === key.trim()) {
        localStorage.setItem(CHAVE_KEY, key.trim());
        sessionStorage.removeItem(CHAVE_KEY);
      } else {
        localStorage.removeItem(CHAVE_KEY);
        sessionStorage.setItem(CHAVE_KEY, key.trim());
      }
      onConnected(loadedFromSheet(clean, data), { url: clean, chave: key.trim() });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/chave/i.test(msg) ? `${msg} Peça um link de acesso novo a quem cuida da planilha.` : msg);
    } finally {
      setBusy(false);
    }
  };

  // a key kept on this device (or just received by link): go straight in
  useEffect(() => {
    if (tried.current || !chave || !address) return;
    tried.current = true;
    connect(chave);
  }, [address]); // eslint-disable-line react-hooks/exhaustive-deps

  if (busy && !error && tried.current) {
    return (
      <div className="st-connect st-connect--busy" role="status">
        <span className="st-spinner keep-motion" aria-hidden="true" />
        Abrindo a planilha da biblioteca…
      </div>
    );
  }

  return (
    <form
      className="st-connect"
      onSubmit={(e) => {
        e.preventDefault();
        connect();
      }}
    >
      <h2>Entrar na planilha da biblioteca</h2>
      <p>O jeito mais fácil é abrir o link de acesso que a coordenação mandou. Se você tem a chave da equipe, digite aqui.</p>
      {(!siteUrl || (onThisComputer() && url)) && (
        <div className="st-file">
          <label htmlFor={urlId}>Endereço da planilha</label>
          <p>Termina em /exec. Quem configurou a planilha tem esse endereço.</p>
          <input id={urlId} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/…/exec" required={!siteUrl} />
        </div>
      )}
      <div className="st-file">
        <label htmlFor={keyId}>Chave da equipe</label>
        <input id={keyId} type="password" autoComplete="current-password" value={chave} onChange={(e) => setChave(e.target.value)} required />
        <label className="st-check" htmlFor={rememberId}>
          <input id={rememberId} type="checkbox" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} />
          Lembrar neste aparelho (não marque em computador compartilhado)
        </label>
      </div>
      {error && (
        <p className="st-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="st-btn st-btn--primary" disabled={busy || !address || !chave.trim()}>
        {busy ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function SheetPanel({ loaded, state, setState, conn, pending, onReload, onSent }: {
  loaded: LoadedWorkbook;
  state: EditState;
  setState: (s: EditState) => void;
  conn: Connection;
  /** number of records with changes not yet in the sheet */
  pending: number;
  onReload: (l: LoadedWorkbook) => void;
  onSent: () => void;
}) {
  const [busy, setBusy] = useState<"enviar" | "recarregar" | null>(null);
  const [msg, setMsg] = useState<ReactNode>(null);
  const [conflicts, setConflicts] = useState<{ list: SaveConflict[]; mine: Record<number, boolean> } | null>(null);
  const p = loaded.planilha!;

  const reload = async (s: EditState): Promise<LoadedWorkbook> => {
    const fresh = loadedFromSheet(conn.url, await fetchSheet(conn.url, conn.chave));
    onReload(fresh);
    setState(rebaseAdded(fresh, s));
    return fresh;
  };

  const send = async () => {
    setBusy("enviar");
    setMsg(null);
    try {
      const req = buildSaveRequest(loaded, state);
      const res = await saveToSheet(conn.url, conn.chave, req);
      const after = stateAfterSave(state, req, res);
      setState(after);
      onSent();
      const fresh = await reload(after);
      setConflicts(res.conflitos.length ? { list: res.conflitos, mine: {} } : null);
      setMsg(
        <>
          <strong>{res.gravados === 1 ? "1 alteração gravada na planilha." : `${res.gravados} alterações gravadas na planilha.`}</strong>{" "}
          {res.novos.length > 0 && (
            <>
              Livro(s) novo(s):{" "}
              {res.novos.map((n, i) => {
                const link = siteLink(fresh, `/livro/${n.id}`);
                return (
                  <span key={n.id}>
                    {i > 0 && ", "}
                    {link ? (
                      <a href={link} target="_blank" rel="noopener noreferrer">
                        {n.titulo} (linha {n.linha})
                      </a>
                    ) : (
                      `${n.titulo} (linha ${n.linha})`
                    )}
                  </span>
                );
              })}
              .{" "}
            </>
          )}
          {res.conflitos.length > 0
            ? `${res.conflitos.length} campo(s) não foram gravados porque a planilha mudou depois que você editou: escolha abaixo.`
            : "O site do acervo mostra as mudanças em até um minuto."}
        </>,
      );
    } catch (e) {
      setMsg(<span className="st-error">{e instanceof Error ? e.message : String(e)} Nada foi perdido: as alterações continuam neste navegador.</span>);
    } finally {
      setBusy(null);
    }
  };

  const doReload = async () => {
    setBusy("recarregar");
    setMsg(null);
    try {
      await reload(state);
      setMsg("Planilha atualizada. O que você ainda não enviou continua aqui.");
    } catch (e) {
      setMsg(<span className="st-error">{e instanceof Error ? e.message : String(e)}</span>);
    } finally {
      setBusy(null);
    }
  };

  const applyConflicts = () => {
    if (!conflicts) return;
    let next = state;
    conflicts.list.forEach((c, i) => (next = conflicts.mine[i] ? keepMyValue(next, c) : keepSheetValue(next, c)));
    setState(next);
    setConflicts(null);
    const kept = Object.values(conflicts.mine).filter(Boolean).length;
    setMsg(kept ? `Escolhas aplicadas. Clique em “Enviar para a planilha” para gravar os ${kept} valor(es) que você manteve.` : "Escolhas aplicadas: ficaram os valores da planilha.");
  };

  const site = siteLink(loaded);
  return (
    <section className="st-progress st-sheet" aria-label="Planilha Google">
      <p>
        {pending ? (
          <strong>
            {pending === 1 ? "1 livro alterado ainda não foi enviado." : `${pending} livros alterados ainda não foram enviados.`}
          </strong>
        ) : (
          "Tudo o que você alterou já está na planilha."
        )}{" "}
        Planilha lida às {time(p.lidoEm)}.
      </p>
      {(pending > 0 || busy === "enviar") && (
        <div className="st-sendbar is-active">
          <button type="button" className="st-btn st-btn--primary st-btn--big" onClick={send} disabled={!!busy}>
            {busy === "enviar" ? "Enviando…" : `Enviar ${pending === 1 ? "1 livro" : `${pending} livros`} para a planilha`}
          </button>
        </div>
      )}
      <div className="st-bar__actions">
        <button type="button" className="st-btn" onClick={doReload} disabled={!!busy}>
          {busy === "recarregar" ? "Atualizando…" : "Ver mudanças de outras pessoas"}
        </button>
        {site && (
          <a className="st-btn st-btn--link" href={site} target="_blank" rel="noopener noreferrer">
            Ver o acervo
          </a>
        )}
      </div>
      {msg && (
        <div className="st-note" role="status">
          {msg}
        </div>
      )}
      {conflicts && (
        <div className="st-conflicts">
          <table>
            <thead>
              <tr>
                <th scope="col">Linha</th>
                <th scope="col">Campo</th>
                <th scope="col">Na planilha agora</th>
                <th scope="col">Seu valor</th>
              </tr>
            </thead>
            <tbody>
              {conflicts.list.map((c, i) => (
                <tr key={`${c.linha}-${c.campo}`}>
                  <td>{c.linha}</td>
                  <td>{labelFor(c.campo)}</td>
                  <td>
                    <label className="st-check">
                      <input type="radio" name={`sc-${i}`} checked={!conflicts.mine[i]} onChange={() => setConflicts({ ...conflicts, mine: { ...conflicts.mine, [i]: false } })} />
                      {c.campo === "linha"
                        ? c.planilha
                          ? `“${c.planilha}”: descartar minhas alterações deste livro`
                          : "Linha vazia: o livro foi retirado do acervo. Descartar minhas alterações"
                        : c.planilha || "(vazio)"}
                    </label>
                  </td>
                  <td>
                    {c.semColuna ? (
                      <span className="st-muted">
                        Seu valor “{c.seu}” não pode ser gravado: a planilha não tem mais essa coluna. Fale com quem cuida da
                        planilha.
                      </span>
                    ) : c.campo === "linha" ? (
                      c.planilha ? (
                        <label className="st-check">
                          <input type="radio" name={`sc-${i}`} checked={!!conflicts.mine[i]} onChange={() => setConflicts({ ...conflicts, mine: { ...conflicts.mine, [i]: true } })} />
                          Você mudou “{c.seu}”. Se é o mesmo livro (alguém só corrigiu o título), escolha aqui para gravar suas alterações.
                        </label>
                      ) : (
                        <span className="st-muted">Suas alterações eram para “{c.seu}”.</span>
                      )
                    ) : (
                      <label className="st-check">
                        <input type="radio" name={`sc-${i}`} checked={!!conflicts.mine[i]} onChange={() => setConflicts({ ...conflicts, mine: { ...conflicts.mine, [i]: true } })} />
                        {c.seu || "(vazio)"}
                      </label>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="st-btn st-btn--primary" onClick={applyConflicts}>
            Aplicar escolhas
          </button>
        </div>
      )}
    </section>
  );
}
