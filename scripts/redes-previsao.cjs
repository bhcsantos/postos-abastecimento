// Publicação semanal da previsão (redes sociais): lê data/previsao.json e prepara
// os textos (Facebook, Instagram, LinkedIn) e a imagem 1080×1350 para o Buffer.
// Uso: node scripts/redes-previsao.cjs [pasta-de-saída]
// Escreve na pasta (por omissão, a pasta temporária): previsao.jpg e previsao.json
// ({ semana, provisoria, textos: { facebook, instagram, linkedin }, imagem, altText }).
// Não publica nada: quem chama é que agenda no Buffer.
const fs = require('fs'), path = require('path'), os = require('os');
const { execSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const SAIDA = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'enchemais-redes'));
fs.mkdirSync(SAIDA, { recursive: true });

const marca = JSON.parse(fs.readFileSync(path.join(RAIZ, 'marca.json'), 'utf8'));
const NOME = marca.nome || 'EncheMais';
const URL = (marca.site || 'https://enchemais.pt/').replace(/\/$/, '');      // https://enchemais.pt
const DOMINIO = URL.replace(/^https?:\/\//, '');                           // enchemais.pt
const p = JSON.parse(fs.readFileSync(path.join(RAIZ, 'data/previsao.json'), 'utf8'));

// --- Datas e números -------------------------------------------------------
const d = s => { const [a, m, dia] = s.split('-').map(Number); return { a, m, dia }; };
const ini = d(p.semanaInicio), fim = d(p.semanaFim);
const semana = ini.m === fim.m ? `${ini.dia} a ${fim.dia}/${fim.m}` : `${ini.dia}/${ini.m} a ${fim.dia}/${fim.m}`;
const LIMIAR = 0.005; // menos de meio cêntimo conta como "mantém-se"
const sentido = v => (v == null ? null : v <= -LIMIAR ? 'desce' : v >= LIMIAR ? 'sobe' : 'mantém');
const cent = v => (Math.abs(v) * 100).toFixed(1).replace('.', ',').replace(/,0$/, '');
const frase = (nome, v) => {
  const s = sentido(v);
  if (s === 'mantém') return `${nome} deve manter-se`;
  return `${nome} deve ${s === 'desce' ? 'descer' : 'subir'} cerca de ${cent(v)} cênt./litro`;
};
const gs = sentido(p.gasoleo), gl = sentido(p.gasolina);
if (!gs || !gl) { console.error('previsao.json sem gasoleo ou gasolina'); process.exit(1); }

let conselho;
if (gs === 'desce' && gl === 'desce') conselho = 'Se puder, deixe o atestar para segunda-feira.';
else if (gs === 'sobe' && gl === 'sobe') conselho = 'Se precisar, ateste até domingo.';
else if (gs === 'mantém' && gl === 'mantém') conselho = 'Sem grandes mudanças: abasteça quando der jeito, no posto mais barato.';
else {
  const c = (n, s) => (s === 'desce' ? `${n}: espere por segunda-feira` : s === 'sobe' ? `${n}: ateste até domingo` : null);
  conselho = [c('Gasóleo', gs), c('Gasolina', gl)].filter(Boolean).join(' · ') + '.';
}
const emoji = gs === 'sobe' || gl === 'sobe' ? (gs === 'desce' || gl === 'desce' ? '↕️' : '📈') : gs === 'desce' || gl === 'desce' ? '📉' : '➖';

const corpo = `${emoji} Previsão para a próxima semana (${semana}):
⛽ ${frase('O gasóleo', p.gasoleo)}
⛽ ${frase('A gasolina', p.gasolina)}

${conselho}

É uma previsão: os postos mudam os preços na segunda-feira e cada um decide o seu.`;
const textos = {
  facebook: `${corpo}\n\nVeja o posto mais barato perto de si 👉 ${URL}`,
  linkedin: `${corpo}\n\nVeja o posto mais barato perto de si 👉 ${URL}`,
  instagram: `${corpo}\n\nVeja o posto mais barato perto de si 👉 Link na biografia: ${DOMINIO}\n\n#combustivel #gasoleo #gasolina #precos #portugal`,
};
const altText = `Previsão ${NOME} para a semana de ${semana}: ${frase('o gasóleo', p.gasoleo)}; ${frase('a gasolina', p.gasolina)}.`;

// --- Tipos de letra do site (Barlow), pelo npm ------------------------------
function fontes() {
  const dir = path.join(os.tmpdir(), 'enchemais-fontes');
  const f = (pkg, file) => path.join(dir, pkg, 'package', 'files', file);
  const bc = f('bc', 'barlow-condensed-latin-700-normal.woff'), b5 = f('b', 'barlow-latin-500-normal.woff'), b7 = f('b', 'barlow-latin-700-normal.woff');
  if (![bc, b5, b7].every(fs.existsSync)) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [nome, pkg] of [['bc', '@fontsource/barlow-condensed@5'], ['b', '@fontsource/barlow@5']]) {
      const tgz = execSync(`npm pack -q ${pkg}`, { cwd: dir }).toString().trim().split('\n').pop();
      fs.mkdirSync(path.join(dir, nome), { recursive: true });
      execSync(`tar xzf ${tgz} -C ${nome}`, { cwd: dir });
    }
  }
  const b64 = x => fs.readFileSync(x).toString('base64');
  const ff = (fam, w, x) => `@font-face{font-family:'${fam}';font-weight:${w};src:url(data:font/woff;base64,${b64(x)}) format('woff')}`;
  return ff('BC', 700, bc) + ff('B', 500, b5) + ff('B', 700, b7);
}

// --- Imagem -----------------------------------------------------------------
// Setas desenhadas (mais grossas do que o carácter): verde a descer, vermelha a subir, cinzento se fica igual
const COR = { desce: '#1d9a50', sobe: '#d32f2f', 'mantém': '#8a96a6' };
const seta = s => {
  const forma = s === 'mantém'
    ? '<rect x="14" y="34" width="72" height="14" rx="7"/><rect x="14" y="62" width="72" height="14" rx="7"/>'
    : `<path d="M38 8h24v58h22L50 104 16 66h22z" transform="${s === 'sobe' ? 'rotate(180 50 56)' : ''}"/>`;
  return `<svg class="s" viewBox="0 0 100 112" fill="${COR[s]}">${forma}</svg>`;
};
const valor = v => (sentido(v) === 'mantém' ? 'igual' : cent(v));
const cartao = (nome, v) => `<div class="c"><div class="n">${nome}</div><div class="v">${seta(sentido(v))}<span>${valor(v)}</span></div><div class="u">${sentido(v) === 'mantém' ? 'sem mudança' : 'cêntimos por litro'}</div></div>`;

(async () => {
  const { chromium } = require('playwright');
  const logo = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(RAIZ, 'icons/logo.svg')).toString('base64');
  const html = `<style>${fontes()}
  *{box-sizing:border-box;margin:0}body{width:1080px;height:1350px;overflow:hidden;background:linear-gradient(160deg,#2a63cf,#17398a 70%);font-family:B;color:#fff;display:flex;flex-direction:column;padding:70px 80px 60px}
  .top{display:flex;align-items:center;gap:20px;font:700 44px B}.top img{width:76px;height:76px;border-radius:18px}
  h1{font:700 112px/0.98 BC;margin-top:56px}h1 em{font-style:normal;color:#ffd04a}
  .sem{font:500 46px B;margin-top:18px;color:#dbe6fb}
  .cs{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:64px}
  .c{background:#fff;color:#17398a;border-radius:32px;padding:40px 36px;box-shadow:0 30px 60px rgba(0,0,0,.3)}
  .n{font:700 44px B}.v{font:700 150px/1 BC;margin-top:18px;white-space:nowrap;display:flex;align-items:center;gap:18px}.s{width:96px;height:108px;flex:none}
  .u{font:500 32px B;color:#5b6878;margin-top:10px}
  .con{font:700 46px/1.25 B;margin-top:56px;color:#ffd04a}
  .foot{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end}
  .foot small{font:500 26px B;color:#b9cbef;max-width:520px}
  .foot span{background:linear-gradient(#ffd04a,#f0a818);color:#17398a;font:700 44px B;padding:14px 40px;border-radius:999px}
  </style><div class="top"><img src="${logo}">${NOME}</div>
  <h1>Previsão da <em>próxima semana</em></h1><div class="sem">De segunda a domingo, ${semana}</div>
  <div class="cs">${cartao('Gasóleo', p.gasoleo)}${cartao('Gasolina', p.gasolina)}</div>
  <div class="con">${conselho}</div>
  <div class="foot"><small>É uma previsão: cada posto decide o seu preço.</small><span>${DOMINIO}</span></div>`;
  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1080, height: 1350 } });
  await pg.setContent(html);
  await pg.evaluate(() => document.fonts.ready);
  const imagem = path.join(SAIDA, 'previsao.jpg');
  await pg.screenshot({ path: imagem, type: 'jpeg', quality: 90 });
  await b.close();
  const out = { semana, semanaInicio: p.semanaInicio, provisoria: !!p.provisoria, obtido: p.obtido, textos, imagem, tamanho: fs.statSync(imagem).size, altText };
  fs.writeFileSync(path.join(SAIDA, 'previsao.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
})();
