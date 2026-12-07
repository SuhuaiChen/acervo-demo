#!/usr/bin/env python3
"""Compare an exported workbook with its source, cell by cell, using openpyxl.

  python3 scripts/verify_export.py ORIGINAL.xlsx EXPORTED.xlsx [--json]

Reports every cell whose value or formula changed, and fails (exit 1) if anything
else differs: sheet list, cell styles, comments, merged cells, data validations,
column widths, frozen panes, auto-filter or defined names. Use it to check that a
staff-tool export changed only what was edited.

Books added in the tool are new rows below the original data in "Catálogo": their
formatting and the extension of the filter/validation ranges to cover them are
reported as expected ("esperado"), not as failures.
"""
from __future__ import annotations

import json
import sys

import openpyxl


def style_key(cell):
    return (
        cell.font and repr(cell.font),
        cell.fill and repr(cell.fill),
        cell.border and repr(cell.border),
        cell.alignment and repr(cell.alignment),
        cell.number_format,
        cell.protection and repr(cell.protection),
    )


def last_data_row(ws) -> int:
    last = 0
    for row in ws.iter_rows(min_row=3, min_col=2, max_col=12):
        if any(c.value not in (None, "") for c in row):
            last = row[0].row
    return last


def ranges_shape(ws, cut: int):
    """Filter/validation ranges with row numbers above `cut` collapsed, to detect pure extensions."""
    import re
    norm = lambda s: re.sub(r"(\$?[A-Z]+\$?)(\d+)", lambda m: m.group(1) + ("N" if int(m.group(2)) >= cut else m.group(2)), s)
    dv = sorted((norm(str(d.sqref)), d.type, d.formula1) for d in ws.data_validations.dataValidation)
    return dv, norm(ws.auto_filter.ref or "")


def compare(a_path: str, b_path: str) -> dict:
    a = openpyxl.load_workbook(a_path)
    b = openpyxl.load_workbook(b_path)
    out = {"value_changes": {}, "structural": [], "expected": []}
    if a.sheetnames != b.sheetnames:
        out["structural"].append(f"abas diferentes: {a.sheetnames} x {b.sheetnames}")
        return out
    if sorted(a.defined_names) != sorted(b.defined_names):
        out["structural"].append("nomes definidos diferentes")
    for name in a.sheetnames:
        wa, wb = a[name], b[name]
        changes = []
        orig_last = last_data_row(wa) if name == "Catálogo" else None
        new_last = last_data_row(wb) if name == "Catálogo" else None
        added_rows = orig_last is not None and new_last > orig_last
        max_row = max(wa.max_row, wb.max_row)
        max_col = max(wa.max_column, wb.max_column)
        for r in range(1, max_row + 1):
            for c in range(1, max_col + 1):
                ca, cb = wa.cell(r, c), wb.cell(r, c)
                if ca.value != cb.value:
                    changes.append({"ref": ca.coordinate, "antes": ca.value, "depois": cb.value})
                if style_key(ca) != style_key(cb):
                    if added_rows and orig_last < r <= new_last:
                        out["expected"].append(f"{name}!{ca.coordinate}: formatação da nova linha")
                    else:
                        out["structural"].append(f"{name}!{ca.coordinate}: estilo diferente")
                ta = ca.comment.text if ca.comment else None
                tb = cb.comment.text if cb.comment else None
                if ta != tb:
                    out["structural"].append(f"{name}!{ca.coordinate}: comentário diferente")
        if changes:
            out["value_changes"][name] = changes
        if sorted(map(str, wa.merged_cells.ranges)) != sorted(map(str, wb.merged_cells.ranges)):
            out["structural"].append(f"{name}: células mescladas diferentes")
        dv = lambda ws: sorted((str(d.sqref), d.type, d.formula1) for d in ws.data_validations.dataValidation)
        if dv(wa) != dv(wb) or wa.auto_filter.ref != wb.auto_filter.ref:
            if added_rows and ranges_shape(wa, orig_last) == ranges_shape(wb, orig_last):
                out["expected"].append(f"{name}: filtro/validação estendidos até a linha {new_last} (livros adicionados)")
            else:
                if dv(wa) != dv(wb):
                    out["structural"].append(f"{name}: validação de dados diferente")
                if wa.auto_filter.ref != wb.auto_filter.ref:
                    out["structural"].append(f"{name}: autofiltro diferente")
        widths = lambda ws: {k: v.width for k, v in ws.column_dimensions.items()}
        if widths(wa) != widths(wb):
            out["structural"].append(f"{name}: larguras de coluna diferentes")
        if wa.freeze_panes != wb.freeze_panes:
            out["structural"].append(f"{name}: painéis congelados diferentes")
    return out


def main(argv: list[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 2:
        print(__doc__)
        return 2
    result = compare(*args)
    if "--json" in argv:
        print(json.dumps(result, ensure_ascii=False, default=str))
    else:
        for sheet, changes in result["value_changes"].items():
            print(f"[{sheet}] {len(changes)} célula(s) alterada(s)")
            for ch in changes:
                print(f"  {ch['ref']}: {ch['antes']!r} -> {ch['depois']!r}")
        if result["expected"]:
            print(f"Esperado (livros adicionados): {len(result['expected'])} item(ns), ex.: {result['expected'][-1]}")
        for s in result["structural"]:
            print("ESTRUTURA:", s)
        if not result["structural"]:
            print("Estrutura, estilos, comentários e validações preservados.")
    return 1 if result["structural"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
