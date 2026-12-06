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
  /* matrícula lida sem traços e com letras/números trocados pela leitura da foto (ex.: "AE2SND" → AE-25-ND) */
  const A_NUM = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6", T: "7" }, A_LET = { 0: "O", 1: "I", 2: "Z", 5: "S", 8: "B", 6: "G" };
  function matriculaSolta(t) {
    for (const tok of String(t || "").toUpperCase().replace(/[—–]/g, " ").split(/\s+/)) {
      const c = tok.replace(/[^A-Z0-9]/g, ""); if (c.length !== 6) continue;
      const p = [c.slice(0, 2), c.slice(2, 4), c.slice(4)].map(x => {
        const L = (x.match(/[A-Z]/g) || []).length;
        return L === 2 || (L === 1 && /[A-Z]/.test(x) && !A_NUM[x.replace(/\d/g, "")]) ? x.replace(/\d/g, d => A_LET[d] || d) : x.replace(/[A-Z]/g, l => A_NUM[l] || l);
      });
      const m = matricula(p.join("-")); if (m) return m;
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
  const VAZIO = /^X{1,4}$/; // campo vazio no documento
  function campo(linhas, re, ok = () => true) {
    for (let i = 0; i < linhas.length; i++) {
      const L = sem(linhas[i]), m = L.match(re); if (!m) continue;
      let resto = L.slice(m.index + m[0].length).replace(/^[\s:.\-]+/, "");
      const c = (" " + resto).search(CORTE); if (c >= 0) resto = (" " + resto).slice(0, c);
      resto = resto.trim();
      resto = resto.replace(/^(X{1,4}\s+)+/, "");
      if (resto && !VAZIO.test(resto) && ok(resto)) return resto;
      for (let j = i + 1; j < Math.min(linhas.length, i + 3); j++) { if (/^\([A-Z][\d.]*\)/.test(linhas[j])) break; const v = linhas[j].trim().replace(/^(X{1,4}\s+)+/, ""); if (v && !VAZIO.test(v) && ok(v)) return v }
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
  /* QR code do DUA em papel: XML com os campos (A matrícula, D1 marca, D2 modelo, J1/J2 categoria, P1 cilindrada, P3 combustível; sem a data) */
  function camposXML(t) {
    const x = String(t || "").match(/<dua\b[\s\S]*?<\/dua>/i); if (!x) return null;
    const c = {}, re = /<([A-Za-z0-9]+)(?:\s[^>]*)?>([^<]*)<\/\1>/g; let m;
    while ((m = re.exec(x[0]))) c[m[1].toUpperCase()] = m[2].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
    return { xml: x[0], c };
  }
  function lerDUA(texto) {
    let t = String(texto || "").replace(/\r/g, "");
    const q = camposXML(t);
    if (q) {
      /* o QR é fiável: os seus valores mandam; o resto do texto (OCR das outras páginas) só completa o que falta, como a data */
      const c = q.c, outro = lerDUA(t.replace(q.xml, " ")), d2 = (c.D2 || "").replace(/\s*VAR\s*:.*$/i, "").trim(), par = d2.match(/\(([^)]{1,20})\)/);
      const cod = ["A " + (c.A || ""), "D.1 " + (c.D1 || ""), "D.3 " + (c.D3 || (par ? par[1] : d2) || ""), "J.1 " + (c.J1 || ""), "J.2 " + (c.J2 || ""), "P.1 " + (c.P1 || ""), "P.2 " + (c.P2 || ""), "P.3 " + (c.P3 || ""), "V.7 " + (c.V7 || "")];
      const r = lerDUA(cod.filter(l => /\s\S/.test(l)).join("\n"));
      for (const k of ["matricula", "dataMatricula", "marca", "modelo", "cilindrada", "potenciaKw", "energia", "co2"]) if (!r[k] && outro[k]) r[k] = outro[k];
      if (!r.categoria && outro.categoria) Object.assign(r, { categoria: outro.categoria, categoriaTexto: outro.categoriaTexto, motociclo: outro.motociclo });
    r.nome = [r.marca, r.modelo].filter(Boolean).join(" ").replace(/\s+/g, " ").trim() || null;
      r.fonte = "qr"; r.ok = !!(r.matricula || r.dataMatricula || r.marca);
      return r;
    }
    const digital = /NUMERO DE MATRICULA|DATA DA PRIMEIRA MATRICULA/i.test(sem(t)); // PDF da app ou papel antigo (etiquetas por extenso)
    /* cartão: os códigos (A, B, D.1, J.1, P.3…) vêm antes do valor e há duas colunas na mesma linha → cada código começa uma linha */
    const codigos = /(^|\s)[DPJ]\.\s?\d\s/.test(t) && !/\([DPJ]\.\d\)/.test(t);
    if (codigos) t = t.replace(/\s(?=(?:[A-Z]\.\s?\d{1,2}(?:\.\d)?|[ABJ])\s)/g, "\n");
    const linhas = t.split("\n").map(l => l.trim()).filter(Boolean), T = sem(t).toUpperCase();
    const r = { fonte: digital ? "pdf" : "foto" };
    /* matrícula */
    r.matricula = matricula((campo(linhas, /numero de matricula/i) || "").toUpperCase()) || matricula((campo(linhas, /^A\b[\s.:]/) || "").toUpperCase()) || matriculaSolta(campo(linhas, /^A\b[\s.:—–-]/) || "") || matricula(T);
    /* data da 1.ª matrícula */
    r.dataMatricula = data(campo(linhas, /data da primeira matricula( do veiculo)?/i, v => !!data(v)) || "") || data(campo(linhas, /^B\b[\s.:]/, v => !!data(v)) || "");
    if (!r.dataMatricula && !digital) r.dataMatricula = data(t); // no documento físico, a 1.ª data é a do campo B
    /* marca e modelo */
    /* marca e modelo: só maiúsculas (as etiquetas do papel têm minúsculas); corta o lixo que a foto apanha do fundo */
    const limpa = v => { const o = []; for (const w of String(v || "").split(/\s+/)) { if (/[<>|=&»”“"]/.test(w) || /^[A-Z]{8,}$/.test(w) || /[a-z]{2}/.test(w)) break; o.push(w) } return o.join(" ").replace(/[;,:]+$/, "").trim() };
    const MAIUSC = v => !/[a-zà-ú]{3}/.test(v);
    r.marca = limpa(campo(linhas, /^(\([A-Z][\d.]*\)\s*)?marca\b/i, MAIUSC) || campo(linhas, /^D\.?\s?1\b/i, MAIUSC));
    if (!/^[A-Z][A-Z0-9 .\-&]{1,24}$/.test(r.marca)) r.marca = null;
    r.modelo = limpa(campo(linhas, /^(\([A-Z][\d.]*\)\s*)?denominac(oes|ao) comercia(is|l)\b/i) || campo(linhas, /^D\.?\s?3\b/i) || campo(linhas, /^(\([A-Z][\d.]*\)\s*)?modelo(, variante e versao)?\b/i, v => !/^VAR\b/.test(v)) || campo(linhas, /^D\.?\s?2\b/i, v => !/^VAR\b/.test(v))) || null;
    if (r.modelo && (!r.marca || r.modelo.length > 30)) r.modelo = null; // sem marca, o modelo lido é quase sempre lixo
    if (r.marca && /^[A-Z0-9 .\-]{1,30}$/.test(r.marca)) r.marca = r.marca.length <= 4 ? r.marca : titulo(r.marca);
    /* categoria: ligeiro de passageiros (cálculo automático da inspeção) ou outro */
    let cat = sem((campo(linhas, /categoria nacional/i) || "") + " " + (campo(linhas, /tipo de veiculo/i) || "") + " " + (campo(linhas, /^J\.?\s?1\b/) || "") + " " + (campo(linhas, /^J\.?\s?2\b/) || "") + " " + (campo(linhas, /^J\b(?!\.)/) || "")).toUpperCase().trim();
    if (!/MOTOCICLO|CICLOMOTOR|QUADRICICLO|MERCADORIAS|PESADO|LIGEIRO|PASSAGEIROS/.test(cat)) cat = T;
    r.categoriaTexto = cat.slice(0, 60);
    r.categoria = /MOTOCICLO|CICLOMOTOR|QUADRICICLO|MERCADORIAS|PESADO|REBOQUE|TRACTOR|TRATOR/.test(cat) ? "outro" : /LIGEIRO|PASSAGEIROS|M1\b/.test(cat) ? "passageiros" : null;
    r.motociclo = /MOTOCICLO|CICLOMOTOR/.test(cat);
    /* combustível */
    r.energia = energia(campo(linhas, /tipo de combustivel( ou fonte de energia)?/i) || campo(linhas, /^P\.?\s?3\b/i) || "") || energia((linhas.find(l => /\b(GASOLINA|GAS[OÓ]LEO|DIESEL|EL[EÉ]C?TRICIDADE|EL[EÉ]C?TRICO|GPL)\b/.test(l)) || ""));
    if (r.energia) r.energia.texto = String(r.energia.texto).slice(0, 40);
    const cc = campo(linhas, /cilindrada( \(cm3\))?/i, v => /^\d{2,5}\b/.test(v)) || campo(linhas, /^P\.?\s?1\b/i, v => /^\d{2,5}\b/.test(v));
    if (cc) r.cilindrada = +cc.match(/\d+/)[0];
    const kw = campo(linhas, /potencia util maxima( \(em kw\))?/i, v => /^\d/.test(v)) || campo(linhas, /^P\.?\s?2\b/i, v => /^\d/.test(v));
    if (kw) r.potenciaKw = +kw.match(/\d+/)[0];
    /* CO2 (V.7), para a estimativa do IUC; no papel, V.1, V.5 e V.7 estão na mesma linha e o CO2 é o último valor da linha seguinte */
    const iV = linhas.findIndex(l => /\(V\.?\s?7\)|CO\s?2 \(em g\/km\)/i.test(l));
    let co = iV >= 0 && linhas[iV + 1] ? (linhas[iV + 1].match(/\b\d{2,3}\b(?!.*\b\d{2,3}\b)/) || [])[0] : null;
    if (!co) co = campo(linhas, /^V\.?\s?7\b/i, v => /^\d{1,3}\b/.test(v));
    if (co) { const n = +String(co).match(/\d+/)[0]; if (n > 0 && n < 600) r.co2 = n }
    r.nome = [r.marca, r.modelo].filter(Boolean).join(" ").replace(/\s+/g, " ").trim() || null;
    r.ok = !!(r.matricula || r.dataMatricula || r.marca);
    return r;
  }
  const api = { lerDUA, matricula, data, energia };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else raiz.DUA = api;
})(typeof window !== "undefined" ? window : globalThis);
