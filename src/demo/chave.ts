// The public demo's pretend sheet lives in this browser only. Small on purpose: the site reads
// these without loading the demo itself (src/demo/planilhaDemo.ts is loaded only when needed).

export const DEMO_URL = "demo:planilha";

/** The site's root folder ("./" on the site, "../" on the team page at equipe/). */
export const raizDoSite = () => new URL(/\/equipe\/[^/]*$/.test(location.pathname) ? "../" : "./", location.href);

/** Every name this site keeps in the browser starts with this (same rule as the team tool). */
export const prefixo = () => `acervo${raizDoSite().pathname}:`;
export const CHAVE_ENVIOS = () => `${prefixo()}demo-envios`;

/** Has the visitor changed anything in the demo, in this browser? */
export const demoMudou = () => {
  try {
    return !!localStorage.getItem(CHAVE_ENVIOS());
  } catch {
    return false;
  }
};

/** "Recomeçar a demonstração": forget everything this site keeps in the browser. */
export function recomecarDemo() {
  const p = prefixo();
  for (const k of Object.keys(localStorage)) if (k.startsWith(p)) localStorage.removeItem(k);
  location.reload();
}
