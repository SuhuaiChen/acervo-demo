#!/usr/bin/env python3
"""Verify cover candidates (e.g. found by hand or by research agents) and add them to the manifest.

  python3 scripts/add_cover_candidates.py CANDIDATES.json [...] [--dry-run]

Each file is a JSON array of objects:
  {"ids": ["R012"], "cover_id": 123, "edition_key": "/books/OL1M" | null,
   "work_key": "/works/OL1W" | null, "match": "edicao" | "representativa", "evidence": "..."}

Nothing is trusted as given. For each candidate the script:
  1. fetches the cited Open Library edition/work JSON (cached, ~1 request/s) and checks that
     cover_id is really in its "covers" list;
  2. compares the Open Library title with the catalogue title (low similarity -> "incerta",
     which is never shown, so a person can look at it);
  3. checks that the image exists (covers.openlibrary.org by cover ID, ?default=false, HEAD);
  4. fills only manifest rows that are still "pendente" with no file or URL (human decisions are
     never overwritten), as uso=demo with the source page for attribution.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import find_covers as fc  # noqa: E402
import prepare_covers as pc  # noqa: E402

MIN_TITLE = 0.5


def cover_exists(cover_id: int) -> bool:
    url = f"https://covers.openlibrary.org/b/id/{cover_id}-S.jpg?default=false"
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": fc.UA})
    time.sleep(fc.DELAY)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status == 200
    except urllib.error.HTTPError:
        return False
    except (urllib.error.URLError, TimeoutError):
        return False


def check(c: dict, titles: dict[str, str]) -> tuple[str | None, str, dict | None]:
    """Return (correspondencia or None if rejected, note, source record)."""
    try:
        cover_id = int(c["cover_id"])
    except (KeyError, TypeError, ValueError):
        return None, "cover_id inválido", None
    if c.get("match") not in ("edicao", "representativa"):
        return None, f"match inválido {c.get('match')!r}", None
    for key in (c.get("edition_key"), c.get("work_key")):
        if not key or not str(key).startswith(("/books/OL", "/works/OL")):
            continue
        data = fc.get_json(f"{fc.OL}{key}.json")
        if not data or cover_id not in (data.get("covers") or []):
            continue
        ol_title = " ".join(filter(None, [data.get("title"), data.get("subtitle")]))
        score = max(fc.title_score(titles[i], ol_title) for i in c["ids"])
        # translated/original-language titles legitimately score low: keep them, flagged incerta
        match = c["match"] if score >= MIN_TITLE else "incerta"
        return match, f"{key} “{ol_title}” (semelhança {score:.2f})", {"key": key, "data": data}
    return None, "cover_id não aparece no registro citado da Open Library", None


def main(argv: list[str]) -> int:
    dry = "--dry-run" in argv
    files = [a for a in argv if not a.startswith("--")]
    if not files:
        print(__doc__)
        return 2
    catalog = {b["id"]: b for b in json.loads(pc.CATALOG.read_text(encoding="utf-8"))["livros"]}
    titles = {i: b["titulo"] for i, b in catalog.items()}
    rows = pc.read_manifest(pc.MANIFEST)
    by_id = {r["id"]: r for r in rows}
    stats = {"adicionadas": 0, "incertas": 0, "rejeitadas": 0, "ignoradas": 0}
    for f in files:
        for c in json.loads(Path(f).read_text(encoding="utf-8")):
            ids = [i for i in c.get("ids", []) if i in catalog]
            if not ids:
                stats["rejeitadas"] += 1
                print(f"  rejeitado: ids desconhecidos {c.get('ids')}")
                continue
            c["ids"] = ids
            match, note, src = check(c, titles)
            if match is None:
                stats["rejeitadas"] += 1
                print(f"  rejeitado {ids}: {note}")
                continue
            if not cover_exists(int(c["cover_id"])):
                stats["rejeitadas"] += 1
                print(f"  rejeitado {ids}: imagem {c['cover_id']} não existe na Open Library")
                continue
            for rid in ids:
                row = by_id.get(rid)
                if (row is None or row.get("uso") != "pendente" or row.get("arquivo") or row.get("url_remota")
                        or "revisão visual" in row.get("observacoes", "")):
                    stats["ignoradas"] += 1
                    continue
                cid = int(c["cover_id"])
                row.update({
                    "url_remota": fc.COVER.format(id=cid, size="M"),
                    "url_remota_grande": fc.COVER.format(id=cid, size="L"),
                    "pagina_fonte": f"{fc.OL}{src['key']}",
                    "fonte": "Open Library",
                    "correspondencia": match,
                    "uso": "demo",
                    "observacoes": f"pesquisa assistida: {c.get('evidence', '')[:160]} · verificado: {note} · "
                                   "conferir se a capa corresponde ao livro; uso público depende de aprovação",
                })
                stats["incertas" if match == "incerta" else "adicionadas"] += 1
                print(f"  {'?' if match == 'incerta' else '✓'} {rid} {titles[rid][:50]} -> {note}")
    if not dry:
        pc.write_manifest(pc.MANIFEST, rows)
    print(("(simulação) " if dry else "") + ", ".join(f"{k}: {v}" for k, v in stats.items()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
