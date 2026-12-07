import { useMemo } from "react";
import { Cover } from "../components/Cover";
import { ProvisionalNote, SearchForm, Shelf, plural, useCatalog } from "../components/ui";
import { CLASSES, LANGUAGES, SECTIONS, compareText, labelPhrase, type Book } from "../lib/catalog";
import { href } from "../lib/router";
import { SITE } from "../lib/site";

const byTitle = (a: Book, b: Book) => compareText(a.titulo, b.titulo);

export function Home() {
  const { livros, capas } = useCatalog();

  const classCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of livros) if (b.cor) m.set(b.cor, (m.get(b.cor) ?? 0) + 1);
    return m;
  }, [livros]);

  const sections = useMemo(
    () =>
      SECTIONS.map((s) => ({
        ...s,
        books: livros.filter((b) => b.setor === s.code).sort(byTitle),
      })),
    [livros],
  );
  const portugueseLit = useMemo(() => livros.filter((b) => b.cdd?.startsWith("869")).sort(byTitle), [livros]);
  const otherLanguages = useMemo(() => livros.filter((b) => b.idioma).sort(byTitle), [livros]);

  // Hero stickers: five different books from the children's and young readers' shelves, chosen
  // deterministically, preferring books that have a cover image.
  const heroBooks = useMemo(() => {
    const picks: Book[] = [];
    const infantil = sections.find((s) => s.code === "I")?.books ?? [];
    const juvenil = sections.find((s) => s.code === "IJ")?.books ?? [];
    const pools = [infantil, juvenil, infantil, juvenil, infantil];
    pools.forEach((pool, i) => {
      const withCover = pool.filter((b) => capas[b.id] && !picks.includes(b));
      const from = withCover.length ? withCover : pool.filter((b) => !picks.includes(b));
      if (from.length) picks.push(from[(i * 7 + 3) % from.length]);
    });
    return picks;
  }, [sections, capas]);

  const goSearch = (q: string) => {
    window.location.hash = href("/acervo", { q });
  };

  return (
    <>
      <section className="hero">
        <div className="hero__text">
          <h1 className="hero__title">Que livro você quer ler hoje?</h1>
          <p className="hero__lede">
            <strong>{plural(livros.length, "livro", "livros")}</strong> {SITE.frase}
          </p>
          <SearchForm size="large" onSearch={goSearch} />
          <p className="hero__hint">
            Experimente <a href={href("/acervo", { q: "Machado de Assis" })}>Machado de Assis</a>,{" "}
            <a href={href("/acervo", { q: "dinossauros" })}>dinossauros</a> ou{" "}
            <a href={href("/acervo", { q: "poesia" })}>poesia</a>.
          </p>
        </div>
        <ul className="hero__stack" role="list" aria-label="Alguns livros do acervo">
          {heroBooks.map((b, i) => (
            <li key={b.id} className={`hero__book hero__book--${i}`}>
              <a href={href(`/livro/${b.id}`)} aria-label={b.titulo}>
                <Cover book={b} cover={capas[b.id]} eager />
              </a>
            </li>
          ))}
        </ul>
      </section>

      <div className="page-width">
        {SITE.demonstracao && (
          <ProvisionalNote>
            {SITE.aviso} <a href={href("/sobre")}>Saiba mais</a>
          </ProvisionalNote>
        )}

        <section className="subjects" aria-labelledby="subjects-title">
          <h2 id="subjects-title" className="section-title">
            Cada assunto tem uma cor
          </h2>
          <p className="section-intro">
            Na estante, a cor da etiqueta no livro mostra o assunto. Toque numa cor para ver os livros.
          </p>
          <ul className="subject-list" role="list">
            {CLASSES.map((c) => {
              const n = classCounts.get(c.code) ?? 0;
              if (!n) return null;
              return (
                <li key={c.code}>
                  <a className="subject" href={href("/acervo", { classe: c.code })} data-cor={c.code}>
                    <span className="subject__name">{c.name}</span>
                    <span className="subject__meta">
                      {plural(n, "livro", "livros")}
                      <span className="visually-hidden">, </span>
                      <span className="subject__range">{labelPhrase(c)}</span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="shelves">
          {sections.map((s) => (
            <Shelf key={s.code} title={s.name} books={s.books} moreHref={href("/acervo", { setor: s.code })} />
          ))}
          <Shelf title="Literatura em português" books={portugueseLit} moreHref={href("/acervo", { cdd: "869" })} />
          <Shelf
            title="Em outros idiomas"
            books={otherLanguages}
            moreHref={href("/acervo", {
              idioma: Object.keys(LANGUAGES).filter((k) => k !== "por"),
            })}
          />
          <p className="shelves__note">
            {SITE.preliminar &&
              "Os setores (infantil, infantojuvenil, quadrinhos, didáticos) são sugestões que a bibliotecária ainda vai avaliar. "}
            Um livro sem setor não é necessariamente para adultos.
          </p>
        </div>
      </div>
    </>
  );
}
