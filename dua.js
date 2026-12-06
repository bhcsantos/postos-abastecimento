/* Leitura do Documento Único Automóvel (DUA) para juntar um carro aos perfis.
   Serve para o PDF do "Certificado de Matrícula (DUA)" (app gov.pt / Automóvel Online, com etiquetas por extenso)
   e para a fotografia do documento físico (campos com códigos: A matrícula, B data da 1.ª matrícula, D.1 marca,
   D.3 denominação comercial, J categoria, P.1 cilindrada, P.2 potência, P.3 combustível).
   Só tira os dados do carro; nome, morada, n.º de quadro e restantes dados pessoais são ignorados e nada é guardado. */
(function (raiz) {
  const sem = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  /* matrícula portuguesa: 3 pares, cada um só letras ou só números, com letras e números (AA-00-00, 00-00-AA, 00-AA-00, AA-00-AA) */
  function matricula(t) {
    const re = /\b([A-Z0-9]{2})\s*[-·.\s]\s*([A-Z0-9]{2})\s*[-·.\s]\s*([A-Z0-9]{2})\b/g; let m;
    while ((m = re.exec(t))) {
      const p = [m[1], m[2], m[3]];
      if (!p.every(x => /^[A-Z]{2}$/.test(x) || /^\d{2}$/.test(x))) continue;
      if (!p.some(x => /^[A-Z]{2}$/.test(x)) || !p.some(x => /^\d{2}$/.test(x))) continue;
      return p.join("-");
    }
    return null;
  }
  function data(t) {
    let m = String(t || "").match(/\b(\d{4})[-/.](\d{2})[-/.](\d{2})\b/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = String(t || "").match(/\b(\d{2})[-/.](\d{2})[-/.](\d{4})\b/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    return null;
  }
  /* valor de um campo: o que vem a seguir à etiqueta na mesma linha, ou na linha seguinte */
  /* noutro campo do documento físico na mesma linha (ex.: "D.1 BMW D.3 530E"): corta antes do código seguinte */
  const CORTE = /\s(?:[A-Z]\.\s?\d{1,2}(?:\.\d)?|[ABJ])\s/;
  function campo(linhas, re, ok = () => true) {
    for (let i = 0; i < linhas.length; i++) {
      const L = sem(linhas[i]), m = L.match(re); if (!m) continue;
      let resto = L.slice(m.index + m[0].length).replace(/^[\s:.\-]+/, "");
      const c = (" " + resto).search(CORTE); if (c >= 0) resto = (" " + resto).slice(0, c);
      resto = resto.trim();
      if (resto && ok(resto)) return resto;
      for (let j = i + 1; j < Math.min(linhas.length, i + 3); j++) { const v = linhas[j].trim(); if (v && ok(v)) return v }
    }
    return null;
  }
  const titulo = s => String(s || "").toLowerCase().replace(/(^|[\s\-/])([a-zà-ú])/g, (a, b, c) => b + c.toUpperCase());
  /* combustível do DUA → tipo de perfil e combustível do site */
  function energia(t) {
    const s = sem(t).toUpperCase();
    const ele = /ELE(C)?TRIC/.test(s), gas = /GASOLINA/.test(s), die = /GASOLEO|DIESEL/.test(s), gpl = /\bGPL\b|GAS(ES)? DE PETROLEO/.test(s);
    if (ele && (gas || die)) return { tipo: "hibrido", combustivel: die ? 2101 : 3201, texto: t };
    if (ele) return { tipo: "eletrico", texto: t };
    if (gpl) return { tipo: "combustivel", combustivel: 1120, texto: t };
    if (die) return { tipo: "combustivel", combustivel: 2101, texto: t };
    if (gas) return { tipo: "combustivel", combustivel: 3201, texto: t };
    return null;
  }
  function lerDUA(texto) {
    let t = String(texto || "").replace(/\r/g, "");
    const digital = /CERTIFICADO DE MATRICULA|NUMERO DE MATRICULA|DATA DA PRIMEIRA MATRICULA/i.test(sem(t));
    /* documento físico lido numa linha só: cada código de campo (A, B, D.1, J, P.3…) começa uma linha */
    if (!digital) t = t.replace(/\s(?=(?:[A-Z]\.\s?\d{1,2}(?:\.\d)?|[ABJ])\s)/g, "\n");
    const linhas = t.split("\n").map(l => l.trim()).filter(Boolean), T = sem(t).toUpperCase();
    const r = { fonte: digital ? "pdf" : "foto" };
    /* matrícula */
    r.matricula = matricula((campo(linhas, /numero de matricula/i) || "").toUpperCase()) || matricula((campo(linhas, /^A\b[\s.:]/) || "").toUpperCase()) || matricula(T);
    /* data da 1.ª matrícula */
    r.dataMatricula = data(campo(linhas, /data da primeira matricula( do veiculo)?/i, v => !!data(v)) || "") || data(campo(linhas, /^B\b[\s.:]/, v => !!data(v)) || "");
    if (!r.dataMatricula && !digital) r.dataMatricula = data(t); // no documento físico, a 1.ª data é a do campo B
    /* marca e modelo */
    r.marca = campo(linhas, /^marca\b/i) || campo(linhas, /^D\.?\s?1\b/i);
    r.modelo = campo(linhas, /^denominac(oes|ao) comercia(is|l)\b/i) || campo(linhas, /^D\.?\s?3\b/i) || campo(linhas, /^modelo\b/i) || campo(linhas, /^D\.?\s?2\b/i);
    if (r.marca && /^[A-Z0-9 .\-]{1,30}$/.test(r.marca)) r.marca = r.marca.length <= 4 ? r.marca : titulo(r.marca);
    /* categoria: ligeiro de passageiros (cálculo automático da inspeção) ou outro */
    const cat = sem((campo(linhas, /^categoria nacional\b/i) || "") + " " + (campo(linhas, /^tipo de veiculo\b/i) || "") + " " + (campo(linhas, /^J\.?\s?\d?\b/) || "")).toUpperCase() || T;
    r.categoriaTexto = cat.trim();
    r.categoria = /MOTOCICLO|CICLOMOTOR|QUADRICICLO|MERCADORIAS|PESADO|REBOQUE|TRACTOR|TRATOR/.test(cat) ? "outro" : /LIGEIRO|PASSAGEIROS|M1\b/.test(cat) ? "passageiros" : null;
    r.motociclo = /MOTOCICLO|CICLOMOTOR/.test(cat);
    /* combustível */
    r.energia = energia(campo(linhas, /tipo de combustivel( ou fonte de energia)?/i) || campo(linhas, /^P\.?\s?3\b/i) || "") || energia((linhas.find(l => /^(GASOLINA|GASOLEO|DIESEL|ELE(C)?TRICIDADE|GPL)\b/.test(sem(l).toUpperCase())) || ""));
    if (r.energia) r.energia.texto = String(r.energia.texto).slice(0, 40);
    const cc = campo(linhas, /cilindrada( \(cm3\))?/i, v => /^\d{2,5}\b/.test(v)) || campo(linhas, /^P\.?\s?1\b/i, v => /^\d{2,5}\b/.test(v));
    if (cc) r.cilindrada = +cc.match(/\d+/)[0];
    const kw = campo(linhas, /potencia util maxima( \(em kw\))?/i, v => /^\d/.test(v)) || campo(linhas, /^P\.?\s?2\b/i, v => /^\d/.test(v));
    if (kw) r.potenciaKw = +kw.match(/\d+/)[0];
    r.nome = [r.marca, r.modelo].filter(Boolean).join(" ").replace(/\s+/g, " ").trim() || null;
    r.ok = !!(r.matricula || r.dataMatricula || r.marca);
    return r;
  }
  const api = { lerDUA, matricula, data, energia };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else raiz.DUA = api;
})(typeof window !== "undefined" ? window : globalThis);
