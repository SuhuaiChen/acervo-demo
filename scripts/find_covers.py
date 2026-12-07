#!/usr/bin/env python3
"""Find candidate cover images on Open Library (free, no key) and record them in the manifest.

  python3 scripts/find_covers.py            # look up every record still "pendente" without an image
  python3 scripts/find_covers.py --only R006,R007
  python3 scripts/find_covers.py --refresh  # ignore the local response cache

What it does, per record (records with the same title+author share one lookup):
  1. ISBNs found in the research evidence ("Fontes e critérios") -> Open Library edition
     (/isbn/{isbn}.json). A cover there is the identified edition: correspondencia=edicao
     when the publisher agrees with the catalogue, otherwise representativa.
  2. Otherwise a title+author search (/search.json, Portuguese editions preferred). Only strict
     matches are accepted: similar title, author surname present, and any volume/issue
     numbers in the title must match. Result: correspondencia=representativa.

It does NOT download images. Open Library asks sites not to crawl or bulk-download the covers
API and to display covers with an <img src> pointing at covers.openlibrary.org, with a
courtesy link back; the manifest therefore stores the remote URL and the Open Library page.
Requests are throttled (about one per second) and cached in data/.cache/ so re-runs are cheap.

Found covers get uso=demo: shown in a private/local demo build (`npm run covers -- --demo`),
excluded from the public build until a person reviews the match and the institution approves
public use (then set uso=permitido). Rows already decided by a person are never overwritten.
"""
from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare_covers as pc  # noqa: E402  (manifest helpers)

ROOT = Path(__file__).resolve().parent.parent
INTERNAL = ROOT / "data" / "catalog_internal.json"
CACHE = ROOT / "data" / ".cache" / "openlibrary"
REPORT = ROOT / "data" / "covers_report.md"
UA = "BibliotecaSonheAcervo/0.1 (community library catalogue demo; low volume)"
DELAY = 1.1
OL = "https://openlibrary.org"
COVER = "https://covers.openlibrary.org/b/id/{id}-{size}.jpg"

ISBN_RE = re.compile(r"\b(97[89](?:[-\s]?\d){10}|\d{9}[\dXx])\b")
STOP = {"a", "o", "as", "os", "e", "de", "da", "do", "das", "dos", "um", "uma", "the", "of", "and", "em", "no", "na", "para", "com"}

_last_request = 0.0


# ------------------------------------------------------------------ text helpers

def fold(text: str | None) -> str:
    text = unicodedata.normalize("NFD", text or "")
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def words(text: str | None) -> list[str]:
    return [w for w in fold(text).split() if w not in STOP]


def numbers(text: str | None) -> set[str]:
    """Volume/issue numbers that must agree (years like 2014 are ignored)."""
    return {n.lstrip("0") or "0" for n in re.findall(r"\d+", fold(text)) if len(n) < 4}


def surnames(author: str | None) -> list[str]:
    """'Lins, Augusto e Bourroul, Marcela' -> ['lins', 'bourroul']."""
    if not author or author == "N/A":
        return []
    out = []
    for part in re.split(r";| e |&", author):
        part = re.sub(r"\(.*?\)", "", part).strip()
        if not part:
            continue
        surname = part.split(",")[0] if "," in part else part.split()[-1]
        w = words(surname)
        if w:
            out.append(w[-1])
    return out


def title_score(catalog_title: str, candidate: str) -> float:
    a, b = " ".join(words(catalog_title)), " ".join(words(candidate))
    if not a or not b:
        return 0.0
    ratio = difflib.SequenceMatcher(None, a, b).ratio()
    ta, tb = set(a.split()), set(b.split())
    overlap = len(ta & tb) / len(ta) if ta else 0
    return max(ratio, overlap if len(ta) >= 2 else ratio)


def publisher_matches(catalog: str | None, candidates: list[str]) -> bool:
    c = set(words(catalog)) - {"editora", "edicoes", "livros", "ltda", "publisher"}
    return bool(c) and any(c & set(words(p)) for p in candidates)


# ------------------------------------------------------------------ http with cache

def get_json(url: str, refresh: bool = False) -> dict | None:
    global _last_request
    CACHE.mkdir(parents=True, exist_ok=True)
    key = CACHE / (hashlib.sha1(url.encode()).hexdigest() + ".json")
    if key.exists() and not refresh:
        data = json.loads(key.read_text(encoding="utf-8"))
        return data.get("body")
    wait = DELAY - (time.time() - _last_request)
    if wait > 0:
        time.sleep(wait)
    _last_request = time.time()
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    body = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            if e.code == 404:
                break
            if e.code in (429, 503) and attempt < 2:
                time.sleep(10 * (attempt + 1))
                continue
            print(f"  HTTP {e.code} {url}", file=sys.stderr)
            return None  # do not cache transient errors
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt < 2:
                time.sleep(5)
                continue
            print(f"  falha de rede {url}: {e}", file=sys.stderr)
            return None
    key.write_text(json.dumps({"url": url, "body": body}, ensure_ascii=False), encoding="utf-8")
    return body


# ------------------------------------------------------------------ lookups

def by_isbn(rec: dict, isbns: list[str], refresh: bool) -> dict | None:
    for isbn in isbns:
        ed = get_json(f"{OL}/isbn/{isbn}.json", refresh)
        if not ed:
            continue
        covers = [c for c in ed.get("covers", []) if isinstance(c, int) and c > 0]
        if not covers:
            continue
        pubs = ed.get("publishers", [])
        same_pub = publisher_matches(rec["editora"], pubs) or not pubs
        return {
            "cover_id": covers[0],
            "page": f"{OL}{ed.get('key', '/isbn/' + isbn)}",
            "correspondencia": "edicao" if same_pub else "representativa",
            "nota": f"ISBN {isbn} (da pesquisa) · {', '.join(pubs) or 'editora não informada'}",
        }
    return None


def by_search(rec: dict, refresh: bool) -> dict | None:
    title = rec["titulo"]
    clean_title = re.sub(r"\((?:vol|v)\.?\s*[^)]*\)|\(.*?\)", " ", title)
    names = surnames(rec["autor"])
    q = " ".join([clean_title] + names[:1])
    params = {
        "q": q,
        "lang": "pt",
        "limit": "8",
        "fields": "key,title,subtitle,author_name,cover_i,language,editions,editions.key,editions.title,"
                  "editions.subtitle,editions.cover_i,editions.language,editions.publisher",
    }
    data = get_json(f"{OL}/search.json?{urllib.parse.urlencode(params)}", refresh)
    if not data:
        return None
    want_numbers = numbers(title)
    best = None
    for doc in data.get("docs", []):
        authors = " ".join(doc.get("author_name", []))
        if names and not any(n in fold(authors).split() for n in names):
            continue
        if not names and doc.get("author_name") and len(words(title)) < 3:
            continue  # short anonymous titles are too ambiguous
        options = []
        for ed in doc.get("editions", {}).get("docs", []):
            ed_title = " ".join(filter(None, [ed.get("title"), ed.get("subtitle")]))
            if ed.get("cover_i"):
                options.append((ed_title, ed["cover_i"], f"{OL}{ed['key']}", ed.get("language", []), ed.get("publisher", [])))
        if doc.get("cover_i"):
            work_title = " ".join(filter(None, [doc.get("title"), doc.get("subtitle")]))
            options.append((work_title, doc["cover_i"], f"{OL}{doc['key']}", doc.get("language", []), []))
        for cand_title, cover_id, page, langs, pubs in options:
            if want_numbers and not want_numbers <= numbers(cand_title):
                continue
            score = title_score(title, cand_title)
            if score < 0.72:
                continue
            score += 0.1 if "por" in langs else 0
            score += 0.1 if publisher_matches(rec["editora"], pubs) else 0
            if best is None or score > best[0]:
                best = (score, cover_id, page, cand_title, langs, pubs)
    if not best:
        return None
    score, cover_id, page, cand_title, langs, pubs = best
    return {
        "cover_id": cover_id,
        "page": page,
        "correspondencia": "representativa",
        "nota": f"busca título/autor: “{cand_title}”" + (f" ({', '.join(pubs)})" if pubs else "") + f", semelhança {score:.2f}",
    }


def isbns_for(internal: dict) -> list[str]:
    ev = ((internal.get("fonte") or {}).get("evidencia")) or ""
    found = []
    for m in ISBN_RE.findall(ev):
        isbn = re.sub(r"[-\s]", "", m).upper()
        if isbn not in found:
            found.append(isbn)
    return sorted(found, key=lambda s: -len(s))  # ISBN-13 first


# ------------------------------------------------------------------ main

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma-separated ids to look up")
    ap.add_argument("--refresh", action="store_true", help="ignore cached responses")
    args = ap.parse_args(argv)

    if not INTERNAL.exists():
        print("Rode antes: python3 scripts/import_catalog.py", file=sys.stderr)
        return 1
    internal = {r["id"]: r for r in json.loads(INTERNAL.read_text(encoding="utf-8"))["registros"]}
    if not pc.MANIFEST.exists():
        pc.init_manifest()
    rows = pc.read_manifest(pc.MANIFEST)
    only = set(args.only.split(",")) if args.only else None

    results: dict[str, dict | None] = {}
    shared: dict[str, dict | None] = {}
    todo = [r for r in rows if (only is None or r["id"] in only)
            and r.get("uso", "pendente") in ("", "pendente") and not r.get("arquivo") and not r.get("url_remota")]
    print(f"{len(todo)} registros para procurar")
    for i, row in enumerate(todo, 1):
        rec = internal.get(row["id"])
        if not rec:
            continue
        isbns = isbns_for(rec)
        key = "isbn:" + ",".join(isbns) if isbns else "q:" + fold(rec["titulo"]) + "|" + fold(rec["autor"])
        if key not in shared:
            hit = by_isbn(rec, isbns, args.refresh) if isbns else None
            shared[key] = hit or by_search(rec, args.refresh)
        results[row["id"]] = shared[key]
        mark = "✓" if shared[key] else "·"
        print(f"  [{i}/{len(todo)}] {mark} {row['id']} {rec['titulo'][:60]}")

    found = 0
    for row in rows:
        hit = results.get(row["id"])
        if not hit:
            continue
        found += 1
        row.update({
            "url_remota": COVER.format(id=hit["cover_id"], size="M"),
            "url_remota_grande": COVER.format(id=hit["cover_id"], size="L"),
            "pagina_fonte": hit["page"],
            "fonte": "Open Library",
            "correspondencia": hit["correspondencia"],
            "uso": "demo",
            "observacoes": hit["nota"] + " · conferir se a capa corresponde ao livro; uso público depende de aprovação",
        })
    pc.write_manifest(pc.MANIFEST, rows)

    missing = [r for r in rows if not r.get("url_remota") and not r.get("arquivo")]
    REPORT.write_text(
        "# Capas: resultado da busca\n\n"
        f"- Encontradas nesta execução: {found} de {len(todo)} procuradas\n"
        f"- Com capa no manifesto (todas as fontes): {sum(1 for r in rows if r.get('url_remota') or r.get('arquivo'))} de {len(rows)}\n"
        f"- Correspondência: edição {sum(r.get('correspondencia') == 'edicao' for r in rows)}, "
        f"representativa {sum(r.get('correspondencia') == 'representativa' for r in rows)}\n\n"
        "## Sem capa\n\n" + "\n".join(f"- {r['id']} {r['titulo']} ({r['autor']})" for r in missing) + "\n",
        encoding="utf-8",
    )
    print(f"{found} capas encontradas; {len(missing)} registros sem capa (lista em {REPORT.relative_to(ROOT)})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
