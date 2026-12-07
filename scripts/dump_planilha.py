#!/usr/bin/env python3
"""Dump a workbook as JSON, the way Google Sheets would hold it after an upload.

  python3 scripts/dump_planilha.py Catalogo_livros.xlsx > planilha.json

Used to seed the local Google Sheets simulator (scripts/gas_emulador.mjs), so the Apps Script
in apps-script/Codigo.gs can be tested end to end without a Google account. Per sheet: values
(strings stay strings, numbers stay numbers), formulas, a format signature per cell (fill, bold,
number format), data validation and the filter range. Read-only: the workbook is not changed.
"""
from __future__ import annotations

import json
import sys

import openpyxl


def dump(path: str) -> dict:
    wb = openpyxl.load_workbook(path)
    out = {"nome": path.rsplit("/", 1)[-1].rsplit(".", 1)[0], "abas": {}}
    for ws in wb.worksheets:
        max_row, max_col = ws.max_row, ws.max_column
        valores, formulas, formatos = [], [], []
        for row in ws.iter_rows(min_row=1, max_row=max_row, max_col=max_col):
            vr, fr, sr = [], [], []
            for c in row:
                v = c.value
                if isinstance(v, str) and v.startswith("="):
                    vr.append("")
                    fr.append(v)
                else:
                    vr.append("" if v is None else v)
                    fr.append("")
                fill = c.fill.fgColor.rgb if c.fill and c.fill.fill_type else None
                sr.append(f"{fill}|{bool(c.font and c.font.b)}|{c.number_format}" if c.has_style else "")
            valores.append(vr)
            formulas.append(fr)
            formatos.append(sr)
        validacoes = []
        for dv in ws.data_validations.dataValidation:
            for rng in str(dv.sqref).split():
                validacoes.append({"ref": rng, "regra": f"{dv.type}:{dv.formula1}"})
        out["abas"][ws.title] = {
            "valores": valores,
            "formulas": formulas,
            "formatos": formatos,
            "validacoes": validacoes,
            "filtro": ws.auto_filter.ref or None,
        }
    return out


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        raise SystemExit(2)
    json.dump(dump(sys.argv[1]), sys.stdout, ensure_ascii=False, default=str)
