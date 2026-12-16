/* Lê talões no servidor com o mesmo algoritmo da página (talao.js).
   Entrada (stdin, JSON): {"textos": ["texto lido 1", "texto lido 2", …], "qr": "conteúdo do código QR da AT" ou null}
   Saída (stdout, JSON): o resultado do texto mais coerente (artigos com quantidade × preço = valor). */
const {lerTalao,lerCodigoAT}=require("../talao.js");
const moda=a=>{const n=new Map();a.forEach(x=>n.set(x,(n.get(x)||0)+1));return [...n].sort((x,y)=>y[1]-x[1])[0][0]};
const norm=t=>String(t||"").toUpperCase().replace(/(\d)\s*[,.]\s*(\d)/g,"$1,$2");
/* quantidades nas linhas do ISP ("ISP 0 0,631E/LT 23,05 14,54"): todas menos o último número (o valor do imposto) */
function votarLitros(textos){const lidas=[];
  for(const t of textos)for(const l of norm(t).split("\n"))if(/^\W*I[S5$]P\b/.test(l)){const ns=l.match(/(?<![\d,])\d{1,3},\d{2}(?![\d,])/g)||[];
    ns.slice(0,-1).filter(x=>{const v=parseFloat(x.replace(",","."));return v>=1&&v<=150}).forEach(x=>lidas.push(x))}
  if(lidas.length<2)return null;const n=moda(lidas.map(x=>x.length)),rs=lidas.filter(x=>x.length===n);
  let q="";for(let i=0;i<n;i++)q+=moda(rs.map(x=>x[i]));const v=parseFloat(q.replace(",","."));return isNaN(v)?null:v}
/* valor da linha do combustível: o número mais próximo de total + desconto + saldo (até 5 cênt.), em todas as leituras, fora das linhas de totais e impostos */
function valorLinha(textos,alvo){let m=null;
  for(const t of textos)for(const l of norm(t).split("\n")){if(/TOTAL|IVA|I[S5]P|SALDO|DESC|CART/.test(l))continue;
    for(const x of l.match(/(?<![\d,])\d{1,3},\d{2}0?(?![\d,])/g)||[]){const v=parseFloat(x.replace(",","."));if(Math.abs(v-alvo)<=0.05&&(m===null||Math.abs(v-alvo)<Math.abs(m-alvo)))m=v}}
  return m}
let ent="";process.stdin.on("data",d=>ent+=d).on("end",()=>{
  const {textos=[],qr=null}=JSON.parse(ent||"{}");
  const q=qr?lerCodigoAT(qr):null;
  let melhor=null;const todos=[];
  textos.forEach((t,i)=>{const r=lerTalao(t||"",q);todos.push(r);
    const n=(r.itens?r.itens.filter(x=>x.coerente).length*2+r.itens.length:(r.coerente?2:0)+(r.litros&&r.total?1:0))+(r.saldo?1:0)+(r.marca?1:0);
    if(!melhor||n>melhor.nota)melhor={nota:n,variante:i,r}});
  /* nenhuma leitura bate certo: junta as leituras da mesma foto (ex.: Repsol, com a quantidade repetida nas linhas do ISP).
     Litros = voto algarismo a algarismo nas quantidades do ISP; preço = valor da linha ÷ litros, só se bater com o preço lido
     (±1 cênt.) e com total + desconto + saldo. Também quando os litros vieram de valor ÷ preço (preço com um algarismo mal lido); o saldo (ou desconto) mal lido por poucos cêntimos é acertado pela conta. */
  if(melhor&&(!melhor.r.coerente||melhor.r.porValor)&&!melhor.r.itens&&melhor.r.total){const r=melhor.r,q2=votarLitros(textos);
    const alvo=r.total+(r.desconto||0)+(r.saldo||0),v=valorLinha(textos,alvo);
    if(q2&&v){const p=+(v/q2).toFixed(3);
      if(p>0.7&&p<3.5&&(!r.preco||Math.abs(r.preco-p)<=0.01)){r.litros=q2;r.preco=p;r.coerente=true;r.juntado=true;
        const resto=+(v-r.total).toFixed(2);
        if(r.saldo&&Math.abs(resto-(r.desconto||0)-r.saldo)<=0.05)r.saldo=+(resto-(r.desconto||0)).toFixed(2);
        else if(r.desconto&&Math.abs(resto-(r.saldo||0)-r.desconto)<=0.05)r.desconto=+(resto-(r.saldo||0)).toFixed(2);}}}
  /* o que a leitura escolhida não apanhou (ex.: "EFNTEC" em vez de "EFITEC") vem das outras leituras da mesma foto */
  if(melhor)for(const k of ["fuel","data","marca","cp"])if(!melhor.r[k]){const o=todos.find(x=>x[k]);if(o)melhor.r[k]=o[k]}
  if(melhor)delete melhor.r.porValor;
  process.stdout.write(JSON.stringify(melhor?{...melhor.r,_variante:melhor.variante,_nota:melhor.nota}:{}));
});
