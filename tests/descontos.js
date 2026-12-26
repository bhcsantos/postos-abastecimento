// Testes do motor dos descontos (descontos.js). Não precisa de navegador nem de internet.
// Local e no GitHub Actions:  node tests/descontos.js
//   1) casos pequenos, inventados, com o resultado feito à mão;
//   2) as regras verdadeiras (data/descontos.json) com milhares de combinações de cartões, à procura de resultados impossíveis.
const fs = require("fs"), path = require("path"), vm = require("vm");
const RAIZ = path.join(__dirname, "..");
const CODIGO = fs.readFileSync(path.join(RAIZ, "descontos.js"), "utf8");
const DADOS = JSON.parse(fs.readFileSync(path.join(RAIZ, "data", "descontos.json"), "utf8"));
const falhas = [];
const erro = t => { if (falhas.length < 60) falhas.push(t) };
const FOLGA = 1e-3; // 0,1 cênt.: entre descontos iguais, o cashback muda umas milésimas
const cent = v => (v * 100).toFixed(1).replace(".", ",") + " cênt.";

/* Um motor novo, com o relógio parado na data dada */
function motor(dados, quando) {
  const agora = new Date(quando).getTime();
  class Relogio extends Date { constructor(...a) { a.length ? super(...a) : super(agora) } static now() { return agora } }
  const c = { window: {}, Date: Relogio, localStorage: { getItem: () => null, setItem() { } }, document: { addEventListener() { }, getElementById: () => null } };
  vm.runInNewContext(CODIGO, c);
  c.window.Discounts.data = dados;
  return c.window.Discounts;
}

/* ---------- 1) Casos feitos à mão ---------- */
const R = (id, x) => ({ id, titulo: id, marcas: ["X"], requer: [id], exclui: [], direto: 0, saldo: 0, cumulativo: false, estado: "confirmado", ...x });
const prog = (...ids) => ids.map(id => ({ id, nome: id, grupo: "g" }));
const TER = "2026-06-16T12:00:00"; // uma terça-feira
function caso(nome, regras, cartoes, esperado, o = {}) {
  const D = motor({ programas: o.programas || prog(...new Set(regras.flatMap(r => r.requer))), descontos: regras }, o.quando || TER);
  D.prefs = { programas: cartoes, condicoes: [] }; D.setTanque(o.tanque);
  const a = D.apply(o.marca || "X", o.fuel || "Gasóleo simples", 2, o.posto ?? 1);
  if (Math.abs(a.direto - esperado[0]) > 1e-9 || Math.abs(a.saldo - esperado[1]) > 1e-9)
    erro(`${nome}: esperava ${cent(esperado[0])} na hora + ${cent(esperado[1])} em saldo, deu ${cent(a.direto)} + ${cent(a.saldo)}`);
  if (Math.abs(a.efetivo - (2 - a.direto - a.saldo)) > 1e-9) erro(`${nome}: o preço final não bate certo com os descontos`);
}
const A = R("a", { direto: .06, saldo: .04 }), B = R("b", { direto: .08 }), C = R("c", { saldo: .02, cumulativo: true });
caso("sem cartões", [A, B, C], [], [0, 0]);
caso("dois que não se somam: conta só o melhor", [A, B], ["a", "b"], [.06, .04]);
caso("o cumulativo soma-se ao melhor", [A, B, C], ["a", "b", "c"], [.06, .06]);
caso("outra marca", [A], ["a"], [0, 0], { marca: "Y" });
caso("faltando um dos cartões pedidos", [R("a", { requer: ["a", "z"], direto: .1 })], ["a"], [0, 0]);
caso("com um cartão que o exclui", [R("c", { saldo: .05, cumulativo: true, exclui: ["a"] }), A], ["a", "c"], [.06, .04]);
caso("só gasolina, a abastecer gasóleo", [R("a", { direto: .1, tipos: ["gasolina"] })], ["a"], [0, 0]);
caso("combustível com o nome ao contrário", [R("a", { direto: .1, combustiveis: ["Gasolina 95 simples"] })], ["a"], [.1, 0], { fuel: "Gasolina simples 95" });
caso("campanha que acabou ontem", [R("a", { direto: .1, fim: "2026-06-15" })], ["a"], [0, 0]);
caso("campanha no último dia", [R("a", { direto: .1, fim: "2026-06-16" })], ["a"], [.1, 0]);
caso("campanha que só começa amanhã", [R("a", { direto: .1, inicio: "2026-06-17" })], ["a"], [0, 0]);
caso("logo depois da meia-noite já é o dia novo", [R("a", { direto: .1, fim: "2026-06-15" })], ["a"], [0, 0], { quando: "2026-06-16T00:20:00" });
caso("só ao fim de semana, à terça", [R("a", { direto: .1, diasSemana: [0, 6] })], ["a"], [0, 0]);
caso("só ao fim de semana, ao sábado", [R("a", { direto: .1, diasSemana: [0, 6] })], ["a"], [.1, 0], { quando: "2026-06-20T12:00:00" });
caso("só no dia 15", [R("a", { direto: .1, diaMes: 15 })], ["a"], [0, 0]);
caso("campanha só noutro posto", [R("a", { direto: .1, postos: [7] })], ["a"], [0, 0]);
caso("campanha neste posto", [R("a", { direto: .1, postos: [7] })], ["a"], [.1, 0], { posto: 7 });
caso("posto que não aderiu à campanha", [R("a", { direto: .1, semPostos: [7] })], ["a"], [0, 0], { posto: 7 });
caso("posto que aderiu, havendo outro que não", [R("a", { direto: .1, semPostos: [7] })], ["a"], [.1, 0]);
caso("vantagem só informativa", [R("a", { direto: .1, informativo: true })], ["a"], [0, 0]);
caso("carregamento elétrico não conta na bomba", [R("a", { direto: .1, carregamento: true })], ["a"], [0, 0]);
caso("mínimo que não cabe no depósito", [R("a", { direto: .1, minLitros: 30 })], ["a"], [0, 0], { tanque: 20 });
caso("mínimo que cabe no depósito", [R("a", { direto: .1, minEuros: 40 })], ["a"], [.1, 0], { tanque: 20 });
caso("escalões: o melhor que cabe", [R("a", { saldo: .125, escaloes: [[20, 1], [30, 3], [40, 5]] })], ["a"], [0, .1], { tanque: 35 });
caso("cashback é sobre o que se paga", [B, R("c", { percSaldo: .05, cumulativo: true })], ["b", "c"], [.08, (2 - .08) * .05]);
{ // um dia marcado que só volta depois de a campanha acabar não se sugere
  const D = motor({ programas: prog("a"), descontos: [R("a", { direto: .1, diasSemana: [6], fim: "2026-06-18", quando: "ao sábado" })] }, TER);
  const m = D.mais("X", "Gasóleo simples", 2, false, 1);
  if (m.extra.length) erro("sugere um desconto de sábado numa campanha que acaba na quinta");
}
{ // cartões exclusivos entre si (ex.: dois planos do mesmo tipo): nunca ficam os dois
  const D = motor({ programas: [{ id: "a", nome: "a", exclusivo: "p" }, { id: "b", nome: "b", exclusivo: "p" }], descontos: [] }, TER);
  if (D.juntar(["a"], ["b"]).join() !== "b") erro("dois cartões exclusivos ficaram juntos");
}

/* ---------- 2) As regras verdadeiras ---------- */
/* Teto de bom senso: acima disto quase de certeza somaram-se descontos que não se juntam.
   Se uma campanha verdadeira o ultrapassar, confirmar as condições e só depois subir o valor. */
const TETO = 0.55;
/* Casos conhecidos em que juntar um cartão baixa o desconto (regra "exclui" pensada assim) */
const SABIDOS = new Set(["mundo-galp-base"]); // com COMBINA, os 5 cênt. já estão no total do plano
let semente = 7; const sorte = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
const ds = DADOS.descontos.filter(r => !r.informativo && !r.carregamento), marcas = [...new Set(ds.flatMap(r => r.marcas))];
const COMB = ["Gasóleo simples", "Gasóleo especial", "Gasolina simples 95", "Gasolina especial 95", "Gasolina 98", "GPL Auto"];
const hoje = new Date(), dias = [0, 1, 2, 3, 4, 5, 6, 14, 30].map(n => new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + n, 12));
const nomes = a => a.regras.map(r => r.id).join(" + ") || "nada", vistos = new Set();
const uma = (k, t) => { if (!vistos.has(k)) { vistos.add(k); erro(t) } };
let n = 0;
for (const dia of dias) {
  const D = motor(DADOS, dia), quando = dia.toLocaleDateString("pt-PT"), P = 1.8;
  const calc = (b, f, l) => D.simular(l, null, () => D.apply(b, f, P, 1));
  for (const b of marcas) {
    const cartoes = [...new Set(ds.filter(r => r.marcas.includes(b) || r.marcas.includes("*")).flatMap(r => [...(r.requer || []), ...(r.exclui || [])]))];
    for (const f of COMB) {
      const onde = `${b}, ${f}, ${quando}`, pf = D.perfeito(b, f, P, 1);
      for (let i = 0; i < 25; i++) {
        const peso = sorte(), l = D.juntar([], cartoes.filter(() => sorte() < peso)), a = calc(b, f, l); n++;
        const ganho = a.direto + a.saldo;
        if (![a.direto, a.saldo, a.final, a.efetivo].every(Number.isFinite) || a.direto < 0 || a.saldo < 0) uma("n" + nomes(a), `${onde}: valores inválidos com ${nomes(a)}`);
        if (ganho > TETO) uma("t" + nomes(a), `${onde}: ${cent(ganho)}/litro é demais (${nomes(a)})`);
        if (a.regras.filter(r => !r.cumulativo).length > 1) uma("s" + nomes(a), `${onde}: somou descontos que não se somam (${nomes(a)})`);
        for (const r of a.regras) if ((r.requer || []).some(x => !l.includes(x)) || (r.exclui || []).some(x => l.includes(x))) uma("r" + r.id, `${onde}: usou ${r.id} sem os cartões certos`);
        if (ganho > (pf ? pf.direto + pf.saldo : 0) + FOLGA) uma("p" + nomes(a), `${onde}: ${nomes(a)} dá mais do que o "melhor possível" (${pf ? nomes(pf) : "nada"})`);
        const x = cartoes[Math.floor(sorte() * cartoes.length)], px = D.prog(x);
        if (!px || l.includes(x) || (px.exclusivo && l.some(y => D.prog(y).exclusivo === px.exclusivo))) continue;
        const c = calc(b, f, [...l, x]);
        if (c.efetivo > a.efetivo + FOLGA && !a.regras.some(r => SABIDOS.has(r.id) && r.exclui.includes(x)))
          uma("m" + b + x, `${onde}: juntar o cartão "${x}" piora o preço ${cent(c.efetivo - a.efetivo)} (${nomes(a)} → ${nomes(c)})`);
      }
      /* As sugestões "+X/litro com <cartão>" têm de dar mesmo esse valor */
      for (const x of D.mais(b, f, P, false, 1).extra) if (!x.quando) {
        const a = calc(b, f, D.juntar([], x.ids)), g = calc(b, f, []).efetivo - a.efetivo;
        if (Math.abs(g - x.ganho) > 1e-9) uma("e" + b + x.ids, `${onde}: a sugestão promete ${cent(x.ganho)} com ${x.ids.join(" + ")}, mas dá ${cent(g)}`);
      }
    }
  }
}
/* Erro de 21/12/2026: o vale Litro a Litro e o saldo do Poupa Mais não se gastam no mesmo abastecimento */
{
  const D = motor(DADOS, new Date()), a = D.simular(["bp-poupamais"], null, () => D.apply("BP", "Gasóleo simples", 1.8, 1));
  if (a.regras.filter(r => /^bp-(litro|poupamais)/.test(r.id)).length > 1) erro("bp: voltou a somar o Litro a Litro ao Poupa Mais (" + nomes(a) + ")");
}

/* "O que dá": o plano Repsol com 37 cartões parceiros mostra-se em poucas ofertas, sem perder nenhum cartão (22/12/2026) */
{
  const D = motor(DADOS, new Date()), hojeIso = hoje.toLocaleDateString("sv");
  for (const p of DADOS.programas) {
    const g = D.ofertas(p), certas = DADOS.descontos.filter(r => (r.requer || []).includes(p.id) && (!r.fim || r.fim >= hojeIso)).length;
    if (g.flat().length !== certas) erro(`"O que dá" de ${p.nome}: mostra ${g.flat().length} regras em vez de ${certas}`);
    if (g.length > 12) erro(`"O que dá" de ${p.nome}: ${g.length} linhas, são demais (falta agrupar)`);
  }
}

if (falhas.length) { console.log(falhas.map(x => "✗ " + x).join("\n") + `\n\n${falhas.length} problema(s) no motor dos descontos.`); process.exit(1) }
console.log(`Motor dos descontos certo: 25 casos feitos à mão e ${n} combinações das regras verdadeiras, em ${dias.length} dias.`);
