// Post-build guard: fail if the public build could leak source or internal files.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const forbiddenNames = [/\.xlsx?$/i, /\.csv$/i, /catalog_internal/i, /import_report/i, /covers_manifest/i, /covers_review/i, /covers_report/i, /PROJECT\.md$/i, /^revisao\.html$/i];
// Internal-only content: donation containers and review instructions.
const forbiddenContent = [/"recipiente"/, /\b(Caixa|Sacola) \d\b/, /O que conferir/, /"revisao"\s*:/, /"evidencia"/];
// The team tool's code (equipe/) names these fields but holds no records: in scripts, look for data only.
const forbiddenInCode = [/\b(Caixa|Sacola) \d\b/, /"evidencia"\s*:\s*"/, /"recipiente"\s*:\s*"/, /"revisao"\s*:\s*\{/];

const problems = [];

// The public demo's pretend sheet (scripts/criar_demo.py) has the sheet's own headers ("O que
// conferir"), so it gets its own check: letters for containers, sample text for every review
// note, and no sources table.
const DEMO_NOTE = "Exemplo da demonstração: conferir a CDD e a editora com o livro em mãos.";
function checkDemoSheet(text) {
  if (/\b(Caixa|Sacola) \d/.test(text)) problems.push("demo/planilha.json: tem nome de recipiente de verdade");
  const abas = JSON.parse(text).abas ?? {};
  const rev = abas["Revisão humana"]?.valores ?? [];
  const h = rev.findIndex((r) => r?.[0] === "Linha");
  const col = h >= 0 ? rev[h].indexOf("O que conferir") : -1;
  for (const r of rev.slice(h + 1)) if (col >= 0 && r?.[col] && r[col] !== DEMO_NOTE) problems.push("demo/planilha.json: nota de revisão de verdade");
  const fon = abas["Fontes e critérios"]?.valores ?? [];
  const hf = fon.findIndex((r) => r?.[0] === "Linha");
  if (hf >= 0 && fon.length > hf + 1) problems.push("demo/planilha.json: tem as fontes da catalogação");
}
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else {
      const rel = relative(dist, path);
      if (forbiddenNames.some((re) => re.test(name))) problems.push(`arquivo proibido: ${rel}`);
      if (rel === join("demo", "planilha.json")) {
        checkDemoSheet(readFileSync(path, "utf8"));
        continue;
      }
      if (/\.(json|js|html|css|txt|map)$/.test(name)) {
        const text = readFileSync(path, "utf8");
        for (const re of /\.js$/.test(name) ? forbiddenInCode : forbiddenContent) if (re.test(text)) problems.push(`${rel}: contém ${re}`);
      }
    }
  }
};
walk(dist);

// A test build (npm run build:teste) may talk to this computer: it must never be the one published.
for (const page of ["index.html", "equipe/index.html"]) {
  try {
    const csp = readFileSync(join(dist, page), "utf8").match(/Content-Security-Policy" content="([^"]*)"/)?.[1] ?? "";
    if (/localhost|127\.0\.0\.1/.test(csp)) {
      if (process.env.ACERVO_TESTE_LOCAL) console.warn(`Atenção: build de TESTE (${page} aceita falar com este computador). Não publique esta pasta dist/: rode "npm run build".`);
      else problems.push(`${page}: a política de segurança aceita localhost (build de teste). Rode "npm run build".`);
    }
  } catch {
    /* page missing: reported elsewhere by the build */
  }
}

const catalog = JSON.parse(readFileSync(join(dist, "data/catalog.json"), "utf8"));
if (!Array.isArray(catalog.livros) || catalog.livros.length !== catalog.total) problems.push("catalog.json inconsistente");

// Covers marked "demo" (not yet approved for public use) must not reach a public build.
const coversPath = join(dist, "data/covers.json");
try {
  const covers = JSON.parse(readFileSync(coversPath, "utf8"));
  const demo = Object.entries(covers).filter(([, c]) => c.uso && c.uso !== "permitido").map(([id]) => id);
  if (demo.length && process.env.ALLOW_DEMO_COVERS !== "1")
    problems.push(`covers.json tem ${demo.length} capas de demonstração (uso=demo). Para o site público rode "npm run covers"; para uma demonstração privada use ALLOW_DEMO_COVERS=1.`);
  else if (demo.length) console.warn(`Atenção: build de DEMONSTRAÇÃO PRIVADA com ${demo.length} capas ainda não aprovadas para uso público.`);
} catch {
  /* no covers.json */
}

// config.json: only the public web app address, never the team key
try {
  const cfg = JSON.parse(readFileSync(join(dist, "config.json"), "utf8"));
  const extra = Object.keys(cfg).filter((k) => k !== "planilha");
  if (extra.length) problems.push(`config.json tem campos inesperados (${extra.join(", ")}): só "planilha" é público`);
  if (cfg.planilha && !/^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/.test(cfg.planilha))
    problems.push(`config.json: "planilha" deve ser o endereço do app da Web (https://script.google.com/macros/s/…/exec)`);
} catch (e) {
  if (e.code !== "ENOENT") problems.push(`config.json inválido: ${e.message}`);
}

if (problems.length) {
  console.error("Verificação do build falhou:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`dist verificado: ${catalog.total} registros, nenhum arquivo interno exposto.`);
