# Biblioteca Sonhe — Acervo Digital (PoC)

A static, mobile-friendly catalog for the books donated to Instituto Sonhe, generated from
the library's existing Excel workbook. No paid service, no database server, no AI at runtime.
Optionally, the catalogue can live in a Google Sheet that the review tool writes to and the site
reads (free Apps Script web app; see "Google Sheet link" below). "Biblioteca Sonhe — Acervo Digital" is a provisional demo name, not official branding.

See `PROJECT.md` for background, constraints and roadmap. This repository contains P0 (the public
catalog) and P1 (a local review tool for staff and volunteers, see below).

## Quick start

Requirements: Node 20+ and Python 3.10+ with `openpyxl` (and `Pillow` for covers).

```bash
npm install
npm run data      # Catalogo_livros.xlsx -> public/data/catalog.json (+ local report)
npm run dev       # http://localhost:5173
```

`npm run build` type-checks, builds to `dist/` and runs `scripts/check_dist.mjs`, which fails the
build if spreadsheets, internal data, container ids (Caixa/Sacola) or review notes reach `dist/`.
`npm run preview` serves the built site. `npm test` runs the frontend (Vitest) and Python tests.

The build uses relative paths and hash routing (`#/acervo`, `#/livro/R006`), so `dist/` works on
any static host or sub-path with no rewrite rules.

## Data flow

```
Catalogo_livros.xlsx ──┐
raw.xlsx (comparison) ─┴─> scripts/import_catalog.py ──> public/data/catalog.json   (served, display-safe)
                                                    ├──> data/catalog_internal.json (local only)
                                                    └──> data/import_report.md      (local only)
```

- Source workbooks are opened read-only and never modified. They are git-ignored.
- Each spreadsheet row becomes one record. The stable id comes from the row (`R006` = row 6 of
  `Catálogo`, the same number as `Linha` in `Revisão humana`). Duplicates are kept as separate
  records; the report lists 19 probable duplicate groups.
- CDD and author notation are kept as strings. Numeric CDD cells are converted and flagged
  (leading/trailing zeros may be lost).
- The colour is **derived** from the first digit of a valid CDD (`^\d{3}(\.\d{1,3})?$`). Invalid
  or missing CDDs get no colour and appear under “Sem classificação válida”. Any mismatch with the
  sheet's `COR` column is reported. There are currently none.
- Blank `Idioma` stays blank in the data and is shown and filtered as “Português”.
- `Autor = N/A` becomes `null` and is shown as “Autoria não indicada”.
- Public fields: id, row, title, author, publisher, year, copy, language, subjects, CDD, colour,
  notation, suggested section, and a boolean for “flagged for review”. **Not public:** donation
  container, review instructions, sources/evidence, confidence, raw-vs-enriched diff. Those live
  in `data/catalog_internal.json` for the future staff tool (P1).

To refresh after editing the workbook: run `npm run data`, check `data/import_report.md`, then
`npm run build`. `catalog.json` is derived; never edit it by hand.

## Covers

Books without a cover image show a plain placeholder that says "Capa ainda não disponível", with
the title, author and the library's spine label (CDD colour, CDD and notation). Each entry in
`covers.json` carries the catalogue title it was matched to, and the site drops a cover whose row
now holds a different book (possible when the catalogue is read live from the Google Sheet and
rows were inserted); small title corrections keep the cover.

**Decision (2026-12-06):** the project owner approved showing the covers found below on the public
site, since this is a free, non-commercial catalogue. Each book page credits the image source with
a link, and says when the cover is from another edition of the same work.

### Sources and how they are used

1. **The publisher's own site** (product pages, official shops, or Wayback Machine copies of them
   when the old page is gone). This is preferred, because it shows the library's edition. Images
   are **downloaded once, checked, and served from the site itself** as ≤480 px WebP, so the public
   site sends no requests to publishers.
2. **Open Library** (Internet Archive), whose guidelines allow showing its covers by pointing
   `<img src>` at `covers.openlibrary.org` with a courtesy link back. These are hotlinked, not
   copied, and are used when no publisher image was found.

Retail, review and social sites (Amazon, Skoob, Goodreads, Mercado Livre, Saraiva, Cultura,
Pinterest…) are refused by the import script: their terms forbid this use. Google Books would need
an API key, and creating one means a Google account, which needs the owner's decision.

```bash
npm run covers:find               # automatic Open Library search for records still "pendente"
npm run covers:add -- FILE.json   # verify Open Library candidates (cover ID really in the cited record)
python3 scripts/add_cover_images.py FILE.json   # verify + download publisher images
npm run covers:review             # data/covers_review.html: every cover on one page, for a person
npm run covers                    # public covers.json + WebP files (uso = permitido only)
npm run covers:demo               # also uso = demo, for a private preview (npm run build:demo)
```

Candidates found by people or research agents are **not trusted as given**:

- `add_cover_images.py` refuses blocked domains and non-https URLs. It fetches the cited page and
  checks that the image URL really appears in it, then downloads the image (≤8 MB) and checks it
  opens, is at least 180 px and is roughly cover-shaped. Only then does it write
  `covers_source/web/<id>.*` (git-ignored) and fill the manifest. Set `COVER_DELAY=10` for sites
  that answer 429. It falls back to `curl` for shops that refuse Python's HTTP client.
- `add_cover_candidates.py` does the same for Open Library cover IDs.
- `prepare_covers.py` trims a plain background around the cover (many publisher images show the
  cover small on a square canvas), unless that would give an implausible shape.
- A person still looks at the result (`covers:review`). Automatic checks can't tell a title page, a
  banner or a back-cover photo from a cover. Such images are set to `correspondencia = incerta`,
  which is never shown.

### Manifest and statuses (`data/covers_manifest.csv`)

One row per record: `arquivo` (file under `covers_source/`) or `url_remota` (+ `_grande`),
`pagina_fonte`, `fonte`, `correspondencia`, `uso` and notes.

- `correspondencia`: `edicao` (the library's edition), `representativa` (another edition of the
  same work; the book page says so), `incerta` (never shown).
- `uso`: `pendente` → `demo` (found, not yet reviewed; private preview only) → `permitido` (shown on
  the public site) or `negado`. Scripts never overwrite `negado`. A `permitido` other-edition cover
  is replaced only by the library's own edition, which then goes back to `demo` until reviewed.

`check_dist.mjs` fails a public build that contains `demo` covers.

## Staff tool ("Equipe", P1)

The same review tool ships two ways:

- **On the site, at `equipe/`** (built with the site from `equipe/index.html`). This is the main
  way: phone-first, connected to the Google Sheet. Staff open an **access link**
  `<site>/equipe/#acesso=<team key>` once (the sheet's menu *Biblioteca › Link de acesso para a
  equipe* makes it). The key is in the URL fragment, which browsers never send to a server; the tool
  stores it in `localStorage`, removes it from the address bar and connects to the sheet named in
  the site's `config.json`. Next visits go straight in; "Sair" forgets the key. The page holds no
  data (it reads the sheet with the key), so `check_dist.mjs` only checks its scripts for record
  data, not for field names.
- **Offline, one file:** `npm run build:staff` → `dist-staff/revisao.html` (fonts and code
  inlined), for working on an `.xlsx` with no internet. The site build never contains `revisao.html`.

```bash
npm run build && npm run preview   # site at :4173, staff tool at :4173/equipe/
npm run build:teste                # same, but allowed to talk to npm run planilha:local
npm run build:staff                # offline single file
```

Connected to the sheet, each book page also has **Foto da capa** (camera → shrunk to ~100 KB
JPEG in the browser, which also drops EXIF/GPS → `POST acao:"capa"` → Drive folder "Capas do
acervo", shared by link; the sheet's `Capa (foto)` column holds the link; the public catalogue
exposes only `https://drive.google.com/thumbnail?id=…` addresses, and a team photo wins over any
online cover) and **Retirar do acervo** (`acao:"retirar"`: clears the row's data but keeps the row,
its label formula and every other book's id; trashes the photo; empties the book's Revisão humana
row). Both act immediately and check the row still holds the same title. Photos publish without
review (owner's choice); the sender confirms "só a capa, sem pessoas".

Hardening (from the pre-launch audit):
- The key only ever goes to the sheet in the site's `config.json`: an access link's `&planilha=`
  is honoured only on localhost, and receiving a link forgets any address stored before.
- Storage names include the site's folder, to keep two libraries' edits apart. This is not a
  security boundary (every page on `org.github.io` shares an origin): one GitHub organization per
  library (docs/PUBLICAR.md).
- Built pages carry a Content-Security-Policy (scripts only from the site; the team page may only
  talk to the sheet's web app, BrasilAPI for ISBN lookups and tabelacutter.com for author notation, which receive only the ISBN,
  or the author and title). `npm run build:teste` adds localhost to `connect-src` for the
  stand-in sheet; the normal build does not.
- Team key generated by the sheet's menu (*Criar chave nova*, 32 random hex characters); revoking
  access is one click.
- Photos: the script checks the file's magic bytes (JPEG/PNG/WebP), 600 KB max, 60 uploads per hour;
  only files inside the "Capas do acervo" folder are ever published or trashed.
- Edits remember the book's title at first change (`EditState.titulos`) and "Conferido?" at first
  click; a new book carries a random `ref` so a resend after a lost reply does not duplicate it;
  removed rows' ids are never reused (`ULTIMA_LINHA`); untitled rows stay off the public list
  (and the site/CI skip a bad entry instead of rejecting the catalogue).
- The "pendentes" CSV prefixes formula-like values with `'`.
- `biblioteca.json`: `preliminar` controls the "catalogação preliminar" notes, separately from
  `demonstracao`.

Connected to the sheet (`src/staff/Equipe.tsx`): a list ("Para conferir" / "Todos" + search), a
book screen whose one **Salvar** writes straight to the sheet (no drafts on the device), and a
3-step "Cadastrar livro novo" (ISBN lookup via BrasilAPI, CDD from the ficha catalográfica tidied to
3 decimals, author notation from the 3-figure Cutter-Sanborn table via the free tabelacutter.com
API, recalculated when the author or title changes; offline fallback: the author's number in the
catalogue, or the table page to read it by hand; helpers in `src/staff/cadastro.ts`, tested in
`tests/cadastro.test.ts`). The table itself is not bundled: the API is the source. Workflow with a file
(offline, `dist-staff/revisao.html`, the older screen in `StaffApp.tsx`):

1. Open the catalog workbook. Optionally also open `raw.xlsx` to compare original and filled-in
   values. Files are read in the browser and never uploaded.
2. The summary shows record, container and review counts, structural problems, and records with
   errors or warnings: missing title, invalid or missing CDD, COR not matching the CDD, numeric CDD
   cells, stray spaces or tabs, unknown language or section codes, non-4-digit years.
3. Filter by search, review status (to check, checked, edited, errors, warnings), container,
   colour/CDD and section. Each record shows the "O que conferir" instructions, a "Conferido" box,
   editable fields, the colour **derived** from the CDD, a three-column comparison
   (original → opened file → current), and the source/evidence and confidence from "Fontes e critérios".
4. Edits are saved automatically **only in that browser** (`localStorage`, keyed by the file's
   SHA-256). Reopening the same file restores them. They do not sync anywhere and do not change
   the public site.
5. "Baixar planilha revisada" downloads a **new** file (`…_revisado_YYYY-MM-DD.xlsx`). The source
   file is never overwritten. "Baixar registro de alterações" downloads a CSV audit log (row, field,
   old value, new value, time).
6. **Backup and teamwork.** "Salvar progresso (.json)" downloads the current edits as a small file.
   "Juntar progresso de outra pessoa" merges another volunteer's progress file, made on **exactly
   the same workbook** (checked by SHA-256). Changes that don't overlap are combined; a field the
   two people changed differently is shown side by side so you can choose which value to keep.
   Books both people added get separate rows. The tool asks the browser for persistent storage and
   warns before the tab is closed when changes are not yet in any downloaded file.
7. **Adding books.** "Adicionar livro" creates a new record after the last row (using the current
   container filter as `Recipiente`). On export the new rows copy the formatting of a plain data
   row, get the column-N label formula, and the auto-filter, the `_FilterDatabase` name and the
   section validation (M) are extended to cover them. `Recipiente` is editable for every record.
   A new book can be removed before export; books that came from the file cannot be deleted here
   (delete rows in Excel, so nothing disappears silently).

**Export fidelity.** The export does not regenerate the workbook. It patches only the edited cells
inside the sheet XML, keeping each cell's style, and copies every other part of the file
byte-for-byte: other sheets, styles, comments, formulas, validation, filters, frozen panes and
column widths. Exactly what changes:

- `Catálogo`: the edited cells. When the CDD changes, `COR` is rewritten from its first digit, or
  left blank if the CDD is invalid. Text is written as text, so `028.5` keeps its leading zero. A
  numeric year is written as a number.
- `Revisão humana`: `Conferido?` becomes `Sim` (or is cleared), and the sheet's copy of the edited
  metadata (Título, Autor, Editora, Cor, CDD, Notação, Idioma, Assunto) is updated to match.
- `Fontes e critérios` is not changed. It records what the research found.
- Not changed by design: the yellow highlight and the "CONFERIR" comment on title cells (the
  `Conferido?` column records completion), and the label formula in column N (Excel recalculates it;
  the workbook already has `fullCalcOnLoad`).

Verified by `tests/staff.test.ts` (unpatched zip entries byte-identical; exact set of changed
cells) and `scripts/verify_export.py ORIGINAL EXPORTED` (an independent openpyxl check of values,
styles, comments, merges, validation, widths, panes and filters). A sample export was also opened
in Microsoft Excel for Mac, including one with two added books: no repair prompt, values, new
rows and recalculated label formulas correct. Not tested in LibreOffice or Google Sheets (that
would mean installing software or uploading the data); opening in Apple Numbers could not be
checked automatically on this machine.

The list and record views work on phones (cards instead of a table; the record view replaces the
list and has "Voltar à lista").

Remaining limits in file mode: merging needs the progress files to be passed around by hand
(connected to the Google Sheet, the sheet is the shared copy instead); two people editing *different versions* of the workbook cannot be merged; records from
the file cannot be deleted in the tool.

## Google Sheet link (needs the library's Google account)

```
review tool ──send──▶ Google Sheet + apps-script/Codigo.gs (web app) ──GET ?acao=catalogo──▶ public site
```

Step-by-step setup in Portuguese for staff: **`docs/PLANILHA_GOOGLE.md`**. Not set up yet: it
needs the library's Google account and the owner's approval to put the catalogue there.

- `apps-script/Codigo.gs` runs inside the sheet, published as a web app ("execute as me",
  "anyone"). `GET ?acao=catalogo` returns exactly the shape of `catalog.json` (public fields only,
  cached 1 minute in chunks under the 100 KB cache limit). `POST {chave, acao:"planilha"}` returns
  the three sheets for the review tool; `POST {chave, acao:"salvar", linhas, novos}` writes edits.
  The team key is a script property (`CHAVE_EQUIPE`) and only ever travels in POST bodies.
- Writes take a script lock; CDD and other text are written with the plain-text format (so `028.5`
  is not turned into 28.5); `COR` is derived from the CDD; the `Revisão humana` copy and
  `Conferido?` are kept in step; new books are appended after the last book with the formatting
  and section validation of the row above, the label formula, and an extended filter.
- Concurrency: every sent field carries the value it had when first edited. If the sheet now holds
  something else, that field is not written and comes back as a conflict for the person to decide.
  A row whose title no longer matches is not touched at all.
- The site (`public/config.json` → `"planilha": "…/exec"`) renders the published `catalog.json`
  first, then swaps in the live data; if the sheet does not answer it keeps the published copy and
  says so in the footer. On localhost only, `?planilha=URL` overrides the config for testing.
  `check_dist.mjs` refuses a `config.json` with anything but a `script.google.com/macros/s/…/exec`
  address (so a key cannot be published by mistake).
- **Edits made directly in the sheet:** a simple `onEdit` trigger clears the cache (the site sees
  the change at its next load) and, when a CDD is typed in `Catálogo`, fills `COR` and turns a CDD
  that Sheets parsed as a number back into text (`028.5`). The menu *Biblioteca* (`onOpen`) has
  *Atualizar o site agora*, *Conferir a planilha* (row-by-row problems in plain Portuguese) and
  *Link de acesso para a equipe*.
- **Tests without Google:** `scripts/gas_emulador.mjs` is a small Google Sheets/Apps Script
  stand-in that runs the real `Codigo.gs` (including Sheets' habit of turning "028.5" into a number
  unless the cell is plain text). `tests/planilha.test.ts` checks that the sheet's public output is
  identical to the importer's `catalog.json`, that the review tool reads identical records from the
  sheet and from the `.xlsx`, and the full edit → send → site round trip with conflicts and
  concurrent additions. `npm run planilha:local` serves it on http://127.0.0.1:8787/exec (in memory,
  workbook read-only) to try the whole chain in a browser.

## Deployment (prepared, not done: needs the owner's approval)

GitHub Pages, free. Step by step in Portuguese, including handing it over later:
**`docs/PUBLICAR.md`**. Summary:

- `.github/workflows/publicar.yml` builds and deploys `dist/` on every push to `main`, weekly, and
  by hand. Before building it runs `scripts/copia_da_planilha.mjs`, which refreshes the backup copy
  `public/data/catalog.json` from the sheet's public endpoint (no key; keeps the old copy if the
  sheet does not answer). So CI needs no workbook.
- Free Pages requires a **public** repository. Internal working files are git-ignored (workbooks,
  internal catalogue, import and cover reports, cover manifest, `PROJECT.md`, `.hallmark/`).
  `check_dist.mjs` still refuses internal data in the build.
- Everything works on Pages: hash routing and relative paths (any sub-path), the sheet's web app
  answers simple CORS requests from any origin, and the staff tool is static.
- Hand-over: create a GitHub **organization** and a **library Google account** from the start.
  Organization ownership can be shared and handed over without changing the URL; an Apps Script
  web app cannot change owner (a new owner redeploys and the `/exec` URL changes).
- Other libraries: the project is a template. Everything library-specific is in
  **`biblioteca.json`** (name, institution, notices); see **`docs/NOVA_BIBLIOTECA.md`**.

`index.html` sets `noindex, nofollow` until the institution authorises a public launch.

## Project layout

```
scripts/import_catalog.py   workbook -> JSON + report
scripts/find_covers.py      automatic Open Library cover search -> manifest
scripts/add_cover_candidates.py  verify Open Library candidates -> manifest
scripts/add_cover_images.py      verify + download publisher cover images -> manifest
scripts/covers_contact_sheet.py  data/covers_review.html for visual checking
scripts/prepare_covers.py   manifest -> covers.json (+ WebP for local files)
scripts/check_dist.mjs      post-build leak/consistency check
apps-script/Codigo.gs       Google Sheet web app (catalogue for the site, read/write for the tool)
scripts/gas_emulador.mjs    local Google Sheets/Apps Script stand-in used by tests
scripts/planilha_local.mjs  local web app server (npm run planilha:local)
scripts/dump_planilha.py    workbook -> JSON as Google Sheets would hold it (seeds the stand-in)
scripts/criar_modelo.py     writes modelo/Catalogo_modelo.xlsx, the empty sheet a new library starts from
docs/PLANILHA_GOOGLE.md     staff guide to set up the Google Sheet link (Portuguese)
scripts/verify_export.py    compare an exported workbook with its source (openpyxl)
src/staff/                  review tool: xlsx.ts (read/patch), model.ts, planilha.ts + SheetSync.tsx (Google Sheet), StaffApp.tsx
equipe/index.html           entry point of the staff tool on the site (equipe/)
revisao.html                entry point of the offline single-file staff tool
biblioteca.json             the library's name and texts (the one file another library edits)
scripts/copia_da_planilha.mjs  sheet -> public/data/catalog.json backup copy (run by the deploy)
.github/workflows/publicar.yml  GitHub Pages deploy
docs/PUBLICAR.md            publishing and hand-over guide (Portuguese)
docs/NOVA_BIBLIOTECA.md     using the project for another library (Portuguese)
src/lib/                    catalog conventions, search, hash router
src/components/             cover + shared UI
src/pages/                  Home, Acervo (search/filters), Livro (details), Sobre
src/styles/                 tokens.css (colours, type, spacing, label colours), base.css, global.css (site); src/staff/staff.css (tool)
tests/                      Python (unittest) and TypeScript (Vitest) tests
```

Design: the "Sticker" look (Hallmark skill): warm paper, Bowlby One SC headings over Sofia Sans,
covers and subject tiles as die-cut stickers in the library's own label colours, one pink action
per screen. Phone first; checked at 320 to 1920px with no sideways scroll. Fonts (Bowlby One SC,
Sofia Sans; SIL OFL) are bundled from npm. The only third-party
requests are Open Library cover images (sent with `referrerpolicy="no-referrer"`; a broken image
falls back to the "no cover yet" placeholder). With the Google Sheet link configured, the site
also reads `script.google.com`. Publisher covers are served from the site itself.

## Known limitations and open questions

- Cataloguing is AI-assisted and **not librarian-validated**. 49 records are flagged for physical
  inspection. The public site says so but does not show the review instructions.
- This is one donation batch (349 records), not the library's full collection. The site never
  claims shelf location or loan availability.
- Suggested sections (I, IJ, HQ, DID) are a proposal. A blank section does not mean “adult”.
- Label swatch colours are approximations; check them against the physical labels.
- Search is token-prefix matching (accent- and case-insensitive). When nothing matches it retries
  with a spelling correction built from words in the catalogue (“machdo de asis” → “machado
  assis”) and says so. There is no stemming or synonym search.
- Discrepancies found in the workbooks (data preserved as-is):
  - `Etiqueta (opcional)` (column N) is described as unpopulated, but every row holds the formula
    `=TRIM(M&" "&F&" "&G)` without cached values. The app does not use it.
  - `raw.xlsx` already had classification data in 4 rows (6, 13, 18, 33), including numeric CDD
    cells and tab characters. The enriched workbook changed the CDD in rows 13, 18 and 33.
  - 16 titles and 14 authors were corrected between raw and enriched (typos, name order).
    Details are in `data/catalog_internal.json` → `diffOriginal`.
