import { useEffect, useMemo, useRef, useState } from "react";
import { CatalogContext, type CatalogContextValue } from "./components/ui";
import { coversForBooks, liveSourceUrl, loadCatalog, loadLiveBooks, validBooks, type Catalog } from "./lib/catalog";
import { demoMudou, recomecarDemo } from "./demo/chave";
import { href, useRoute } from "./lib/router";
import { indexBooks } from "./lib/search";
import { Acervo } from "./pages/Acervo";
import { Home } from "./pages/Home";
import { Livro } from "./pages/Livro";
import { NotFound } from "./pages/NotFound";
import { Sobre } from "./pages/Sobre";
import { SITE, SITE_TITLE as TITLE } from "./lib/site";

export function App() {
  const route = useRoute();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mainRef = useRef<HTMLElement>(null);

  // true while the live Google Sheet (if one is configured) is still being read
  const [livePending, setLivePending] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1. the file published with the site: fast, always there
      let base: Catalog;
      try {
        base = await loadCatalog();
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
        return;
      }
      if (cancelled) return;
      setCatalog(base);
      // 2. the live Google Sheet, when configured: replaces the book list once it arrives
      const url = await liveSourceUrl();
      if (!url && SITE.demonstracao && demoMudou()) {
        // public demo: show what the visitor changed in the team tool, on this device
        try {
          const { demoCatalogo } = await import("./demo/planilhaDemo");
          const livros = validBooks((await demoCatalogo()).livros);
          if (livros && !cancelled) setCatalog({ ...base, livros, total: livros.length, fonte: { tipo: "demonstracao" } });
        } catch {
          /* the published copy stays */
        }
        return setLivePending(false);
      }
      if (!url) return setLivePending(false);
      try {
        const live = await loadLiveBooks(url);
        if (!cancelled) setCatalog({ ...base, livros: live.livros, total: live.livros.length, fonte: { tipo: "planilha", em: live.em } });
      } catch (e) {
        if (!cancelled) setCatalog({ ...base, fonte: { tipo: "planilha-indisponivel", erro: e instanceof Error ? e.message : String(e) } });
      } finally {
        if (!cancelled) setLivePending(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<CatalogContextValue | null>(() => {
    if (!catalog) return null;
    return {
      ...catalog,
      capas: coversForBooks(catalog.capas, catalog.livros),
      index: indexBooks(catalog.livros),
      byId: new Map(catalog.livros.map((b) => [b.id, b])),
      livePending,
    };
  }, [catalog, livePending]);

  const page = route.path.split("/")[1] ?? "";
  const bookId = page === "livro" ? decodeURIComponent(route.path.split("/")[2] ?? "") : "";

  // On page changes (not on query/filter changes): scroll to top and move focus to the heading.
  const pageKey = `${page}/${bookId}`;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    const heading = mainRef.current?.querySelector<HTMLElement>("h1");
    heading?.focus({ preventScroll: true });
  }, [pageKey, value]);

  useEffect(() => {
    const book = bookId ? value?.byId.get(bookId) : undefined;
    const sub = book ? book.titulo : page === "acervo" ? "Acervo" : page === "sobre" ? "Sobre" : "";
    document.title = sub ? `${sub} | ${TITLE}` : TITLE;
  }, [page, bookId, value]);

  let content;
  if (error) {
    content = (
      <div className="page-width empty empty--page">
        <h1 className="page-title">Não foi possível carregar o catálogo</h1>
        <p>O arquivo de dados não abriu ({error}). Recarregue a página; se o erro continuar, gere os dados de novo com o script de importação.</p>
      </div>
    );
  } else if (!value) {
    content = (
      <div className="page-width loading" role="status">
        Carregando o catálogo…
      </div>
    );
  } else if (page === "") content = <Home />;
  else if (page === "acervo") content = <Acervo route={route} />;
  else if (page === "livro") content = <Livro id={bookId} />;
  else if (page === "sobre") content = <Sobre />;
  else content = <NotFound />;

  return (
    <CatalogContext.Provider value={value}>
      <a className="skip-link" href="#conteudo" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>
        Pular para o conteúdo
      </a>
      <header className="site-header">
        <div className="page-width site-header__inner">
          <a className="brand" href={href("/")} aria-label={`${SITE.nome}, página inicial`}>
            <span className="brand__mark" aria-hidden="true">
              {["AM", "AZ", "VD", "VM"].map((c) => (
                <span key={c} data-cor={c} />
              ))}
            </span>
            <span className="brand__name">{SITE.nome}</span>
            <span className="brand__sub">{SITE.complemento}</span>
          </a>
          <nav aria-label="Principal" className="site-nav">
            <a href={href("/acervo")} aria-current={page === "acervo" ? "page" : undefined}>
              Acervo
            </a>
            <a href={href("/sobre")} aria-current={page === "sobre" ? "page" : undefined}>
              Sobre
            </a>
          </nav>
        </div>
      </header>
      <main id="conteudo" ref={mainRef} tabIndex={-1}>
        {content}
      </main>
      <footer className="site-footer">
        <div className="page-width">
          <p className="site-footer__name">{SITE.nome}</p>
          <p>{SITE.rodape}</p>
          <p>
            <a href={href("/sobre")}>{SITE.demonstracao ? "Sobre esta demonstração" : "Sobre o acervo digital"}</a>
          </p>
          {value && <SourceStatus fonte={value.fonte} pending={livePending} />}
        </div>
      </footer>
    </CatalogContext.Provider>
  );
}

function SourceStatus({ fonte, pending }: { fonte: Catalog["fonte"]; pending: boolean }) {
  if (pending && fonte.tipo === "arquivo") return null;
  if (fonte.tipo === "planilha") {
    const em = new Date(fonte.em);
    const quando = Number.isNaN(em.getTime()) ? "" : ` (lidos às ${em.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })})`;
    return <p className="site-footer__source">Dados lidos da planilha do catálogo{quando}.</p>;
  }
  if (fonte.tipo === "demonstracao") {
    return (
      <p className="site-footer__source">
        Demonstração: o site mostra o que você mudou na ferramenta da equipe, só neste aparelho.{" "}
        <button type="button" className="link-button" onClick={recomecarDemo}>
          Recomeçar a demonstração
        </button>
      </p>
    );
  }
  if (fonte.tipo === "planilha-indisponivel") {
    return (
      <p className="site-footer__source">
        Não foi possível ler a planilha do catálogo agora ({fonte.erro}). Mostrando a versão publicada com o site.
      </p>
    );
  }
  return null;
}
