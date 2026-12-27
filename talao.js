/* Leitura de talões e faturas de combustível: um só algoritmo, usado na página Abastecimentos (fotos e PDF)
   e no servidor (faturas reencaminhadas por email, scripts/ler-talao.js). Melhorar aqui serve os dois. */
(function(raiz){
const eur=(v,d=2)=>v==null||!isFinite(v)?"—":v.toFixed(d).replace(".",",")+" €";
/* Ex.: "A:507524403*B:999999990*C:PT*D:FR*E:N*F:20261204*G:FR E1307001FACTE/15751*H:J6KNGUXJ-15751*…*O:70.88*…" */
function lerCodigoAT(txt){
  if(!/(^|\*)A:\d{9}\*/.test(txt||""))return null;
  const c={};for(const p of txt.split("*")){const i=p.indexOf(":");if(i>0)c[p.slice(0,i)]=p.slice(i+1)}
  const q={nif:c.A,atcud:c.H||null,doc:c.G||null};
  if(/^\d{8}$/.test(c.F||""))q.data=`${c.F.slice(0,4)}-${c.F.slice(4,6)}-${c.F.slice(6)}`;
  const o=parseFloat(c.O);if(o>0&&o<10000)q.total=+o.toFixed(2);
  return q;
}

/* ---------- Interpretar o talão ---------- */
const nr=s=>parseFloat(String(s).replace(/\s/g,"").replace(",","."));
const NIF_MARCA={"516697030":"PLENERGY"};
/* Km do painel: "116.075" → 116075 e "116075.6 km" → 116075 (tira as décimas, para não ficarem coladas ao número) */
const limparKm=t=>String(t).replace(/(?<=\d)[.,](?=\d{3}(?!\d))/g,"").replace(/(?<=\d{3})[.,][ \t]?\d(?!\d)/g," ");
/* Os talões da Plenergy trazem o nome do posto numa linha só dele, por baixo da empresa ("MATOSINHOS I", "VILA NOVA DE GAIA III").
   Pontos: 10 se a linha for o nome do posto com o mesmo número; 6 se o número não se ler; 0 se não for (ou se o número for outro).
   Aceita uma letra errada em cada 6 e o "I" lido como "|", "1" ou "l". Igual a pontos_nome em scripts/faturas_email.py. */
function pontosNome(texto,nome){
  const lim=s=>String(s||"").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[|!]/g,"I").replace(/PLENERGY/g," ").replace(/[^A-Z0-9]+/g," ").trim().split(" ").filter(Boolean);
  const num=w=>w==null?null:/^[I1L]{1,3}$/.test(w)?"I".repeat(w.length):/^(IV|V|VI|VII|VIII|IX|X)$/.test(w)?w:null;
  const lev=(a,b)=>{let p=[...Array(b.length+1).keys()];for(let i=1;i<=a.length;i++){const c=[i];for(let j=1;j<=b.length;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]!==b[j-1]));p=c}return p[b.length]};
  const n=lim(nome),nn=num(n[n.length-1]),base=nn?n.slice(0,-1):n,alvo=base.join("");let m=0;if(alvo.length<4)return 0;
  for(const l of String(texto||"").split("\n")){const w=lim(l);
    /* k > base.length: palavra partida pela leitura ("MATOS INHOS I") */
    for(let k=base.length;k<=Math.min(base.length+1,w.length);k++){if(w.length>k+2||lev(w.slice(0,k).join(""),alvo)>Math.floor(alvo.length/6))continue;
      const ln=num(w[k]);m=Math.max(m,ln===nn?10:ln===null?6:0)}}
  return m;
}
function lerTalao(t,qr){
  const T=t.toUpperCase().replace(/[|]/g," ").replace(/(\d)\s*[,.]\s*(\d)/g,"$1,$2").replace(/SP\s?9[S5]{1,2}(?=\s?\+)/g,"SP95"); // "SP9S5+" mal lido → "SP95+"
  const r={};
  /* por ordem: número com unidade na mesma linha; conta do imposto ("ISP = 0,634E/L * 35,95L = 22,79", ex.: Plenergy); número a seguir a "Litros";
     por fim, a unidade na linha de baixo (só se essa linha não tiver o seu próprio número, ex.: "Litros : 35,95") */
  let m=T.match(/(\d{1,3},\d{2,3})[ \t]*(L|LT|LTS|LITROS)\b/)||T.match(/E(?:UR)?\/L\b[^\n]*?(?<![\d,])(\d{1,3},\d{2})[ \t]*[L1I]?[ \t]*=[ \t]*\d{1,3},\d{2}(?!\d)/)
    ||T.match(/(QTD|QUANT[A-Z.]*|LITROS|VOLUME|LTS)[^\d\n]{0,15}(\d{1,3},\d{2,3})/)||T.match(/(\d{1,3},\d{2,3})\s*(L|LT|LTS|LITROS)\b(?![^\n]*\d)/);
  if(m)r.litros=nr(m[2]&&/\d/.test(m[2])?m[2]:m[1]);
  m=T.match(/(\d,\d{3})\s*(€|EUR)?\s*\/\s*L/)||T.match(/(P\.?\s?UNIT[A-Z.]*|PRE[CÇ]O(\s*\/\s*L)?|PVP|UNIT[A-Z.]*)[^\d\n]{0,15}(\d,\d{3})/);
  if(m)r.preco=nr(m[3]||m[1]);
  if(!r.preco){m=T.match(/(?:EUR|€)[ \t]*\/[ \t]*L\b[^\d\n]{0,15}(\d,\d{3})(?!\d)/);if(m&&nr(m[1])>0.7&&nr(m[1])<3.5)r.preco=nr(m[1])}
  if(!r.preco){const c=[...T.matchAll(/\b(\d,\d{3})\b/g)].map(x=>nr(x[1])).filter(v=>v>0.7&&v<3.5);if(c.length)r.preco=c[0]}
  /* descontos: pode haver várias linhas (ex.: "Desconto Imediato -0,62" e "Desc. My Repsol Comb -0,60") → soma;
     se houver uma linha de total dos descontos, usa só essa */
  /* saldo de cartão/app usado para pagar (ex.: "Desc. My Repsol Comb"): não é desconto, é dinheiro acumulado antes */
  const SALDO=/MY\s*REPSOL|SALDO|WAYLET/;
  /* valor na mesma linha ou, se não houver, nas linhas seguintes até um separador (ex.: Petroprix "Desc. Comercial") */
  const LN=T.split("\n"),valDe=(l,i)=>{let v=l.match(/\d{1,3},\d{2}(?!\d)/g);if(!v){const seg=[];for(const x of LN.slice(i+1,i+9)){if(/[-=]{5,}|[A-Z]{3,}/.test(x))break;seg.push(x)}v=seg.join(" ").match(/\d{1,3},\d{2}(?!\d)/g)}return(v||[]).map(nr).pop()};
  const ld=LN.map((l,i)=>[l,i]).filter(([l])=>/DESC(?!RI)[A-Z.]*|PROMO[A-Z.]*|CAMPANHA|SALDO/.test(l)).map(([l,i])=>({tot:/TOTAL/.test(l),sal:SALDO.test(l),v:valDe(l,i)})).filter(x=>x.v>0);
  const ls=ld.filter(x=>x.sal),lc=ld.filter(x=>!x.sal);
  if(ls.length)r.saldo=+ls.reduce((s,x)=>s+x.v,0).toFixed(2);
  else{const iv=LN.findIndex(l=>/IVA/.test(l));if(iv>=0)for(let i=iv+1;i<LN.length-1;i++)if(/^\W*(MY\s*)?REP\$?SOL\W*$/.test(LN[i])&&!/TOTAL/.test(LN[i+1])){const v=(LN[i+1].match(/\d{1,3},\d{2}(?!\d)/g)||[]).map(nr).pop();if(v>0&&v<100){r.saldo=v;break}}}
  if(lc.length){const t=lc.find(x=>x.tot);r.desconto=t?t.v:+lc.reduce((s,x)=>s+x.v,0).toFixed(2)}
  m=T.match(/TOTAL\s*(DOCUMENTO|A\s*PAGAR|PAGO|FATURA)[\s\S]{0,80}?(\d{1,4},\d{2})\s*(€|EUR)/)||T.match(/TOTAL\s*(DOCUMENTO|A\s*PAGAR|PAGO|FATURA)?\s*:?\s*(?:€|EUR)\s*(\d{1,4},\d{2})\b/)||T.match(/(TOTAL|A\s*PAGAR|VALOR|MONTANTE|PAGO)[^\d\n]{0,40}(\d{1,4},\d{2})\b/);
  if(m&&nr(m[2])>0)r.total=nr(m[2]);
  if(qr?.total){if(r.total&&Math.abs(r.total-qr.total)>0.005)r.totalCorrigido=r.total;r.total=qr.total}
  /* litros sem unidade (ex.: Moeve "16.13 023574 03 S-CH 95 1.908 30.78"): numa linha, quantidade × preço = valor */
  if(!r.litros)for(const l of T.split("\n")){const ns=(l.match(/(?<![\d,])\d{1,4},\d{1,3}(?![\d,])/g)||[]).map(nr);let hit=null;
    for(let i=0;i<ns.length&&!hit;i++)for(let j=i+1;j<ns.length&&!hit;j++)for(let k=j+1;k<ns.length;k++)if(ns[j]>0.7&&ns[j]<3.5&&ns[i]>1&&Math.abs(ns[i]*ns[j]-ns[k])<=0.02){hit=[ns[i],ns[j]];break}
    if(hit){r.litros=hit[0];if(!r.preco||Math.abs(r.preco-hit[1])>0.0005)r.preco=hit[1];r.coerente=true;r.fuelLinha=fuelLinha(l);break}}
  /* foto mal lida: quantidade ilegível, mas o preço (3 casas) e o valor da linha batem com total + desconto + saldo → litros = valor ÷ preço.
     Se a linha do desconto vier ilegível, aceita o número da linha seguinte quando valor − esse número − saldo = total. */
  if(!r.litros&&r.total){const LT=T.split("\n"),sal=r.saldo||0;
    for(let i=0;i<LT.length&&!r.litros;i++){const l=LT[i],ps=(l.match(/(?<![\d,])\d,\d{3}(?![\d,])/g)||[]).map(nr).filter(p=>p>0.7&&p<3.5);if(!ps.length)continue;
      const dn=r.desconto?null:((LT[i+1]||"").match(/(?<![\d,])\d{1,2},\d{2}(?![\d,])/g)||[]).map(nr).pop();
      for(const v of (l.match(/(?<![\d,])\d{1,3},\d{2}0?(?![\d,])/g)||[]).map(nr)){
        const d=Math.abs(v-(r.total+(r.desconto||0)+sal))<=0.03?(r.desconto||0):dn&&Math.abs(v-(r.total+dn+sal))<=0.03?dn:null;
        const p=ps[ps.length-1],q=+(v/p).toFixed(2);
        if(d!==null&&q>=1&&q<=150&&!/TOTAL|IVA/.test(l)&&(fuelLinha(l)||(dn&&d===dn))){r.litros=q;r.preco=p;r.coerente=true;r.porValor=true;r.fuelLinha=fuelLinha(l);if(d)r.desconto=d;break}}}}
  if(!r.total){const c=[...T.matchAll(/(?<![\d,.])(\d{1,4},\d{2})(?![\d,])/g)].map(x=>nr(x[1])).filter(v=>v>2&&v<500);
    if(c.length){const n=new Map();c.forEach(v=>n.set(v,(n.get(v)||0)+1));const rep=[...n].filter(([,k])=>k>=2).sort((a,b)=>b[1]-a[1]||b[0]-a[0]);r.total=rep.length?rep[0][0]:Math.max(...c)}}
  m=T.match(/\b(\d{2})[-\/.](\d{2})[-\/.](\d{4}|\d{2})\b/)||T.match(/\b(\d{4})[-\/.](\d{2})[-\/.](\d{2})\b/);
  if(m){let y,mo,d;if(m[1].length===4){y=m[1];mo=m[2];d=m[3]}else{d=m[1];mo=m[2];y=m[3].length===2?"20"+m[3]:m[3]}
    const ya=new Date().getFullYear()+1;if(+y>ya&&+("2"+y.slice(1))>=2020&&+("2"+y.slice(1))<=ya)y="2"+y.slice(1); // "7026" mal lido → 2026
    if(+mo>=1&&+mo<=12&&+d>=1&&+d<=31&&+y>=2020&&+y<=ya)r.data=`${y}-${mo}-${d}`}
  if(qr?.data)r.data=qr.data;
  const TF=T.split("\n").filter(l=>!/CO2|ENERGIA|SCE\/L|RENOV|F[OÓ]SSIL/.test(l)).join("\n");
  const adit=/ADIT|ULTIMATE|V-?POWER|NEOTECH|EVOLOGIC|\bMAX\b|OPTIMA|[ÓO]PTIMA|ACTIVE|ESPECIAL|PREMIUM|\bPRE[MN]\b|[0-9OS]PRE[MN]\b|PLUS/.test(TF)||MAIS.test(TF);
  if(r.fuelLinha)r.fuel=r.fuelLinha;
  else if(/GPL|AUTOG[AÁ]S/.test(TF))r.fuel=1120;
  else if(/GAS[OÓ]LEO|DIESEL|\bGASOIL/.test(TF))r.fuel=adit?2105:2101;
  else if(/EF[A-Z1]TE[CO]\s?9[8B]|\b98\b/.test(TF)&&/GASOLINA|SP\s?98|S\/CHUMBO|SEM\s*CHUMBO|EF[A-Z1]TE[CO]/.test(TF))r.fuel=3405;
  else if(/GASOLINA|SP\s?95|S\/CHUMBO|SEM\s*CHUMBO|\b95\b|EF[A-Z1]TE[CO]/.test(TF))r.fuel=adit?3205:3201;
  delete r.fuelLinha;
  /* completa o que falta: litros × preço = total */
  /* marca escrita no talão (para escolher o posto certo na lista dos mais próximos) */
  const mk=T.match(/\b(REPSOL|GALP|BP|MOEVE|CEPSA|PRIO|SHELL|INTERMARCH[EÉ]|AUCHAN|ALVES BANDEIRA|PETROPRIX|P[LI1]ENERG[YV]|PINGO DOCE|E\.?LECLERC|JUMBO|CONTINENTE)\b/);
  const cp=T.match(/\b(\d{4})\s?-\s?(\d{3})\b/);if(cp)r.cp=cp[1]+"-"+cp[2];
  if(mk)r.marca=mk[1].replace("CEPSA","MOEVE").replace(/^P.ENERG.$/,"PLENERGY").replace(/INTERMARCH[EÉ]/,"INTERMARCHÉ");
  /* nome da marca ilegível na foto: o NIF da empresa (no código QR ou no texto) também a identifica */
  else{const n=Object.keys(NIF_MARCA).find(x=>qr?.nif===x||T.includes(x));if(n)r.marca=NIF_MARCA[n]}
  /* saldo pago como forma de pagamento (ex.: "PAG. SALDO GOW"): o total do talão inclui-o → total pago = total − saldo */
  if(r.saldo&&r.litros&&r.preco&&r.total&&Math.abs(r.litros*r.preco-(r.desconto||0)-r.total)<=0.06)r.total=+(r.total-r.saldo).toFixed(2);
  if(!r.coerente&&r.litros&&r.preco&&r.total&&Math.abs(r.litros*r.preco-(r.desconto||0)-(r.saldo||0)-r.total)<=0.03)r.coerente=true;
  if(r.litros&&r.preco&&!r.total)r.total=+(r.litros*r.preco-(r.desconto||0)-(r.saldo||0)).toFixed(2);
  if(r.litros&&r.total&&!r.preco)r.preco=+(r.total/r.litros).toFixed(3);
  if(r.preco&&r.total&&!r.litros)r.litros=+(r.total/r.preco).toFixed(2);
  r.itens=itensTalao(T,r);
  if(r.itens){const x=r.itens[0];Object.assign(r,{litros:x.litros,preco:x.preco,total:x.total,desconto:x.desconto||undefined,saldo:x.saldo||undefined,fuel:x.fuel||r.fuel,coerente:x.coerente})}
  else if(r.unico&&r.total){const x=r.unico,sal=r.saldo||0,geral=x.valor-(r.desconto||0)-sal,proprio=x.valor-x.desconto-sal;
    if(Math.abs(geral-r.total)>0.05&&Math.abs(proprio-r.total)>0.05){
      const liq=x.valor-x.desconto,outro=+(r.total+sal-liq).toFixed(2);
      if(outro>1){const tot=r.total,parte=sal?+(sal*liq/(liq+outro)).toFixed(2):0;
        Object.assign(r,{litros:x.litros,preco:x.preco,fuel:x.fuel||r.fuel,desconto:x.desconto||undefined,saldo:parte||undefined,total:+(liq-parte).toFixed(2),coerente:x.coerente});
        r.aviso=`O total do talão (${eur(tot)}) é maior do que este abastecimento: deve haver outro no mesmo talão que não consegui ler (cerca de ${eur(outro)} antes do saldo). Este fica com os valores dele; registe o outro à mão ou tire outra foto sem reflexos.`}
      else r.aviso="O total do talão não bate com litros × preço − desconto: confirme os valores.";}}
  delete r.unico;
  return r;
}
/* ---------- Talão com vários abastecimentos (ex.: gasolina 98 e 95 no mesmo talão) ---------- */
/* Cada linha de artigo tem quantidade × preço = valor; os descontos das linhas seguintes são desse artigo;
   o saldo usado (ex.: My Repsol) é repartido pelos artigos na proporção do valor. */
/* "SP95+", "Gasóleo A+", "Diesel+": o "+" quer dizer combustível aditivado */
const MAIS=/(?<![\d,])9[58]\s?\+|(?:GAS[OÓ]LEO|DIESEL|GASOIL)(?:\s?A)?\s?\+/;
function fuelLinha(l){const adit=/ADIT|ULTIMATE|V-?POWER|NEOTECH|EVOLOGIC|\bMAX\b|[ÓO]PTIMA|ACTIVE|ESPECIAL|PRE[MN]\b|PREM|PLUS/.test(l)||MAIS.test(l);
  if(/GPL|AUTOG[AÁ]S/.test(l))return 1120;if(/GAS[OÓ]LEO|DIESEL|GASOIL/.test(l))return adit?2105:2101;
  if(/(?<![\d,])98(?![\d,])|EF[A-Z1]TE[CO]\s?[9O][8B]/.test(l))return 3405;if(/(?<![\d,])95(?![\d,])|GASOLINA|CHUMBO|EF[A-Z1]TE[CO]\s?[9O][5S]/.test(l))return adit?3205:3201;return null}
function itensTalao(T,r){
  const LN=T.split("\n"),it=[];let cur=null,fim=false;
  for(let i=0;i<LN.length;i++){const l=LN[i];
    const ns=(l.match(/(?<![\d,])\d{1,4},\d{1,3}(?![\d,])/g)||[]).map(nr);let hit=null;
    for(let a=0;a<ns.length&&!hit;a++)for(let b=a+1;b<ns.length&&!hit;b++)for(let c=b+1;c<ns.length;c++)if(ns[b]>0.7&&ns[b]<3.5&&ns[a]>1&&Math.abs(ns[a]*ns[b]-ns[c])<=0.02){hit={litros:ns[a],preco:ns[b],valor:ns[c]};break}
    if(hit)hit.coerente=true;
    /* foto mal lida: linha de combustível (ou seguida de desconto) com quantidade e valor, preço ilegível → preço = valor ÷ quantidade */
    else if(!fim&&(fuelLinha(l)||/DESC(?!RI)/.test(LN[i+1]||""))){
      const ms=(l.match(/(?<![\d,])(\d{1,3},\d{2,3}|\d{4})(?![\d,])/g)||[]).map(x=>/,/.test(x)?nr(x):+(x.slice(0,2)+"."+x.slice(2)));
      const v=ms.length>=2?ms[ms.length-1]:0;
      for(const q of ms.slice(0,-1)){const p=+(v/q).toFixed(3);if(q>=1&&q<=150&&p>0.7&&p<3.5&&Math.abs(q*p-v)<=0.02){hit={litros:q,preco:p,valor:v,coerente:false};break}}
      if(!hit){const ps=(l.match(/(?<![\d,])\d,\d{3}(?![\d,])/g)||[]).map(nr).filter(p=>p>0.7&&p<3.5);
        for(const p of ps){const q=+(v/p).toFixed(2);if(v!==p&&q>=1&&q<=150&&Math.abs(q*p-v)<=0.01){hit={litros:q,preco:p,valor:v,coerente:false};break}}}}
    if(/T\.?\s?IVA|TOTAL|SUBTOTAL/.test(l))fim=true;
    if(hit){if(it.some(x=>x.litros===hit.litros&&x.valor===hit.valor)){cur=null;continue}cur={...hit,fuel:fuelLinha(l)||r.fuel||null,desconto:0};it.push(cur);continue}
    if(!cur)continue;
    if(/T\.?\s?IVA|TOTAL|SUBTOTAL|[-=_*]{5,}/.test(l)){cur=null;continue}
    if(/DESC(?!RI)/.test(l)&&!/MY\s*REPSOL|SALDO|WAYLET/.test(l)){let v=l.match(/\d{1,3},\d{2}(?!\d)/g);if(!v&&LN[i+1]&&!/[A-Z]{3,}/.test(LN[i+1]))v=LN[i+1].match(/\d{1,3},\d{2}(?!\d)/g);if(v)cur.desconto=+(cur.desconto+nr(v.pop())).toFixed(2)}
  }
  if(it.length<2){r.unico=it[0]||null;return null}
  const liq=it.map(x=>x.valor-x.desconto),soma=liq.reduce((a,x)=>a+x,0);let saldo=r.saldo||0;
  /* o saldo lido tem de bater com o total: Σ(valor − desconto) − saldo = total (ex.: "0,41" lido "9.41") */
  if(saldo&&r.total){const dif=+(soma-r.total).toFixed(2);if(Math.abs(dif-saldo)>0.02&&dif>0&&dif<saldo)saldo=dif}
  let resto=saldo;
  it.forEach((x,k)=>{const parte=k===it.length-1?+resto.toFixed(2):+(saldo*liq[k]/soma).toFixed(2);resto-=parte;x.saldo=parte;x.total=+(liq[k]-parte).toFixed(2)});
  return it;
}
const carroSel=()=>(A.data?.perfis||[]).find(p=>p.id===$("iCarro").value)||A.profile();
/* Abastecimentos com km do mesmo carro antes e depois desta data (para editar registos antigos sem falsos avisos) */
function vizinhosKm(data){const c=carroSel();data=data||$("iData").value||hoje();
  const l=fills.filter(f=>f.km&&f.id!==editId&&!f.pendente&&(!c||f.perfil===c.id));
  const ant=l.filter(f=>f.data<data).sort((a,b)=>b.data.localeCompare(a.data)||b.km-a.km)[0]||null;
  const seg=l.filter(f=>f.data>data).sort((a,b)=>a.data.localeCompare(b.data)||a.km-b.km)[0]||null;
  return{ant,seg}}
function ultimoKm(){const a=vizinhosKm().ant;return a?a.km:null}
function lerKm(t){
  const c=[...t.replace(/[^\d\s]/g," ").matchAll(/\d{3,7}/g)].map(x=>+x[0]);if(!c.length)return null;
  const u=ultimoKm();
  if(u){const ok=c.filter(v=>v>=u&&v<u+5000);if(ok.length)return Math.min(...ok)}
  return Math.max(...c);
}
async function porTalao(f){if(!f)return;const st=$("sTalao");
  try{const pQR=lerQR(f);const {texto,conf}=ehPdf(f)?await lerPdf(f,st):await lerTexto(f,false,st);const qr=await pQR;const r=lerTalao(texto,qr);const lidos=[];
    if(qr)lidos.push("código QR"+(r.totalCorrigido?` (total corrigido de ${eur(r.totalCorrigido)} para ${eur(qr.total)})`:""));
    if(r.litros){$("iLitros").value=r.litros;lidos.push("litros")}if(r.preco){$("iPreco").value=r.preco;precoLido=r.coerente?r.preco:null;lidos.push("preço")}if(r.total){$("iTotal").value=r.total;lidos.push("total")}
    if(r.data){$("iData").value=r.data;lidos.push("data")}
    else if(f.lastModified&&Date.now()-f.lastModified>36e5){const d=new Date(f.lastModified);$("iData").value=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;lidos.push("data da foto")}
    $("iDesc").value=r.desconto||"";if(r.desconto)lidos.push("desconto");$("iSaldo").value=r.saldo||"";if(r.saldo)lidos.push("saldo usado");marcaTalao=r.marca||null;if(marcaTalao)lidos.push("marca "+marcaTalao);if(r.fuel){if(![...$("iFuel").options].some(o=>+o.value===r.fuel)){$("iFuel").insertAdjacentHTML("beforeend",`<option value="${r.fuel}">${FN[r.fuel]} (não está no perfil)</option>`);lidos.push(`combustível ${FN[r.fuel]}, que não está no perfil do carro`)}else lidos.push("combustível");$("iFuel").value=r.fuel}
    if(!$("iPosto").value||$("iPosto").value==="0"){try{const s=await postoDoTalao(r,texto);
      if(s){perto=[s,...perto.filter(x=>x.id!==s.id)];listarPostos(perto,s.id);lidos.push(`posto ${s.n}`)}}catch(e){}}
    if(r.itens){mostrarItens(r.itens);lidos.push(`${r.itens.length} abastecimentos no mesmo talão`)}else fecharItens();
    const principais=[r.litros,r.preco,r.total].filter(Boolean).length;
    if(principais<2)oferecerAmostra(f,texto,r.marca);else fecharAmostra();
    st.className="st "+(lidos.length>=3&&conf>=50&&!r.aviso?"ok":"err");
    st.textContent=lidos.length?`Lido: ${lidos.join(", ")}${conf<50?" (foto pouco legível: confirme os valores)":""}.${lidos.length<3?" Complete o que falta à mão ou tire outra foto, com o talão direito e bem iluminado.":""}${r.aviso?" ⚠️ "+r.aviso:""}`:"Não consegui ler o talão. Tire outra foto, mais perto, direita e com boa luz, ou escreva os valores à mão.";
    validar();
  }catch(err){st.className="st err";st.textContent=err.message||"Não foi possível ler a foto.";oferecerAmostra(f,"",null)}};
/* ---------- Escolher o abastecimento de um talão com vários ---------- */
let itensT=null,filaTalao=null;
function fecharItens(){itensT=null;const b=$("multi");b.hidden=true;b.innerHTML=""}
const lnItem=x=>`${esc(FN[x.fuel]||"Combustível")}: ${num(x.litros,2)} l × ${x.preco.toFixed(3).replace(".",",")} € = ${eur(x.valor)}${x.desconto?`, desconto ${eur(x.desconto)}`:""}${x.saldo?`, saldo ${eur(x.saldo)}`:""} → pago ${eur(x.total)}`;
function mostrarItens(itens,feito){itensT=itens;const b=$("multi");b.hidden=false;
  b.innerHTML=`<strong>Este talão tem ${itens.length} abastecimentos.</strong><span>Escolha qual registar agora. Podem ser de carros diferentes: confirme o carro e os km de cada um.</span>`+
    itens.map((x,k)=>`<label class="chk"><input type="radio" name="itemT" value="${k}"${k===0?" checked":""}${feito&&feito.includes(k)?" disabled":""}> <span>${feito&&feito.includes(k)?"✓ ":""}${lnItem(x)}</span></label>`).join("")+
    `<label class="chk"><input type="checkbox" id="itemTodos"${feito?" checked":""}> <span>Registar também os outros: depois de gravar, o seguinte fica preenchido</span></label>`;
  b.querySelectorAll("[name=itemT]").forEach(i=>i.onchange=()=>aplicarItem(itens[+i.value]));
}
async function aplicarItem(x){
  $("iLitros").value=x.litros;$("iPreco").value=x.preco;precoLido=x.coerente?x.preco:null;$("iTotal").value=x.total;$("iDesc").value=x.desconto||"";$("iSaldo").value=x.saldo||"";
  const pid=+$("iPosto").value;
  if(x.fuel){if(![...$("iFuel").options].some(o=>+o.value===x.fuel))$("iFuel").insertAdjacentHTML("beforeend",`<option value="${x.fuel}">${FN[x.fuel]} (não está no perfil)</option>`);$("iFuel").value=x.fuel}
  /* o mesmo posto, com o preço do combustível deste abastecimento */
  if(pid){try{const s=(await postosDo(+$("iFuel").value)).find(y=>y.id===pid);if(s){perto=[s,...perto.filter(y=>y.id!==pid)];listarPostos(perto,pid)}}catch(e){}}
  validar();
}

const api={lerTalao,pontosNome,limparKm,lerCodigoAT,fuelLinha,itensTalao,nr};
if(typeof module!=="undefined"&&module.exports)module.exports=api;else Object.assign(raiz,api);
})(typeof window!=="undefined"?window:globalThis);
