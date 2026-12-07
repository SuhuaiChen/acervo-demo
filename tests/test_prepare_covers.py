"""Tests for scripts/prepare_covers.py using temporary folders (no network)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import prepare_covers as pc  # noqa: E402
from PIL import Image  # noqa: E402


class PrepareCoversTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        self.orig = (pc.MANIFEST, pc.SOURCE_DIR, pc.OUT_DIR, pc.OUT_JSON, pc.CATALOG)
        pc.MANIFEST, pc.SOURCE_DIR = d / "manifest.csv", d / "src"
        pc.OUT_DIR, pc.OUT_JSON, pc.CATALOG = d / "covers", d / "covers.json", d / "catalog.json"
        pc.SOURCE_DIR.mkdir()
        pc.CATALOG.write_text(json.dumps({"total": 3, "livros": [
            {"id": "R003", "titulo": "Um", "autor": None},
            {"id": "R004", "titulo": "Dois", "autor": "X"},
            {"id": "R005", "titulo": "Três", "autor": "Y"},
        ]}), encoding="utf-8")
        Image.new("RGB", (1200, 1800), (200, 30, 30)).save(pc.SOURCE_DIR / "big.png")
        Image.new("RGB", (200, 300), (30, 30, 200)).save(pc.SOURCE_DIR / "small.jpg")

    def tearDown(self):
        pc.MANIFEST, pc.SOURCE_DIR, pc.OUT_DIR, pc.OUT_JSON, pc.CATALOG = self.orig
        self.tmp.cleanup()

    def test_init_lists_every_record_as_pending(self):
        pc.init_manifest()
        rows = pc.read_manifest(pc.MANIFEST)
        self.assertEqual([r["id"] for r in rows], ["R003", "R004", "R005"])
        self.assertTrue(all(r["uso"] == "pendente" for r in rows))

    def test_only_permitted_matching_covers_are_published(self):
        pc.write_manifest(pc.MANIFEST, [
            {"id": "R003", "arquivo": "big.png", "fonte": "foto própria", "correspondencia": "edicao", "uso": "permitido"},
            {"id": "R004", "arquivo": "small.jpg", "fonte": "x", "correspondencia": "representativa", "uso": "permitido"},
            {"id": "R005", "arquivo": "big.png", "fonte": "x", "correspondencia": "incerta", "uso": "permitido"},
        ])
        pc.build()
        covers = json.loads(pc.OUT_JSON.read_text(encoding="utf-8"))
        self.assertEqual(set(covers), {"R003", "R004"})
        self.assertEqual((covers["R003"]["w"], covers["R003"]["h"]), (480, 720))  # resized, ratio kept
        self.assertEqual((covers["R004"]["w"], covers["R004"]["h"]), (200, 300))  # never upscaled
        self.assertEqual(covers["R004"]["tipo"], "representativa")
        self.assertLessEqual((pc.OUT_DIR / "R003.webp").stat().st_size, pc.TARGET_BYTES)

    def test_plain_background_is_trimmed(self):
        from PIL import ImageDraw
        canvas = Image.new("RGB", (1000, 1000), (240, 200, 210))  # cover on a square pink canvas
        ImageDraw.Draw(canvas).rectangle((350, 275, 649, 724), fill=(20, 60, 120))
        canvas.save(pc.SOURCE_DIR / "mockup.png")
        pc.OUT_DIR.mkdir(exist_ok=True)
        w, h = pc.convert(pc.SOURCE_DIR / "mockup.png", pc.OUT_DIR / "m.webp")
        self.assertEqual((w, h), (300, 450))
        # a real cover that fills the image is left alone
        self.assertEqual(pc.convert(pc.SOURCE_DIR / "small.jpg", pc.OUT_DIR / "s.webp"), (200, 300))

    def test_revoked_cover_is_removed(self):
        pc.write_manifest(pc.MANIFEST, [
            {"id": "R003", "arquivo": "big.png", "fonte": "x", "correspondencia": "edicao", "uso": "permitido"}])
        pc.build()
        self.assertTrue((pc.OUT_DIR / "R003.webp").exists())
        pc.write_manifest(pc.MANIFEST, [
            {"id": "R003", "arquivo": "big.png", "fonte": "x", "correspondencia": "edicao", "uso": "negado"}])
        pc.build()
        self.assertFalse((pc.OUT_DIR / "R003.webp").exists())
        self.assertEqual(json.loads(pc.OUT_JSON.read_text(encoding="utf-8")), {})

    def test_existing_webp_kept_when_original_missing(self):
        pc.write_manifest(pc.MANIFEST, [
            {"id": "R003", "arquivo": "big.png", "fonte": "x", "correspondencia": "edicao", "uso": "permitido"}])
        pc.build()
        (pc.SOURCE_DIR / "big.png").unlink()  # like a fresh git checkout
        pc.build()
        covers = json.loads(pc.OUT_JSON.read_text(encoding="utf-8"))
        self.assertEqual((covers["R003"]["w"], covers["R003"]["h"]), (480, 720))
        self.assertTrue((pc.OUT_DIR / "R003.webp").exists())

    def test_remote_demo_covers_only_in_demo_build(self):
        url = "https://covers.openlibrary.org/b/id/123-M.jpg"
        pc.write_manifest(pc.MANIFEST, [
            {"id": "R003", "url_remota": url, "url_remota_grande": url.replace("-M", "-L"),
             "pagina_fonte": "https://openlibrary.org/books/OL1M", "fonte": "Open Library",
             "correspondencia": "representativa", "uso": "demo"},
            {"id": "R004", "url_remota": "http://insecure.example/x.jpg", "fonte": "x",
             "correspondencia": "edicao", "uso": "demo"},
        ])
        pc.build()
        self.assertEqual(json.loads(pc.OUT_JSON.read_text(encoding="utf-8")), {})  # public build: none
        pc.build(demo=True)
        covers = json.loads(pc.OUT_JSON.read_text(encoding="utf-8"))
        self.assertEqual(set(covers), {"R003"})  # plain http is refused
        self.assertEqual(covers["R003"]["src"], url)
        self.assertEqual(covers["R003"]["srcGrande"], url.replace("-M", "-L"))
        self.assertTrue(covers["R003"]["remota"])
        self.assertEqual(covers["R003"]["uso"], "demo")


class FindCoversHelperTests(unittest.TestCase):
    def test_text_helpers(self):
        import find_covers as fc
        self.assertEqual(fc.surnames("Lins, Augusto e Bourroul, Marcela"), ["lins", "bourroul"])
        self.assertEqual(fc.surnames("N/A"), [])
        self.assertEqual(fc.surnames("Rick Riordan"), ["riordan"])
        self.assertEqual(fc.numbers("Diário de um Banana 3: A Gota d'Água (2014)"), {"3"})
        self.assertGreaterEqual(fc.title_score("A Culpa é das Estrelas", "A culpa e das estrelas"), 0.95)
        self.assertLess(fc.title_score("A Pirâmide Vermelha", "O Trono de Fogo"), 0.72)
        self.assertTrue(fc.publisher_matches("Editora Intrínseca", ["Intrinseca"]))
        self.assertFalse(fc.publisher_matches("Editora", ["Editora Rocco"]))


class AddCoverImagesTests(unittest.TestCase):
    def test_safety_checks(self):
        import add_cover_images as aci
        page = '<meta property="og:image" content="https://cdn.editora.com.br/capas/livro-123.jpg?v=2">' \
               '<img data-src="https:\\/\\/loja.panini.com.br\\/media\\/tmj-05.jpg">'
        self.assertTrue(aci.appears_in("https://cdn.editora.com.br/capas/livro-123.jpg?v=2", page))
        self.assertTrue(aci.appears_in("https://loja.panini.com.br/media/tmj-05.jpg", page))
        self.assertFalse(aci.appears_in("https://cdn.editora.com.br/capas/outro-livro.jpg", page))
        for bad in ("https://m.media-amazon.com/images/I/x.jpg", "https://www.skoob.com.br/livro/1",
                    "https://http2.mlstatic.com/D_x.jpg", "https://i.pinimg.com/x.jpg"):
            self.assertTrue(aci.BLOCKED.search(bad), bad)
        self.assertFalse(aci.BLOCKED.search("https://www.companhiadasletras.com.br/livro/123"))
        # human decisions are never replaced; other-edition covers only by the same edition
        self.assertFalse(aci.replaceable({"uso": "negado", "correspondencia": ""}, "edicao"))
        self.assertFalse(aci.replaceable({"uso": "permitido", "correspondencia": "edicao", "arquivo": "x"}, "edicao"))
        self.assertFalse(aci.replaceable({"uso": "permitido", "correspondencia": "representativa", "url_remota": "x"}, "representativa"))
        self.assertTrue(aci.replaceable({"uso": "permitido", "correspondencia": "representativa", "url_remota": "x"}, "edicao"))
        self.assertTrue(aci.replaceable({"uso": "pendente", "correspondencia": ""}, "representativa"))
        self.assertTrue(aci.replaceable({"uso": "demo", "correspondencia": "incerta", "url_remota": "x"}, "representativa"))
        self.assertTrue(aci.replaceable({"uso": "demo", "correspondencia": "representativa", "url_remota": "x"}, "edicao"))
        self.assertFalse(aci.replaceable({"uso": "demo", "correspondencia": "representativa", "url_remota": "x"}, "representativa"))


if __name__ == "__main__":
    unittest.main()
