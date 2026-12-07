import { useMemo } from "react";
import { plural, useCatalog } from "../components/ui";
import { CLASSES, labelPhrase } from "../lib/catalog";
import { href } from "../lib/router";
import { SITE } from "../lib/site";

export function Sobre() {
  const { livros, capas, fonte } = useCatalog();
  const reviewCount = useMemo(() => livros.filter((b) => b.emRevisao).length, [livros]);
  const coverCount = Object.keys(capas).length;
  const teamCount = Object.values(capas).filter((c) => c.tipo === "foto").length;
  const remoteCount = Object.values(capas).filter((c) => c.remota && c.tipo !== "foto").length;
  const publisherCount = coverCount - remoteCount - teamCount;

  return (
    <article className="page-width prose-page">
      <h1 className="page-title" tabIndex={-1}>
        {SITE.demonstracao ? "Sobre esta demonstração" : "Sobre o acervo digital"}
      </h1>
      <div className="prose">
        <p className="prose__lede">
          {SITE.demonstracao
            ? `O ${SITE.complemento} da ${SITE.nome} é um protótipo independente. Ele mostra como a planilha de catalogação que a biblioteca já usa pode virar um catálogo fácil de consultar no celular ou no computador, sem custo mensal.`
            : `O ${SITE.complemento} mostra os livros da ${SITE.nome}${SITE.instituicao ? ` (${SITE.instituicao})` : ""}, para consultar no celular ou no computador.`}
        </p>

        {SITE.preliminar ? (
          <>
            <h2>O que está aqui</h2>
            <p>
              São {plural(livros.length, "registro", "registros")} de uma doação de livros organizada por voluntários.
              Cada registro corresponde a uma linha da planilha. Pode haver mais de um exemplar do mesmo título, e eles
              aparecem separados.
            </p>
            <p>
              Os livros da doação ainda estão sendo organizados. Por isso, este catálogo não mostra o acervo completo da
              biblioteca, não indica em que estante cada livro está e não informa se ele está disponível para
              empréstimo. Para isso, fale com a equipe da biblioteca.
            </p>

            <h2>Como os dados foram preparados</h2>
            <p>
              Voluntários registraram título, autor e editora de cada livro. Os demais campos (classificação, notação do
              autor, assuntos e idioma) foram preenchidos com apoio de pesquisa assistida por inteligência artificial em
              catálogos e fichas catalográficas.{" "}
              {plural(reviewCount, "registro foi marcado", "registros foram marcados")} para conferência com o livro em
              mãos.
            </p>
            <p>
              Essa catalogação é preliminar. Ela ainda não foi validada pela bibliotecária e pode conter erros. Os
              setores sugeridos (infantil, infantojuvenil, quadrinhos e didáticos) também são uma proposta em avaliação.
            </p>
          </>
        ) : (
          <>
            <h2>O que está aqui</h2>
            <p>
              São {plural(livros.length, "registro", "registros")}. Cada registro corresponde a uma linha da planilha do
              catálogo. Pode haver mais de um exemplar do mesmo título, e eles aparecem separados.
            </p>
            <p>
              O catálogo não indica em que estante cada livro está nem se ele está disponível para empréstimo. Para
              isso, fale com a equipe da biblioteca.
            </p>
          </>
        )}

        <p>
          {fonte.tipo === "planilha"
            ? "Os dados são lidos diretamente da planilha do catálogo. Quando a equipe corrige um livro ou cadastra um novo, pela ferramenta da equipe ou direto na planilha, a mudança aparece aqui em até um minuto, na próxima vez que a página for aberta."
            : fonte.tipo === "planilha-indisponivel"
              ? "Os dados costumam ser lidos diretamente da planilha do catálogo, mas ela não respondeu agora. Esta página mostra a versão publicada junto com o site, que pode estar desatualizada."
              : "Os dados vêm de uma cópia da planilha publicada junto com o site. Correções feitas na planilha só aparecem aqui depois de uma nova publicação."}
        </p>

        <h2>Cores das etiquetas</h2>
        <p>
          A biblioteca usa a Classificação Decimal de Dewey (CDD). A cor da etiqueta segue o primeiro algarismo da
          classificação. Os tons abaixo são aproximados.
        </p>
        <ul className="legend" role="list">
          {CLASSES.map((c) => (
            <li key={c.code}>
              <span className="legend__swatch" data-cor={c.code} aria-hidden="true" />
              <a href={href("/acervo", { classe: c.code })}>
                <strong>{c.name}</strong>
              </a>
              <span className="legend__meta">
                CDD {c.range}, {labelPhrase(c)}
              </span>
            </li>
          ))}
        </ul>

        <h2>Capas</h2>
        <p>
          {coverCount > 0
            ? `${plural(coverCount, "livro tem", "livros têm")} imagem de capa. Nos demais aparece o aviso “Capa ainda não disponível”, com o título, o autor e a etiqueta de classificação.`
            : "Ainda não há imagens de capa. Cada livro aparece com o aviso “Capa ainda não disponível”, o título, o autor e a etiqueta de classificação."}
        </p>
        {coverCount > 0 && (
          <p>
            {teamCount > 0 &&
              `${plural(teamCount, "capa é foto tirada", "capas são fotos tiradas")} pela equipe da biblioteca. `}
            {remoteCount + publisherCount > 0 && (
              <>
                {teamCount > 0 ? "As outras imagens vêm" : "As imagens vêm"}
                {remoteCount > 0 && (
                  <>
                    {" "}
                    do acervo aberto da{" "}
                    <a href="https://openlibrary.org" target="_blank" rel="noopener noreferrer">
                      Open Library
                    </a>
                  </>
                )}
                {remoteCount > 0 && publisherCount > 0 && " e"}
                {publisherCount > 0 && " dos sites das próprias editoras"}.{" "}
              </>
            )}
            A página de cada livro indica a fonte da imagem e avisa quando a capa é de outra edição da mesma obra. As
            capas são usadas apenas para identificar os livros neste catálogo gratuito, sem fins comerciais.
          </p>
        )}

        {SITE.nomeProvisorio && (
          <>
            <h2>Nome e identidade</h2>
            <p>{SITE.nomeProvisorio}</p>
          </>
        )}
      </div>
    </article>
  );
}
