// Actions that go straight to the Google Sheet from a book's page: the cover photo and "Retirar do acervo".
import { useId, useState, type ReactNode } from "react";
import { type LoadedWorkbook, type StaffRecord } from "./model";
import { removeCover, removeFromSheet, sendCover, shrinkPhoto } from "./planilha";
import { type Connection } from "./SheetSync";

/** What a book page can do straight on the Google Sheet (photo, removal). */
export interface SheetOps {
  conn: Connection;
  loaded: LoadedWorkbook;
  reload: () => Promise<void>;
  onRemoved: (row: number, titulo: string) => void;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function CoverPhoto({ rec, ops }: { rec: StaffRecord; ops: SheetOps }) {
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

export function RemoveBook({ rec, ops }: { rec: StaffRecord; ops: SheetOps }) {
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

