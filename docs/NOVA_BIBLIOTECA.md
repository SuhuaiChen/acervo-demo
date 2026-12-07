# Usar este projeto em outra biblioteca

Outra biblioteca ou instituição pode ter o próprio acervo digital, de graça, com a mesma planilha,
a mesma ferramenta da equipe e o mesmo site. Ninguém precisa mexer no código.

## O que muda de uma biblioteca para outra

Só três coisas:

1. **`biblioteca.json`**: o nome, a instituição, a cidade e os textos de aviso. Exemplo:

   ```json
   {
     "nome": "Biblioteca Comunitária Exemplo",
     "complemento": "Acervo Digital",
     "instituicao": "Associação Exemplo",
     "cidade": "Recife",
     "frase": "da biblioteca comunitária. Busque por título, autor ou assunto.",
     "demonstracao": false,
     "preliminar": false,
     "aviso": "",
     "rodape": "Catálogo da Biblioteca Comunitária Exemplo. Para emprestar um livro, fale com a equipe.",
     "nomeProvisorio": ""
   }
   ```

   - `frase` vem logo depois do número de livros na página inicial ("1.200 livros da biblioteca
     comunitária…").
   - `demonstracao: true` mostra o aviso de demonstração (o texto de `aviso`).
   - `preliminar: true` mostra os avisos de "catalogação preliminar". Esses textos foram escritos
     para a doação da Biblioteca Sonhe (falam de uma doação, de pesquisa assistida por
     inteligência artificial e da validação pela bibliotecária): outra biblioteca deixa `false`.
   - `nomeProvisorio`, se não estiver vazio, aparece na página Sobre.
2. **A planilha**: comece de `modelo/Catalogo_modelo.xlsx`, uma planilha vazia com as três abas
   (Catálogo, Revisão humana e Fontes e critérios) e os títulos de coluna que o script espera. Não
   mude os nomes das abas nem os títulos da linha 2 da aba Catálogo. Depois, siga
   docs/PLANILHA_GOOGLE.md.
3. **`public/config.json`**: o endereço do app da Web da nova planilha.

## Passo a passo

1. No GitHub deste projeto, **Use this template › Create a new repository**, na organização da
   nova biblioteca (uma organização só para o acervo: docs/PUBLICAR.md explica por quê). Quem
   mantém este projeto precisa marcar, uma vez, **Settings › Template repository**.
2. No repositório novo, apague o que é da Biblioteca Sonhe:
   - a pasta `public/covers/` e o arquivo `public/data/covers.json` (capas);
   - o conteúdo de `public/data/catalog.json`: troque por `{"total":0,"livros":[]}`. Sem isso, o
     site da nova biblioteca mostraria os livros da Sonhe enquanto a planilha nova não responde.
3. Edite `biblioteca.json` (dá para editar pelo próprio site do GitHub, no ícone de lápis).
4. Monte a planilha Google e o script (docs/PLANILHA_GOOGLE.md) e coloque o endereço em
   `public/config.json`.
5. Publique (docs/PUBLICAR.md). A cópia de reserva do catálogo vem da planilha nova na primeira
   publicação.

Capas: a equipe nova usa **Adicionar foto da capa** na ferramenta. As fotos vão para o Drive da
conta dela. Nada é compartilhado com outra biblioteca: nem a chave, nem as fotos, nem o que fica
salvo no celular.

## Cores das etiquetas

As cores seguem o primeiro algarismo da CDD, como nas etiquetas da Biblioteca Sonhe. Se a nova
biblioteca usa outras cores, mude os tons em `src/styles/tokens.css` (as linhas `--label-…`) e os
nomes das cores em `src/lib/catalog.ts` (`CLASSES`). Isso já é mexer no código: peça ajuda a quem
mantém o projeto.
