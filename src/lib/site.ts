// Everything that names this particular library lives in biblioteca.json at the project root.
// Another library or institute copies the project and edits only that file (see docs/NOVA_BIBLIOTECA.md).
import cfg from "../../biblioteca.json";

export interface SiteSettings {
  /** short name, shown in the header: "Biblioteca Sonhe" */
  nome: string;
  /** second line of the name: "Acervo Digital" */
  complemento: string;
  instituicao: string;
  cidade: string;
  /** home page, after "349 livros": "doados ao …" */
  frase: string;
  /** true while the site shows a sample (adds the "demonstração" notes) */
  demonstracao: boolean;
  /** true while the cataloguing is not yet validated by the librarian (adds the "preliminar" notes) */
  preliminar: boolean;
  aviso: string;
  rodape: string;
  /** about page, last paragraph; empty to leave it out */
  nomeProvisorio: string;
}

export const SITE: SiteSettings = cfg;
export const SITE_TITLE = `${SITE.nome} · ${SITE.complemento}`;
