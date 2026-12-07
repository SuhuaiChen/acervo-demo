import { useState } from "react";
import { type Book, type CoverInfo, CLASS_BY_CODE, authorLabel } from "../lib/catalog";

function titleParts(title: string): [string, string | null] {
  // "Título: subtítulo" -> main title + smaller subtitle, when the split is sensible
  const i = title.indexOf(": ");
  if (i > 2 && i < title.length - 3) return [title.slice(0, i), title.slice(i + 2)];
  return [title, null];
}

/** Displays a library spine label: colour band + CDD + author notation. */
export function SpineLabel({ book, className = "" }: { book: Book; className?: string }) {
  const cls = book.cor ? CLASS_BY_CODE[book.cor] : null;
  return (
    <span className={`spine-label ${className}`} data-cor={cls ? cls.code : "none"}>
      <span className="spine-label__band" />
      <span className="spine-label__cdd">{book.cdd ?? "s/ CDD"}</span>
      {book.notacao && <span className="spine-label__not">{book.notacao}</span>}
    </span>
  );
}

/**
 * Shown when there is no image of the book's cover yet. Says so plainly and keeps the
 * catalogue data (title, author, spine label) so the card still identifies the book.
 */
function NoCover({ book }: { book: Book }) {
  const [main] = titleParts(book.titulo);
  const author = authorLabel(book);
  return (
    <div className="no-cover">
      <span className="no-cover__status">
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
          <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H18v15H6.5A1.5 1.5 0 0 0 5 19.5m0-15v15m0 0A1.5 1.5 0 0 0 6.5 21H18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Capa ainda não disponível
      </span>
      <span className="no-cover__title" aria-hidden="true">{main}</span>
      {author && <span className="no-cover__author" aria-hidden="true">{author}</span>}
      <SpineLabel book={book} className="no-cover__label" />
    </div>
  );
}

interface CoverProps {
  book: Book;
  cover?: CoverInfo;
  /** alt text for real images; empty when the title is printed next to the cover */
  alt?: string;
  eager?: boolean;
  /** use the larger image when available (book page) */
  large?: boolean;
}

export function Cover({ book, cover, alt = "", eager = false, large = false }: CoverProps) {
  const [failed, setFailed] = useState(false);
  if (cover && !failed) {
    return (
      <div className="cover cover--image">
        <img
          src={large && cover.srcGrande ? cover.srcGrande : cover.src}
          width={cover.w}
          height={cover.h}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          // some sources answer a missing cover with a 1x1 placeholder instead of an error
          onLoad={(e) => e.currentTarget.naturalWidth < 20 && setFailed(true)}
        />
      </div>
    );
  }
  return (
    <div className="cover">
      <NoCover book={book} />
    </div>
  );
}
