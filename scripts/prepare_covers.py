#!/usr/bin/env python3
"""Prepare permitted cover images for the web demo.

This script never downloads anything. Cover files are added by hand to
`covers_source/` (git-ignored) and described in `data/covers_manifest.csv`.

  python3 scripts/prepare_covers.py --init   # create/extend the manifest with every catalog id
  python3 scripts/prepare_covers.py          # public build: only uso=permitido
  python3 scripts/prepare_covers.py --demo   # private/local demo: also uso=demo (e.g. Open Library finds)

Manifest columns (one row per catalog record):
  id               catalog id, e.g. R006 (row 6 of the Catálogo sheet)
  titulo, autor    for orientation only (copied from the catalog)
  arquivo          file name inside covers_source/, e.g. R006.jpg (a local, permitted image), or
  url_remota       an image URL the source allows sites to display directly (Open Library asks
                   for this instead of copies); url_remota_grande = larger size for the book page
  pagina_fonte     page to credit/link back (e.g. the Open Library edition page)
  fonte            where the image came from (URL, "foto própria", "editora por e-mail", ...)
  correspondencia  edicao | representativa | incerta
                   (edicao = same edition as the catalogued book; representativa = another
                   edition, shown with a note; incerta = not published)
  uso              permitido | demo | pendente | negado
                   permitido = may appear on the public site; demo = only in a private/local demo
                   build (--demo); pendente/negado = never shown
  observacoes      free text (licence, who authorised, date)

Only rows with an allowed uso, correspondencia in {edicao, representativa} and an
existing file or remote URL are used. Images are resized to at most 480 px wide (never
upscaled), keep their aspect ratio and are saved as WebP, aiming for <= 100 KB.
Covers that are no longer approved are removed from public/covers/.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "data" / "covers_manifest.csv"
SOURCE_DIR = ROOT / "covers_source"
OUT_DIR = ROOT / "public" / "covers"
OUT_JSON = ROOT / "public" / "data" / "covers.json"
CATALOG = ROOT / "public" / "data" / "catalog.json"

FIELDS = ["id", "titulo", "autor", "arquivo", "url_remota", "url_remota_grande", "pagina_fonte", "fonte",
          "correspondencia", "uso", "observacoes"]
PUBLIC_USE = {"permitido"}
DEMO_USE = {"permitido", "demo"}
MAX_WIDTH = 480
TARGET_BYTES = 100_000
PUBLISHABLE_MATCH = {"edicao", "representativa"}


def rel(path: Path) -> str:
    return str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else str(path)


def read_manifest(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return [{k: (v or "").strip() for k, v in row.items()} for row in csv.DictReader(f)]


def write_manifest(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def init_manifest() -> None:
    books = json.loads(CATALOG.read_text(encoding="utf-8"))["livros"]
    rows = read_manifest(MANIFEST)
    known = {r["id"] for r in rows}
    added = 0
    for b in books:
        if b["id"] not in known:
            rows.append({"id": b["id"], "titulo": b["titulo"], "autor": b["autor"] or "", "uso": "pendente"})
            added += 1
    order = {b["id"]: i for i, b in enumerate(books)}
    rows.sort(key=lambda r: order.get(r["id"], 10**9))
    write_manifest(MANIFEST, rows)
    print(f"{rel(MANIFEST)}: {len(rows)} linhas ({added} novas)")


def trim_background(im):
    """Crop a plain background around the cover (publisher images often show the cover small on a
    square coloured or white canvas). Only when at least three corners share the same colour."""
    from PIL import Image, ImageChops

    rgb = im.convert("RGB")
    w, h = rgb.size
    corners = [rgb.getpixel(p) for p in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1))]
    close = lambda a, b: max(abs(x - y) for x, y in zip(a, b)) <= 18  # noqa: E731
    bg = max(corners, key=lambda c: sum(close(c, o) for o in corners))
    if sum(close(bg, o) for o in corners) < 3:
        return im
    diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, bg)).convert("L")
    bbox = diff.point(lambda v: 255 if v > 30 else 0).getbbox()
    if not bbox:
        return im
    bw, bh = bbox[2] - bbox[0], bbox[3] - bbox[1]
    if bw * bh > 0.97 * w * h or bw < 0.2 * w or bh < 0.2 * h:
        return im  # nothing to trim, or the "content" is a small detail: leave it alone
    if not 0.6 <= bh / bw <= 1.8:
        return im  # implausible cover shape: the cover's own edges probably match the background
    return im.crop(bbox)


def convert(src: Path, dest: Path) -> tuple[int, int]:
    from PIL import Image, ImageOps  # imported lazily so --init works without Pillow

    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode not in ("RGB", "RGBA"):
            im = im.convert("RGB")
        im = trim_background(im)
        if im.width > MAX_WIDTH:  # never upscale
            im = im.resize((MAX_WIDTH, round(im.height * MAX_WIDTH / im.width)), Image.LANCZOS)
        for quality in (82, 74, 66, 58, 50):
            im.save(dest, "WEBP", quality=quality, method=6)
            if dest.stat().st_size <= TARGET_BYTES:
                break
        return im.width, im.height


def build(demo: bool = False) -> int:
    allowed = DEMO_USE if demo else PUBLIC_USE
    catalog_titles = {b["id"]: b["titulo"] for b in json.loads(CATALOG.read_text(encoding="utf-8"))["livros"]}
    catalog_ids = set(catalog_titles)
    rows = read_manifest(MANIFEST)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    covers: dict[str, dict] = {}
    problems: list[str] = []
    for r in rows:
        if r.get("uso") not in allowed:
            continue
        rid = r["id"]
        if rid not in catalog_ids:
            problems.append(f"{rid}: id não existe no catálogo")
            continue
        if r.get("correspondencia") not in PUBLISHABLE_MATCH:
            problems.append(f"{rid}: correspondencia '{r.get('correspondencia')}' não é publicável")
            continue
        if not r.get("fonte"):
            problems.append(f"{rid}: informe a fonte da imagem")
            continue
        # the title lets the site refuse a cover whose row now holds another book
        # (when the catalogue is read live from the Google Sheet and someone inserted a row)
        meta = {"tipo": r["correspondencia"], "uso": r["uso"], "fonte": r["fonte"], "titulo": catalog_titles.get(rid, "")}
        if r.get("pagina_fonte"):
            meta["pagina"] = r["pagina_fonte"]
        if r.get("arquivo"):
            src = SOURCE_DIR / r["arquivo"]
            dest = OUT_DIR / f"{rid}.webp"
            if not src.is_file():
                if dest.is_file():  # fresh checkout: originals are git-ignored, the WebP is committed
                    from PIL import Image
                    with Image.open(dest) as im:
                        w, h = im.size
                    covers[rid] = {"src": f"covers/{rid}.webp", "w": w, "h": h, **meta}
                    continue
                problems.append(f"{rid}: arquivo não encontrado em covers_source/ ({r['arquivo']!r})")
                continue
            try:
                w, h = convert(src, dest)
            except Exception as e:  # noqa: BLE001 - report and continue with the other covers
                problems.append(f"{rid}: não foi possível converter ({e})")
                continue
            covers[rid] = {"src": f"covers/{rid}.webp", "w": w, "h": h, **meta}
        elif r.get("url_remota", "").startswith("https://"):
            covers[rid] = {"src": r["url_remota"], **meta, "remota": True}
            if r.get("url_remota_grande", "").startswith("https://"):
                covers[rid]["srcGrande"] = r["url_remota_grande"]
        else:
            problems.append(f"{rid}: sem arquivo local nem url_remota https")

    for stale in OUT_DIR.glob("*.webp"):
        if stale.stem not in covers:
            stale.unlink()
    OUT_JSON.write_text(json.dumps(dict(sorted(covers.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    kind = "demonstração privada (inclui uso=demo)" if demo else "site público (só uso=permitido)"
    print(f"{len(covers)} capas -> {rel(OUT_JSON)} [{kind}]")
    for p in problems:
        print("  aviso:", p, file=sys.stderr)
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--init", action="store_true", help="create or extend the manifest with every catalog id")
    ap.add_argument("--demo", action="store_true", help="also include uso=demo covers (private/local demo only)")
    args = ap.parse_args(argv)
    if args.init:
        init_manifest()
        return 0
    return build(demo=args.demo)


if __name__ == "__main__":
    raise SystemExit(main())
