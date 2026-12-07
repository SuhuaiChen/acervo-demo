"""Cria public/demo/planilha.json: a planilha de mentira da demonstração pública da ferramenta da equipe.

A demonstração roda o mesmo script da planilha (apps-script/Codigo.gs) dentro do navegador de quem
visita, a partir deste arquivo. Ele vem da planilha de verdade, mas só com o que já é público:
  - os livros (os mesmos dados que o site já mostra);
  - os recipientes (caixas e sacolas da doação) trocados por letras: "Caixa A", "Caixa B"…;
  - as notas "O que conferir" trocadas por um texto de exemplo;
  - a tabela de fontes da catalogação (aba Fontes e critérios) fora; ficam só as instruções.
Rodar: python3 scripts/criar_demo.py   (lê Catalogo_livros.xlsx; não altera nada nele)
"""
import json
import string
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "Catalogo_livros.xlsx"
OUT = ROOT / "public" / "demo" / "planilha.json"
EXEMPLO = "Exemplo da demonstração: conferir a CDD e a editora com o livro em mãos."

dados = json.loads(subprocess.check_output([sys.executable, str(ROOT / "scripts" / "dump_planilha.py"), str(SRC)]))
abas = dados["abas"]

# recipientes -> letras, na ordem em que aparecem
letras = {}


def letra(v):
    v = str(v or "").strip()
    if not v:
        return v
    if v not in letras:
        letras[v] = f"Caixa {string.ascii_uppercase[len(letras)]}"
    return letras[v]


cat = abas["Catálogo"]
for r in range(2, len(cat["valores"])):  # linha 3 em diante (índice 2)
    row = cat["valores"][r]
    if len(row) > 1:
        row[1] = letra(row[1])

rev = abas["Revisão humana"]
cab = next(i for i, row in enumerate(rev["valores"]) if row and str(row[0]).strip() == "Linha")
cols = {str(h).strip(): i for i, h in enumerate(rev["valores"][cab])}
for row in rev["valores"][cab + 1 :]:
    if not row or not str(row[0]).strip():
        continue
    if "Recipiente" in cols and len(row) > cols["Recipiente"]:
        row[cols["Recipiente"]] = letra(row[cols["Recipiente"]])
    if len(row) > cols["O que conferir"]:
        row[cols["O que conferir"]] = EXEMPLO

fon = abas["Fontes e critérios"]
cab_f = next(i for i, row in enumerate(fon["valores"]) if row and str(row[0]).strip() == "Linha")
for k in ("valores", "formulas", "formatos"):
    fon[k] = fon[k][: cab_f + 1]  # instruções e o cabeçalho da tabela, sem as fontes de cada livro
fon["validacoes"] = [v for v in fon.get("validacoes", []) if int("".join(filter(str.isdigit, v["ref"].split(":")[0])) or 0) <= cab_f + 1]
fon["filtro"] = None


def enxugar(linhas):
    """Tira o vazio do fim de cada linha (o arquivo fica bem menor; o simulador lê vazio como vazio)."""
    out = []
    for row in linhas:
        row = list(row)
        while row and row[-1] in ("", None):
            row.pop()
        out.append(row)
    return out


for aba in abas.values():
    aba["formatos"] = []  # cores e fontes das células: o simulador não precisa, e eram 3/4 do arquivo
    for k in ("valores", "formulas"):
        aba[k] = enxugar(aba[k])

dados["nome"] = "Planilha de demonstração"
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(dados, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"{OUT.relative_to(ROOT)}: {OUT.stat().st_size // 1024} KB, {len(letras)} recipientes viraram letras")
