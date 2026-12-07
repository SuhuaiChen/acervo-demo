import { useMemo } from "react";
import { Cover, SpineLabel } from "../components/Cover";
import { ProvisionalNote, Shelf, useCatalog } from "../components/ui";
import { SITE } from "../lib/site";
import { CLASS_BY_CODE, SECTION_BY_CODE, authorLabel, compareText, languageName } from "../lib/catalog";
import { href } from "../lib/router";
import { duplicateKey } from "../lib/search";
import { NotFound } from "./NotFound";

export function Livro({ id }: { id: string }) {
  const { byId, livros, capas, livePending } = useCatalog();
  const book = byId.get(id);

  const related = useMemo(() => {
    if (!book) return null;
    const dupKey = duplicateKey(book);
    const sameRecord = livros.filter((b) => b.id !== book.id && duplicateKey(b) === dupKey);
    const sameAuthor = book.autor
      ? livros
          .filter((b) => b.autor === book.autor && duplicateKey(b) !== dupKey)
          .sort((a, b) => compareText(a.titulo, b.titulo))
      : [];
    const shown = new Set([book.id, ...sameRecord.map((b) => b.id), ...sameAuthor.map((b) => b.id)]);
    const sameCdd = book.cdd
      ? livros
          .filter((b) => b.cdd === book.cdd && !shown.has(b.id) && duplicateKey(b) !== dupKey)
          .sort((a, b) => compareText(a.titulo, b.titulo))
      : [];
    return { sameRecord, sameAuthor, sameCdd };
  }, [book, livros]);

  if (!book && livePending) {
    return (
      <div className="page-width loading" role="status">
        Procurando o livro na planilha do catálogo…
      </div>
    );
  }
  if (!book || !related) return <NotFound />;

  const cls = book.cor ? CLASS_BY_CODE[book.cor] : null;
  const section = book.setor ? SECTION_BY_CODE[book.setor] : null;
  const cover = capas[book.id];

  return (
    <article className="page-width livro">
      <nav className="breadcrumb" aria-label="Você está em">
        <a href={href("/acervo")}>Acervo</a>
        {cls && (
          <>
            <span aria-hidden="true"> / </span>
            <a href={href("/acervo", { classe: cls.code })}>{cls.name}</a>
          </>
        )}
      </nav>

      <div className="livro__layout">
        <div className="livro__cover">
          <Cover book={book} cover={cover} alt={`Capa de ${book.titulo}`} eager large />
          {cover ? (
            <p className="livro__cover-note">
              {cover.tipo === "foto"
                ? "Foto do exemplar da biblioteca, tirada pela equipe."
                : cover.tipo === "representativa"
                  ? "Capa de outra edição da mesma obra; a edição da biblioteca pode ser diferente."
                  : "Capa da edição catalogada."}
              {cover.fonte && cover.tipo !== "foto" && (
                <>
                  {" "}
                  Imagem:{" "}
                  {cover.pagina ? (
                    <a href={cover.pagina} target="_blank" rel="noopener noreferrer">
                      {cover.fonte}
                    </a>
                  ) : (
                    cover.fonte
                  )}
                  .
                </>
              )}
            </p>
          ) : (
            <p className="livro__cover-note">Ainda não temos uma imagem da capa deste livro.</p>
          )}
        </div>

        <div className="livro__body">
          <h1 className="livro__title" tabIndex={-1}>
            {book.titulo}
          </h1>
          <p className="livro__author">
            {book.autor ? (
              <a
                href={href("/acervo", {
                  q: book.autor.replace(/\(.*?\)/g, ""),
                })}
              >
                {book.autor}
              </a>
            ) : (
              authorLabel(book)
            )}
          </p>

          <dl className="facts">
            {book.editora && (
              <div>
                <dt>Editora</dt>
                <dd>{book.editora}</dd>
              </div>
            )}
            {book.ano !== null && (
              <div>
                <dt>Ano</dt>
                <dd>{book.ano}</dd>
              </div>
            )}
            <div>
              <dt>Idioma</dt>
              <dd>{languageName(book)}</dd>
            </div>
            {book.assuntos.length > 0 && (
              <div>
                <dt>{book.assuntos.length > 1 ? "Assuntos" : "Assunto"}</dt>
                <dd>
                  <ul className="tags" role="list">
                    {book.assuntos.map((a) => (
                      <li key={a}>
                        <a className="tag" href={href("/acervo", { q: a })}>
                          {a}
                        </a>
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
            {section && (
              <div>
                <dt>Setor sugerido</dt>
                <dd>
                  <a href={href("/acervo", { setor: section.code })}>{section.name}</a>
                </dd>
              </div>
            )}
            {book.exemplar && (
              <div>
                <dt>Exemplar</dt>
                <dd>{book.exemplar}</dd>
              </div>
            )}
          </dl>

          <section className="callnumber" aria-labelledby="callnumber-title">
            <h2 id="callnumber-title" className="callnumber__title">
              Classificação na biblioteca
            </h2>
            <div className="callnumber__body">
              <SpineLabel book={book} className="spine-label--large" />
              <dl className="callnumber__facts">
                <div>
                  <dt>CDD</dt>
                  <dd>
                    {book.cdd ?? "não informada"}
                    {cls && (
                      <>
                        {" "}
                        (<a href={href("/acervo", { classe: cls.code })}>{cls.name}</a>)
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Cor da etiqueta</dt>
                  <dd>{cls ? cls.colorName : "sem cor (classificação ausente ou inválida)"}</dd>
                </div>
                {book.notacao && (
                  <div>
                    <dt>Notação do autor</dt>
                    <dd>{book.notacao}</dd>
                  </div>
                )}
              </dl>
            </div>
          </section>

          <ProvisionalNote>
            {SITE.preliminar && book.emRevisao && "Alguns dados deste registro ainda serão conferidos com o livro em mãos. "}
            {SITE.preliminar && "A catalogação desta doação é preliminar e ainda não foi validada pela bibliotecária. "}
            Este registro não indica se o livro está na estante ou disponível para empréstimo.
          </ProvisionalNote>

          {related.sameRecord.length > 0 && (
            <p className="livro__dups">
              Há {related.sameRecord.length === 1 ? "outro registro" : `outros ${related.sameRecord.length} registros`}{" "}
              com este título e autor nesta doação:{" "}
              {related.sameRecord.map((b, i) => (
                <span key={b.id}>
                  {i > 0 && ", "}
                  <a href={href(`/livro/${b.id}`)}>registro {b.id}</a>
                </span>
              ))}
              .
            </p>
          )}
        </div>
      </div>

      <Shelf title={`Mais de ${book.autor ?? ""}`.trim()} books={related.sameAuthor} />
      <Shelf
        title="Com a mesma classificação"
        books={related.sameCdd}
        moreHref={
          related.sameCdd.length > 14 ? href("/acervo", { cdd: book.cdd ?? undefined, ordem: "titulo" }) : undefined
        }
        moreLabel="Ver no acervo"
      />
    </article>
  );
}
