import { href } from "../lib/router";

export function NotFound() {
  return (
    <div className="page-width empty empty--page">
      <h1 className="page-title" tabIndex={-1}>
        Página não encontrada
      </h1>
      <p>O endereço pode estar incompleto, ou o registro pode ter saído do catálogo.</p>
      <p>
        <a className="button button--primary" href={href("/acervo")}>
          Ir para o acervo
        </a>
      </p>
    </div>
  );
}
