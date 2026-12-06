/* Lembretes dos carros: revisão, inspeção, IUC e seguro.
   Um só algoritmo, usado na página (conta, aviso "!" no botão da conta, calendário) e no servidor
   (scripts/lembretes-cli.js, chamado pelos avisos por email e push). Melhorar aqui serve os dois.

   Dados do carro (perfil.manut):
     revKm, revMeses        revisão a cada X km e/ou Y meses (o que chegar primeiro)
     revUltData, revUltKm   última revisão
     dataMatricula          data da 1.ª matrícula (Documento Único Automóvel)
     categoria              "passageiros" (cálculo automático da inspeção) ou "outro"
     iucValor               IUC anual deste carro (opcional; serve para saber as prestações a partir de 2027)
     seguradora, seguroRenov, seguroPreco
   Quilómetros (perfil.estatisticas, gravados pela página Abastecimentos): kmUlt, kmUltData, kmDia */
(function(raiz){
const D=s=>{const [y,m,d]=String(s).slice(0,10).split("-").map(Number);return new Date(Date.UTC(y,m-1,d))};
const S=d=>d.toISOString().slice(0,10);
const dias=(a,b)=>Math.round((D(b)-D(a))/864e5);
const somaDias=(s,n)=>{const d=D(s);d.setUTCDate(d.getUTCDate()+Math.round(n));return S(d)};
/* soma meses/anos mantendo o dia (29/02 → 28/02 em anos comuns; 31 → último dia do mês) */
function somaMeses(s,n){const d=D(s),y=d.getUTCFullYear(),m=d.getUTCMonth()+n,dia=d.getUTCDate();
  const ult=new Date(Date.UTC(y,m+1,0)).getUTCDate();return S(new Date(Date.UTC(y,m,Math.min(dia,ult))))}
const MESES=["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
const dm=s=>{const d=D(s);return `${String(d.getUTCDate()).padStart(2,"0")}/${String(d.getUTCMonth()+1).padStart(2,"0")}/${d.getUTCFullYear()}`};
const mesAno=s=>{const d=D(s);return `${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`};
const km=v=>Math.round(v).toLocaleString("pt-PT");
const eur=v=>v.toFixed(2).replace(".",",")+" €";
const fimMes=(y,m)=>S(new Date(Date.UTC(y,m,0))); // m de 1 a 12

/* Quilómetros de hoje, estimados a partir do último abastecimento com km e da média por dia */
function kmHoje(p,hoje){const e=p.estatisticas||{};if(!e.kmUlt)return null;
  return e.kmDia&&e.kmUltData?e.kmUlt+e.kmDia*Math.max(0,dias(e.kmUltData,hoje)):e.kmUlt}

/* ---------- Revisão ---------- */
function revisao(p,hoje){
  const m=p.manut||{};if(!m.revKm&&!m.revMeses)return null;
  const e=p.estatisticas||{},nome=p.nome||"o carro";
  if(!m.revUltData&&m.revUltKm==null)return{tipo:"revisao",nome,nivel:"info",titulo:"Revisão",texto:"Indique a data e os km da última revisão para o site contar quanto falta."};
  const limData=m.revMeses&&m.revUltData?somaMeses(m.revUltData,m.revMeses):null;
  const agora=kmHoje(p,hoje),limKm=m.revKm&&m.revUltKm!=null?m.revUltKm+m.revKm:null;
  const falta=limKm!=null&&agora!=null?limKm-agora:null;
  const dataKm=falta!=null&&e.kmDia>0?somaDias(hoje,Math.max(0,falta)/e.kmDia):null;
  const quando=[limData,dataKm].filter(Boolean).sort()[0]||null;
  const dQ=quando?dias(hoje,quando):null;
  const passou=(falta!=null&&falta<=0)||(limData&&limData<=hoje);
  const nivel=passou?"urgente":(falta!=null&&falta<=1500)||(dQ!=null&&dQ<=30)?"breve":"info";
  let texto;
  if(passou)texto=falta!=null&&falta<=0?`Passou do limite há cerca de ${km(-falta)} km.`:`Passou da data limite (${dm(limData)}).`;
  else texto=[falta!=null?`faltam cerca de ${km(falta)} km`:"",quando?`até ${dataKm&&quando===dataKm?"≈ "+mesAno(quando):dm(quando)}`:""].filter(Boolean).join(", ").replace(/^./,c=>c.toUpperCase())+".";
  if(falta==null&&m.revKm)texto+=" Registe abastecimentos com os km para o site estimar quando chega aos "+km(limKm||m.revKm)+" km.";
  const etapa=passou?"passou":nivel==="breve"?"breve":null;
  return{tipo:"revisao",nome,nivel,quando,titulo:"Revisão",texto,
    chave:etapa?`rev|${p.id}|${m.revUltData||m.revUltKm}|${etapa}`:null,
    aviso:etapa?`Revisão do ${nome}: ${texto}`:null};
}

/* ---------- Inspeção (ligeiros de passageiros: aos 4 anos, depois de 2 em 2 até aos 8, depois todos os anos) ---------- */
function prazosInspecao(dataMatricula,ate){const r=[];for(const a of [4,6,8])r.push(somaMeses(dataMatricula,12*a));
  for(let a=9;;a++){const s=somaMeses(dataMatricula,12*a);r.push(s);if(s>ate)break}return r}
function inspecao(p,hoje){
  const m=p.manut||{};if(!m.dataMatricula)return null;const nome=p.nome||"o carro";
  if(p.veiculo==="mota")return{tipo:"inspecao",nome,nivel:"info",titulo:"Inspeção",texto:"As motas não têm inspeção periódica obrigatória no continente."};
  if((m.categoria||"passageiros")!=="passageiros")return{tipo:"inspecao",nome,nivel:"info",titulo:"Inspeção",texto:"O cálculo automático só existe, para já, para ligeiros de passageiros."};
  const prazo=prazosInspecao(m.dataMatricula,hoje).find(s=>s>=hoje);
  const abre=somaMeses(prazo,-3),d=dias(hoje,prazo);
  const etapa=d<=7?"7":d<=30?"30":hoje>=abre?"90":null;
  const nivel=d<=7?"urgente":d<=30?"breve":hoje>=abre?"janela":"info";
  const texto=`Até ${dm(prazo)}`+(hoje>=abre?` (faltam ${d} ${d===1?"dia":"dias"}; já pode fazer a inspeção).`:`. Pode fazê-la a partir de ${dm(abre)}.`);
  return{tipo:"inspecao",nome,nivel,quando:prazo,titulo:"Inspeção",texto,
    chave:etapa?`insp|${p.id}|${prazo}|${etapa}`:null,aviso:etapa?`Inspeção do ${nome}: ${texto}`:null};
}

/* ---------- Seguro (renova todos os anos na mesma data) ---------- */
function seguro(p,hoje){
  const m=p.manut||{};if(!m.seguroRenov)return null;const nome=p.nome||"o carro";
  let r=m.seguroRenov;while(r<hoje)r=somaMeses(r,12);
  const d=dias(hoje,r),etapa=d<=7?"7":d<=45?"45":null;
  const texto=`Renova a ${dm(r)}${m.seguradora?` (${m.seguradora})`:""}${m.seguroPreco?`, ${eur(+m.seguroPreco)} por ano`:""}.`+(d<=45?` Se quiser mudar, compare agora: para não renovar, normalmente é preciso avisar a seguradora com antecedência (veja a sua apólice).`:"");
  return{tipo:"seguro",nome,nivel:d<=7?"urgente":d<=45?"breve":"info",quando:r,titulo:"Seguro",texto,
    chave:etapa?`seg|${p.id}|${r}|${etapa}`:null,aviso:etapa?`Seguro do ${nome}: ${texto}`:null};
}

/* ---------- IUC ----------
   Até 2026: paga-se no mês da matrícula, carro a carro.
   A partir de 2027 (Decreto-Lei 161/2026): uma liquidação por contribuinte, com todos os carros.
     2027 (transição): outubro se o total for até 500 €; julho e outubro acima disso.
     2028 em diante: abril (até 100 €); abril e outubro (até 500 €); abril, julho e outubro (mais de 500 €).
   Carros 100% elétricos estão isentos. */
function mesesIUC(ano,total){
  if(ano===2027)return total==null?[7,10]:total<=500?[10]:[7,10];
  return total==null?[4,7,10]:total<=100?[4]:total<=500?[4,10]:[4,7,10];
}
function iuc(perfis,hoje){
  const cs=(perfis||[]).filter(p=>p.tipo!=="eletrico"&&p.manut&&(p.manut.dataMatricula||p.manut.iucValor));
  if(!cs.length)return[];
  const y=+hoje.slice(0,4),out=[];
  const item=(id,mesIni,nome,detalhe)=>{const [yy,mm]=mesIni.split("-").map(Number),fim=fimMes(yy,mm),ini=`${mesIni}-01`;
    const dF=dias(hoje,fim),noMes=hoje>=ini&&hoje<=fim,etapa=noMes?(dF<=7?"fim":"mes"):null;
    const texto=noMes?`Paga-se este mês, até ${dm(fim)}${detalhe}.`:`Próximo pagamento em ${MESES[mm-1]} de ${yy}${detalhe}.`;
    return{tipo:"iuc",nome,nivel:noMes?(dF<=7?"urgente":"breve"):"info",quando:fim,titulo:"IUC",
      texto:texto+" O documento de pagamento está no Portal das Finanças (Cidadãos → Veículos → IUC).",
      chave:etapa?`iuc|${id}|${mesIni}|${etapa}`:null,aviso:etapa?`IUC${nome?" do "+nome:""}: ${texto}`:null}};
  /* até ao fim de 2026: carro a carro, no mês da matrícula */
  if(y<=2026)for(const p of cs){const dmx=p.manut.dataMatricula;if(!dmx)continue;
    let mes=`${y}-${dmx.slice(5,7)}`;if(fimMes(y,+dmx.slice(5,7))<hoje)continue; // já passou este ano: o seguinte é pelo regime novo
    out.push(item(p.id,mes,p.nome||"",""))}
  /* a partir de 2027: todos os carros juntos */
  const soma=cs.every(p=>p.manut.iucValor)?cs.reduce((a,p)=>a+(+p.manut.iucValor||0),0):null;
  for(const ano of [Math.max(y,2027),Math.max(y,2027)+1]){
    const ms=mesesIUC(ano,soma).filter(m=>fimMes(ano,m)>=hoje);
    if(!ms.length)continue;
    const m=ms[0],n=mesesIUC(ano,soma).length,i=mesesIUC(ano,soma).indexOf(m)+1;
    const det=soma==null?` (diga o valor do IUC de cada carro para o site saber quantas prestações são)`:n>1?` (prestação ${i} de ${n}; total anual ${eur(soma)})`:` (total anual ${eur(soma)})`;
    if(y<=2026&&out.length)break; // ainda há pagamentos de 2026 por fazer: mostra esses primeiro
    out.push(item("conta",`${ano}-${String(m).padStart(2,"0")}`,"",det));break;
  }
  return out;
}

/* Todos os lembretes da conta, do mais próximo para o mais distante */
function calcular(perfis,hoje){
  hoje=hoje||S(new Date(Date.now()-new Date().getTimezoneOffset()*6e4));
  const l=[];
  for(const p of perfis||[])for(const f of [revisao,inspecao,seguro]){const x=f(p,hoje);if(x)l.push({...x,perfil:p.id})}
  l.push(...iuc(perfis,hoje));
  const ord={urgente:0,breve:1,janela:2,info:3};
  return l.sort((a,b)=>ord[a.nivel]-ord[b.nivel]||String(a.quando||"9").localeCompare(String(b.quando||"9")));
}
/* Há alguma coisa a chamar a atenção (o "!" no botão da conta)? */
const atencao=l=>l.filter(x=>x.nivel==="urgente"||x.nivel==="breve");

/* Ficheiro de calendário (.ics) com as próximas datas */
function ics(lista){
  const esc=t=>String(t).replace(/[\\;,]/g,m=>"\\"+m).replace(/\n/g,"\\n");
  const ev=lista.filter(x=>x.quando).map(x=>{const d=x.quando.replace(/-/g,""),fim=somaDias(x.quando,1).replace(/-/g,"");
    return ["BEGIN:VEVENT",`UID:${x.tipo}-${x.perfil||"conta"}-${d}@postos-abastecimento`,`DTSTAMP:${new Date().toISOString().replace(/[-:]/g,"").slice(0,15)}Z`,
      `DTSTART;VALUE=DATE:${d}`,`DTEND;VALUE=DATE:${fim}`,`SUMMARY:${esc(x.titulo+(x.nome?" — "+x.nome:""))}`,`DESCRIPTION:${esc(x.texto)}`,
      "BEGIN:VALARM","TRIGGER:-P7D","ACTION:DISPLAY",`DESCRIPTION:${esc(x.titulo)}`,"END:VALARM","END:VEVENT"].join("\r\n")});
  return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Postos de Abastecimento//Lembretes//PT","CALSCALE:GREGORIAN",...ev,"END:VCALENDAR"].join("\r\n");
}

const api={calcular,atencao,ics,prazosInspecao,mesesIUC,somaMeses};
if(typeof module!=="undefined"&&module.exports)module.exports=api;else raiz.Lembretes=api;
})(typeof window!=="undefined"?window:globalThis);
