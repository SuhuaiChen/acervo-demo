import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { CLASSES, CLASS_BY_CODE, type ColorCode } from "../lib/catalog";
import { normalize, tokenize } from "../lib/search";
import {
  CHANGE_LABEL, FIELDS, LANGUAGE_CODES, SECTION_CODES, addRecord, allRecords, buildExport, changeLogCsv, compare, currentValues,
  emptyState, exportName, isChecked, isEdited, loadWorkbook, mergeProgress, parseProgress, progressFile, resetRecord,
  resolveConflict, setChecked, setField, validate,
  type Conflict, type EditState, type FieldKey, type LoadedWorkbook, type StaffRecord,
} from "./model";
import { DEMO_URL, recomecarDemo } from "../demo/chave";
import { fetchSheet, keepSheetValue, loadedFromSheet, rebaseAdded, removeCover, removeFromSheet, sendCover, shrinkPhoto } from "./planilha";
import { ConnectForm, SheetPanel, forgetKey, readAccessLink, siteSheetUrl, storageName, type Connection } from "./SheetSync";
import { SITE } from "../lib/site";

const STORAGE_PREFIX = storageName("revisao:");

function download(bytes: Uint8Array | string, name: string, type: string) {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s;)]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer">
            {p}
          </a>
        ) : (
          p
        ),
      )}
    </>
  );
}

function Swatch({ code }: { code: string | null }) {
  const cls = code ? CLASS_BY_CODE[code as ColorCode] : null;
  return (
    <span className={`st-swatch ${cls ? "" : "st-swatch--none"}`} data-cor={cls ? cls.code : "none"} title={cls ? `${cls.code}: ${cls.colorName}` : "sem cor"} />
  );
}

// ------------------------------------------------------------------ open screen

function OpenScreen({ onLoaded, onConnected }: { onLoaded: (l: LoadedWorkbook) => void; onConnected: (l: LoadedWorkbook, c: Connection) => void }) {
  const [main, setMain] = useState<File | null>(null);
  const [raw, setRaw] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mainId = useId();
  const rawId = useId();
  // undefined while looking for the site's sheet
  const [siteUrl, setSiteUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let off = false;
    siteSheetUrl().then((u) => !off && setSiteUrl(u));
    return () => {
      off = true;
    };
  }, []);

  const open = async () => {
    if (!main) return;
    setBusy(true);
    setError(null);
    try {
      const bytes = new Uint8Array(await main.arrayBuffer());
      const rawBytes = raw ? new Uint8Array(await raw.arrayBuffer()) : undefined;
      onLoaded(await loadWorkbook(bytes, main.name, rawBytes, raw?.name));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="st-open">
      <h1>Revisão do catálogo</h1>
      <p className="st-lede">Corrija os livros do catálogo e cadastre livros novos. Funciona no celular.</p>
      {siteUrl === undefined ? (
        <p className="st-connect st-connect--busy" role="status">
          <span className="st-spinner keep-motion" aria-hidden="true" />
          Preparando…
        </p>
      ) : siteUrl === null && SITE.demonstracao && !accessLink ? (
        <DemoStart onConnected={onConnected} />
      ) : (
        <ConnectForm onConnected={onConnected} siteUrl={siteUrl} />
      )}
      <details className="st-offline">
        <summary>Trabalhar com um arquivo .xlsx, sem internet</summary>
        <p>
          O arquivo fica neste computador: não é enviado para a internet e o original não é alterado. No final, você baixa uma
          cópia revisada.
        </p>
        <div className="st-open__files">
          <div className="st-file">
            <label htmlFor={mainId}>Planilha do catálogo (.xlsx)</label>
            <p>Com as abas Catálogo, Revisão humana e Fontes e critérios.</p>
            <input id={mainId} type="file" accept=".xlsx" onChange={(e) => setMain(e.target.files?.[0] ?? null)} />
          </div>
          <div className="st-file">
            <label htmlFor={rawId}>Planilha original, antes do preenchimento (opcional)</label>
            <p>Serve para comparar o que foi preenchido em cada livro.</p>
            <input id={rawId} type="file" accept=".xlsx" onChange={(e) => setRaw(e.target.files?.[0] ?? null)} />
          </div>
        </div>
        {error && (
          <p className="st-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="st-btn" disabled={!main || busy} onClick={open}>
          {busy ? "Abrindo…" : "Abrir o arquivo"}
        </button>
      </details>
    </div>
  );
}

/** The public demo (no sheet configured yet): opens the pretend sheet that lives in this browser. */
function DemoStart({ onConnected }: { onConnected: (l: LoadedWorkbook, c: Connection) => void }) {
  const [error, setError] = useState<string | null>(null);
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current) return;
    tried.current = true;
    fetchSheet(DEMO_URL, "demo")
      .then((data) => onConnected(loadedFromSheet(DEMO_URL, data), { url: DEMO_URL, chave: "demo" }))
      .catch((e) => setError(errorText(e)));
  }, [onConnected]);
  return error ? (
    <p className="st-error" role="alert">
      {error}
    </p>
  ) : (
    <p className="st-connect st-connect--busy" role="status">
      <span className="st-spinner keep-motion" aria-hidden="true" />
      Abrindo a planilha de demonstração…
    </p>
  );
}

/** Shown on every screen of the demo, so nobody mistakes it for the library's real sheet. */
function DemoBanner() {
  return (
    <div className="st-demo" role="note">
      <p>
        <strong>Demonstração.</strong> Esta planilha de exemplo só existe neste aparelho: mude um livro, toque em Enviar e
        veja a mudança no site. Nada é enviado para a biblioteca.
      </p>
      <button type="button" className="st-btn st-btn--link" onClick={recomecarDemo}>
        Recomeçar a demonstração
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ record detail

/** What a book page can do straight on the Google Sheet (photo, removal). */
interface SheetOps {
  conn: Connection;
  loaded: LoadedWorkbook;
  reload: () => Promise<void>;
  onRemoved: (row: number, titulo: string) => void;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function CoverPhoto({ rec, ops }: { rec: StaffRecord; ops: SheetOps }) {
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof shrinkPhoto>> | null>(null);
  const [onlyCover, setOnlyCover] = useState(false);
  const [busy, setBusy] = useState<"lendo" | "enviando" | "tirando" | null>(null);
  const [msg, setMsg] = useState<ReactNode>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const inputId = useId();
  const checkId = useId();
  const current = ops.loaded.planilha?.capas[rec.row];
  const ref = { linha: rec.row, tituloAntes: rec.original.titulo ?? "" };

  if (rec.isNew) {
    return (
      <section className="st-photo" aria-label="Foto da capa">
        <h3>Foto da capa</h3>
        <p className="st-muted">Primeiro envie este livro novo para a planilha. Depois dá para tirar a foto da capa.</p>
      </section>
    );
  }

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy("lendo");
    setMsg(null);
    try {
      setPhoto(await shrinkPhoto(file));
      setOnlyCover(false);
    } catch (e) {
      setMsg(<span className="st-error">{errorText(e)}</span>);
    } finally {
      setBusy(null);
    }
  };
  const send = async () => {
    if (!photo) return;
    setBusy("enviando");
    setMsg(null);
    try {
      await sendCover(ops.conn.url, ops.conn.chave, ref, photo);
      await ops.reload();
      setPhoto(null);
      setMsg("Foto enviada. Ela aparece no site em até um minuto.");
    } catch (e) {
      setMsg(<span className="st-error">{errorText(e)} A foto não foi enviada.</span>);
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    setBusy("tirando");
    setMsg(null);
    try {
      await removeCover(ops.conn.url, ops.conn.chave, ref);
      await ops.reload();
      setConfirmRemove(false);
      setMsg("Foto tirada do site.");
    } catch (e) {
      setMsg(<span className="st-error">{errorText(e)}</span>);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="st-photo" aria-label="Foto da capa">
      <h3>Foto da capa</h3>
      {photo ? (
        <>
          <img className="st-photo__img" src={photo.preview} alt="Foto escolhida, ainda não enviada" />
          <label className="st-check" htmlFor={checkId}>
            <input id={checkId} type="checkbox" checked={onlyCover} onChange={(e) => setOnlyCover(e.target.checked)} />
            A foto mostra só a capa do livro, sem pessoas
          </label>
          <div className="st-bar__actions">
            <button type="button" className="st-btn st-btn--add" onClick={send} disabled={!onlyCover || !!busy}>
              {busy === "enviando" ? "Enviando a foto…" : "Enviar a foto"}
            </button>
            <button type="button" className="st-btn st-btn--link" onClick={() => setPhoto(null)} disabled={!!busy}>
              Cancelar
            </button>
          </div>
          <p className="st-muted">A foto aparece no site assim que for enviada. Se algo estiver errado, dá para trocar ou tirar depois.</p>
        </>
      ) : (
        <>
          {current ? (
            <img className="st-photo__img" src={current} alt={`Foto da capa de ${rec.original.titulo ?? "este livro"} que está no site`} referrerPolicy="no-referrer" />
          ) : (
            <p className="st-muted">Este livro ainda não tem foto da equipe. O celular pergunta se você quer usar a câmera ou uma foto que já está no aparelho. Fotografe só a capa, de frente e com boa luz.</p>
          )}
          <div className="st-bar__actions">
            <label className="st-btn st-btn--add st-photo__pick" htmlFor={inputId}>
              {busy === "lendo" ? "Preparando a foto…" : current ? "Trocar a foto" : "Adicionar foto da capa"}
              <input id={inputId} className="visually-hidden" type="file" accept="image/*" disabled={!!busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {current && !confirmRemove && (
              <button type="button" className="st-btn st-btn--link" onClick={() => setConfirmRemove(true)} disabled={!!busy}>
                Tirar a foto do site
              </button>
            )}
          </div>
          {current && confirmRemove && (
            <div className="st-confirm">
              <p>Tirar esta foto do site? O livro volta a aparecer com a capa da internet ou com o aviso “Capa ainda não disponível”.</p>
              <div className="st-bar__actions">
                <button type="button" className="st-btn st-btn--danger" onClick={remove} disabled={!!busy}>
                  {busy === "tirando" ? "Tirando…" : "Tirar a foto"}
                </button>
                <button type="button" className="st-btn st-btn--link" onClick={() => setConfirmRemove(false)} disabled={!!busy}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {msg && (
        <p className="st-note" role="status">
          {msg}
        </p>
      )}
    </section>
  );
}

function RemoveBook({ rec, ops }: { rec: StaffRecord; ops: SheetOps }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titulo = rec.original.titulo ?? "";
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await removeFromSheet(ops.conn.url, ops.conn.chave, { linha: rec.row, tituloAntes: titulo });
      ops.onRemoved(rec.row, titulo);
      await ops.reload();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <section className="st-remove" aria-label="Retirar do acervo">
      {!open ? (
        <button type="button" className="st-btn st-btn--link" onClick={() => setOpen(true)}>
          Retirar do acervo
        </button>
      ) : (
        <div className="st-confirm">
          <p>
            <strong>Retirar “{titulo}” do acervo?</strong> O livro sai do site em até um minuto e a linha {rec.row} fica vazia na
            planilha. Use quando o livro foi doado, perdido ou cadastrado duas vezes.
          </p>
          <p className="st-muted">Dá para recuperar pela planilha: Arquivo › Histórico de versões.</p>
          {error && (
            <p className="st-error" role="alert">
              {error}
            </p>
          )}
          <div className="st-bar__actions">
            <button type="button" className="st-btn st-btn--danger" onClick={remove} disabled={busy}>
              {busy ? "Retirando…" : "Retirar do acervo"}
            </button>
            <button type="button" className="st-btn st-btn--link" onClick={() => setOpen(false)} disabled={busy}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Field({ rec, state, k, onChange, issues }: { rec: StaffRecord; state: EditState; k: FieldKey; onChange: (k: FieldKey, v: string) => void; issues: string[] }) {
  const f = FIELDS.find((x) => x.key === k)!;
  const id = useId();
  const edited = !rec.isNew && k in (state.edits[rec.row] ?? {});
  const value = state.edits[rec.row]?.[k] ?? rec.original[k] ?? "";
  const common = {
    id,
    // trim when leaving the field (while typing, spaces between words must be kept)
    onBlur: () => value !== value.trim() && onChange(k, value.trim()),
    "aria-invalid": issues.length ? true : undefined,
    "aria-describedby": issues.length ? `${id}-msg` : undefined,
  };
  let input: ReactNode;
  if (k === "idioma" || k === "setor") {
    const options = k === "idioma" ? LANGUAGE_CODES : SECTION_CODES;
    const known = value in options;
    input = (
      <select {...common} value={value} onChange={(e) => onChange(k, e.target.value)}>
        {!known && <option value={value}>{value} (fora da lista)</option>}
        {Object.entries(options).map(([code, label]) => (
          <option key={code} value={code}>
            {code ? `${code}: ${label}` : label}
          </option>
        ))}
      </select>
    );
  } else if (k === "assunto" || k === "titulo") {
    input = <textarea {...common} rows={k === "titulo" ? 2 : 2} value={value} onChange={(e) => onChange(k, e.target.value)} />;
  } else {
    input = <input {...common} type="text" value={value} inputMode={k === "ano" ? "numeric" : undefined} onChange={(e) => onChange(k, e.target.value)} />;
  }
  return (
    <div className={`st-field st-field--${k} ${edited ? "is-edited" : ""}`}>
      <label htmlFor={id}>
        {f.label}
        {edited && <span className="st-tag st-tag--edit">editado</span>}
      </label>
      {input}
      {edited && <span className="st-field__was">Na planilha: {rec.original[k] ?? "(vazio)"}</span>}
      {issues.length > 0 && (
        <span id={`${id}-msg`} className="st-field__msg">
          {issues.join(" ")}
        </span>
      )}
    </div>
  );
}

function Detail({ rec, state, setState, onPrev, onNext, position, sheet, ops, setorOk = true }: {
  /** false when the sheet has no "Setor (opcional)" column */
  setorOk?: boolean;
  rec: StaffRecord; state: EditState; setState: (s: EditState) => void; onPrev?: () => void; onNext?: () => void; position: string; sheet: boolean;
  /** present when connected to the Google Sheet */
  ops?: SheetOps;
}) {
  const v = currentValues(rec, state);
  const issues = validate(rec, state);
  const issuesFor = (k: FieldKey) => issues.filter((i) => i.field === k).map((i) => i.message);
  const change = (k: FieldKey, val: string) => setState(setField(state, rec, k, val));
  const checked = isChecked(rec, state);
  const cdEdited = "cdd" in (state.edits[rec.row] ?? {});
  const cls = v.cor ? CLASS_BY_CODE[v.cor as ColorCode] : null;
  const headingRef = useRef<HTMLHeadingElement>(null);

  return (
    <article className="st-detail" aria-labelledby="st-detail-title">
      <div className="st-detail__nav">
        <span>{position}</span>
        <span>
          <button type="button" className="st-btn st-btn--small" onClick={onPrev} disabled={!onPrev}>
            Anterior
          </button>
          <button type="button" className="st-btn st-btn--small" onClick={onNext} disabled={!onNext}>
            Próximo
          </button>
        </span>
      </div>
      <h2 id="st-detail-title" ref={headingRef} tabIndex={-1}>
        <span className="st-detail__row">
          {rec.isNew ? (sheet ? "Livro novo: entra na planilha quando você enviar" : "Livro novo: entra na planilha quando você baixar") : `Linha ${rec.row} da planilha`}
        </span>
        {v.titulo || "(sem título)"}
      </h2>
      <p className="st-detail__meta">{v.recipiente ? `Guardado em: ${v.recipiente}` : "Recipiente não informado"}</p>

      {rec.review && (
        <section className={`st-review ${checked ? "is-done" : ""}`} aria-label="Conferência com o livro em mãos">
          <h3>O que conferir</h3>
          <p>{rec.review.instructions ?? "Sem instrução registrada."}</p>
          <label className="st-check">
            <input type="checkbox" checked={checked} onChange={(e) => setState(setChecked(state, rec, e.target.checked))} />
            Conferido com o livro em mãos
          </label>
        </section>
      )}

      {issues.some((i) => !i.field || i.field === "cor") && (
        <ul className="st-issues">
          {issues
            .filter((i) => !i.field || i.field === "cor")
            .map((i) => (
              <li key={i.message} className={`st-issue st-issue--${i.level}`}>
                {i.message}
              </li>
            ))}
        </ul>
      )}

      <form className="st-form" onSubmit={(e) => e.preventDefault()}>
        {(["titulo", "autor", "editora", "cdd", "notacao", "idioma", "assunto", "setor", "ano", "exemplar", "recipiente"] as FieldKey[])
          .filter((k) => k !== "setor" || setorOk)
          .map((k) => (
          <Field key={k} rec={rec} state={state} k={k} onChange={change} issues={issuesFor(k)} />
        ))}
        <div className="st-field st-field--cor">
          <span className="st-field__label">Cor da etiqueta</span>
          <span className="st-cor">
            <Swatch code={v.cor} />
            {cls ? `${cls.code}: ${cls.colorName} (${cls.name})` : "sem cor: CDD ausente ou inválida"}
          </span>
          <span className="st-field__was">{cdEdited ? `Calculada pela nova CDD. Na planilha: ${rec.original.cor ?? "(vazio)"}` : "Segue o 1º algarismo da CDD."}</span>
        </div>
      </form>

      {ops && <CoverPhoto key={`foto-${rec.row}`} rec={rec} ops={ops} />}

      {isEdited(rec, state) && (
        <button type="button" className="st-btn st-btn--link" onClick={() => setState(resetRecord(state, rec))}>
          {rec.isNew ? "Remover este livro novo" : "Desfazer as alterações desta linha"}
        </button>
      )}

      {!rec.isNew && <details className="st-compare">
        <summary>Comparar com a planilha original</summary>
        {!rec.raw && <p className="st-muted">Abra também a planilha original para ver o que foi preenchido em cada campo.</p>}
        <table>
          <thead>
            <tr>
              <th scope="col">Campo</th>
              {rec.raw && <th scope="col">Original</th>}
              <th scope="col">Planilha aberta</th>
              <th scope="col">Atual</th>
            </tr>
          </thead>
          <tbody>
            {FIELDS.map((f) => {
              const a = rec.raw?.[f.key] ?? null;
              const b = rec.original[f.key];
              const c = v[f.key];
              const enrich = rec.raw ? compare(a, b) : "igual";
              const mine = compare(b, c);
              if (rec.raw && enrich === "igual" && mine === "igual" && !b) return null;
              return (
                <tr key={f.key}>
                  <th scope="row">{f.label}</th>
                  {rec.raw && <td className={`st-c st-c--${enrich}`}>{a ?? <span className="st-muted">vazio</span>}</td>}
                  <td className={`st-c ${rec.raw ? `st-c--${enrich}` : ""}`}>
                    {b ?? <span className="st-muted">vazio</span>}
                    {rec.raw && enrich !== "igual" && <span className="st-tag">{CHANGE_LABEL[enrich]}</span>}
                  </td>
                  <td className={`st-c ${mine !== "igual" ? "st-c--edit" : ""}`}>
                    {mine === "igual" ? <span className="st-muted">=</span> : c ?? <span className="st-muted">vazio</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rec.formulaN && <p className="st-muted">Etiqueta (coluna N) usa a fórmula ={rec.formulaN} e é recalculada pelo Excel.</p>}
      </details>}

      {rec.source && (
        <details className="st-source">
          <summary>De onde vieram os dados</summary>
          <dl>
            {rec.source.confianca && (
              <>
                <dt>Confiança</dt>
                <dd>{rec.source.confianca}</dd>
              </>
            )}
            {rec.source.entrada && (
              <>
                <dt>Entrada da notação</dt>
                <dd>
                  {rec.source.entrada}
                  {rec.source.linhaCutter && ` (tabela Cutter: ${rec.source.linhaCutter})`}
                </dd>
              </>
            )}
          </dl>
          {rec.source.evidencia && (
            <p className="st-evidence">
              <Linkified text={rec.source.evidencia} />
            </p>
          )}
        </details>
      )}

      {ops && !rec.isNew && <RemoveBook key={`retirar-${rec.row}`} rec={rec} ops={ops} />}
    </article>
  );
}

// ------------------------------------------------------------------ main workspace

type Status = "todos" | "conferir" | "pendentes" | "conferidos" | "editados" | "erros" | "avisos";
const STATUS_LABEL: Record<Status, string> = {
  todos: "Todos os livros",
  conferir: "Para conferir com o livro em mãos",
  pendentes: "Ainda falta conferir",
  conferidos: "Já conferidos",
  editados: "Que eu alterei",
  erros: "Com erro",
  avisos: "Com aviso",
};

function Workspace({ loaded, onClose, conn, onReload }: { loaded: LoadedWorkbook; onClose: () => void; conn?: Connection; onReload?: (l: LoadedWorkbook) => void }) {
  const storageKey = STORAGE_PREFIX + loaded.fingerprint;
  const sheet = !!(loaded.planilha && conn);
  const [state, setStateRaw] = useState<EditState>(() => {
    try {
      const saved = localStorage.getItem(storageKey) ?? localStorage.getItem(`sonhe-revisao:${loaded.fingerprint}`);
      const restoredState: EditState = saved ? { ...emptyState(), ...JSON.parse(saved) } : emptyState();
      // books added before a reload keep numbers after the sheet's current last row
      return loaded.planilha ? rebaseAdded(loaded, restoredState) : restoredState;
    } catch {
      return emptyState();
    }
  });
  const restored = useRef(Object.keys(state.edits).length + Object.keys(state.checked).length);
  const backupKey = storageKey + ":copia";
  const [lastBackup, setLastBackup] = useState<string | null>(() => localStorage.getItem(backupKey));
  const [conflicts, setConflicts] = useState<{ list: Conflict[]; useTheirs: Record<number, boolean> } | null>(null);
  const [progressMsg, setProgressMsg] = useState<ReactNode>(null);
  const progressInput = useRef<HTMLInputElement>(null);
  const records = useMemo(() => allRecords(loaded, state), [loaded, state]);

  useEffect(() => {
    // ask the browser not to evict this site's storage under pressure (no prompt in most browsers)
    navigator.storage?.persist?.().catch(() => undefined);
  }, []);

  // Changes made after the last file saved (progress .json or revised spreadsheet) exist only in this browser:
  // warn before the tab is closed.
  const unsavedToFile = Object.values(state.changedAt).some((t) => !lastBackup || t > lastBackup);
  useEffect(() => {
    if (!unsavedToFile) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsavedToFile]);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [storageError, setStorageError] = useState(false);
  const setState = (s: EditState) => setStateRaw(s);

  useEffect(() => {
    try {
      const empty = !Object.keys(state.edits).length && !Object.keys(state.checked).length && !state.added.length;
      if (empty) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(state));
      setSavedAt(new Date());
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [state, storageKey]);

  const [q, setQ] = useState("");
  const [container, setContainer] = useState("");
  const [color, setColor] = useState("");
  const [section, setSection] = useState("");
  const [status, setStatus] = useState<Status>("todos");
  const [selected, setSelected] = useState<number | null>(null);
  const [exportMsg, setExportMsg] = useState<ReactNode>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const containers = useMemo(
    () => [...new Set(records.map((r) => currentValues(r, state).recipiente ?? ""))].sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true })),
    [records, state],
  );

  const issuesByRow = useMemo(() => new Map(records.map((r) => [r.row, validate(r, state)])), [records, state]);

  const filtered = useMemo(() => {
    const tokens = tokenize(q);
    return records.filter((r) => {
      const v = currentValues(r, state);
      if (tokens.length) {
        const hay = normalize([v.titulo, v.autor, v.editora, v.assunto, v.cdd, v.notacao, String(r.row)].join(" "));
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      if (container && (v.recipiente ?? "") !== container) return false;
      if (color && (v.cor ?? "nenhum") !== color) return false;
      if (section && ((v.setor ?? "").trim() || "nenhum") !== section) return false;
      const issues = issuesByRow.get(r.row)!;
      switch (status) {
        case "conferir": return !!r.review;
        case "pendentes": return !!r.review && !isChecked(r, state);
        case "conferidos": return !!r.review && isChecked(r, state);
        case "editados": return isEdited(r, state);
        case "erros": return issues.some((i) => i.level === "erro");
        case "avisos": return issues.some((i) => i.level === "aviso");
        default: return true;
      }
    });
  }, [records, state, q, container, color, section, status, issuesByRow]);

  const reviewTotal = loaded.records.filter((r) => r.review).length;
  const reviewDone = loaded.records.filter((r) => r.review && isChecked(r, state)).length;
  const editedCount = records.filter((r) => isEdited(r, state)).length;
  const errorCount = [...issuesByRow.values()].filter((l) => l.some((i) => i.level === "erro")).length;
  const warnCount = [...issuesByRow.values()].filter((l) => l.some((i) => i.level === "aviso")).length;

  const rec = selected !== null ? records.find((r) => r.row === selected) ?? null : null;
  const idx = rec ? filtered.findIndex((r) => r.row === rec.row) : -1;
  const select = (row: number | null) => {
    setSelected(row);
    requestAnimationFrame(() => document.getElementById("st-detail-title")?.focus());
  };

  const saveProgress = () => {
    download(progressFile(loaded, state), exportName(loaded.fileName, "json").replace("_alteracoes_", "_progresso_"), "application/json");
    const now = new Date().toISOString();
    localStorage.setItem(backupKey, now);
    setLastBackup(now);
  };

  const loadProgress = async (file: File) => {
    try {
      const theirs = parseProgress(await file.text(), loaded);
      const { state: merged, conflicts: list, renumbered } = mergeProgress(loaded, state, theirs.estado);
      setState(merged);
      setConflicts(list.length ? { list, useTheirs: {} } : null);
      setProgressMsg(
        <>
          <strong>Progresso de “{file.name}” juntado.</strong>{" "}
          {list.length ? `${list.length} campo(s) foram alterados de formas diferentes: escolha abaixo qual valor manter.` : "Nenhum conflito."}
          {renumbered > 0 && ` ${renumbered} livro(s) novo(s) recebeu(ram) outro número de linha para não sobrescrever os seus.`}
        </>,
      );
    } catch (e) {
      setProgressMsg(<span className="st-error">{e instanceof Error ? e.message : String(e)}</span>);
    }
  };

  const applyConflicts = () => {
    if (!conflicts) return;
    let next = state;
    conflicts.list.forEach((c, i) => (next = resolveConflict(next, c, !!conflicts.useTheirs[i])));
    setState(next);
    setConflicts(null);
    setProgressMsg("Escolhas aplicadas.");
  };

  const ops: SheetOps | undefined =
    sheet && conn && onReload
      ? {
          conn,
          loaded,
          reload: async () => {
            const fresh = loadedFromSheet(conn.url, await fetchSheet(conn.url, conn.chave));
            onReload(fresh);
            setStateRaw((s) => rebaseAdded(fresh, s));
          },
          onRemoved: (row, titulo) => {
            setStateRaw((s) => keepSheetValue(s, { linha: row, campo: "linha", seu: "", planilha: "" }));
            setSelected(null);
            setExportMsg(<><strong>“{titulo}” foi retirado do acervo.</strong> Ele sai do site em até um minuto.</>);
          },
        }
      : undefined;

  const addBook = () => {
    const { state: next, row } = addRecord(loaded, state, container);
    setState(next);
    setStatus("todos");
    setQ("");
    select(row);
  };

  const doExport = () => {
    const result = buildExport(loaded, state);
    download(result.bytes, exportName(loaded.fileName), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const now = new Date().toISOString();
    localStorage.setItem(backupKey, now);
    setLastBackup(now);
    setExportMsg(
      <>
        <strong>Planilha revisada baixada</strong> ({exportName(loaded.fileName)}): {result.cells} célula(s) alterada(s); o resto da
        planilha foi copiado sem mudanças. Guarde também o registro de alterações.
        {result.warnings.length > 0 && (
          <ul>
            {result.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </>,
    );
  };

  return (
    <div className="st-work">
      <header className="st-bar">
        <div className="st-bar__file">
          <strong>{loaded.fileName}</strong>
          <span className="st-local" role="status">
            {storageError
              ? sheet
                ? "Não foi possível salvar neste navegador: envie as alterações para a planilha para não perdê-las."
                : "Não foi possível salvar neste navegador: exporte a planilha para não perder as alterações."
              : conn?.url === DEMO_URL
                ? "Planilha de exemplo, só deste aparelho. O que você altera fica guardado aqui até você tocar em Enviar."
                : sheet
                ? "Conectado à planilha Google. O que você altera fica guardado neste aparelho até você enviar."
                : `Alterações salvas só neste navegador${savedAt ? ` (${savedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })})` : ""}. Não são enviadas a ninguém e não mudam o site.`}
          </span>
        </div>
        <div className="st-bar__actions">
          {!sheet && (
            <button type="button" className="st-btn st-btn--primary" onClick={doExport} disabled={!editedCount}>
              Baixar planilha revisada
            </button>
          )}
          {!sheet && (
            <button type="button" className="st-btn" onClick={() => download(changeLogCsv(loaded, state), exportName(loaded.fileName, "csv"), "text/csv;charset=utf-8")} disabled={!editedCount}>
              Baixar registro de alterações
            </button>
          )}
          {conn?.url !== DEMO_URL && (
            <button type="button" className="st-btn st-btn--link" onClick={onClose}>
              {sheet ? "Sair" : "Trocar planilha"}
            </button>
          )}
        </div>
      </header>

      {sheet && conn && onReload && (
        <SheetPanel
          loaded={loaded}
          state={state}
          setState={setState}
          conn={conn}
          pending={editedCount}
          onReload={onReload}
          onSent={() => {
            restored.current = 0;
            const now = new Date().toISOString();
            localStorage.setItem(backupKey, now);
            setLastBackup(now);
          }}
        />
      )}
      {!sheet && <section className="st-progress" aria-label="Cópia de segurança e trabalho em equipe">
        <p>
          <strong>Progresso:</strong>{" "}
          {lastBackup
            ? `última cópia de segurança em ${new Date(lastBackup).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.`
            : "ainda sem cópia de segurança."}{" "}
          {unsavedToFile && <strong>Há alterações que ainda não estão em nenhum arquivo. </strong>}
          Salve o progresso em um arquivo para não perder o trabalho se os dados do navegador forem apagados, ou para juntar com o
          de outra pessoa que revisou a mesma planilha.
        </p>
        <div className="st-bar__actions">
          <button type="button" className="st-btn" onClick={saveProgress} disabled={!editedCount}>
            Salvar progresso (.json)
          </button>
          <button type="button" className="st-btn" onClick={() => progressInput.current?.click()}>
            Juntar progresso de outra pessoa
          </button>
          <input
            ref={progressInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadProgress(f);
              e.target.value = "";
            }}
          />
        </div>
        {progressMsg && (
          <div className="st-note" role="status">
            {progressMsg}
          </div>
        )}
        {conflicts && (
          <div className="st-conflicts">
            <table>
              <thead>
                <tr>
                  <th scope="col">Linha</th>
                  <th scope="col">Campo</th>
                  <th scope="col">Seu valor</th>
                  <th scope="col">Valor recebido</th>
                </tr>
              </thead>
              <tbody>
                {conflicts.list.map((c, i) => (
                  <tr key={`${c.row}-${c.field}`}>
                    <td>{c.row}</td>
                    <td>{c.field === "conferido" ? "Conferido?" : FIELDS.find((f) => f.key === c.field)?.label}</td>
                    <td>
                      <label className="st-check">
                        <input type="radio" name={`cf-${i}`} checked={!conflicts.useTheirs[i]} onChange={() => setConflicts({ ...conflicts, useTheirs: { ...conflicts.useTheirs, [i]: false } })} />
                        {c.mine || "(vazio)"}
                      </label>
                    </td>
                    <td>
                      <label className="st-check">
                        <input type="radio" name={`cf-${i}`} checked={!!conflicts.useTheirs[i]} onChange={() => setConflicts({ ...conflicts, useTheirs: { ...conflicts.useTheirs, [i]: true } })} />
                        {c.theirs || "(vazio)"}
                      </label>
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
      </section>}

      {restored.current > 0 && (
        <p className="st-note" role="status">
          {restored.current === 1 ? "1 alteração que você fez antes neste aparelho foi recuperada." : `${restored.current} alterações que você fez antes neste aparelho foram recuperadas.`}
        </p>
      )}
      {exportMsg && (
        <div className="st-note st-note--ok" role="status">
          {exportMsg}
        </div>
      )}

      <section className="st-summary" aria-label="Resumo">
        <p className="st-summary__line">
          {records.length} livros. Conferidos: {reviewDone} de {reviewTotal}.
          {errorCount > 0 && <strong> Com erro: {errorCount}.</strong>}
        </p>
        <dl>
          <div><dt>Livros</dt><dd>{records.length}</dd></div>
          <div><dt>Recipientes</dt><dd>{containers.length}</dd></div>
          <div><dt>Conferidos</dt><dd>{reviewDone} de {reviewTotal}</dd></div>
          <div><dt>Alterados</dt><dd>{editedCount}</dd></div>
          <div><dt>Com erros</dt><dd>{errorCount}</dd></div>
          <div><dt>Com avisos</dt><dd>{warnCount}</dd></div>
        </dl>
        {loaded.problems.length > 0 && (
          <ul className="st-issues">
            {loaded.problems.map((p) => (
              <li key={p} className="st-issue st-issue--aviso">
                {p}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="st-filters" role="search">
        <label>
          <span>Buscar</span>
          <input type="search" value={q} placeholder="Título, autor, CDD ou linha" enterKeyHint="search" onChange={(e) => setQ(e.target.value)} />
        </label>
        <label>
          <span>Mostrar</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
            {Object.entries(STATUS_LABEL).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </label>
        <details className="st-more" open={!!(container || color || section)}>
          <summary>Mais filtros{[container, color, section].filter(Boolean).length ? ` (${[container, color, section].filter(Boolean).length})` : ""}</summary>
          <div className="st-more__body">
        <label>
          <span>Recipiente</span>
          <select value={container} onChange={(e) => setContainer(e.target.value)}>
            <option value="">Todos</option>
            {containers.map((c) => (
              <option key={c} value={c}>{c || "(vazio)"}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Cor / CDD</span>
          <select value={color} onChange={(e) => setColor(e.target.value)}>
            <option value="">Todas</option>
            {CLASSES.map((c) => (
              <option key={c.code} value={c.code}>{c.code}: {c.name} ({c.range})</option>
            ))}
            <option value="nenhum">Sem cor (CDD inválida)</option>
          </select>
        </label>
        <label>
          <span>Setor</span>
          <select value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(SECTION_CODES).filter(([k]) => k).map(([k, l]) => (
              <option key={k} value={k}>{k}: {l}</option>
            ))}
            <option value="nenhum">Sem setor</option>
          </select>
        </label>
          </div>
        </details>
      </div>

      <div className={`st-main ${rec ? "has-detail" : ""}`}>
        <div className="st-list">
          <div className="st-listhead">
            <p className="st-count" aria-live="polite">{filtered.length === 1 ? "1 livro" : `${filtered.length} livros`}</p>
            <button type="button" className="st-btn st-btn--add" onClick={addBook}>
              Cadastrar livro novo
            </button>
          </div>
          {filtered.length === 0 ? (
            <p className="st-muted">Nenhum livro com esses filtros. Mude a situação ou apague a busca.</p>
          ) : (
            <table className="st-table">
              <thead>
                <tr>
                  <th scope="col">Linha</th>
                  <th scope="col">Título e autor</th>
                  <th scope="col">CDD</th>
                  <th scope="col">Situação</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const v = currentValues(r, state);
                  const issues = issuesByRow.get(r.row)!;
                  return (
                    <tr key={r.row} className={r.row === selected ? "is-selected" : ""}>
                      <td className="st-num">{r.row}</td>
                      <td>
                        <button type="button" className="st-rowbtn" onClick={() => select(r.row)} aria-current={r.row === selected ? "true" : undefined}>
                          <span className="st-rowbtn__title">{v.titulo || "(sem título)"}</span>
                          <span className="st-rowbtn__author">{v.autor ?? "Autor não informado"}</span>
                        </button>
                      </td>
                      <td className="st-nowrap">
                        <Swatch code={v.cor} /> {v.cdd ?? <span className="st-muted">sem CDD</span>}
                      </td>
                      <td>
                        <div className="st-badges">
                        {r.review && (isChecked(r, state) ? <span className="st-tag st-tag--ok">conferido</span> : <span className="st-tag st-tag--todo">conferir</span>)}
                        {r.isNew ? <span className="st-tag st-tag--edit">novo</span> : isEdited(r, state) && <span className="st-tag st-tag--edit">editado</span>}
                        {issues.some((i) => i.level === "erro") && <span className="st-tag st-tag--err">erro</span>}
                        {!issues.some((i) => i.level === "erro") && issues.some((i) => i.level === "aviso") && <span className="st-tag">aviso</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="st-side">
          {rec ? (
            <>
              <button type="button" className="st-btn st-back" onClick={() => setSelected(null)}>
                Voltar à lista
              </button>
              <Detail
                setorOk={loaded.setorOk !== false}
                ops={ops}
                sheet={sheet}
                rec={rec}
                state={state}
                setState={setState}
                position={idx >= 0 ? `${idx + 1} de ${filtered.length} na lista` : "fora dos filtros atuais"}
                onPrev={idx > 0 ? () => select(filtered[idx - 1].row) : undefined}
                onNext={idx >= 0 && idx < filtered.length - 1 ? () => select(filtered[idx + 1].row) : undefined}
              />
            </>
          ) : (
            <p className="st-muted st-pick">Escolha um registro na lista para ver e editar os dados.</p>
          )}
        </div>
      </div>

      <footer className="st-foot">
        {confirmDiscard ? (
          <span>
            Apagar todas as alterações ainda guardadas neste aparelho para esta planilha? Isso não pode ser desfeito.{" "}
            <button type="button" className="st-btn st-btn--small st-btn--danger" onClick={() => { setState(emptyState()); setConfirmDiscard(false); restored.current = 0; if (rec?.isNew) setSelected(null); }}>
              Apagar alterações
            </button>{" "}
            <button type="button" className="st-btn st-btn--small" onClick={() => setConfirmDiscard(false)}>Cancelar</button>
          </span>
        ) : (
          <span className="st-bar__actions">
            {sheet && (
              <button type="button" className="st-btn st-btn--link" onClick={() => download(changeLogCsv(loaded, state), exportName(loaded.fileName, "csv"), "text/csv;charset=utf-8")} disabled={!editedCount}>
                Baixar pendentes (.csv)
              </button>
            )}
            <button type="button" className="st-btn st-btn--link" onClick={() => setConfirmDiscard(true)} disabled={!editedCount}>
              Descartar alterações
            </button>
          </span>
        )}
      </footer>
    </div>
  );
}

// read before the first render, so the key is out of the address bar at once
const accessLink = typeof window !== "undefined" ? readAccessLink() : null;
// a link opened in a tab that already shows this page only changes the "#…" part: take the key
// and start again, exactly as if the link had opened a new tab (unsent edits stay on the device)
if (typeof window !== "undefined") window.addEventListener("hashchange", () => readAccessLink() && location.reload());

export function StaffApp() {
  const [loaded, setLoaded] = useState<LoadedWorkbook | null>(null);
  const [conn, setConn] = useState<Connection | undefined>(undefined);
  void accessLink;
  return (
    <>
      <header className="st-top">
        <span className="brand__mark" aria-hidden="true">
          {["AM", "AZ", "VD", "VM"].map((c) => (
            <span key={c} data-cor={c} />
          ))}
        </span>
        <span className="brand__name">{SITE.nome}</span>
        <span className="st-top__sub">Equipe</span>
      </header>
      {conn?.url === DEMO_URL && <DemoBanner />}
      <main className="st-page">{loaded ? (
          <Workspace key={loaded.fingerprint} loaded={loaded} conn={conn} onReload={setLoaded} onClose={() => { if (conn) forgetKey(); setLoaded(null); setConn(undefined); }} />
        ) : (
          <OpenScreen onLoaded={(l) => { setConn(undefined); setLoaded(l); }} onConnected={(l, c) => { setConn(c); setLoaded(l); }} />
        )}</main>
    </>
  );
}
