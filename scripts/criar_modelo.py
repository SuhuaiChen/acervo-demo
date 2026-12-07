"""Cria modelo/Catalogo_modelo.xlsx: a planilha vazia, no formato que o script e a ferramenta esperam.

Para outra biblioteca começar do zero (docs/NOVA_BIBLIOTECA.md). Não lê nenhuma planilha com livros:
tudo aqui é escrito à mão, então nada de um acervo vai parar no modelo.
Rodar: python3 scripts/criar_modelo.py
"""
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

OUT = Path(__file__).resolve().parent.parent / "modelo" / "Catalogo_modelo.xlsx"
LINHAS = 2000  # linhas já preparadas (fórmula da etiqueta e lista de setores)
BOLD = Font(bold=True)
CINZA = PatternFill("solid", fgColor="EEEEEE")

wb = openpyxl.Workbook()
cat = wb.active
cat.title = "Catálogo"
cat["B1"] = "Uma linha por livro, a partir da linha 3. Não mude os títulos da linha 2 nem apague linhas: o número da linha é o código do livro."
cat["M1"] = "OPCIONAL – pode apagar as colunas M e N"
titulos = ["Recipiente", "Título", "Autor", "COR", "Classificação CDD", "Notação do Autor", "Ano", "Exemplar", "Idioma", "Assunto", "Editora", "Setor (opcional)", "Etiqueta (opcional)"]
for i, t in enumerate(titulos):
    c = cat.cell(row=2, column=2 + i, value=t)
    c.font = BOLD
    c.fill = CINZA
for r in range(3, LINHAS + 1):
    cat[f"N{r}"] = f'=TRIM(M{r}&" "&F{r}&" "&G{r})'
    for col in "BCDEFGHIJKLM":
        cat[f"{col}{r}"].number_format = "@"  # texto: a CDD 028.5 não perde o zero
setores = DataValidation(type="list", formula1='"I,IJ,HQ,DID"', allow_blank=True)
setores.add(f"M3:M{LINHAS}")
cat.add_data_validation(setores)
cat.freeze_panes = "A3"
cat.auto_filter.ref = "B2:L2"
for col, w in {"A": 4, "B": 16, "C": 42, "D": 28, "E": 7, "F": 18, "G": 16, "H": 7, "I": 10, "J": 8, "K": 30, "L": 24, "M": 16, "N": 22}.items():
    cat.column_dimensions[col].width = w

rev = wb.create_sheet("Revisão humana")
rev["A1"] = "LIVROS PARA CONFERIR COM O LIVRO EM MÃOS"
rev["A1"].font = BOLD
rev["A2"] = "Uma linha por livro que precisa ser conferido. Em Linha, o número da linha do livro na aba Catálogo. Depois de conferir, escreva Sim em Conferido?."
for i, t in enumerate(["Linha", "Recipiente", "Título", "Autor", "Editora", "Cor", "CDD", "Notação", "Idioma", "Assunto", "O que conferir", "Conferido?"]):
    c = rev.cell(row=4, column=1 + i, value=t)
    c.font = BOLD
    c.fill = CINZA
rev.freeze_panes = "A5"
for col, w in {"A": 7, "C": 36, "D": 24, "K": 48, "L": 12}.items():
    rev.column_dimensions[col].width = w

fon = wb.create_sheet("Fontes e critérios")
texto = [
    ("COMO USAR (leia primeiro)", ""),
    ("Aba Catálogo", "É o catálogo da biblioteca: o site mostra o que está lá. Uma linha por livro."),
    ("Aba Revisão humana", "Livros que alguém precisa conferir com o livro em mãos."),
    ("", ""),
    ("CORES (regra da biblioteca)", ""),
    ("BR · LA · AZ · CZ · VD", "BR = 000 Generalidades · LA = 100 a 299 Filosofia, psicologia e religião · AZ = 300 Ciências sociais · CZ = 400 Línguas · VD = 500 Ciências e matemática"),
    ("PR · RX · AM · VM", "PR = 600 Tecnologia · RX = 700 Artes e recreação · AM = 800 Literatura · VM = 900 História e geografia"),
    ("Se mudar a CDD", "A COR é preenchida sozinha pelo primeiro algarismo da CDD."),
    ("", ""),
    ("FONTES DA CATALOGAÇÃO (opcional)", "De onde veio a CDD ou a notação de cada livro."),
]
for r, (a, d) in enumerate(texto, start=1):
    fon.cell(row=r, column=1, value=a or None)
    fon.cell(row=r, column=4, value=d or None)
    if a and a.isupper():
        fon.cell(row=r, column=1).font = BOLD
cab = len(texto) + 2
for i, t in enumerate(["Linha", "Título", "Autor (planilha)", "CDD", "Notação", "Entrada usada na notação", "Linha da tabela Cutter", "Confiança", "Fonte / evidência"]):
    c = fon.cell(row=cab, column=1 + i, value=t)
    c.font = BOLD
    c.fill = CINZA
for col, w in {"A": 30, "B": 30, "D": 60, "I": 50}.items():
    fon.column_dimensions[col].width = w
for row in fon.iter_rows():
    for c in row:
        c.alignment = Alignment(wrap_text=True, vertical="top")

OUT.parent.mkdir(exist_ok=True)
wb.save(OUT)
print(f"Modelo salvo em {OUT.relative_to(OUT.parent.parent)}")
