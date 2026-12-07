#!/usr/bin/env python3
"""Write data/covers_review.html: every cover in the manifest on one page, for a person to check.

  python3 scripts/covers_contact_sheet.py

Open the file in a browser (images load from their source). Each card shows the record id, the
catalogue title and author, the match status and a link to the source page. Covers marked
"incerta" are shown separately with the reason. Bad images (title pages, blank scans, photos of
the back cover, a different volume) should be set to correspondencia=incerta or uso=negado in
data/covers_manifest.csv. This page is internal: it is not part of the site build.
"""
from __future__ import annotations

import html
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare_covers as pc  # noqa: E402

OUT = pc.ROOT / "data" / "covers_review.html"


def card(r: dict, book: dict) -> str:
    src = r.get("url_remota") or (f"../covers_source/{r['arquivo']}" if r.get("arquivo") else "")
    e = html.escape
    link = f'<a href="{e(r["pagina_fonte"])}" target="_blank" rel="noopener">fonte</a>' if r.get("pagina_fonte") else e(r.get("fonte", ""))
    return (
        f'<figure class="{e(r.get("correspondencia", ""))}"><img loading="lazy" referrerpolicy="no-referrer" src="{e(src)}" alt="">'
        f'<figcaption><b>{e(r["id"])}</b> {e(book.get("titulo", ""))}<br><small>{e(book.get("autor") or "")}</small><br>'
        f'<small>{e(r.get("correspondencia", ""))} · {e(r.get("uso", ""))} · {link}</small>'
        + (f'<br><small class="note">{e(r.get("observacoes", "")[:140])}</small>' if r.get("correspondencia") == "incerta" else "")
        + "</figcaption></figure>"
    )


def main() -> int:
    books = {b["id"]: b for b in json.loads(pc.CATALOG.read_text(encoding="utf-8"))["livros"]}
    rows = [r for r in pc.read_manifest(pc.MANIFEST) if r.get("url_remota") or r.get("arquivo")]
    ok = [r for r in rows if r.get("correspondencia") in pc.PUBLISHABLE_MATCH]
    doubt = [r for r in rows if r not in ok]
    page = f"""<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="robots" content="noindex">
<title>Revisão das capas ({len(ok)} + {len(doubt)} incertas)</title>
<style>
body{{font:14px system-ui,sans-serif;margin:1.5rem;background:#f6f5f2;color:#222}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}}
figure{{margin:0;background:#fff;padding:8px;border-radius:6px;border:1px solid #ddd}}
img{{width:100%;aspect-ratio:2/3;object-fit:contain;background:#eee;display:block}}
figcaption{{margin-top:6px;line-height:1.3}} .note{{color:#8a4b00}} .incerta{{border-color:#e0a040}}
</style>
<h1>Revisão das capas</h1>
<p>{len(ok)} capas com correspondência <i>edicao</i> ou <i>representativa</i>. Confira se cada imagem é a capa do livro
(não folha de rosto, verso, outro volume). Corrija em <code>data/covers_manifest.csv</code> e rode
<code>npm run covers:demo</code>.</p>
<div class="grid">{''.join(card(r, books.get(r['id'], {})) for r in ok)}</div>
<h2>Incertas (não aparecem no site)</h2>
<div class="grid">{''.join(card(r, books.get(r['id'], {})) for r in doubt)}</div>
</html>
"""
    OUT.write_text(page, encoding="utf-8")
    print(f"{len(ok)} + {len(doubt)} incertas -> {OUT.relative_to(pc.ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
