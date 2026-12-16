/* Planos (Grátis, Premium, Família) e extras: contas feitas aqui, num só sítio.
   Usado pela conta (o meu plano), pelo admin.html (oferecer planos e receita) e, no futuro, pelo servidor.

   Cada conta com plano tem um documento planos/{email em minúsculas} no Firestore:
     { email, nome, itens: [item…], atualizado }
   Cada item é uma oferta ou um pagamento:
     { id, tipo: "premium"|"familia"|"carro"|"pessoa", qtd, inicio (ms), fim (ms ou null = sem fim),
       origem: "oferta"|"pago", valor (€ pagos, só nos pagos), nota, criado (ms), por (email do administrador) }
   O plano em vigor é o melhor item ativo; os extras somam-se e só contam com um plano pago em vigor. */
(function () {
  const DIA = 864e5;
  const P = {
    /* Preços de tabela (€/ano) — proposta do ponto 34 do PENDENTES.md */
    PRECOS: { premium: 12, familia: 24, carro: 2, pessoa: 3 },
    NOMES: { gratis: "Grátis", premium: "⭐ Premium", familia: "👪 Família", carro: "🚗 Carro extra", pessoa: "👤 Pessoa extra" },
    /* Limites de cada plano (por agora não são aplicados: tudo grátis durante os testes) */
    LIMITES: { gratis: { carros: 1, membros: 0, alertas: 2 }, premium: { carros: 3, membros: 0, alertas: Infinity }, familia: { carros: 5, membros: 2, alertas: Infinity } },
    ORDEM: { gratis: 0, premium: 1, familia: 2 },

    ativo(it, t) { return it.inicio <= t && (it.fim == null || it.fim > t) },

    /* Fim do plano, seguindo itens encadeados (ex.: um ano pago e depois 3 meses oferecidos). null = sem fim. */
    fimEncadeado(itens, tipos, t) {
      let cur = t, mudou = true;
      while (mudou) {
        mudou = false;
        for (const it of itens) {
          if (!tipos.includes(it.tipo) || it.inicio > cur || (it.fim != null && it.fim <= cur)) continue;
          if (it.fim == null) return null;
          cur = it.fim; mudou = true;
        }
      }
      return cur > t ? cur : t;
    },

    /* Estado de uma conta num momento: plano, até quando, se é pago ou oferecido, extras e limites */
    estado(docu, t = Date.now()) {
      const itens = (docu && docu.itens) || [], at = itens.filter(it => this.ativo(it, t));
      const plano = at.some(it => it.tipo === "familia") ? "familia" : at.some(it => it.tipo === "premium") ? "premium" : "gratis";
      const doPlano = at.filter(it => it.tipo === plano);
      const tipos = plano === "premium" ? ["premium"] : ["familia"];
      const fim = plano === "gratis" ? null : this.fimEncadeado(itens, tipos, t);
      const origem = plano === "gratis" ? null : doPlano.some(it => it.origem === "pago") ? "pago" : "oferta";
      const soma = tp => at.filter(it => it.tipo === tp).reduce((s, it) => s + (+it.qtd || 1), 0);
      const extras = { carros: soma("carro"), pessoas: soma("pessoa") };
      /* extras só contam com plano pago em vigor; pessoas extra só na Família (cada uma traz 1 carro) */
      const conta = { carros: plano === "gratis" ? 0 : extras.carros, pessoas: plano === "familia" ? extras.pessoas : 0 };
      const L = this.LIMITES[plano];
      const limites = { carros: L.carros + conta.carros + conta.pessoas, membros: L.membros + conta.pessoas, alertas: L.alertas };
      const parados = (extras.carros - conta.carros) + (extras.pessoas - conta.pessoas);
      return { plano, fim, origem, extras, limites, parados, ativos: at };
    },

    /* Quando começa um item novo: um plano igual ao que já está em vigor começa quando este acaba (junta-se ao tempo) */
    inicioNovo(docu, tipo, t = Date.now()) {
      if (tipo !== "premium" && tipo !== "familia") return t;
      const itens = (docu && docu.itens) || [];
      if (!itens.some(it => it.tipo === tipo && this.ativo(it, t))) return t;
      return this.fimEncadeado(itens, [tipo], t); // null = já tem sem fim
    },
    /* Soma meses a uma data (31/01 + 1 mês = 28 ou 29/02) */
    somaMeses(ms, meses) {
      const d = new Date(ms), dia = d.getDate();
      d.setDate(1); d.setMonth(d.getMonth() + meses);
      d.setDate(Math.min(dia, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
      return d.getTime();
    },

    /* Valor de tabela de um item entre duas datas (proporcional ao tempo) */
    valorTabela(it, desde, ate) {
      const a = Math.max(it.inicio, desde), b = Math.min(it.fim == null ? Infinity : it.fim, ate);
      return b > a ? this.PRECOS[it.tipo] * (+it.qtd || 1) * (b - a) / (365 * DIA) : 0;
    },
    /* Valor pago por ano de um item pago (ex.: 6 € por 6 meses = 12 €/ano) */
    porAno(it) {
      const v = +it.valor || 0;
      if (it.fim == null) return v;
      const dias = (it.fim - it.inicio) / DIA;
      return dias > 0 ? v * 365 / dias : 0;
    },

    /* Painel da receita.
       Real = só o que foi pago mesmo. Teórico = o real mais o que valeriam as ofertas a preço de tabela.
       Anual: o que as subscrições em vigor dão num ano. Por ano: pagamentos pela data em que começam;
       ofertas pela parte do tempo que cai em cada ano. Valores brutos (antes de comissões e impostos). */
    receita(docs, t = Date.now()) {
      const contas = { premium: { pago: 0, oferta: 0 }, familia: { pago: 0, oferta: 0 } };
      const extras = { carro: { pago: 0, oferta: 0 }, pessoa: { pago: 0, oferta: 0 } };
      const anual = { real: 0, ofertas: 0 }, anos = {};
      const ano = y => anos[y] || (anos[y] = { real: 0, ofertas: 0, pagamentos: 0 });
      for (const d of docs) {
        const e = this.estado(d, t);
        if (e.plano !== "gratis") contas[e.plano][e.origem]++;
        for (const it of d.itens || []) {
          /* extras sem efeito (sem plano que os aceite) não contam nas contas nem no teórico */
          const semEfeito = (it.tipo === "carro" && e.plano === "gratis") || (it.tipo === "pessoa" && e.plano !== "familia");
          const at = this.ativo(it, t) && !(semEfeito && it.origem !== "pago");
          if (it.tipo in extras && at) extras[it.tipo][it.origem === "pago" ? "pago" : "oferta"] += +it.qtd || 1;
          if (it.origem === "pago") {
            if (at) anual.real += this.porAno(it);
            const y = ano(new Date(it.inicio).getFullYear()); y.real += +it.valor || 0; y.pagamentos++;
          } else {
            if (at) anual.ofertas += this.PRECOS[it.tipo] * (+it.qtd || 1);
            const ultimo = new Date(Math.min(it.fim == null ? t : it.fim, t)).getFullYear();
            for (let y = new Date(it.inicio).getFullYear(); y <= ultimo; y++)
              ano(y).ofertas += this.valorTabela(it, new Date(y, 0, 1).getTime(), Math.min(new Date(y + 1, 0, 1).getTime(), t));
          }
        }
      }
      const r2 = x => Math.round(x * 100) / 100;
      const porAno = Object.keys(anos).sort().map(y => ({ ano: +y, real: r2(anos[y].real), teorico: r2(anos[y].real + anos[y].ofertas), pagamentos: anos[y].pagamentos }));
      return { contas, extras, anual: { real: r2(anual.real), teorico: r2(anual.real + anual.ofertas) }, porAno };
    }
  };
  if (typeof window !== "undefined") window.Planos = P;
  if (typeof module !== "undefined" && module.exports) module.exports = P;
})();
