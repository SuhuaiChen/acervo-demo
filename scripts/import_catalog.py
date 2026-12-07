#!/usr/bin/env python3
"""Import the Biblioteca Sonhe catalog workbook into JSON for the web demo.

Reads (never writes) the source workbooks and produces:

  public/data/catalog.json      display-safe fields only (served to visitors)
  data/catalog_internal.json    full record incl. container, review notes, evidence,
                                raw-vs-enriched diff (local only, git-ignored)
  data/import_report.md         human-readable baseline/validation report

Usage:
  python3 scripts/import_catalog.py [--enriched Catalogo_livros.xlsx] [--raw raw.xlsx]

Design rules (see PROJECT.md):
  * every non-empty row in columns B-L of the `Catálogo` sheet is one record;
    nothing is merged or dropped, duplicates are kept;
  * a record's stable id is derived from its spreadsheet row ("R006" = row 6);
  * CDD and author notation are handled as strings; numeric cells are flagged;
  * the colour is derived from the first digit of a valid CDD; invalid or missing
    CDDs get no colour and are flagged;
  * blank language means Portuguese (workbook convention) and is kept blank.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent

CATALOG_SHEET = "Catálogo"
REVIEW_SHEET = "Revisão humana"
SOURCES_SHEET = "Fontes e critérios"
HEADER_ROW = 2
FIRST_DATA_ROW = 3

# Column letters -> field keys (columns B..N of the library template)
COLUMNS = {
    "B": "recipiente",
    "C": "titulo",
    "D": "autor",
    "E": "cor",
    "F": "cdd",
    "G": "notacao",
    "H": "ano",
    "I": "exemplar",
    "J": "idioma",
    "K": "assunto",
    "L": "editora",
    "M": "setor",
    "N": "etiqueta",
}
EXPECTED_HEADERS = {
    "B": "Recipiente",
    "C": "Título",
    "D": "Autor",
    "E": "COR",
    "F": "Classificação CDD",
    "G": "Notação do Autor",
    "H": "Ano",
    "I": "Exemplar",
    "J": "Idioma",
    "K": "Assunto",
    "L": "Editora",
}
CORE_COLUMNS = list(EXPECTED_HEADERS)  # B..L: a row is a record if any is filled

# Library colour rule: first digit of the CDD -> colour code.
COLOR_BY_DIGIT = {
    "0": "BR", "1": "LA", "2": "LA", "3": "AZ", "4": "CZ",
    "5": "VD", "6": "PR", "7": "RX", "8": "AM", "9": "VM",
}
CDD_PATTERN = re.compile(r"^\d{3}(\.\d{1,3})?$")
KNOWN_LANGUAGES = {"ing", "esp", "ale"}  # blank = Portuguese
KNOWN_SECTIONS = {"I", "IJ", "HQ", "DID"}
NO_AUTHOR_MARKERS = {"N/A"}


# --------------------------------------------------------------------------- helpers

def col_index(letter: str) -> int:
    return openpyxl.utils.column_index_from_string(letter)


def clean_text(value) -> str | None:
    """Trim whitespace/tabs for display. Returns None for blank cells.

    Inner spacing is collapsed only for runs of whitespace (tabs included);
    accents and punctuation are preserved exactly.
    """
    if value is None:
        return None
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    text = re.sub(r"\s+", " ", str(value)).strip()
    return text or None


def cdd_to_string(value) -> tuple[str | None, list[str]]:
    """Return the CDD as a string plus any warnings.

    Numeric cells lose trailing zeros (741.50 -> 741.5) and leading zeros
    (028.5 -> 28.5), so they are converted but flagged for human attention.
    """
    warnings: list[str] = []
    if value is None:
        return None, warnings
    if isinstance(value, (int, float)):
        warnings.append(f"CDD gravada como número ({value!r}); conferir zeros à esquerda/direita")
        if isinstance(value, float) and value.is_integer():
            value = int(value)
        text = str(value)
        int_part, _, dec = text.partition(".")
        if len(int_part) < 3:
            text = int_part.zfill(3) + ("." + dec if dec else "")
        return text, warnings
    return clean_text(value), warnings


def color_for_cdd(cdd: str | None) -> str | None:
    """Deterministic colour from a valid CDD; None when invalid or missing."""
    if not cdd or not CDD_PATTERN.match(cdd):
        return None
    return COLOR_BY_DIGIT[cdd[0]]


def split_subjects(value: str | None) -> list[str]:
    if not value:
        return []
    return [s.strip() for s in value.split(";") if s.strip()]


def fold(text: str) -> str:
    """Accent/case-insensitive key used only for duplicate detection."""
    text = unicodedata.normalize("NFD", text)
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def record_id(row: int) -> str:
    return f"R{row:03d}"


# --------------------------------------------------------------------------- readers

def read_catalog_sheet(path: Path) -> tuple[list[dict], list[str]]:
    wb = openpyxl.load_workbook(path, read_only=True, data_only=False)
    if CATALOG_SHEET not in wb.sheetnames:
        raise SystemExit(f"{path.name}: aba '{CATALOG_SHEET}' não encontrada")
    ws = wb[CATALOG_SHEET]
    problems: list[str] = []

    rows = list(ws.iter_rows(min_row=1, values_only=True))
    header = rows[HEADER_ROW - 1] if len(rows) >= HEADER_ROW else ()
    for letter, expected in EXPECTED_HEADERS.items():
        idx = col_index(letter) - 1
        got = header[idx] if idx < len(header) else None
        if clean_text(got) != expected:
            problems.append(f"{path.name}: cabeçalho {letter}{HEADER_ROW} = {got!r}, esperado {expected!r}")

    records = []
    for offset, values in enumerate(rows[FIRST_DATA_ROW - 1:]):
        row_number = FIRST_DATA_ROW + offset
        cells = {}
        for letter, key in COLUMNS.items():
            idx = col_index(letter) - 1
            cells[key] = values[idx] if idx < len(values) else None
        if all(clean_text(cells[COLUMNS[c]]) is None for c in CORE_COLUMNS):
            continue  # formatted but empty template row
        records.append({"row": row_number, "cells": cells})
    wb.close()
    return records, problems


def read_review_sheet(path: Path) -> dict[int, dict]:
    wb = openpyxl.load_workbook(path, read_only=True)
    if REVIEW_SHEET not in wb.sheetnames:
        return {}
    ws = wb[REVIEW_SHEET]
    header_idx = None
    out: dict[int, dict] = {}
    for values in ws.iter_rows(values_only=True):
        if header_idx is None:
            if values and clean_text(values[0]) == "Linha":
                header_idx = {clean_text(v): i for i, v in enumerate(values) if v is not None}
            continue
        if not values or values[0] is None:
            continue
        get = lambda name: values[header_idx[name]] if name in header_idx and header_idx[name] < len(values) else None
        out[int(values[0])] = {
            "titulo": clean_text(get("Título")),
            "o_que_conferir": clean_text(get("O que conferir")),
            "conferido": clean_text(get("Conferido?")),
        }
    wb.close()
    return out


def read_sources_sheet(path: Path) -> dict[int, dict]:
    wb = openpyxl.load_workbook(path, read_only=True)
    if SOURCES_SHEET not in wb.sheetnames:
        return {}
    ws = wb[SOURCES_SHEET]
    header_idx = None
    out: dict[int, dict] = {}
    for values in ws.iter_rows(values_only=True):
        if header_idx is None:
            if values and clean_text(values[0]) == "Linha" and "Confiança" in [clean_text(v) for v in values]:
                header_idx = {clean_text(v): i for i, v in enumerate(values) if v is not None}
            continue
        if not values or not isinstance(values[0], (int, float)):
            continue
        get = lambda name: values[header_idx[name]] if name in header_idx and header_idx[name] < len(values) else None
        out[int(values[0])] = {
            "entrada_notacao": clean_text(get("Entrada usada na notação")),
            "linha_cutter": clean_text(get("Linha da tabela Cutter")),
            "confianca": clean_text(get("Confiança")),
            "evidencia": clean_text(get("Fonte / evidência")),
        }
    wb.close()
    return out


# --------------------------------------------------------------------------- build

def build_record(rec: dict, review: dict, sources: dict) -> tuple[dict, dict, list[str]]:
    row, c = rec["row"], rec["cells"]
    warnings: list[str] = []

    cdd, cdd_warnings = cdd_to_string(c["cdd"])
    warnings += cdd_warnings
    if cdd is None:
        warnings.append("CDD ausente")
    elif not CDD_PATTERN.match(cdd):
        warnings.append(f"CDD inválida: {cdd!r}")
    color = color_for_cdd(cdd)
    sheet_color = clean_text(c["cor"])
    if sheet_color and color and sheet_color != color:
        warnings.append(f"COR da planilha ({sheet_color}) difere da cor pela CDD ({color})")

    language = clean_text(c["idioma"])
    if language and language not in KNOWN_LANGUAGES:
        warnings.append(f"Idioma desconhecido: {language!r}")
    section = clean_text(c["setor"])
    if section and section not in KNOWN_SECTIONS:
        warnings.append(f"Setor desconhecido: {section!r}")

    author = clean_text(c["autor"])
    year = c["ano"]
    if isinstance(year, float) and year.is_integer():
        year = int(year)

    review_entry = review.get(row)
    if review_entry and review_entry["titulo"] != clean_text(c["titulo"]):
        warnings.append(
            f"Título na aba Revisão humana ({review_entry['titulo']!r}) difere do Catálogo"
        )

    public = {
        "id": record_id(row),
        "linha": row,
        "titulo": clean_text(c["titulo"]),
        "autor": None if author in NO_AUTHOR_MARKERS else author,
        "editora": clean_text(c["editora"]),
        "ano": year if isinstance(year, int) else clean_text(year),
        "exemplar": clean_text(c["exemplar"]),
        "idioma": language,  # None = Portuguese (workbook convention)
        "assuntos": split_subjects(clean_text(c["assunto"])),
        "cdd": cdd,
        "cor": color,
        "notacao": clean_text(c["notacao"]),
        "setor": section,
        "emRevisao": review_entry is not None,
    }
    internal = {
        **public,
        "recipiente": clean_text(c["recipiente"]),
        "original": {k: (v if not isinstance(v, (int, float)) else v) for k, v in c.items()},
        "corPlanilha": sheet_color,
        "revisao": review_entry,
        "fonte": sources.get(row),
        "alertas": warnings,
    }
    return public, internal, warnings


def diff_raw(enriched: list[dict], raw: list[dict]) -> dict:
    raw_by_row = {r["row"]: r["cells"] for r in raw}
    summary: dict[str, int] = {}
    per_row: dict[int, dict] = {}
    for rec in enriched:
        before = raw_by_row.get(rec["row"])
        if before is None:
            continue
        changes = {}
        for letter in CORE_COLUMNS:
            key = COLUMNS[letter]
            a, b = before.get(key), rec["cells"].get(key)
            if a == b:
                continue
            kind = "preenchido" if clean_text(a) is None else ("só espaços" if clean_text(a) == clean_text(b) else "alterado")
            changes[key] = {"antes": a, "depois": b, "tipo": kind}
            summary[f"{key}:{kind}"] = summary.get(f"{key}:{kind}", 0) + 1
        if changes:
            per_row[rec["row"]] = changes
    return {"resumo": dict(sorted(summary.items())), "porLinha": per_row}


def build(enriched_path: Path, raw_path: Path | None) -> dict:
    records, problems = read_catalog_sheet(enriched_path)
    review = read_review_sheet(enriched_path)
    sources = read_sources_sheet(enriched_path)

    public, internal, all_warnings = [], [], {}
    for rec in records:
        p, i, w = build_record(rec, review, sources)
        public.append(p)
        internal.append(i)
        if w:
            all_warnings[p["id"]] = w

    rows = {r["row"] for r in records}
    orphan_reviews = sorted(set(review) - rows)
    if orphan_reviews:
        problems.append(f"Linhas da Revisão humana sem registro no Catálogo: {orphan_reviews}")

    dup_groups: dict[str, list[str]] = {}
    for p in public:
        key = fold(p["titulo"] or "") + "|" + fold(p["autor"] or "")
        dup_groups.setdefault(key, []).append(p["id"])
    duplicates = [ids for ids in dup_groups.values() if len(ids) > 1]

    raw_records, raw_problems, raw_diff = [], [], None
    if raw_path and raw_path.exists():
        raw_records, raw_problems = read_catalog_sheet(raw_path)
        raw_diff = diff_raw(records, raw_records)
        if {r["row"] for r in raw_records} != rows:
            problems.append("As linhas preenchidas de raw.xlsx e do catálogo enriquecido não coincidem")

    return {
        "public": public,
        "internal": internal,
        "problems": problems + raw_problems,
        "warnings": all_warnings,
        "duplicates": duplicates,
        "review_count": len(review),
        "raw_count": len(raw_records),
        "raw_diff": raw_diff,
        "sources_count": len(sources),
    }


# --------------------------------------------------------------------------- output

def write_report(result: dict, enriched_path: Path, raw_path: Path | None, out: Path) -> None:
    pub = result["public"]
    containers: dict[str, int] = {}
    for rec in result["internal"]:
        containers[rec["recipiente"] or "(vazio)"] = containers.get(rec["recipiente"] or "(vazio)", 0) + 1
    count = lambda key: {str(k): sum(1 for p in pub if p[key] == k) for k in sorted({p[key] for p in pub}, key=lambda x: (x is None, str(x)))}

    lines = [
        "# Relatório de importação",
        "",
        "Gerado por `scripts/import_catalog.py`. Arquivos de origem abertos somente para leitura.",
        "",
        f"- Catálogo enriquecido: `{enriched_path.name}` (sha256 `{sha256(enriched_path)[:16]}…`)",
    ]
    if raw_path and raw_path.exists():
        lines.append(f"- Planilha original: `{raw_path.name}` (sha256 `{sha256(raw_path)[:16]}…`)")
    lines += [
        "",
        "## Contagens",
        "",
        f"- Registros no catálogo: **{len(pub)}** (linhas {pub[0]['linha']}–{pub[-1]['linha']})" if pub else "- Nenhum registro",
        f"- Registros na planilha original: **{result['raw_count']}**",
        f"- Itens na aba Revisão humana: **{result['review_count']}** (vinculados: {sum(p['emRevisao'] for p in pub)})",
        f"- Linhas de fonte/evidência: **{result['sources_count']}**",
        f"- Recipientes: {len(containers)} — " + ", ".join(f"{k}: {v}" for k, v in sorted(containers.items())),
        f"- Cores: " + ", ".join(f"{k}: {v}" for k, v in count("cor").items()),
        f"- Idioma: " + ", ".join(f"{'(vazio = português)' if k == 'None' else k}: {v}" for k, v in count("idioma").items()),
        f"- Setor (opcional): " + ", ".join(f"{'(sem setor)' if k == 'None' else k}: {v}" for k, v in count("setor").items()),
        f"- Sem autor (`N/A`): {sum(1 for p in pub if p['autor'] is None)}",
        f"- Com ano: {sum(1 for p in pub if p['ano'] is not None)} · com exemplar: {sum(1 for p in pub if p['exemplar'])}",
        "",
        "## Possíveis duplicatas (mantidas como registros separados)",
        "",
    ]
    by_id = {p["id"]: p for p in pub}
    for ids in result["duplicates"]:
        lines.append(f"- {by_id[ids[0]]['titulo']} — {', '.join(ids)}")
    if not result["duplicates"]:
        lines.append("- nenhuma")
    lines += ["", "## Problemas estruturais", ""]
    lines += [f"- {p}" for p in result["problems"]] or ["- nenhum"]
    lines += ["", "## Alertas por registro", ""]
    lines += [f"- {rid}: {'; '.join(w)}" for rid, w in result["warnings"].items()] or ["- nenhum"]
    if result["raw_diff"]:
        lines += ["", "## Original × enriquecido (colunas B–L)", "", "| Campo:tipo | Linhas |", "|---|---|"]
        lines += [f"| {k} | {v} |" for k, v in result["raw_diff"]["resumo"].items()]
        lines += ["", "Detalhes por linha em `data/catalog_internal.json` (`diffOriginal`)."]
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--enriched", type=Path, default=ROOT / "Catalogo_livros.xlsx")
    ap.add_argument("--raw", type=Path, default=ROOT / "raw.xlsx")
    ap.add_argument("--public-out", type=Path, default=ROOT / "public" / "data" / "catalog.json")
    ap.add_argument("--internal-out", type=Path, default=ROOT / "data" / "catalog_internal.json")
    ap.add_argument("--report-out", type=Path, default=ROOT / "data" / "import_report.md")
    args = ap.parse_args(argv)

    result = build(args.enriched, args.raw)
    if result["problems"]:
        print("Problemas estruturais:", *result["problems"], sep="\n  ", file=sys.stderr)

    args.public_out.parent.mkdir(parents=True, exist_ok=True)
    args.internal_out.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "total": len(result["public"]),
        "livros": result["public"],
    }
    args.public_out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    diff_rows = (result["raw_diff"] or {}).get("porLinha", {})
    internal = [{**r, "diffOriginal": diff_rows.get(r["linha"])} for r in result["internal"]]
    args.internal_out.write_text(
        json.dumps({"fonte": args.enriched.name, "total": len(internal), "registros": internal,
                    "duplicatas": result["duplicates"], "resumoDiff": (result["raw_diff"] or {}).get("resumo")},
                   ensure_ascii=False, indent=1, default=str) + "\n",
        encoding="utf-8",
    )
    write_report(result, args.enriched, args.raw, args.report_out)
    print(f"{len(result['public'])} registros -> {args.public_out.relative_to(ROOT) if args.public_out.is_relative_to(ROOT) else args.public_out}")
    print(f"{sum(p['emRevisao'] for p in result['public'])} vinculados à Revisão humana; "
          f"{len(result['duplicates'])} grupos de possíveis duplicatas; {len(result['warnings'])} registros com alertas")
    return 1 if result["problems"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
