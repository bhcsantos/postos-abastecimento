/* Calendários subscritos ("Adicionar ao calendário" em A minha conta), com o mesmo algoritmo da página (lembretes.js).
   Entrada (stdin, JSON): {"hoje": "AAAA-MM-DD", "cals": [{"token": "...", "perfis": [...], "fora": [...], "tipos": {...}}]}
   Saída (stdout, JSON): {"token": "conteúdo .ics", ...} */
const {calendario}=require("../lembretes.js");
let ent="";process.stdin.on("data",d=>ent+=d).on("end",()=>{
  const {hoje,cals=[]}=JSON.parse(ent||"{}"),out={};
  for(const c of cals)out[c.token]=calendario(c.perfis||[],{hoje,fora:c.fora,tipos:c.tipos});
  process.stdout.write(JSON.stringify(out));
});
