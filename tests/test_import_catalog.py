"""Tests for scripts/import_catalog.py.  Run: python3 -m unittest discover -s tests"""
import re
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import openpyxl  # noqa: E402
import import_catalog as ic  # noqa: E402

ENRICHED = ROOT / "Catalogo_livros.xlsx"
RAW = ROOT / "raw.xlsx"


class HelperTests(unittest.TestCase):
    def test_color_follows_first_digit_of_valid_cdd(self):
        cases = {"000": "BR", "028.5": "BR", "158.1": "LA", "299": "LA", "305.8": "AZ",
                 "469.5": "CZ", "540": "VD", "658.812": "PR", "741.5": "RX",
                 "869.3": "AM", "981": "VM"}
        for cdd, color in cases.items():
            self.assertEqual(ic.color_for_cdd(cdd), color, cdd)

    def test_invalid_or_missing_cdd_gets_no_color(self):
        for cdd in [None, "", "81", "813.", "813.1234", "B869.3", "abc", "813,5"]:
            self.assertIsNone(ic.color_for_cdd(cdd), cdd)

    def test_cdd_strings_are_preserved(self):
        self.assertEqual(ic.cdd_to_string("028.5"), ("028.5", []))
        self.assertEqual(ic.cdd_to_string("741.50")[0], "741.50")
        self.assertEqual(ic.cdd_to_string(" 813\t")[0], "813")

    def test_numeric_cdd_is_converted_and_flagged(self):
        text, warnings = ic.cdd_to_string(813.0)
        self.assertEqual(text, "813")
        self.assertTrue(warnings)
        self.assertEqual(ic.cdd_to_string(28.5)[0], "028.5")

    def test_clean_text_keeps_accents_and_drops_tabs(self):
        self.assertEqual(ic.clean_text("G83c\t"), "G83c")
        self.assertEqual(ic.clean_text("  Ficção   brasileira "), "Ficção brasileira")
        self.assertIsNone(ic.clean_text("   "))
        self.assertIsNone(ic.clean_text(None))
        self.assertEqual(ic.clean_text(2012.0), "2012")

    def test_subjects_split_on_semicolon(self):
        self.assertEqual(ic.split_subjects("A; B ;; C"), ["A", "B", "C"])
        self.assertEqual(ic.split_subjects(None), [])


class WorkbookTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result = ic.build(ENRICHED, RAW)
        cls.public = cls.result["public"]
        cls.by_id = {p["id"]: p for p in cls.public}

    def test_all_349_records_without_merging(self):
        self.assertEqual(len(self.public), 349)
        self.assertEqual(len(self.by_id), 349, "ids must be unique")
        self.assertEqual([p["linha"] for p in self.public], list(range(3, 352)))
        self.assertEqual(self.result["raw_count"], 349)
        self.assertEqual(self.result["problems"], [])

    def test_ten_containers(self):
        containers = {r["recipiente"] for r in self.result["internal"]}
        # the real container names stay out of this (public) file: only their count and shape are checked
        self.assertEqual(len(containers), 10)
        self.assertTrue(all(re.fullmatch(r"(Caixa|Sacola) \d+", c) for c in containers))

    def test_49_review_entries_linked(self):
        self.assertEqual(self.result["review_count"], 49)
        self.assertEqual(sum(p["emRevisao"] for p in self.public), 49)

    def test_colors_consistent_and_present(self):
        for p in self.public:
            self.assertRegex(p["cdd"], ic.CDD_PATTERN)
            self.assertEqual(p["cor"], ic.color_for_cdd(p["cdd"]))

    def test_blank_language_kept_blank(self):
        langs = {p["idioma"] for p in self.public}
        self.assertEqual(langs, {None, "ing", "esp", "ale"})
        self.assertEqual(sum(p["idioma"] is None for p in self.public), 329)

    def test_duplicates_preserved(self):
        culpa = [p for p in self.public if p["titulo"] == "A Culpa é das Estrelas"]
        self.assertEqual(len(culpa), 2)
        self.assertIn(["R006", "R320"], self.result["duplicates"])

    def test_intentional_blanks_not_invented(self):
        self.assertEqual({p["id"] for p in self.public if p["ano"] is not None}, {"R006", "R018"})
        self.assertEqual({p["id"] for p in self.public if p["exemplar"]}, {"R006", "R018"})

    def test_no_author_marker_becomes_null(self):
        self.assertIsNone(self.by_id["R018"]["autor"])
        self.assertEqual(self.by_id["R003"]["autor"], "Harari, Yuval Noah")

    def test_public_record_has_no_internal_fields(self):
        allowed = {"id", "linha", "titulo", "autor", "editora", "ano", "exemplar", "idioma",
                   "assuntos", "cdd", "cor", "notacao", "setor", "emRevisao"}
        for p in self.public:
            self.assertEqual(set(p), allowed)

    def test_raw_diff_detects_whitespace_only_changes(self):
        row6 = self.result["raw_diff"]["porLinha"][6]
        self.assertEqual(row6["cor"]["tipo"], "só espaços")
        self.assertEqual(row6["notacao"]["tipo"], "alterado")  # G83c -> G796c


class SyntheticWorkbookTests(unittest.TestCase):
    """Edge cases that the real workbook happens not to contain."""

    def make(self, rows):
        tmp = tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False)
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = ic.CATALOG_SHEET
        for letter, name in ic.EXPECTED_HEADERS.items():
            ws[f"{letter}2"] = name
        for i, row in enumerate(rows, start=3):
            for letter, value in row.items():
                ws[f"{letter}{i}"] = value
        ws["C10"] = None  # formatted empty row is skipped
        wb.save(tmp.name)
        self.addCleanup(Path(tmp.name).unlink)
        return Path(tmp.name)

    def test_numeric_invalid_and_missing_cdd_are_flagged(self):
        path = self.make([
            {"B": "Caixa 1", "C": "Um", "F": 28.5},
            {"B": "Caixa 1", "C": "Dois", "F": "9x9"},
            {"B": "Caixa 1", "C": "Três"},
            {"B": "Caixa 1", "C": "Quatro", "E": "VD", "F": "813"},
        ])
        result = ic.build(path, None)
        pub = result["public"]
        self.assertEqual(len(pub), 4)
        self.assertEqual(pub[0]["cdd"], "028.5")
        self.assertEqual(pub[0]["cor"], "BR")
        self.assertIsNone(pub[1]["cor"])
        self.assertIsNone(pub[2]["cor"])
        self.assertEqual(pub[3]["cor"], "AM")  # derived, not copied from sheet
        self.assertEqual(set(result["warnings"]), {"R003", "R004", "R005", "R006"})

    def test_main_writes_outputs(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            code = ic.main(["--public-out", str(d / "c.json"), "--internal-out", str(d / "i.json"),
                            "--report-out", str(d / "r.md")])
            self.assertEqual(code, 0)
            data = json.loads((d / "c.json").read_text(encoding="utf-8"))
            self.assertEqual(data["total"], 349)
            # container ids (e.g. "Caixa 3", "Sacola 1") must not leak into the public file
            self.assertNotRegex((d / "c.json").read_text(encoding="utf-8"), r"(Caixa|Sacola) \d")


if __name__ == "__main__":
    unittest.main()
