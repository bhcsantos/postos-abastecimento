// Vídeo curto (reel) do EncheMais, 1080×1920 e 18,5 s, com os preços do dia.
// Uso: node scripts/redes-video.cjs <som> [pasta-de-saída]
//   <som>: ficheiro com o som já cortado (ex.: o vídeo anterior, para manter a mesma música).
// A música não fica no repositório: a licença do Pixabay não deixa distribuí-la à parte.
// Escreve na pasta (por omissão, a pasta temporária): video.mp4, folha.png (8 imagens para conferir)
// e numeros.json. Não publica nada: quem chama é que agenda no Buffer.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const RAIZ = path.join(__dirname, '..');
const SOM = process.argv[2] && path.resolve(process.argv[2]);
if (!SOM || !fs.existsSync(SOM)) { console.error('Falta o ficheiro de som.'); process.exit(1); }
const SAIDA = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'enchemais-video'));
fs.mkdirSync(SAIDA, { recursive: true });
const fontes = eval('(' + fs.readFileSync(path.join(__dirname, 'redes-previsao.cjs'), 'utf8').match(/function fontes\(\)[\s\S]*?\n}\n/)[0] + ')');

// --- Preços: gasóleo simples no concelho do Porto, comunicados à DGEG há menos de 8 dias ---
const numeros = () => {
  const r = JSON.parse(execFileSync('curl', ['-sS', '--fail', '-m', '60', 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos?idsTiposComb=2101&idDistrito=13&qtdPorPagina=5000&pagina=1'], { maxBuffer: 1e8 })).resultado;
  const limite = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
  const l = r.filter(x => x.Municipio === 'Porto' && x.DataAtualizacao >= limite)
    .map(x => ({ p: parseFloat(x.Preco.replace(',', '.')), nome: x.Nome, marca: x.Marca, data: x.DataAtualizacao })).filter(x => x.p > 1).sort((a, b) => a.p - b.p);
  if (l.length < 10) throw new Error('Poucos postos no Porto: ' + l.length);
  const a = l[0], z = l[l.length - 1], f = v => v.toFixed(3).replace('.', ',');
  const [ano, mes, dia] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' }).format(new Date()).split('-').map(Number);
  return { min: f(a.p), max: f(z.p), poupa: Math.floor((z.p - a.p) * 50 + 1e-6), data: `${dia}/${mes}/${ano}`, postos: l.length, barato: a, caro: z };
};

// --- Imagens do site, num telemóvel no centro do Porto ---
const abrir = async(b,cards=[])=>{const x=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,locale:'pt-PT',timezoneId:'Europe/Lisbon',geolocation:{latitude:41.1496,longitude:-8.6110},permissions:['geolocation'],serviceWorkers:'block'});x.setDefaultTimeout(6000);
const p=await x.newPage();await p.goto('https://enchemais.pt/',{waitUntil:'domcontentloaded'});await p.waitForTimeout(4000);
for(const [t,id] of cards){await p.locator('button:visible,a:visible',{hasText:'Cartões'}).first().click();await p.waitForTimeout(500);await p.locator('input.dsearch:visible').fill(t);await p.waitForTimeout(400);await p.locator(`[data-add="${id}"]`).first().click();await p.waitForTimeout(500);await p.getByText('Fechar',{exact:true}).last().click();await p.waitForTimeout(500)}
return p};
const limpa=p=>p.addStyleTag({content:'#prevBanner,.fab,[class*=fab]{display:none!important}'}).then(()=>p.evaluate(()=>{for(const b of document.querySelectorAll('button')){if(b.textContent.trim()=='✕'&&b.offsetParent)b.click()}for(const e of document.querySelectorAll('button,a'))if(/^Ver lista/.test(e.textContent.trim()))e.style.display='none'}));
const captar = async () => { const b = await chromium.launch(); await Promise.all([(async()=>{
 const p=await abrir(b);await limpa(p);await p.waitForTimeout(400);await p.screenshot({path:path.join(SAIDA,'s1.png')});
 await p.getByText('Postos perto de mim').first().click();await p.waitForTimeout(3500);
 await p.getByText('Ordenar por').first().click().catch(()=>{});await p.waitForTimeout(500);
 const o=p.locator('[role=option]:visible',{hasText:/bomba/i}).first();if(await o.count()){await o.click();await p.waitForTimeout(1200)}else await p.keyboard.press('Escape');
 await limpa(p);await p.waitForTimeout(300);await p.screenshot({path:path.join(SAIDA,'s2.png')});
 const r=await p.evaluate(()=>{const i=document.querySelectorAll('#items .item');const a=i[0].getBoundingClientRect(),z=i[5].getBoundingClientRect();return{x:0,y:a.top+scrollY-8,width:390,height:z.bottom-a.top+16}});await p.screenshot({path:path.join(SAIDA,'s3.png'),fullPage:true,clip:r});
 const c=p.locator('#items .item',{hasText:'São Roque da Lameira'}).first();await c.screenshot({path:path.join(SAIDA,'bp0.png')});
})(),(async()=>{const p=await abrir(b,[['poupa mais','bp-poupamais']]);await p.getByText('Postos perto de mim').first().click();await p.waitForTimeout(3000);await limpa(p);await p.locator('#items .item',{hasText:'São Roque da Lameira'}).first().screenshot({path:path.join(SAIDA,'bp1.png')})})()]);
await b.close(); };

// --- Cenas: pergunta (0–3,5 s), telemóvel (3,5–11,5), cartão (11,5–16), fim (16–18,5) ---
const im=f=>'data:image/png;base64,'+fs.readFileSync(path.join(SAIDA,f+'.png')).toString('base64'),logo='data:image/svg+xml;base64,'+fs.readFileSync(RAIZ+'/icons/logo.svg').toString('base64');
const FPS=30,DUR=18.5;
const pagina = n => `<style>${fontes()}*{box-sizing:border-box;margin:0}body{width:1080px;height:1920px;overflow:hidden;background:linear-gradient(165deg,#2a63cf,#17398a 65%);font-family:B;color:#fff}
.s{position:absolute;inset:0;opacity:0}.top{position:absolute;left:80px;top:150px;display:flex;align-items:center;gap:20px;font:700 50px B}.top img{width:84px;border-radius:20px}
h1{position:absolute;left:80px;right:80px;font:700 132px/1 BC}em{font-style:normal;color:#ffd04a}
.cap{position:absolute;left:80px;right:80px;top:270px;font:700 92px/1.02 BC}
.ph{position:absolute;left:190px;top:500px;width:700px;height:1515px;border:16px solid #0d1b3d;border-radius:84px;overflow:hidden;background:#f2f4f8;box-shadow:0 50px 110px rgba(0,0,0,.5)}.ph img{position:absolute;left:0;top:0;width:100%}
#tap{position:absolute;width:150px;height:150px;border-radius:50%;background:rgba(255,208,74,.65);border:6px solid #ffd04a;left:465px;top:0;opacity:0}
.b{position:absolute;left:80px;height:170px;border-radius:30px;display:flex;align-items:center;justify-content:space-between;padding:0 44px;font:700 46px B;white-space:nowrap;overflow:hidden}.b b{font:700 104px BC}
.small{position:absolute;left:80px;right:80px;font:500 36px/1.35 B;color:#dbe6fb}
.card{position:absolute;left:50px;width:980px;border-radius:36px;box-shadow:0 40px 90px rgba(0,0,0,.4)}
.chip{position:absolute;left:80px;top:570px;background:#ffd04a;color:#17398a;font:700 50px B;border-radius:999px;padding:24px 48px}
.pill{position:absolute;left:50%;top:1130px;background:linear-gradient(#ffd04a,#f0a818);color:#17398a;font:700 92px B;padding:30px 76px;border-radius:999px}</style>
<div class="s" id="A"><div class="top"><img src="${logo}">EncheMais</div><h1 style="top:330px" id="h">No Porto, o mesmo depósito pode custar<br><em>mais ${n.poupa} €</em></h1>
<div class="b" id="b1" style="top:960px;background:#fff;color:#1d8a4a"><span>O mais barato</span><b>${n.min} €</b></div><div class="b" id="b2" style="top:1160px;background:#fff;color:#c0392b"><span>O mais caro</span><b>${n.max} €</b></div>
<div class="small" id="n1" style="top:1370px">Gasóleo simples, por litro. Depósito de 50 litros.<br>Concelho do Porto, preços da DGEG de ${n.data}.</div></div>
<div class="s" id="B"><div class="cap" id="c1">Toque em<br><em>Postos perto de mim</em></div><div class="cap" id="c2">Veja <em>o mais barato</em><br>à sua volta</div><div class="ph"><img id="i1" src="${im('s1')}"><img id="i2" src="${im('s2')}"><img id="i3" src="${im('s3')}"><div id="tap"></div></div></div>
<div class="s" id="C"><div class="cap">Junte os <em>seus cartões</em> e veja o preço real</div><div class="chip" id="ch">✓ Cartão Poupa Mais</div><img class="card" id="k0" style="top:740px;clip-path:inset(3px 3px 6px 3px round 34px)" src="${im('bp0')}"><img class="card" id="k1" style="top:740px" src="${im('bp1')}"><div class="small" style="top:1320px">Exemplo numa bp do Porto, a ${n.data}. O desconto tem condições: o site explica-as.</div></div>
<div class="s" id="D"><img id="lg" src="${logo}" style="position:absolute;left:430px;top:470px;width:220px;border-radius:52px"><h1 style="top:770px;text-align:center;font-size:140px">Compare <em>antes de abastecer</em></h1><div class="pill" id="pl">enchemais.pt</div><div class="small" style="top:1350px;text-align:center;font:700 50px B;color:#fff">Ver os preços é grátis</div></div>
<script>const $=i=>document.getElementById(i),cl=x=>Math.max(0,Math.min(1,x)),e=(t,a,d=.45)=>1-Math.pow(1-cl((t-a)/d),3),st=(i,o)=>Object.assign($(i).style,o);
const vis=(t,a,b)=>Math.min(a<=0?1:cl((t-a)/.25),b>99?1:1-cl((t-b)/.25));
window.R=t=>{st('A',{opacity:vis(t,0,3.5)});st('B',{opacity:vis(t,3.5,11.5)});st('C',{opacity:vis(t,11.5,16)});st('D',{opacity:vis(t,16,100)});
let w=e(t,.5,.7);st('b1',{width:w*700+'px',opacity:w?1:0});w=e(t,.9,.9);st('b2',{width:w*920+'px',opacity:w?1:0});st('n1',{opacity:e(t,1.3)});
const s2=e(t,6.0,.5),s3=e(t,7.5,.5);st('c1',{opacity:1-cl((t-6)/.25)});st('c2',{opacity:cl((t-6.2)/.3)});
st('i2',{transform:'translateX('+(1-s2)*110+'%)'});const sc=cl((t-8.2)/2.9),sm=sc*sc*(3-2*sc);st('i3',{transform:'translate('+(1-s3)*110+'%,'+(-sm*270)+'px)'});
const tp=cl((t-5)/.7);const k=668/390;st('tap',{left:(195*k-75)+'px',top:(248*k-75)+'px',opacity:t<4.6||t>5.8?0:t<5?cl((t-4.6)/.3):1-tp,transform:'scale('+(t<5?1:.7+tp*1.1)+')'});
const c=e(t,12.5,.4);st('ch',{opacity:c,transform:'scale('+(.7+.3*c)+')',transformOrigin:'left'});const u=cl((t-13)/.25);st('k0',{opacity:1-u});const p=e(t,13,.5);st('k1',{opacity:u,transform:'scale('+(1+.05*Math.sin(Math.PI*p))+')'});
const q=e(t,16.0,.5);st('lg',{transform:'scale('+(.6+.4*q)+')'});const pu=1+.035*Math.sin(Math.max(0,t-16.6)*5);st('pl',{transform:'translateX(-50%) scale('+pu*(.7+.3*e(t,16.3))+')'});}</script>`;

(async () => {
  const n = numeros(); fs.writeFileSync(path.join(SAIDA, 'numeros.json'), JSON.stringify(n, null, 1)); console.log(n);
  await captar();
  const html = pagina(n), b = await chromium.launch();
  const novo = async () => { const p = await b.newPage({ viewport: { width: 1080, height: 1920 } }); await p.setContent(html); await p.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode())])); return p; };
  const fr = path.join(SAIDA, 'fr'); fs.rmSync(fr, { recursive: true, force: true }); fs.mkdirSync(fr);
  const N = Math.round(FPS * DUR); let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { const p = await novo(); while (k < N) { const i = k++; await p.evaluate(t => R(t), i / FPS); await p.screenshot({ path: path.join(fr, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 93 }); } }));
  const q = await b.newPage({ viewport: { width: 1600, height: 1424 } });
  await q.setContent('<body style="margin:0">' + [0, 2.5, 4.9, 6.9, 9.5, 12.3, 14.5, 17.5].map(t => `<img width=395 style="margin:2px;float:left" src="data:image/jpeg;base64,${fs.readFileSync(path.join(fr, String(Math.round(t * FPS)).padStart(4, '0') + '.jpg')).toString('base64')}">`).join(''));
  await q.screenshot({ path: path.join(SAIDA, 'folha.png') }); await b.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(fr, '%04d.jpg'), '-i', SOM, '-map', '0:v', '-map', '1:a', '-t', String(DUR), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-movflags', '+faststart', path.join(SAIDA, 'video.mp4')]);
  fs.rmSync(fr, { recursive: true, force: true }); console.log(path.join(SAIDA, 'video.mp4'));
})().catch(e => { console.error(e); process.exit(1); });
