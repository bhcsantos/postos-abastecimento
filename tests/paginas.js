// Testes automáticos: abre as páginas principais num navegador e falha se alguma der erro.
// Corre no GitHub Actions a cada alteração (.github/workflows/testes.yml).
// Local:  python3 -m http.server 8765  &  node tests/paginas.js http://localhost:8765/
const { chromium } = require("playwright");
const BASE = process.argv[2] || "http://localhost:8765/";

// erros de serviços externos (DGEG, mapas, Firebase sem sessão) não são falhas do site
const EXTERNO = /Failed to load resource|net::ERR_|ERR_INTERNET|ERR_NAME|tile\.openstreetmap|googleapis|gstatic|firebase|mobie|cloudflareinsights|dgeg|precoscombustiveis|status of 4\d\d|status of 5\d\d/i;

const PAGINAS = [
  // [página, verificação extra depois de carregar]
  ["index.html", async p => {
    await p.waitForFunction(() => document.querySelectorAll("#items > *").length > 0, null, { timeout: 60000 })
      .catch(() => { throw new Error("a lista de postos não apareceu em 60 s") });
  }],
  ["posto.html?id=__POSTO__", null],
  ["carregadores.html", null],
  ["abastecimentos.html", null],
  ["conta.html", null],
  ["admin.html", null],
  ["ajuda.html", async p => {
    if ((await p.$$("section.card")).length < 5) throw new Error("a ajuda tem menos de 5 secções");
  }],
  ["privacidade.html", null],
  ["concelho/porto.html", null],
  ["concelho/", null],
  ["precos/", null],
  ["noticias/", null],
  ["noticias/imposto-combustiveis-2027.html", null],
];

(async () => {
  const b = await chromium.launch();
  const falhas = [];
  let posto = null;
  for (const [pag, extra] of PAGINAS) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });  // telemóvel
    const p = await ctx.newPage();
    await ctx.route(/cloudflareinsights\.com/, r => r.abort());  // estatísticas de visitas: não contar os testes
    const erros = [];
    p.on("pageerror", e => erros.push("erro de JavaScript: " + e.message));
    p.on("console", m => { if (m.type() === "error" && !EXTERNO.test(m.text())) erros.push("consola: " + m.text().slice(0, 300)) });
    p.on("response", r => { if (r.url().startsWith(BASE) && r.status() >= 400 && !/favicon/.test(r.url())) erros.push(`ficheiro em falta (${r.status()}): ${r.url().slice(BASE.length)}`) });
    const url = BASE + pag.replace("__POSTO__", posto || "");
    if (pag.includes("__POSTO__") && !posto) { falhas.push(`${pag}: sem posto para abrir (a lista falhou)`); await ctx.close(); continue }
    try {
      await p.goto(url, { waitUntil: "load", timeout: 60000 });
      await p.waitForTimeout(4000);
      if (extra) await extra(p);
      if (pag === "index.html") {
        posto = await p.$$eval("a[href*='posto.html?id=']", a => (a[0]?.getAttribute("href") || "").split("id=")[1]?.split("&")[0] || null);
      }
    } catch (e) { erros.push(e.message.split("\n")[0]) }
    console.log((erros.length ? "✗ " : "✓ ") + pag.replace("__POSTO__", posto || ""));
    for (const e of erros) { console.log("    " + e); falhas.push(`${pag}: ${e}`) }
    await ctx.close();
  }
  await b.close();
  if (falhas.length) { console.log(`\n${falhas.length} problema(s).`); process.exit(1) }
  console.log("\nTodas as páginas abriram sem erros.");
})();
