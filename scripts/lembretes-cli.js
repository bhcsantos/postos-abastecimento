/* Lembretes dos carros no servidor, com o mesmo algoritmo da página (lembretes.js).
   Entrada (stdin, JSON): {"hoje": "AAAA-MM-DD", "users": [{"uid": "...", "perfis": [...], "tipos": {"revisao": true, ...}}]}
   Saída (stdout, JSON): [{"uid": "...", "avisos": [{"chave", "tipo", "titulo", "texto"}]}] — só o que tem aviso a enviar hoje. */
const {calcular}=require("../lembretes.js");
let ent="";process.stdin.on("data",d=>ent+=d).on("end",()=>{
  const {hoje,users=[]}=JSON.parse(ent||"{}");
  const out=[];
  for(const u of users){const t=u.tipos||{};
    const av=calcular(u.perfis||[],hoje,{antecedencia:t.antecedencia}).filter(x=>x.chave&&t[x.tipo]!==false).map(x=>({chave:x.chave,tipo:x.tipo,titulo:x.titulo,texto:x.aviso||x.texto}));
    if(av.length)out.push({uid:u.uid,avisos:av})}
  process.stdout.write(JSON.stringify(out));
});
