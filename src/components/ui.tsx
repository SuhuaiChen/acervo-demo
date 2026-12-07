import { createContext, useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { type Book, type Catalog, authorLabel } from "../lib/catalog";
import { href } from "../lib/router";
import { duplicateKey, type IndexedBook } from "../lib/search";
import { Cover } from "./Cover";

export interface CatalogContextValue extends Catalog {
  index: IndexedBook[];
  byId: Map<string, Book>;
  /** the live Google Sheet is still being read: a book missing from the published file may still appear */
  livePending: boolean;
}
export const CatalogContext = createContext<CatalogContextValue | null>(null);
export function useCatalog(): CatalogContextValue {
  const ctx = useContext(CatalogContext);
  if (!ctx) throw new Error("CatalogContext missing");
  return ctx;
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

export function BookCard({ book, headingLevel = 3 }: { book: Book; headingLevel?: 2 | 3 }) {
  const { capas } = useCatalog();
  const H = `h${headingLevel}` as "h2" | "h3";
  return (
    <a className="book-card" href={href(`/livro/${book.id}`)}>
      <Cover book={book} cover={capas[book.id]} />
      <H className="book-card__title">{book.titulo}</H>
      <span className="book-card__author">{authorLabel(book)}</span>
    </a>
  );
}

export function BookGrid({ books }: { books: Book[] }) {
  return (
    <ul className="book-grid" role="list">
      {books.map((b) => (
        <li key={b.id}>
          <BookCard book={b} />
        </li>
      ))}
    </ul>
  );
}

interface ShelfProps {
  title: string;
  books: Book[];
  moreHref?: string;
  moreLabel?: string;
  note?: ReactNode;
  limit?: number;
}

export function Shelf({ title, books, moreHref, moreLabel, note, limit = 14 }: ShelfProps) {
  const id = useId();
  if (!books.length) return null;
  // On a curated shelf, show one copy per title/author; the grid shows every record.
  const seen = new Set<string>();
  const visible = books.filter((b) => {
    const k = duplicateKey(b);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <section className="shelf" aria-labelledby={id}>
      <div className="shelf__head">
        <h2 id={id} className="shelf__title">
          {title}
        </h2>
        {moreHref && (
          <a className="shelf__more" href={moreHref}>
            {moreLabel ?? `Ver todos os ${books.length}`}
          </a>
        )}
      </div>
      {note && <p className="shelf__note">{note}</p>}
      <ul className="shelf__row" role="list">
        {visible.slice(0, limit).map((b) => (
          <li key={b.id}>
            <BookCard book={b} />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface SearchFormProps {
  initial?: string;
  size?: "large" | "regular";
  onSearch: (q: string) => void;
  onChange?: (q: string) => void;
  autoFocus?: boolean;
}

export function SearchForm({ initial = "", size = "regular", onSearch, onChange, autoFocus }: SearchFormProps) {
  const [value, setValue] = useState(initial);
  const id = useId();
  // Follow external changes (links, "clear" buttons) without fighting the user's typing.
  useEffect(() => {
    setValue((current) => (current.trim() === initial ? current : initial));
  }, [initial]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(value.trim());
  };
  return (
    <form role="search" className={`search search--${size}`} onSubmit={submit}>
      <label htmlFor={id} className="search__label">
        Buscar livros
      </label>
      <div className="search__field">
        <svg className="search__icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="m15.5 15.5 5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          id={id}
          type="search"
          value={value}
          autoFocus={autoFocus}
          placeholder="Título, autor ou assunto"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => {
            setValue(e.target.value);
            onChange?.(e.target.value);
          }}
        />
        <button type="submit" className="search__submit">
          Buscar
        </button>
      </div>
    </form>
  );
}

export function ProvisionalNote({ children }: { children: ReactNode }) {
  return (
    <p className="provisional">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10 9v5M10 6v.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <span>{children}</span>
    </p>
  );
}
