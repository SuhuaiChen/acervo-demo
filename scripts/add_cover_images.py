#!/usr/bin/env python3
"""Download, verify and add cover images found on publishers' pages (by hand or by research agents).

  python3 scripts/add_cover_images.py CANDIDATES.json [...] [--dry-run]

Each file is a JSON array of objects:
  {"ids": ["R012"], "image_url": "https://.../capa.jpg", "source_page": "https://editora/.../livro",
   "source_name": "Editora Ática", "match": "edicao" | "representativa", "evidence": "..."}

Nothing is trusted as given. For each candidate the script:
  1. refuses retail, review and social sites (their terms forbid this use) and non-https URLs;
  2. fetches the source page (cached) and checks that the image URL really appears in it,
     so an image cannot be attributed to a page that does not show it;
  3. downloads the image (≤ 8 MB, image content type), opens it with Pillow and refuses
     tiny images or shapes that are not a book cover;
  4. saves it as covers_source/web/<id>.<ext> and fills the manifest row (arquivo, fonte,
     pagina_fonte, correspondencia, uso=demo). It replaces only automatic decisions: rows that
     are "pendente", or "demo" rows without a cover, or with a cover from another edition when
     the new one is the same edition. "negado" rows are never touched; "permitido" rows only
     when an approved other-edition cover can be upgraded to the library's own edition (the new
     image then goes back to uso=demo until someone looks at it).

`npm run covers` then converts the files to ≤ 480 px WebP served from the site itself, so the
public site makes no requests to the publishers.
"""
from __future__ import annotations

import hashlib
import os
import subprocess
import tempfile
import html
import io
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import find_covers as fc  # noqa: E402
import prepare_covers as pc  # noqa: E402
from PIL import Image  # noqa: E402

WEB_DIR = pc.SOURCE_DIR / "web"
PAGE_CACHE = pc.ROOT / "data" / ".cache" / "pages"
MAX_BYTES = 8_000_000
DELAY = float(os.environ.get("COVER_DELAY", "1.0"))  # seconds between requests; raise it for sites that answer 429
BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
BLOCKED = re.compile(
    r"(amazon\.|media-amazon|ssl-images-amazon|goodreads|skoob|mercadolivre|mercadolibre|mlstatic|estantevirtual|"
    r"pinterest|pinimg|facebook|fbcdn|instagram|cdninstagram|twitter|twimg|tiktok|(?<!editora)saraiva\.com|livrariacultura|"
    r"americanas|submarino|shoptime|magazineluiza|magalu|casasbahia|shopee|aliexpress|ebay|wikipedia\.org|"
    r"encrypted-tbn|gstatic|googleusercontent|bing\.net|duckduckgo)", re.I)
EXTS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp", "GIF": "gif"}
_last = 0.0


def polite_get(url: str, accept: str) -> tuple[bytes, str]:
    global _last
    wait = DELAY - (time.time() - _last)
    if wait > 0:
        time.sleep(wait)
    _last = time.time()
    url = urllib.parse.quote(url, safe=":/?&=%#+,;@~!$'()*[]")  # e.g. literal spaces in file names
    req = urllib.request.Request(url, headers={"User-Agent": BROWSER_UA, "Accept": accept, "Accept-Language": "pt-BR,pt;q=0.9"})
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            data = resp.read(MAX_BYTES + 1)
            return data, resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        if e.code not in (403, 429):
            raise
        return curl_get(url, accept)  # some shops refuse Python's HTTP client but answer curl
    except (urllib.error.URLError, TimeoutError, ConnectionError):
        time.sleep(5)
        return curl_get(url, accept)


def curl_get(url: str, accept: str) -> tuple[bytes, str]:
    with tempfile.NamedTemporaryFile() as tmp:
        r = subprocess.run(
            ["curl", "-sL", "--max-time", "40", "--max-filesize", str(MAX_BYTES), "-A", BROWSER_UA,
             "-H", f"Accept: {accept}", "-H", "Accept-Language: pt-BR,pt;q=0.9",
             "-o", tmp.name, "-w", "%{http_code} %{content_type}", url],
            capture_output=True, text=True, check=False)
        code, _, ctype = r.stdout.partition(" ")
        if r.returncode != 0 or code != "200":
            raise urllib.error.URLError(f"curl HTTP {code or r.returncode}")
        return Path(tmp.name).read_bytes(), ctype


def page_html(url: str) -> str | None:
    PAGE_CACHE.mkdir(parents=True, exist_ok=True)
    key = PAGE_CACHE / (hashlib.sha1(url.encode()).hexdigest() + ".html")
    if key.exists():
        return key.read_text(encoding="utf-8", errors="replace")
    try:
        data, _ = polite_get(url, "text/html,application/xhtml+xml")
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"    página inacessível: {e}")
        return None
    text = data.decode("utf-8", errors="replace")
    key.write_text(text, encoding="utf-8")
    return text


def appears_in(image_url: str, page: str) -> bool:
    """The image URL (or its distinctive path) is referenced by the page."""
    variants = {image_url, html.unescape(image_url), urllib.parse.unquote(image_url)}
    p = urllib.parse.urlsplit(image_url)
    variants.add(p.path)
    variants.add(urllib.parse.unquote(p.path))
    name = p.path.rsplit("/", 1)[-1]
    if len(name) >= 8:
        variants.add(name)
    hay = page + "\n" + html.unescape(page) + "\n" + page.replace("\\/", "/")
    return any(v and v in hay for v in variants)


def fetch_image(url: str, min_side: int = 180) -> tuple[bytes, Image.Image] | str:
    try:
        data, ctype = polite_get(url, "image/avif,image/webp,image/*,*/*;q=0.8")
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        return f"download falhou ({e})"
    if len(data) > MAX_BYTES:
        return "imagem grande demais"
    if ctype and not ctype.startswith("image/") and "octet-stream" not in ctype:
        return f"não é imagem ({ctype})"
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Exception as e:  # noqa: BLE001
        return f"imagem inválida ({e})"
    w, h = img.size
    if w < min_side or h < min_side:
        return f"imagem pequena demais ({w}x{h})"
    if not 0.8 <= h / w <= 1.9:
        trimmed = pc.trim_background(img)  # e.g. a photo of the book on a wide white backdrop
        tw, th = trimmed.size
        if trimmed is img or not 0.8 <= th / tw <= 1.9 or min(tw, th) < min_side:
            return f"formato que não parece capa ({w}x{h})"
    return data, img


def replaceable(row: dict, match: str) -> bool:
    if row.get("uso") == "negado" or "revisão visual" in row.get("observacoes", ""):
        return False  # a person rejected this row's image: only a person changes it again
    if row.get("uso") == "permitido" and not (match == "edicao" and row.get("correspondencia") == "representativa"):
        return False  # approved covers are only ever upgraded to the library's own edition
    shown = row.get("correspondencia") in pc.PUBLISHABLE_MATCH and (row.get("arquivo") or row.get("url_remota"))
    if not shown:
        return True
    return match == "edicao" and row.get("correspondencia") != "edicao"


def main(argv: list[str]) -> int:
    dry = "--dry-run" in argv
    files = [a for a in argv if not a.startswith("--")]
    if not files:
        print(__doc__)
        return 2
    catalog = {b["id"]: b for b in json.loads(pc.CATALOG.read_text(encoding="utf-8"))["livros"]}
    rows = pc.read_manifest(pc.MANIFEST)
    by_id = {r["id"]: r for r in rows}
    stats = {"adicionadas": 0, "rejeitadas": 0, "mantidas": 0}
    WEB_DIR.mkdir(parents=True, exist_ok=True)
    for f in files:
        for c in json.loads(Path(f).read_text(encoding="utf-8")):
            ids = [i for i in c.get("ids", []) if i in catalog]
            img_url, page_url = c.get("image_url", ""), c.get("source_page", "")
            label = f"{ids} {catalog[ids[0]]['titulo'][:45] if ids else ''}"

            def reject(why: str) -> None:
                stats["rejeitadas"] += 1
                print(f"  rejeitado {label}: {why}")

            if not ids:
                reject("ids desconhecidos")
                continue
            if c.get("match") not in ("edicao", "representativa"):
                reject(f"match inválido {c.get('match')!r}")
                continue
            if not (img_url.startswith("https://") and page_url.startswith("https://")):
                reject("URLs precisam ser https")
                continue
            if BLOCKED.search(img_url) or BLOCKED.search(page_url):
                reject("site de varejo/rede social/resenhas: termos não permitem")
                continue
            if not any(replaceable(by_id[i], c["match"]) for i in ids):
                stats["mantidas"] += len(ids)
                continue
            page = page_html(page_url)
            if page is None:
                reject("página de origem inacessível")
                continue
            if not appears_in(img_url, page):
                reject("a imagem não aparece na página citada")
                continue
            # the library's own edition is worth a smaller image (e.g. old comic issues)
            got = fetch_image(img_url, 140 if c["match"] == "edicao" else 180)
            if isinstance(got, str):
                reject(got)
                continue
            data, img = got
            ext = EXTS.get(img.format or "", "jpg")
            for rid in ids:
                row = by_id[rid]
                if not replaceable(row, c["match"]):
                    stats["mantidas"] += 1
                    continue
                name = f"web/{rid}.{ext}"
                if not dry:
                    for old in WEB_DIR.glob(f"{rid}.*"):
                        old.unlink()
                    (pc.SOURCE_DIR / name).write_bytes(data)
                row.update({
                    "arquivo": name, "url_remota": "", "url_remota_grande": "",
                    "pagina_fonte": page_url,
                    "fonte": (c.get("source_name") or urllib.parse.urlsplit(page_url).hostname or "")[:80],
                    "correspondencia": c["match"], "uso": "demo",
                    "observacoes": f"pesquisa assistida: {c.get('evidence', '')[:160]} · imagem {img.size[0]}x{img.size[1]} "
                                   "conferida na página de origem",
                })
                stats["adicionadas"] += 1
                print(f"  ✓ {rid} {catalog[rid]['titulo'][:45]} <- {urllib.parse.urlsplit(page_url).hostname} ({c['match']})")
    if not dry:
        pc.write_manifest(pc.MANIFEST, rows)
    print(("(simulação) " if dry else "") + ", ".join(f"{k}: {v}" for k, v in stats.items()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
