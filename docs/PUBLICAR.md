# Publicar o site (GitHub Pages) e passar para outra pessoa depois

Custo: zero. O site fica em `https://<nome>.github.io/<repositório>/` e a ferramenta da equipe em
`…/equipe/`. Tudo funciona no GitHub Pages: busca, páginas dos livros, capas, leitura da planilha
Google e a ferramenta da equipe (ela lê e grava na planilha direto do navegador).

Os menus do GitHub só existem em inglês: os nomes em inglês abaixo são os que aparecem na tela.
**Repositório** é a pasta do projeto guardada no GitHub. **Actions** é a parte do GitHub que monta
e publica o site sozinha a cada mudança.

## Antes de começar: em nome de quem

Para passar o projeto adiante sem refazer nada, crie desde o começo **contas da biblioteca**, não
pessoais:

| O quê | Recomendação | Por quê |
| --- | --- | --- |
| Google | uma conta Gmail só da biblioteca (ex.: biblioteca.sonhe@…) | dona da planilha, do script e das fotos. Trocar o dono do script depois obriga a publicar o app da Web de novo, e o endereço muda. (Uma conta Google Workspace também funciona.) |
| GitHub | uma **organização** gratuita (ex.: `biblioteca-sonhe`), **usada só para o acervo** | você é dona agora; depois adiciona outra pessoa como dona e sai. O endereço do site não muda |

**Use a organização só para o acervo.** Todos os sites publicados por uma mesma organização
(`biblioteca-sonhe.github.io/…`) dividem o mesmo espaço no navegador: um outro site dela poderia ler
a chave da equipe guardada no celular. Uma biblioteca, uma organização. (Com domínio próprio, o
problema não existe.)

Guarde as senhas dessas contas num lugar que a instituição controle.

## O que fica público

No plano gratuito, o GitHub Pages só publica repositórios **públicos**. O repositório tem o código
do site, as capas aprovadas, a planilha modelo vazia e a cópia pública do catálogo (os mesmos dados
que o site já mostra). Ficam **fora** (estão no `.gitignore`): as planilhas .xlsx com livros, o
arquivo interno do catálogo, os relatórios de importação e de capas e as notas do projeto.
Recipientes (caixas e sacolas), notas de revisão e a chave da equipe nunca entram: a publicação
recusa (`scripts/check_dist.mjs`).

As fotos de capa tiradas pela equipe não ficam no GitHub: ficam no Google Drive da conta da
biblioteca (pasta "Capas do acervo"), abertas para quem tem o link, e o site as mostra de lá.

## Publicar pela primeira vez

1. Crie a organização no GitHub (**não** crie o repositório: o passo 3 cria).
2. No GitHub Desktop: **File › Add local repository**, escolha esta pasta. Ele avisa que a pasta
   ainda não é um repositório: clique em **create a repository** e depois em **Create repository**.
   Confira na lista de arquivos que nenhuma planilha com livros (.xlsx) aparece; só
   `modelo/Catalogo_modelo.xlsx`, que é vazia.
3. **Publish repository**: em Name, `acervo`; em Organization, a organização da biblioteca;
   **desmarque "Keep this code private"**. Clique em **Publish repository**.
4. No site do GitHub, no repositório: **Settings › Pages › Source: GitHub Actions**.
5. **Actions › Publicar o site › Run workflow**. (A primeira tentativa, feita no passo 3, falha
   porque o Pages ainda não estava ligado: é normal.) Em 1 a 2 minutos aparece o endereço, algo
   como `https://biblioteca-sonhe.github.io/acervo/`.
6. Ligue a planilha (docs/PLANILHA_GOOGLE.md):
   - no Apps Script, a propriedade `ENDERECO_SITE` com esse endereço (guia da planilha, passo 2,
     item 3);
   - no GitHub, `public/config.json` com o endereço do app da Web (guia da planilha, passo 4).
     Depois de **Commit changes** o site se publica de novo sozinho;
   - por fim, o passo 5 do guia da planilha (link de acesso da equipe).

Depois disso, ninguém precisa publicar para mudar livros: a equipe muda a planilha e o site mostra.
Publicar de novo só é preciso para mudar o visual, o texto do site (`biblioteca.json`) ou as capas
antigas. O fluxo também roda toda segunda-feira, para atualizar a cópia de reserva do catálogo. Se o
repositório passar 60 dias sem nenhuma mudança, o GitHub pausa essa atualização semanal: em
**Actions › Publicar o site**, clique em **Enable workflow**.

## Quando o site deixar de ser uma demonstração

Enquanto isto não for feito, o site funciona para quem tem o endereço, mas não aparece nas buscas
do Google e mostra os avisos de demonstração. No GitHub, edite (lápis › Commit changes):

1. `biblioteca.json`:
   - `"demonstracao": false` (tira os avisos de demonstração);
   - `"preliminar": false` **só depois que a bibliotecária validar a catalogação** (tira os avisos
     de "catalogação preliminar");
   - `"nomeProvisorio": ""` (tira o parágrafo sobre o nome provisório);
   - reescreva `"rodape"`, por exemplo: "Catálogo da Biblioteca Sonhe. Para emprestar um livro,
     fale com a equipe."
2. `index.html`: apague a linha `<meta name="robots" content="noindex, nofollow" />`. (A página da
   equipe, `equipe/index.html`, fica sempre fora das buscas: não mexa na linha dela.)

## Passar para outra pessoa ou instituição

- **GitHub:** na organização, **People › Invite member**, papel **Owner**. Depois que a pessoa
  aceitar, você pode sair. O site continua no mesmo endereço.
- **Google, com uma conta só da biblioteca:** passe a senha da conta. Nada mais muda.
- **Google, se a planilha estiver numa conta pessoal:**
  1. Compartilhe a planilha com a nova conta e, em **Compartilhar**, mude a função dela para
     **Proprietário**. Faça o mesmo com a pasta **Capas do acervo** e com as fotos dentro dela.
  2. Com a nova conta, abra **Extensões › Apps Script** e faça **Implantar › Nova implantação**
     (guia da planilha, passo 3). O endereço do app da Web muda.
  3. Atualize `public/config.json` no GitHub com o endereço novo.
  4. Com a nova conta, rode **Biblioteca › Criar chave nova (tira o acesso de todos)** e mande os
     links novos.
  5. Na conta antiga, **Implantar › Gerenciar implantações › Arquivar** a implantação antiga. Só
     apague a conta antiga depois de tudo isso: se ela sumir antes, as fotos somem do site.
- **Domínio próprio (opcional):** Settings › Pages › Custom domain. O domínio é pago à parte; o
  endereço `github.io` é gratuito.

## Outra hospedagem

O site é uma pasta de arquivos (`npm run build` gera `dist/`). Funciona em qualquer hospedagem de
site estático, numa subpasta ou não. Cloudflare Pages e Netlify têm plano gratuito e aceitam
repositório privado, mas lá o projeto não se transfere entre contas: quem assume cria o projeto de
novo (uns 10 minutos).
