import { useEffect, useMemo, useRef, useState } from "react";
import { BookGrid, SearchForm, plural, useCatalog } from "../components/ui";
import { CLASSES, LANGUAGES, NONE, SECTIONS, classKey, languageKey, sectionKey, type Book } from "../lib/catalog";
import { href, listParam, replaceHash, type Route } from "../lib/router";
import { facetCounts, searchBooks, suggestQuery, type Filters, type SortKey } from "../lib/search";

const PAGE = 60;

const SORTS: { key: SortKey; label: string }[] = [
  { key: "relevancia", label: "Relevância" },
  { key: "titulo", label: "Título (A–Z)" },
  { key: "autor", label: "Autor (A–Z)" },
  { key: "cdd", label: "Classificação (CDD)" },
];

interface FacetOption {
  value: string;
  label: string;
  /** label colour code, painted by the CSS */
  cor?: string;
}

const CLASS_OPTIONS: FacetOption[] = [
  ...CLASSES.map((c) => ({ value: c.code, label: c.name, cor: c.code })),
  { value: NONE, label: "Sem classificação válida" },
];
const SECTION_OPTIONS: FacetOption[] = [
  ...SECTIONS.map((s) => ({ value: s.code, label: s.name })),
  { value: NONE, label: "Sem setor sugerido" },
];
const LANGUAGE_OPTIONS: FacetOption[] = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }));

const FACETS: { key: keyof Omit<Filters, "cddPrefix">; param: string; title: string; options: FacetOption[]; keyOf: (b: Book) => string }[] = [
  { key: "classes", param: "classe", title: "Assunto (cor da etiqueta)", options: CLASS_OPTIONS, keyOf: classKey },
  { key: "sections", param: "setor", title: "Setor sugerido", options: SECTION_OPTIONS, keyOf: sectionKey },
  { key: "languages", param: "idioma", title: "Idioma", options: LANGUAGE_OPTIONS, keyOf: languageKey },
];

function readState(route: Route) {
  const p = route.params;
  const filters: Filters = {
    classes: listParam(p, "classe"),
    sections: listParam(p, "setor"),
    languages: listParam(p, "idioma"),
    cddPrefix: p.get("cdd") ?? undefined,
  };
  const sort = (SORTS.find((s) => s.key === p.get("ordem"))?.key ?? "relevancia") as SortKey;
  return { q: p.get("q") ?? "", filters, sort };
}

function stateHref(q: string, f: Filters, sort: SortKey) {
  return href("/acervo", {
    q,
    classe: f.classes,
    setor: f.sections,
    idioma: f.languages,
    cdd: f.cddPrefix,
    ordem: sort === "relevancia" ? undefined : sort,
  });
}

export function Acervo({ route }: { route: Route }) {
  const { index } = useCatalog();
  const { q, filters, sort } = readState(route);
  const [shown, setShown] = useState(PAGE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const typingTimer = useRef<number | undefined>(undefined);

  const exact = useMemo(() => searchBooks(index, q, filters, sort), [index, q, filters.classes.join(), filters.sections.join(), filters.languages.join(), filters.cddPrefix, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  // No exact match: try a spelling correction based on words that exist in the catalogue.
  const corrected = useMemo(() => (q && exact.length === 0 ? suggestQuery(index, q) : null), [index, q, exact.length]);
  const results = useMemo(
    () => (corrected ? searchBooks(index, corrected, filters, sort) : exact),
    [corrected, exact], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const counts = useMemo(
    () => Object.fromEntries(FACETS.map((f) => [f.key, facetCounts(index, q, filters, f.key, f.keyOf)])),
    [index, q, filters.classes.join(), filters.sections.join(), filters.languages.join(), filters.cddPrefix], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => setShown(PAGE), [q, filters.classes.join(), filters.sections.join(), filters.languages.join(), filters.cddPrefix, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (next: Partial<{ q: string; filters: Filters; sort: SortKey }>) =>
    replaceHash(stateHref(next.q ?? q, next.filters ?? filters, next.sort ?? sort));

  const toggle = (key: keyof Omit<Filters, "cddPrefix">, value: string) => {
    const list = filters[key];
    const nextList = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    update({ filters: { ...filters, [key]: nextList } });
  };

  const active: { label: string; remove: () => void }[] = [];
  if (filters.cddPrefix)
    active.push({ label: `CDD ${filters.cddPrefix}…`, remove: () => update({ filters: { ...filters, cddPrefix: undefined } }) });
  for (const f of FACETS) {
    for (const v of filters[f.key]) {
      const opt = f.options.find((o) => o.value === v);
      active.push({ label: opt?.label ?? v, remove: () => toggle(f.key, v) });
    }
  }
  const activeCount = active.length;
  const clearAll = () => update({ q: "", filters: { classes: [], sections: [], languages: [] } });

  return (
    <div className="page-width acervo">
      <header className="acervo__head">
        <h1 className="page-title" tabIndex={-1}>
          Acervo
        </h1>
        <SearchForm
          initial={q}
          onSearch={(value) => update({ q: value })}
          onChange={(value) => {
            window.clearTimeout(typingTimer.current);
            typingTimer.current = window.setTimeout(() => update({ q: value.trim() }), 180);
          }}
        />
      </header>

      <div className="acervo__layout">
        <aside className={`filters ${filtersOpen ? "is-open" : ""}`} aria-label="Filtros">
          <button
            type="button"
            className="filters__toggle"
            aria-expanded={filtersOpen}
            aria-controls="filters-panel"
            onClick={() => setFiltersOpen((o) => !o)}
          >
            Filtros{activeCount ? ` (${activeCount})` : ""}
          </button>
          <div id="filters-panel" className="filters__panel">
            {FACETS.map((f) => {
              const c = counts[f.key];
              return (
                <fieldset key={f.key} className="facet">
                  <legend className="facet__title">{f.title}</legend>
                  {f.options.map((o) => {
                    const n = c.get(o.value) ?? 0;
                    const checked = filters[f.key].includes(o.value);
                    if (!n && !checked && o.value === NONE) return null; // hide empty "unspecified" rows
                    return (
                      <label key={o.value} className={`facet__opt ${n === 0 && !checked ? "is-empty" : ""}`}>
                        <input type="checkbox" checked={checked} onChange={() => toggle(f.key, o.value)} />
                        {o.cor && <span className="facet__swatch" data-cor={o.cor} aria-hidden="true" />}
                        <span className="facet__label">{o.label}</span>
                        <span className="facet__count">
                          {n}
                          <span className="visually-hidden"> livros</span>
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              );
            })}
            <p className="filters__note">
              Idioma em branco na planilha é considerado português. Setores são sugestões ainda não confirmadas.
            </p>
          </div>
        </aside>

        <section className="results" aria-labelledby="results-count">
          <div className="results__bar">
            <p id="results-count" className="results__count" aria-live="polite">
              {plural(results.length, "livro encontrado", "livros encontrados")}
              {q && (
                <>
                  {" "}
                  para <q>{corrected ?? q}</q>
                </>
              )}
            </p>
            <label className="results__sort">
              <span>Ordenar por</span>
              <select
                value={!q && sort === "relevancia" ? "titulo" : sort}
                onChange={(e) => update({ sort: e.target.value as SortKey })}
              >
                {SORTS.filter((s) => q || s.key !== "relevancia").map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {corrected && results.length > 0 && (
            <p className="results__corrected">
              Nada encontrado com a grafia <q>{q}</q>. Mostrando resultados para <q>{corrected}</q>.{" "}
              <a href={stateHref(corrected, filters, sort)}>Buscar por “{corrected}”</a>
            </p>
          )}

          {(activeCount > 0 || q) && (
            <ul className="chips" role="list" aria-label="Filtros ativos">
              {active.map((a) => (
                <li key={a.label}>
                  <button type="button" className="chip" onClick={a.remove} aria-label={`Remover filtro ${a.label}`}>
                    {a.label}
                    <span aria-hidden="true" className="chip__x">
                      ×
                    </span>
                  </button>
                </li>
              ))}
              <li>
                <button type="button" className="chip chip--clear" onClick={clearAll}>
                  Limpar busca e filtros
                </button>
              </li>
            </ul>
          )}

          {results.length === 0 ? (
            <div className="empty">
              <h2 className="empty__title">Nenhum livro encontrado</h2>
              <p>
                {q ? (
                  <>
                    Nada nesta doação corresponde a <q>{q}</q>
                    {activeCount ? " com os filtros escolhidos" : ""}. Confira a grafia, tente uma palavra só (por exemplo, o
                    sobrenome do autor) ou remova filtros.
                  </>
                ) : (
                  <>Nenhum livro combina com todos os filtros escolhidos. Remova algum filtro para ver mais livros.</>
                )}
              </p>
              <button type="button" className="button" onClick={clearAll}>
                Ver todos os livros
              </button>
            </div>
          ) : (
            <>
              <BookGrid books={results.slice(0, shown)} />
              {shown < results.length && (
                <div className="more">
                  <p>
                    Mostrando {shown} de {results.length}
                  </p>
                  <button type="button" className="button" onClick={() => setShown((s) => s + PAGE)}>
                    Mostrar mais livros
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
