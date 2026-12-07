// The team tool, connected to the library's Google Sheet (or to the demo's pretend sheet).
// Three things, nothing else: find a book and fix it, register a new book, take a cover photo.
// Every "Salvar" goes straight to the sheet: no drafts kept on the phone, no separate send step.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { CLASS_BY_CODE, CDD_PATTERN, colorForCdd, type ColorCode } from "../lib/catalog";
import { normalize, tokenize } from "../lib/search";
import { SITE } from "../lib/site";
import { CoverPhoto, RemoveBook, errorText, type SheetOps } from "./Acoes";
import {
  cleanIsbn, commonClasses, cutterFor, cutterTableLink, entryName, knownCutter, lookupIsbn, nextCopy, normalizeCdd, notationFrom,
  sameAuthor, sameTitle, subjectFor, titleLetter,
} from "./cadastro";
import {
  type EditState, type FieldKey, type LoadedWorkbook, type StaffRecord,
  LANGUAGE_CODES, SECTION_CODES, addRecord, allRecords, currentValues, emptyState, isChecked, setChecked, setField,
} from "./model";
import {
  type SaveConflict, buildSaveRequest, fetchSheet, keepMyValue, keepSheetValue, labelFor, loadedFromSheet, saveToSheet, stateAfterSave,
} from "./planilha";
import { siteLink, type Connection } from "./SheetSync";

const clean = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim();

/** What is still missing in a book, in the volunteers' words ("" when nothing is). */
function missing(rec: StaffRecord): string {
  if (rec.review && !isChecked(rec, emptyState())) return "conferir com o livro em mãos";
  if (!CDD_PATTERN.test(clean(rec.original.cdd))) return "falta a CDD";
  return "";
}

/** Values as typed (spaces kept while typing), for the inputs; currentValues gives them tidied. */
const typed = (rec: StaffRecord, st: EditState) =>
  new Proxy({} as Record<FieldKey, string>, { get: (_, k: string) => st.edits[rec.row]?.[k as FieldKey] ?? rec.original[k as FieldKey] ?? "" });

function Swatch({ code }: { code: string | null }) {
  const cls = code ? CLASS_BY_CODE[code as ColorCode] : null;
  return <span className={`st-swatch ${cls ? "" : "st-swatch--none"}`} data-cor={cls ? cls.code : "none"} aria-hidden="true" />;
}

type View = { t: "lista" } | { t: "livro"; row: number } | { t: "novo" } | { t: "pronto"; linha: number; id: string; titulo: string };

export function EquipeApp({ loaded, conn, onReload, onExit, demo }: {
  loaded: LoadedWorkbook;
  conn: Connection;
  onReload: (l: LoadedWorkbook) => void;
  onExit: () => void;
  demo: boolean;
}) {
  const [view, setViewRaw] = useState<View>({ t: "lista" });
  const [note, setNote] = useState<ReactNode>(null);
  const setView = (v: View) => {
    setViewRaw(v);
    window.scrollTo(0, 0);
  };

  const reload = async () => {
    const fresh = loadedFromSheet(conn.url, await fetchSheet(conn.url, conn.chave));
    onReload(fresh);
    return fresh;
  };
  // back to the tool after a while (phone in the pocket): show what others changed meanwhile
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const onShow = () => document.visibilityState === "visible" && viewRef.current.t === "lista" && reload().catch(() => undefined);
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const ops: SheetOps = {
    conn,
    loaded,
    reload: async () => {
      await reload();
    },
    onRemoved: (_row, titulo) => {
      setNote(<><strong>“{titulo}” foi retirado do acervo.</strong> Ele sai do site em até um minuto.</>);
      setView({ t: "lista" });
    },
  };
  const back = (msg?: ReactNode) => {
    setNote(msg ?? null);
    setView({ t: "lista" });
  };

  const rec = view.t === "livro" ? loaded.records.find((r) => r.row === view.row) : undefined;
  return (
    <div className="eq">
      {view.t === "lista" && <BookList loaded={loaded} note={note} onOpen={(row) => { setNote(null); setView({ t: "livro", row }); }} onNew={() => { setNote(null); setView({ t: "novo" }); }} />}
      {view.t === "livro" && rec && <BookScreen key={rec.row} rec={rec} loaded={loaded} conn={conn} ops={ops} reload={reload} onBack={back} />}
      {view.t === "livro" && !rec && <Gone onBack={() => back()} />}
      {view.t === "novo" && <NewBook loaded={loaded} conn={conn} reload={reload} onCancel={() => back()} onSaved={(n) => setView({ t: "pronto", ...n })} />}
      {view.t === "pronto" && (
        <Done
          titulo={view.titulo}
          linha={view.linha}
          site={siteLink(loaded, `/livro/${view.id}`)}
          onPhoto={() => setView({ t: "livro", row: view.linha })}
          onAnother={() => setView({ t: "novo" })}
          onList={() => back()}
        />
      )}
      {view.t === "lista" && (
        <footer className="eq-foot">
          {siteLink(loaded) && (
            <a className="st-btn st-btn--link" href={siteLink(loaded)!} target="_blank" rel="noopener noreferrer">
              Ver o site do acervo
            </a>
          )}
          {!demo && (
            <button type="button" className="st-btn st-btn--link" onClick={onExit}>
              Sair deste aparelho
            </button>
          )}
        </footer>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ list

function BookList({ loaded, note, onOpen, onNew }: { loaded: LoadedWorkbook; note: ReactNode; onOpen: (row: number) => void; onNew: () => void }) {
  const todo = useMemo(() => loaded.records.filter((r) => missing(r)), [loaded]);
  const [tab, setTab] = useState<"conferir" | "todos">(() => (todo.length ? "conferir" : "todos"));
  const [q, setQ] = useState("");
  const searchId = useId();
  const list = useMemo(() => {
    const tokens = tokenize(q);
    if (!tokens.length) return tab === "conferir" ? todo : loaded.records;
    return loaded.records.filter((r) => {
      const hay = normalize([r.original.titulo, r.original.autor, r.original.cdd, r.original.editora].join(" "));
      return tokens.every((t) => hay.includes(t));
    });
  }, [q, tab, todo, loaded]);

  return (
    <>
      <button type="button" className="st-btn st-btn--primary st-btn--big" onClick={onNew}>
        Cadastrar livro novo
      </button>
      {note && (
        <p className="st-note st-note--ok" role="status">
          {note}
        </p>
      )}
      <div className="eq-search" role="search">
        <label htmlFor={searchId}>Buscar um livro do acervo</label>
        <input id={searchId} type="search" value={q} placeholder="Título, autor ou CDD" enterKeyHint="search" onChange={(e) => setQ(e.target.value)} />
      </div>
      {!q.trim() && (
        <div className="eq-tabs" role="group" aria-label="Quais livros mostrar">
          <button type="button" aria-pressed={tab === "conferir"} onClick={() => setTab("conferir")}>
            Para conferir ({todo.length})
          </button>
          <button type="button" aria-pressed={tab === "todos"} onClick={() => setTab("todos")}>
            Todos ({loaded.records.length})
          </button>
        </div>
      )}
      {list.length === 0 ? (
        <p className="st-muted eq-empty">
          {q.trim() ? "Nenhum livro com essa busca. Confira a grafia ou busque pelo autor." : "Nada para conferir: todos os livros estão completos."}
        </p>
      ) : (
        <ul className="eq-list" aria-live="polite">
          {list.map((r) => {
            const why = missing(r);
            return (
              <li key={r.row}>
                <button type="button" className="eq-item" onClick={() => onOpen(r.row)}>
                  <Swatch code={colorForCdd(r.original.cdd)} />
                  <span className="eq-item__text">
                    <span className="eq-item__title">{r.original.titulo}</span>
                    <span className="eq-item__sub">
                      {r.original.autor ?? "Autor não informado"}
                      {why && <span className="eq-item__why">, {why}</span>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Gone({ onBack }: { onBack: () => void }) {
  return (
    <section className="eq-screen">
      <p className="st-note">Este livro não está mais na planilha (alguém pode tê-lo retirado).</p>
      <button type="button" className="st-btn" onClick={onBack}>
        Voltar à lista
      </button>
    </section>
  );
}

// ------------------------------------------------------------------ fields

function TextField({ label, value, onChange, help, inputMode, big, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; help?: ReactNode;
  inputMode?: "numeric" | "text"; big?: boolean; placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="st-field">
      <label htmlFor={id}>{label}</label>
      {big ? (
        <textarea id={id} rows={2} value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => value !== value.trim() && onChange(value.trim())} aria-describedby={help ? `${id}-h` : undefined} />
      ) : (
        <input id={id} type="text" value={value} inputMode={inputMode} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onBlur={() => value !== value.trim() && onChange(value.trim())} aria-describedby={help ? `${id}-h` : undefined} />
      )}
      {help && (
        <span id={`${id}-h`} className="st-field__was">
          {help}
        </span>
      )}
    </div>
  );
}

/** CDD: tidied when leaving the field ("B869.3" -> "869.3"), with the label colour it gives. */
function CddField({ value, onChange, help }: { value: string; onChange: (v: string) => void; help?: ReactNode }) {
  const id = useId();
  const cor = colorForCdd(value);
  const cls = cor ? CLASS_BY_CODE[cor] : null;
  return (
    <div className="st-field">
      <label htmlFor={id}>Classificação CDD</label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        placeholder="Ex.: 869.3"
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          const n = normalizeCdd(value);
          if (n && n !== value) onChange(n);
        }}
        aria-describedby={`${id}-h`}
      />
      <span id={`${id}-h`} className="eq-cor">
        <Swatch code={cor} />
        {cls ? `Etiqueta ${cls.code}: ${cls.colorName} (${cls.name})` : value.trim() ? "Número incompleto: são 3 algarismos e, se houver, até 3 decimais." : "Sem CDD o livro fica sem cor de etiqueta."}
      </span>
      {help && <span className="st-field__was">{help}</span>}
    </div>
  );
}

function LanguageChoice({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const name = useId();
  const options = Object.entries(LANGUAGE_CODES);
  if (!(value in LANGUAGE_CODES)) options.push([value, value]);
  return (
    <fieldset className="eq-choice">
      <legend>Idioma</legend>
      {options.map(([code, label]) => (
        <label key={code}>
          <input type="radio" name={name} checked={value === code} onChange={() => onChange(code)} />
          {label.replace(/ \(em branco\)$/, "")}
        </label>
      ))}
    </fieldset>
  );
}

function MoreFields({ raw, set, setorOk, recipiente }: { raw: Record<FieldKey, string>; set: (k: FieldKey, val: string) => void; setorOk: boolean; recipiente: boolean }) {
  const setorId = useId();
  return (
    <details className="st-more eq-more">
      <summary>Mais campos (ano, exemplar{setorOk ? ", setor" : ""})</summary>
      <div className="st-more__body">
        <TextField label="Ano" value={raw.ano} inputMode="numeric" onChange={(x) => set("ano", x)} />
        <TextField label="Exemplar" value={raw.exemplar} placeholder="Ex.: ex.2" onChange={(x) => set("exemplar", x)} />
        {recipiente && <TextField label="Recipiente (caixa ou sacola da doação)" value={raw.recipiente} onChange={(x) => set("recipiente", x)} />}
        {setorOk && (
          <div className="st-field">
            <label htmlFor={setorId}>Setor (opcional)</label>
            <select id={setorId} value={raw.setor} onChange={(e) => set("setor", e.target.value)}>
              {!(raw.setor in SECTION_CODES) && <option value={raw.setor}>{raw.setor}</option>}
              {Object.entries(SECTION_CODES).map(([code, label]) => (
                <option key={code} value={code}>
                  {code ? `${code}: ${label}` : label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * Author notation, filled automatically from the Cutter-Sanborn table (tabelacutter.com) whenever
 * the author or the title changes, unless the person typed a notation of their own. Without
 * internet: the author's number already used in the catalogue, or the table to look it up by hand.
 */
function NotationField({ records, autor, titulo, value, onChange, enabled, initial }: {
  records: StaffRecord[]; autor: string; titulo: string; value: string; onChange: (v: string) => void;
  /** look it up (a new book; or an existing one whose author or title was changed) */
  enabled: boolean;
  /** the value it may replace without asking (the sheet's, for an existing book) */
  initial: string;
}) {
  const [res, setRes] = useState<{ busy: boolean; codigo?: string; avisos?: string[]; erro?: string }>({ busy: false });
  const lastAuto = useRef(initial);
  const valueRef = useRef(value);
  valueRef.current = value;
  const [num, setNum] = useState("");
  const numId = useId();
  const a = clean(autor);
  const t = clean(titulo);

  useEffect(() => {
    if (!enabled || !t) return;
    let off = false;
    setRes({ busy: true });
    const timer = setTimeout(() => {
      cutterFor(a, t)
        .then((r) => {
          if (off) return;
          setRes({ busy: false, codigo: r.codigo, avisos: r.avisos });
          // replace only what was not typed by hand
          if (clean(valueRef.current) === clean(lastAuto.current) || !clean(valueRef.current)) {
            lastAuto.current = r.codigo;
            onChange(r.codigo);
          }
        })
        .catch((e) => !off && setRes({ busy: false, erro: errorText(e) }));
    }, 500);
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, [enabled, a, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const known = res.erro ? knownCutter(records, autor) : null;
  const fallback = known ? notationFrom(known.prefixo, titulo) : "";
  const entry = entryName(autor);
  const link = cutterTableLink(autor);
  const help = res.busy
    ? "Calculando pela tabela Cutter-Sanborn…"
    : res.codigo && clean(value) === res.codigo
      ? "Calculada pela tabela Cutter-Sanborn (tabelacutter.com)."
      : undefined;

  return (
    <div className="eq-notation">
      <TextField label="Notação do autor" value={value} onChange={onChange} help={help} />
      {res.avisos?.map((x) => (
        <p key={x} className="st-note">
          {x}
        </p>
      ))}
      {res.codigo && clean(value) !== res.codigo && !res.busy && (
        <button type="button" className="st-btn st-btn--small" onClick={() => { lastAuto.current = res.codigo!; onChange(res.codigo!); }}>
          Usar {res.codigo} (tabela Cutter-Sanborn)
        </button>
      )}
      {res.erro && (
        <div className="eq-cutter">
          <p>{res.erro}</p>
          {fallback && fallback !== clean(value) ? (
            <button type="button" className="st-btn st-btn--small" onClick={() => onChange(fallback)}>
              Usar {fallback} (como os outros livros de {entry})
            </button>
          ) : (
            !known &&
            entry &&
            link && (
              <>
                <p>
                  Procure “{entry}” na{" "}
                  <a href={link} target="_blank" rel="noopener noreferrer">
                    tabela Cutter, letra {link.slice(-1).toUpperCase()}
                  </a>{" "}
                  (abre em outra aba) e digite só o número:
                </p>
                <div className="eq-cutter__row">
                  <label htmlFor={numId} className="visually-hidden">
                    Número da tabela Cutter
                  </label>
                  <input
                    id={numId}
                    type="text"
                    inputMode="numeric"
                    value={num}
                    placeholder="Ex.: 78"
                    onChange={(e) => {
                      const d = e.target.value.replace(/\D/g, "").slice(0, 3);
                      setNum(d);
                      if (d) onChange(`${normalize(entry).replace(/[^a-z]/g, "")[0]?.toUpperCase() ?? ""}${d}${titleLetter(titulo)}`);
                    }}
                  />
                </div>
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ one book

function useSave(loaded: LoadedWorkbook, conn: Connection, reload: () => Promise<LoadedWorkbook>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (state: EditState) => {
    setBusy(true);
    setError(null);
    try {
      const req = buildSaveRequest(loaded, state);
      const res = await saveToSheet(conn.url, conn.chave, req);
      const after = stateAfterSave(state, req, res);
      await reload().catch(() => undefined);
      return { res, after };
    } catch (e) {
      setError(errorText(e));
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, save };
}

function Conflicts({ list, busy, onMine, onTheirs, onBack }: { list: SaveConflict[]; busy: boolean; onMine: () => void; onTheirs: () => void; onBack: () => void }) {
  const row = list.find((c) => c.campo === "linha");
  if (row && !row.planilha) {
    return (
      <div className="st-confirm" role="alert">
        <p>
          <strong>Outra pessoa retirou este livro do acervo</strong> enquanto você editava. Suas mudanças não foram gravadas.
        </p>
        <button type="button" className="st-btn" onClick={onBack}>
          Voltar à lista
        </button>
      </div>
    );
  }
  const fixable = list.filter((c) => !c.semColuna);
  return (
    <div className="st-confirm" role="alert">
      <p>
        <strong>Enquanto você editava, alguém mudou este livro na planilha.</strong>
      </p>
      <ul className="eq-conflicts">
        {list.map((c) => (
          <li key={c.campo}>
            {c.campo === "linha" ? (
              <>O título agora é “{c.planilha}”.</>
            ) : c.semColuna ? (
              <>{labelFor(c.campo)}: a planilha não tem mais essa coluna, então “{c.seu}” não pode ser gravado.</>
            ) : (
              <>
                {labelFor(c.campo)}: na planilha está “{c.planilha || "vazio"}”; o seu é “{c.seu || "vazio"}”.
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="st-bar__actions">
        {fixable.length > 0 && (
          <button type="button" className="st-btn st-btn--primary" onClick={onMine} disabled={busy}>
            {busy ? "Salvando…" : "Gravar o meu"}
          </button>
        )}
        <button type="button" className="st-btn" onClick={onTheirs} disabled={busy}>
          Ficar com o da planilha
        </button>
      </div>
    </div>
  );
}

function BookScreen({ rec, loaded, conn, ops, reload, onBack }: {
  rec: StaffRecord; loaded: LoadedWorkbook; conn: Connection; ops: SheetOps;
  reload: () => Promise<LoadedWorkbook>; onBack: (msg?: ReactNode) => void;
}) {
  const [st, setSt] = useState<EditState>(emptyState);
  const [conflicts, setConflicts] = useState<SaveConflict[] | null>(null);
  const [leaving, setLeaving] = useState(false);
  const { busy, error, save } = useSave(loaded, conn, reload);
  const v = currentValues(rec, st);
  const raw = typed(rec, st);
  const set = (k: FieldKey, val: string) => setSt((s) => setField(s, rec, k, val));
  const dirty = rec.row in st.edits;
  const toCheck = !!rec.review && !isChecked(rec, emptyState());
  const titulo = clean(v.titulo) || rec.original.titulo || "";
  useLeaveWarning(dirty);

  const run = async (state: EditState) => {
    const out = await save(state);
    if (!out) return;
    if (out.res.conflitos.length) {
      setSt(out.after);
      setConflicts(out.res.conflitos);
      return;
    }
    onBack(<><strong>“{titulo}” salvo.</strong> O site mostra a mudança em até um minuto.</>);
  };
  const submit = () => run(toCheck ? setChecked(st, rec, true) : st);

  return (
    <article className="eq-screen" aria-labelledby="eq-title">
      <button type="button" className="st-btn st-btn--link eq-back" onClick={() => (dirty ? setLeaving(true) : onBack())}>
        Voltar à lista
      </button>
      {leaving && (
        <div className="st-confirm" role="alert">
          <p>Você mudou este livro e não salvou. Sair mesmo assim?</p>
          <div className="st-bar__actions">
            <button type="button" className="st-btn st-btn--danger" onClick={() => onBack()}>
              Sair sem salvar
            </button>
            <button type="button" className="st-btn st-btn--link" onClick={() => setLeaving(false)}>
              Continuar editando
            </button>
          </div>
        </div>
      )}
      <h1 id="eq-title" className="eq-title">
        {rec.original.titulo}
      </h1>
      <p className="st-muted">Linha {rec.row} da planilha</p>

      {toCheck && (
        <section className="st-review" aria-label="O que conferir">
          <h2>O que conferir com o livro em mãos</h2>
          <p>{rec.review?.instructions ?? "Confira os dados com o livro em mãos."}</p>
        </section>
      )}

      <form className="st-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <TextField label="Título" big value={raw.titulo} onChange={(x) => set("titulo", x)} />
        <TextField label="Autor" value={raw.autor} help="Sobrenome, Nome. Ex.: Young, William P." onChange={(x) => set("autor", x)} />
        <TextField label="Editora" value={raw.editora} onChange={(x) => set("editora", x)} />
        <CddField value={raw.cdd} onChange={(x) => set("cdd", x)} help="Está na ficha catalográfica, no verso da folha de rosto." />
        <NotationField
          records={loaded.records.filter((r) => r.row !== rec.row)}
          autor={v.autor ?? ""}
          titulo={v.titulo ?? ""}
          value={raw.notacao}
          onChange={(x) => set("notacao", x)}
          enabled={"autor" in (st.edits[rec.row] ?? {}) || "titulo" in (st.edits[rec.row] ?? {})}
          initial={rec.original.notacao ?? ""}
        />
        <LanguageChoice value={raw.idioma} onChange={(x) => set("idioma", x)} />
        <TextField label="Assunto" big value={raw.assunto} onChange={(x) => set("assunto", x)} />
        <MoreFields raw={raw} set={set} setorOk={loaded.setorOk !== false} recipiente={!!rec.original.recipiente} />

        {conflicts ? (
          <Conflicts
            list={conflicts}
            busy={busy}
            onBack={() => onBack()}
            onMine={() => {
              const next = conflicts.reduce(keepMyValue, st);
              setConflicts(null);
              run(next);
            }}
            onTheirs={() => {
              setSt(conflicts.reduce(keepSheetValue, st));
              setConflicts(null);
              onBack(<>Ficou o que está na planilha para “{titulo}”.</>);
            }}
          />
        ) : (
          <div className="eq-savebar">
            {error && (
              <p className="st-error" role="alert">
                {error} Nada foi perdido: toque de novo para salvar.
              </p>
            )}
            <button type="submit" className="st-btn st-btn--primary st-btn--big" disabled={busy || (!dirty && !toCheck)}>
              {busy ? "Salvando…" : toCheck ? (dirty ? "Salvar e marcar como conferido" : "Está certo: marcar como conferido") : "Salvar"}
            </button>
          </div>
        )}
      </form>

      <CoverPhoto key={`foto-${rec.row}`} rec={rec} ops={ops} />
      <RemoveBook key={`retirar-${rec.row}`} rec={rec} ops={ops} />
    </article>
  );
}

/** Ask before closing the tab with changes not saved. */
function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

// ------------------------------------------------------------------ new book

const STEPS = ["O livro", "Classificação", "Conferir e salvar"] as const;

function NewBook({ loaded, conn, reload, onCancel, onSaved }: {
  loaded: LoadedWorkbook; conn: Connection; reload: () => Promise<LoadedWorkbook>;
  onCancel: () => void; onSaved: (n: { linha: number; id: string; titulo: string }) => void;
}) {
  const [st, setSt] = useState<EditState>(() => addRecord(loaded, emptyState(), "").state);
  const rec = allRecords(loaded, st).find((r) => r.isNew)!;
  const v = currentValues(rec, st);
  const raw = typed(rec, st);
  const set = (k: FieldKey, val: string) => setSt((s) => setField(s, rec, k, val));
  const [step, setStep] = useState(0);
  const [isbn, setIsbn] = useState("");
  const [lookup, setLookup] = useState<{ busy: boolean; msg: ReactNode }>({ busy: false, msg: null });
  const [autoAssunto, setAutoAssunto] = useState(false);
  // another copy of a book already there keeps that book's notation exactly (same place on the shelf)
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { busy, error, save } = useSave(loaded, conn, reload);
  const isbnId = useId();
  const started = !!(clean(v.titulo) || clean(v.autor) || clean(v.editora) || isbn);
  useLeaveWarning(started);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const go = (n: number) => {
    setStep(n);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  const copies = sameTitle(loaded.records, v.titulo ?? "");
  const byAuthor = sameAuthor(loaded.records, v.autor ?? "").slice(0, 4);
  const classes = useMemo(() => commonClasses(loaded), [loaded]);

  const findIsbn = async () => {
    const n = cleanIsbn(isbn);
    if (!n) {
      setLookup({ busy: false, msg: <span className="st-error">Confira o número: o ISBN tem 10 ou 13 algarismos (fica perto do código de barras).</span> });
      return;
    }
    setLookup({ busy: true, msg: null });
    try {
      const r = await lookupIsbn(n);
      if (!r) {
        setLookup({ busy: false, msg: "Não achamos este ISBN. Preencha os campos abaixo." });
        return;
      }
      let s = st;
      s = setField(s, rec, "titulo", r.titulo);
      if (r.editora) s = setField(s, rec, "editora", r.editora);
      if (r.autor) s = setField(s, rec, "autor", r.autor);
      setSt(s);
      setLookup({ busy: false, msg: r.autor ? "Encontrado. Confira com a capa e corrija se precisar." : "Encontrado sem o nome do autor: digite o autor abaixo." });
    } catch (e) {
      setLookup({ busy: false, msg: <span className="st-error">{errorText(e)}</span> });
    }
  };

  const useCopyOf = (orig: StaffRecord) => {
    let s = st;
    // the classification is the same for every copy; author and publisher only fill what is still empty
    for (const k of ["cdd", "notacao", "idioma", "assunto", "setor"] as FieldKey[]) s = setField(s, rec, k, orig.original[k] ?? "");
    for (const k of ["autor", "editora"] as FieldKey[]) if (!clean(v[k])) s = setField(s, rec, k, orig.original[k] ?? "");
    s = setField(s, rec, "titulo", orig.original.titulo ?? "");
    s = setField(s, rec, "exemplar", nextCopy(copies));
    setSt(s);
    setCopied(true);
    go(2);
  };

  const pickClass = (cdd: string, assunto: string) => {
    let s = setField(st, rec, "cdd", cdd);
    if (assunto && (!clean(v.assunto) || autoAssunto)) {
      s = setField(s, rec, "assunto", assunto);
      setAutoAssunto(true);
    }
    setSt(s);
  };

  // entering the last step: suggest the subject the catalogue uses for this class
  const [suggestedSubject, setSuggestedSubject] = useState("");
  useEffect(() => {
    if (step !== 2) return;
    let s = st;
    const subject = v.cdd ? subjectFor(loaded, v.cdd) : "";
    if (subject && !clean(v.assunto)) {
      s = setField(s, rec, "assunto", subject);
      setSuggestedSubject(subject);
    }
    if (s !== st) setSt(s);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    const out = await save(st);
    const novo = out?.res.novos[0];
    if (novo) onSaved(novo);
  };

  const cor = colorForCdd(v.cdd);
  return (
    <section className="eq-screen" aria-labelledby="eq-new-title">
      <button type="button" className="st-btn st-btn--link eq-back" onClick={() => (started ? setLeaving(true) : onCancel())}>
        Cancelar o cadastro
      </button>
      {leaving && (
        <div className="st-confirm" role="alert">
          <p>Cancelar este cadastro? O que você digitou não será salvo.</p>
          <div className="st-bar__actions">
            <button type="button" className="st-btn st-btn--danger" onClick={onCancel}>
              Cancelar o cadastro
            </button>
            <button type="button" className="st-btn st-btn--link" onClick={() => setLeaving(false)}>
              Continuar
            </button>
          </div>
        </div>
      )}
      <p className="eq-step">
        Passo {step + 1} de 3
      </p>
      <h1 id="eq-new-title" className="eq-title" ref={headingRef} tabIndex={-1}>
        {STEPS[step]}
      </h1>

      {step === 0 && (
        <div className="st-form">
          <div className="st-field">
            <label htmlFor={isbnId}>ISBN (o número perto do código de barras)</label>
            <div className="eq-isbn">
              <input id={isbnId} type="text" inputMode="numeric" autoComplete="off" value={isbn} placeholder="978…" onChange={(e) => setIsbn(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), findIsbn())} />
              <button type="button" className="st-btn st-btn--add" onClick={findIsbn} disabled={lookup.busy || !isbn.trim()}>
                {lookup.busy ? "Buscando…" : "Buscar"}
              </button>
            </div>
            <span className="st-field__was">Preenche o título e a editora sozinho. Sem ISBN? Digite os campos abaixo.</span>
          </div>
          {lookup.msg && (
            <p className="st-note" role="status">
              {lookup.msg}
            </p>
          )}
          <TextField label="Título" big value={raw.titulo} onChange={(x) => { set("titulo", x); setCopied(false); }} />
          <TextField label="Autor" value={raw.autor} help="Sobrenome, Nome. Ex.: Young, William P." onChange={(x) => { set("autor", x); setCopied(false); }} />
          <TextField label="Editora" value={raw.editora} onChange={(x) => set("editora", x)} />
          {copies.length > 0 && (
            <div className="st-review">
              <p>
                <strong>“{copies[0].original.titulo}” já está no acervo</strong>
                {copies.length > 1 ? ` (${copies.length} exemplares).` : ` (linha ${copies[0].row}).`} Se é outro exemplar do mesmo livro, use a
                mesma classificação:
              </p>
              <button type="button" className="st-btn" onClick={() => useCopyOf(copies[0])}>
                É outro exemplar: usar os dados dele
              </button>
            </div>
          )}
          <button type="button" className="st-btn st-btn--primary st-btn--big" disabled={!clean(v.titulo)} onClick={() => go(1)}>
            Continuar
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="st-form">
          <div className="eq-howto">
            <p>
              Abra o livro na folha de rosto (a página com o título) e vire: no verso, procure o quadro da <strong>ficha catalográfica</strong>.
              Copie o número da CDD que aparece lá.
            </p>
            <p className="st-muted">Pode copiar como está (ex.: “B869.3” ou “813.54”): o app ajusta para o padrão da biblioteca.</p>
          </div>
          <CddField value={raw.cdd} onChange={(x) => { set("cdd", x); setAutoAssunto(false); }} />
          {byAuthor.length > 0 && (
            <div className="eq-picks">
              <h2>Outros livros de {entryName(v.autor ?? "")} no acervo</h2>
              {byAuthor.map((r) => (
                <button key={r.row} type="button" className="eq-pick" aria-pressed={clean(v.cdd) === clean(r.original.cdd)} onClick={() => pickClass(clean(r.original.cdd), clean(r.original.assunto))}>
                  <Swatch code={colorForCdd(r.original.cdd)} />
                  <span>
                    <strong>{r.original.cdd}</strong> {clean(r.original.assunto) || "sem assunto"}
                    <span className="eq-pick__sub">como em “{r.original.titulo}”</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="eq-picks">
            <h2>Sem ficha catalográfica? Escolha o tipo de livro</h2>
            <p className="st-muted">As classes que esta biblioteca mais usa.</p>
            {classes.map((c) => (
              <button key={c.cdd} type="button" className="eq-pick" aria-pressed={clean(v.cdd) === c.cdd} onClick={() => pickClass(c.cdd, c.assunto)}>
                <Swatch code={colorForCdd(c.cdd)} />
                <span>
                  <strong>{c.cdd}</strong> {c.assunto}
                  <span className="eq-pick__sub">{c.livros} livros no acervo</span>
                </span>
              </button>
            ))}
            <p className="st-muted">Não achou? Pode continuar sem CDD: o livro fica em “Para conferir” até alguém completar.</p>
          </div>
          <div className="eq-savebar eq-steps">
            <button type="button" className="st-btn" onClick={() => go(0)}>
              Voltar
            </button>
            <button type="button" className="st-btn st-btn--primary" onClick={() => go(2)}>
              {clean(v.cdd) ? "Continuar" : "Continuar sem CDD"}
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <form className="st-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className="eq-label" data-cor={cor ?? "none"} aria-label="Como fica a etiqueta">
            <span className="eq-label__cor">{cor ?? "sem cor"}</span>
            <span className="eq-label__cdd">{v.cdd || "sem CDD"}</span>
            <span className="eq-label__not">{v.notacao || "…"}</span>
          </div>
          <p className="eq-summary">
            <strong>{v.titulo}</strong>
            {v.autor ? `, ${v.autor}` : ""}
            {v.editora ? ` (${v.editora})` : ""}
            <button type="button" className="st-btn st-btn--link st-btn--small" onClick={() => go(0)}>
              Mudar
            </button>
          </p>
          <CddField value={raw.cdd} onChange={(x) => set("cdd", x)} />
          <NotationField records={loaded.records} autor={v.autor ?? ""} titulo={v.titulo ?? ""} value={raw.notacao} onChange={(x) => set("notacao", x)} enabled={!copied} initial="" />
          <LanguageChoice value={raw.idioma} onChange={(x) => set("idioma", x)} />
          <TextField
            label="Assunto"
            big
            value={raw.assunto}
            help={suggestedSubject && clean(v.assunto) === suggestedSubject ? `Sugerido pelos livros do acervo com a mesma classe. Ajuste se precisar.` : "Do que o livro trata. Ex.: Ficção brasileira."}
            onChange={(x) => set("assunto", x)}
          />
          <MoreFields raw={raw} set={set} setorOk={loaded.setorOk !== false} recipiente={false} />
          <div className="eq-savebar">
            {error && (
              <p className="st-error" role="alert">
                {error} Nada foi perdido: toque de novo para salvar.
              </p>
            )}
            <button type="submit" className="st-btn st-btn--primary st-btn--big" disabled={busy || !clean(v.titulo)}>
              {busy ? "Salvando…" : "Salvar no acervo"}
            </button>
          </div>
          <button type="button" className="st-btn st-btn--link" onClick={() => go(1)}>
            Voltar
          </button>
        </form>
      )}
    </section>
  );
}

function Done({ titulo, linha, site, onPhoto, onAnother, onList }: { titulo: string; linha: number; site: string | null; onPhoto: () => void; onAnother: () => void; onList: () => void }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <section className="eq-screen eq-done" aria-labelledby="eq-done-title">
      <h1 id="eq-done-title" className="eq-title" ref={ref} tabIndex={-1}>
        “{titulo}” entrou no acervo
      </h1>
      <p>
        Está na linha {linha} da planilha e aparece no site {SITE.nome ? `da ${SITE.nome} ` : ""}em até um minuto.
      </p>
      <button type="button" className="st-btn st-btn--add st-btn--big" onClick={onPhoto}>
        Adicionar foto da capa
      </button>
      <button type="button" className="st-btn st-btn--big" onClick={onAnother}>
        Cadastrar outro livro
      </button>
      <div className="st-bar__actions">
        <button type="button" className="st-btn st-btn--link" onClick={onList}>
          Voltar à lista
        </button>
        {site && (
          <a className="st-btn st-btn--link" href={site} target="_blank" rel="noopener noreferrer">
            Ver no site
          </a>
        )}
      </div>
    </section>
  );
}
