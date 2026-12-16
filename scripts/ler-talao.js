/* Lê talões no servidor com o mesmo algoritmo da página (talao.js).
   Entrada (stdin, JSON): {"textos": ["texto lido 1", "texto lido 2", …], "qr": "conteúdo do código QR da AT" ou null}
   Saída (stdout, JSON): o resultado do texto mais coerente (artigos com quantidade × preço = valor). */
const {lerTalao,lerCodigoAT}=require("../talao.js");
let ent="";process.stdin.on("data",d=>ent+=d).on("end",()=>{
  const {textos=[],qr=null}=JSON.parse(ent||"{}");
  const q=qr?lerCodigoAT(qr):null;
  let melhor=null;const todos=[];
  textos.forEach((t,i)=>{const r=lerTalao(t||"",q);todos.push(r);
    const n=(r.itens?r.itens.filter(x=>x.coerente).length*2+r.itens.length:(r.coerente?2:0)+(r.litros&&r.total?1:0))+(r.saldo?1:0)+(r.marca?1:0);
    if(!melhor||n>melhor.nota)melhor={nota:n,variante:i,r}});
  /* o que a leitura escolhida não apanhou (ex.: "EFNTEC" em vez de "EFITEC") vem das outras leituras da mesma foto */
  if(melhor)for(const k of ["fuel","data","marca","cp"])if(!melhor.r[k]){const o=todos.find(x=>x[k]);if(o)melhor.r[k]=o[k]}
  process.stdout.write(JSON.stringify(melhor?{...melhor.r,_variante:melhor.variante,_nota:melhor.nota}:{}));
});
