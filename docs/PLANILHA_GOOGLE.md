# Ligar a planilha Google ao site e à ferramenta da equipe

Com isto, o catálogo passa a morar numa planilha Google da biblioteca:

```
ferramenta da equipe ──(salvar)──▶ planilha Google ──(leitura)──▶ site do acervo
  (celular ou computador)            ▲                              só os campos públicos
                                     └── também dá para editar direto na planilha
```

Depois de configurado, o dia a dia é simples:

- **Corrigir ou cadastrar um livro:** abra o link de acesso no celular, mexa no livro e toque em
  **Salvar**. Ou edite direto na planilha, como sempre.
- **O site atualiza sozinho:** em até 1 minuto. Com pressa? Na planilha, menu
  **Biblioteca › Atualizar o site agora**.
- **Conferir erros de digitação:** menu **Biblioteca › Conferir a planilha** mostra, linha por
  linha, CDD fora do padrão, cor errada, livro sem título.

- **Custo:** zero. Usa só uma planilha Google e um script (Apps Script) dentro dela, publicados
  pela conta Google da biblioteca. Nenhum serviço pago, nenhum servidor.
- **Privacidade:** a planilha continua **privada** (não compartilhe com "qualquer pessoa com o link").
  O site recebe só os campos públicos: título, autor, editora, ano, exemplar, idioma, assuntos,
  CDD, cor, notação, setor, foto da capa e se o livro está para ser conferido. Recipiente
  (caixa/sacola), notas de revisão e fontes nunca saem da planilha.
- **Quem pode gravar:** só quem tem a **chave da equipe**. A chave nunca vai no site.
- **Desfazer:** toda gravação fica no histórico da planilha (Arquivo › Histórico de versões).

Leva uns 15 minutos. Faça com a conta Google que vai ser dona da planilha (de preferência uma conta
Gmail só da biblioteca: docs/PUBLICAR.md, "Em nome de quem").

**Ordem, na primeira vez:** passos 1 a 3 deste guia → docs/PUBLICAR.md (publicar o site, que já
inclui o passo 4 daqui) → passo 5 deste guia (o link de acesso precisa do endereço do site).

Palavras que aparecem no caminho: **Apps Script** é o lugar, dentro da planilha, onde fica o
pequeno programa que liga a planilha ao site. **Implantar** (publicar) esse programa é o que dá a
ele um endereço na internet, o **app da Web**. **Propriedades do script** são anotações que o
programa lê, como o endereço do site.

## 1. Criar a planilha

1. No Google Drive, envie a planilha do catálogo (Novo › Upload de arquivo). Biblioteca Sonhe:
   `Catalogo_livros.xlsx`. Outra biblioteca: `modelo/Catalogo_modelo.xlsx`, vazia
   (docs/NOVA_BIBLIOTECA.md).
2. Abra o arquivo e use **Arquivo › Salvar como Planilhas Google**. Trabalhe sempre nessa cópia
   (o ícone é verde, sem "XLSX" ao lado do nome).
3. Confira que as três abas existem com estes nomes: **Catálogo**, **Revisão humana** e
   **Fontes e critérios**, e que os títulos das colunas estão na linha 2 da aba Catálogo.

## 2. Colocar o script

1. Na planilha: **Extensões › Apps Script**.
2. Apague o conteúdo do arquivo `Código.gs` que aparece e cole todo o conteúdo de
   `apps-script/Codigo.gs` deste projeto. Clique em **Salvar**.
3. Pule este item na primeira vez (o site ainda não existe); volte aqui depois de publicar o site.
   Em **Configurações do projeto** (ícone de engrenagem), no fim da página, **Propriedades do
   script › Adicionar propriedade do script**: em Propriedade, `ENDERECO_SITE`; em Valor, o
   endereço do site do acervo, por exemplo `https://biblioteca-sonhe.github.io/acervo/`. Clique em
   **Salvar propriedades do script**. Serve para o link de acesso da equipe e o botão "Ver o acervo".
4. Volte ao editor, escolha a função **testarConexao** no menu de cima e clique em **Executar**.
   O Google pede autorização:
   - escolha a conta da biblioteca;
   - se aparecer "O Google não verificou este app", clique em **Avançado › Acessar (nome do projeto)
     (não seguro)**.
     É o aviso normal para scripts feitos pela própria pessoa.
   - A lista de permissões inclui **ver e editar planilhas** e **ver, editar, criar e excluir arquivos
     do Google Drive**. O Drive é usado só para guardar as fotos de capa numa pasta "Capas do acervo"
     e para mandar à lixeira a foto antiga quando alguém troca a foto. O script não abre outros arquivos.
   - O registro de execução deve mostrar algo como "349 livros lidos da aba Catálogo".
     ("Chave configurada: NÃO" é normal neste momento: a chave é criada no passo 5.)

## 3. Publicar como app da Web

1. **Implantar › Nova implantação**. Em "Selecionar tipo", escolha **App da Web**.
2. **Executar como:** Eu (a conta da biblioteca).
   **Quem pode acessar:** Qualquer pessoa.
   ("Qualquer pessoa" é necessário para o site ler o catálogo público sem login. A planilha em si
   continua privada; ler as notas internas e gravar exige a chave.)
3. Clique em **Implantar** e copie o **URL do app da Web** (termina em `/exec`). Para achar de novo
   depois: Apps Script › **Implantar › Gerenciar implantações** (ou veja `public/config.json` no GitHub).

Teste no navegador: abra esse endereço com `?acao=catalogo` no final. Deve aparecer um texto
começando com `{"total":349,"livros":[`.

## 4. Ligar o site

No GitHub, abra o arquivo `public/config.json`, clique no lápis (editar) e deixe assim, com o
endereço do passo 3:

```json
{
  "planilha": "https://script.google.com/macros/s/…/exec"
}
```

Clique em **Commit changes**: o site se publica de novo sozinho em 1 ou 2 minutos (docs/PUBLICAR.md).
A publicação recusa qualquer outra coisa nesse arquivo, como a chave da equipe.

A partir daí, o site mostra primeiro a cópia publicada com ele (abre rápido) e, logo depois, troca
pelos dados lidos da planilha. O rodapé diz de onde vieram os dados. Se a planilha não responder,
o site continua funcionando com a cópia publicada e avisa no rodapé.

## 5. Dar acesso à equipe

1. Confira que `ENDERECO_SITE` está preenchido (passo 2, item 3).
2. Feche e abra de novo a planilha. Aparece o menu **Biblioteca** (ao lado de "Ajuda").
3. **Biblioteca › Criar chave nova (tira o acesso de todos)** cria uma chave longa e aleatória (ninguém precisa inventar nem
   digitar) e mostra o link de acesso, como `https://…/equipe/#acesso=…`. Toque em **Copiar o link**
   e mande pelo WhatsApp ou e-mail **só para quem vai revisar**. Depois, **Biblioteca › Link de
   acesso para a equipe** mostra o mesmo link de novo.
4. Quem recebe abre o link no celular uma vez. A ferramenta entra direto na planilha e lembra o
   acesso naquele aparelho. Nas próximas vezes, basta abrir `…/equipe/` (vale salvar na tela inicial).

O link funciona como uma senha: quem tem o link pode mudar livros, enviar fotos e retirar livros
do acervo. Para tirar o acesso de alguém, use **Biblioteca › Criar chave nova (tira o acesso de
todos)** e mande o link
novo para quem continua: os links antigos param de funcionar na hora. "Sair", na
ferramenta, faz o aparelho esquecer o acesso.

Como funciona o trabalho:

- A tela inicial tem só três coisas: **Cadastrar livro novo**, a busca e duas listas: **Para
  conferir** (livros com nota de revisão ainda não conferidos, ou sem CDD) e **Todos**.
- **Salvar** grava na hora, direto na planilha. Num livro "para conferir", o botão também marca
  "Conferido?". Os livros novos entram no fim da aba Catálogo, com a mesma formatação, a lista de
  setores e a fórmula da etiqueta. A COR é calculada pela CDD, que é gravada como texto (028.5
  continua 028.5). É preciso internet para salvar; se sair da tela sem salvar, a ferramenta avisa.
- **Cadastrar livro novo**, em três passos:
  1. **O livro:** digite o ISBN (perto do código de barras) e toque em Buscar: o título e a editora,
     às vezes o autor, vêm sozinhos. A busca usa a BrasilAPI (gratuita, sem conta) e envia só o
     número do ISBN. Sem ISBN, digite título, autor (Sobrenome, Nome) e editora. Se o título já
     está no acervo, a ferramenta oferece **É outro exemplar**, que copia a classificação e põe o
     próximo exemplar (ex.2, ex.3…).
  2. **Classificação:** a CDD vem da ficha catalográfica, no verso da folha de rosto. Pode copiar
     como está ("B869.3", "813.54"): a ferramenta ajusta para até 3 decimais e mostra a cor. Sem
     ficha, ela sugere a CDD dos outros livros do mesmo autor e as classes que a biblioteca mais
     usa. Dá para seguir sem CDD: o livro fica em "Para conferir".
  3. **Conferir e salvar:** a notação do autor vem pronta, calculada pela tabela Cutter-Sanborn de
     três algarismos (a mesma usada no catálogo), pela API gratuita do tabelacutter.com, que recebe
     o autor e o título. Se o nome não estiver como "Sobrenome, Nome", aparece um aviso. Outro
     exemplar mantém a notação do livro que já está no acervo. Sem internet, a ferramenta usa o
     número dos outros livros do mesmo autor ou abre a tabela na letra certa para a pessoa digitar
     o número. O assunto vem sugerido pelos livros da mesma classe. Antes de salvar, aparece a
     etiqueta como vai ficar (cor, CDD e notação).
- Ao corrigir o autor ou o título de um livro, a notação é recalculada sozinha (a menos que a
  pessoa tenha digitado outra).
- **Duas pessoas no mesmo livro:** se outra pessoa mudou o mesmo campo enquanto você editava, nada
  é gravado por cima sem perguntar: a ferramenta mostra os dois valores com dois botões, **Gravar o
  meu** e **Ficar com o da planilha**. Se o livro foi retirado nesse meio-tempo, ela avisa.
- **Sem internet no meio do salvamento:** pode tocar em Salvar de novo. Um livro novo não é
  cadastrado duas vezes.
- Sem planilha Google, a ferramenta também abre um arquivo .xlsx no computador, sem internet
  ("Trabalhar com um arquivo .xlsx"). Fotos e "Retirar do acervo" só funcionam com a planilha.

## Fotos de capa

Na página de cada livro, na ferramenta: **Adicionar foto da capa**. O celular pergunta se a pessoa
quer usar a câmera ou uma foto que já está no aparelho.

- A foto é reduzida no próprio celular (fica com uns 100 KB) e perde os dados escondidos que a
  câmera grava, como o lugar onde foi tirada.
- Antes de enviar, a pessoa confirma "A foto mostra só a capa do livro, sem pessoas". A foto
  aparece no site em até um minuto, no lugar de qualquer capa encontrada na internet.
- As fotos ficam na pasta **Capas do acervo** do Google Drive da conta da biblioteca, visíveis
  para quem tem o link (é assim que o site consegue mostrar). O nome de cada arquivo começa com o
  código do livro (R005 = linha 5).
- Na planilha aparece a coluna **Capa (foto)** com o link de cada foto. Só fotos da pasta
  **Capas do acervo** viram imagem no site: qualquer outro link colado ali é ignorado (e
  **Biblioteca › Conferir a planilha** avisa).
- No máximo 60 fotos em cada hora do relógio (a contagem recomeça na hora cheia), para proteger o
  espaço do Drive se o link de acesso vazar.
- **Trocar a foto** manda a antiga para a lixeira do Drive. **Tirar a foto do site** também.
  A lixeira guarda os arquivos por 30 dias.

## Retirar um livro do acervo

Na ferramenta, no fim da página do livro: **Retirar do acervo** (pede confirmação). Use quando o
livro foi doado, perdido ou cadastrado duas vezes.

- A linha do livro fica vazia, mas continua na planilha: o número da linha é o código do livro, e
  apagar a linha mudaria o código de todos os livros abaixo. A fórmula da etiqueta continua lá.
- A foto vai para a lixeira do Drive e as linhas do livro nas abas Revisão humana e Fontes e
  critérios são esvaziadas.
- O código do livro (R005) não volta a ser usado: um livro novo entra sempre depois do último
  livro que já existiu.
- O livro sai do site em até um minuto.
- **Desfazer:** na planilha, **Arquivo › Histórico de versões › Ver histórico de versões**, escolha
  a versão de antes e copie a linha de volta.
- Direto na planilha: apague o conteúdo das células da linha (selecione e tecle Delete), sem
  excluir a linha.

## Depois de configurado

- **Mudou o código do script?** Cole o código novo, salve, rode **testarConexao** uma vez (se o
  código novo usa uma permissão nova, como o Drive para as fotos, o Google pede autorização de novo)
  e use **Implantar › Gerenciar implantações › Editar (lápis) › Versão: Nova versão**. O endereço
  continua o mesmo. Se a ferramenta disser que o script "é de uma versão antiga", é este passo que falta. O menu **Biblioteca** e a
  atualização ao editar direto na planilha funcionam assim que o código é salvo.
- **Trocar a chave (por exemplo, se o link vazou):** **Biblioteca › Criar chave nova (tira o acesso
  de todos)**. Quem tinha o link antigo precisa do novo.
- **Editar direto na planilha** também funciona: o site vê a mudança em até 1 minuto, e na hora
  com **Biblioteca › Atualizar o site agora**. Ao digitar uma CDD, a COR ao lado se preenche
  sozinha, e uma CDD como 028.5 não perde o zero. Evite **inserir ou apagar linhas no meio** da aba Catálogo: o número da linha identifica o livro
  (R005 = linha 5) nas capas e nos links. Para um livro novo, use a ferramenta ou a primeira linha
  depois do último livro (não reaproveite a linha de um livro retirado). Um livro sem título não
  aparece no site até ter título. Se uma linha mudar de livro, o site esconde a capa que era do
  livro anterior.
- **Cópia de reserva do site:** o site guarda uma cópia do catálogo para quando a planilha não
  responde. Publicando pelo GitHub (docs/PUBLICAR.md), essa cópia é atualizada sozinha toda
  segunda-feira e a cada publicação. Se o repositório passar 60 dias sem nenhuma mudança, o GitHub
  pausa a atualização semanal: em **Actions › Publicar o site**, clique em **Enable workflow**.
- **Capas de livros novos:** use **Adicionar foto da capa** na ferramenta. Sem foto, o livro aparece
  com o aviso "Capa ainda não disponível". (O fluxo automático que achou as capas originais na
  internet só roda no computador de quem o preparou.)

## Limites (gratuitos)

O Apps Script gratuito aguenta com folga o uso de uma biblioteca comunitária: o catálogo público
fica 1 minuto em cache, cada gravação leva poucos segundos e no máximo 30 pessoas podem estar
sendo atendidas no mesmo instante. Não há cobrança: se um limite diário for atingido, o site usa a
cópia publicada até o dia seguinte.

## Testar sem conta Google (só para quem mexe no código)

`npm run planilha:local` sobe uma cópia de `Catalogo_livros.xlsx` (só na memória, o arquivo não é
alterado) que roda o mesmo `apps-script/Codigo.gs` e responde como o app da Web. Ele mostra a
chave e o endereço do site ligado a ela. Para a ferramenta da equipe, abra
`http://localhost:4173/equipe/#acesso=<chave>&planilha=http://127.0.0.1:8787/exec`
(com `npm run build:teste && npm run preview` rodando: o build normal não deixa o site publicado
falar com o computador). Os testes automáticos (`tests/planilha.test.ts`) usam o
mesmo simulador, que imita o Google Sheets inclusive no detalhe de transformar "028.5" em número
quando a célula não está formatada como texto.
