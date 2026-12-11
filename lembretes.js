/* Lembretes dos carros: revisão, inspeção, IUC e seguro.
   Um só algoritmo, usado na página (conta, aviso "!" no botão da conta, calendário) e no servidor
   (scripts/lembretes-cli.js, chamado pelos avisos por email e push). Melhorar aqui serve os dois.

   Dados do carro (perfil.manut):
     revKm, revMeses        revisão a cada X km e/ou Y meses (o que chegar primeiro)
     revUltData, revUltKm   última revisão
     dataMatricula          data da 1.ª matrícula (Documento Único Automóvel)
     dataMatriculaPT        importados: data da matrícula portuguesa (o mês do IUC até 2026)
     categoria              "passageiros" (cálculo automático da inspeção) ou "outro"
     iucValor               IUC anual deste carro (opcional; sem ele, usa a estimativa de iucEstimado)
     cilindrada, co2        cm3 e g/km (DUA: P.1 e V.7), para estimar o IUC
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

/* ---------- Antecedência dos avisos (por tipo, em dias antes da data), à escolha em A minha conta ----------
   Cada antecedência é uma "etapa": o aviso por email/push sai uma vez em cada etapa e o calendário tem um alarme em cada uma.
   Os nomes antigos das etapas mantêm-se (para não repetir avisos já enviados). */
const ANTEC_DEF={inspecao:[90,30,7],seguro:[45,7],iuc:[30,7],revisao:[30]};
const ANTEC_NOME={iuc:{30:"mes",7:"fim"},revisao:{30:"breve"}};
let ANTEC={}; // definido em calcular()
const antec=t=>{const l=ANTEC&&ANTEC[t];return(Array.isArray(l)?l:ANTEC_DEF[t]||[]).map(Number).filter(x=>x>0&&x<=366).sort((a,b)=>b-a)};
/* a etapa de hoje: a menor antecedência que já foi alcançada (d = dias até à data) */
const etapaDe=(t,d)=>{let e=null;for(const x of antec(t))if(d<=x)e=x;return e==null||d<0?null:(ANTEC_NOME[t]&&ANTEC_NOME[t][e])||String(e)};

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
  else{texto=[falta!=null?`faltam cerca de ${km(falta)} km`:"",quando?`até ${dataKm&&quando===dataKm?"≈ "+mesAno(quando):dm(quando)}`:""].filter(Boolean).join(", ").replace(/^./,c=>c.toUpperCase());if(texto)texto+="."}
  if(falta==null&&m.revKm)texto=(texto?texto+" ":"")+"Registe abastecimentos com os km para o site estimar quando chega aos "+km(limKm||m.revKm)+" km.";
  const etapa=passou?"passou":(dQ!=null?etapaDe("revisao",dQ):null)||(falta!=null&&falta<=1500?"km":null);
  return{tipo:"revisao",nome,nivel,quando,titulo:"Revisão",texto,antecedencia:antec("revisao"),
    chave:etapa?`rev|${p.id}|${m.revUltData||m.revUltKm}|${etapa}`:null,
    aviso:etapa?`Revisão do ${nome}: ${texto}`:null};
}

/* ---------- Inspeção (ligeiros de passageiros: aos 4 anos, depois de 2 em 2 até aos 8, depois todos os anos) ---------- */
function prazosInspecao(dataMatricula,ate){const r=[];for(const a of [4,6,8])r.push(somaMeses(dataMatricula,12*a));
  for(let a=9;;a++){const s=somaMeses(dataMatricula,12*a);r.push(s);if(s>ate)break}return r}
/* plataforma RECALL (ACAP com o IMT): com a matrícula, abre logo o comprovativo em PDF desse carro */
const recallURL=p=>p&&p.matricula?`https://recall.motordata.pt/comprovativo_recall?m=${encodeURIComponent(p.matricula)}&q=`:"https://recall.motordata.pt/";
function inspecao(p,hoje){
  const m=p.manut||{};if(!m.dataMatricula)return null;const nome=p.nome||"o carro";
  if(p.veiculo==="mota")return{tipo:"inspecao",nome,nivel:"info",titulo:"Inspeção",texto:"As motas não têm inspeção periódica obrigatória no continente."};
  if((m.categoria||"passageiros")!=="passageiros")return{tipo:"inspecao",nome,nivel:"info",titulo:"Inspeção",texto:"O cálculo automático só existe, para já, para ligeiros de passageiros."};
  const prazo=prazosInspecao(m.dataMatricula,hoje).find(s=>s>=hoje);
  const abre=somaMeses(prazo,-3),d=dias(hoje,prazo);
  const etapa=etapaDe("inspecao",d);
  const nivel=d<=7?"urgente":d<=30?"breve":hoje>=abre?"janela":"info";
  /* desde 1/3/2026 um carro com uma recolha (recall) por fazer reprova na inspeção: plataforma RECALL da ACAP com o IMT */
  const texto=`Até ${dm(prazo)}`+(hoje>=abre?` (faltam ${d} ${d===1?"dia":"dias"}; já pode fazer a inspeção). Antes, confirme se o carro tem alguma recolha (recall) por fazer, que é gratuita no concessionário: com uma pendente, o carro reprova.`:`. Pode fazê-la a partir de ${dm(abre)}.`);
  const rec=recallURL(p),link=hoje>=abre?{url:rec,txt:"🔎 Verificar recalls"}:null;
  return{tipo:"inspecao",nome,nivel,quando:prazo,titulo:"Inspeção",texto,link,antecedencia:antec("inspecao"),
    chave:etapa?`insp|${p.id}|${prazo}|${etapa}`:null,aviso:etapa?`Inspeção do ${nome}: ${texto}${link?` Verificar recalls: ${rec}`:""}`:null};
}

/* ---------- Seguro (renova todos os anos na mesma data) ---------- */
function seguro(p,hoje){
  const m=p.manut||{};if(!m.seguroRenov)return null;const nome=p.nome||"o carro";
  let r=m.seguroRenov;while(r<hoje)r=somaMeses(r,12);
  const d=dias(hoje,r),etapa=etapaDe("seguro",d);
  const texto=`Renova a ${dm(r)}${m.seguradora?` (${m.seguradora})`:""}${m.seguroPreco?`, ${eur(+m.seguroPreco)} por ano`:""}.`+(d<=45?` Se quiser mudar, compare agora: para não renovar, normalmente é preciso avisar a seguradora com antecedência (veja a sua apólice).`:"");
  return{tipo:"seguro",nome,nivel:d<=7?"urgente":d<=45?"breve":"info",quando:r,titulo:"Seguro",texto,antecedencia:antec("seguro"),
    chave:etapa?`seg|${p.id}|${r}|${etapa}`:null,aviso:etapa?`Seguro do ${nome}: ${texto}`:null};
}

/* ---------- IUC ----------
   Até 2026: paga-se no mês da matrícula, carro a carro.
   A partir de 2027 (Decreto-Lei 161/2026): uma liquidação por contribuinte, com todos os carros.
     2027 (transição): outubro se o total for até 500 €; julho e outubro acima disso.
     2028 em diante: abril (até 100 €); abril e outubro (até 500 €); abril, julho e outubro (mais de 500 €).
     Com mais de uma prestação, pode pagar tudo na primeira (2027: art. 6.º, n.º 1, b); 2028+: art. 17.º, n.º 4).
   Carros 100% elétricos estão isentos. */
function mesesIUC(ano,total){
  if(ano===2027)return total==null?[7,10]:total<=500?[10]:[7,10];
  return total==null?[4,7,10]:total<=100?[4]:total<=500?[4,10]:[4,7,10];
}
/* ---------- Estimativa do IUC pelas tabelas do Código do IUC (art. 9.º, 10.º e 13.º; valores da Lei 82/2023, que se mantêm em 2026)
   e do adicional sobre o gasóleo (Lei 82-B/2014, art. 216.º). Categoria A: ligeiros de passageiros com 1.ª matrícula (em Portugal ou na UE)
   de 1981 a junho de 2007; B: desde julho de 2007; E: motas desde 1992. Elétricos isentos. É uma estimativa: o valor certo está no Portal das Finanças. */
const IUC_TABELAS="2026"; // ano para que as tabelas foram revistas (verificação automática: scripts/verificar_iuc.py)
const escalao=(v,lim,tx)=>{const i=lim.findIndex(l=>v<=l);return tx[i<0?tx.length-1:i]};
function iucEstimado(p){
  const m=p&&p.manut||{},d=m.dataMatricula,cc=+m.cilindrada||0;if(!d||p.tipo==="eletrico")return null;
  const ano=+d.slice(0,4),gasoleo=[2101,2105].includes(+p.combustivel),gasolina=[3201,3205,3405].includes(+p.combustivel);
  const r2=v=>Math.round(v*100)/100;
  if(p.veiculo==="mota"){
    if(!cc)return null;if(ano<1992||cc<120)return{valor:0,cat:"E",nota:"isenta"};
    const v=escalao(cc,[250,350,500,750],ano>1996?[6.19,8.76,21.18,63.62,138.15]:[0,6.19,12.53,37.47,67.76]);
    return{valor:v,cat:"E"};
  }
  if((m.categoria||"passageiros")!=="passageiros"||!cc)return null;
  if(d<"2007-07-01"){
    if(ano<1981)return{valor:0,cat:"A",nota:"isento"};
    const col=ano>1995?0:ano>=1990?1:2,T=[[19.90,12.55,8.80],[39.95,22.45,12.55],[62.40,34.87,17.49],[158.31,83.49,36.09],[287.49,156.54,79.72],[512.23,263.11,120.90]];
    const i=gasolina?[1000,1300,1750,2600,3500].findIndex(l=>cc<=l):[1500,2000,3000].findIndex(l=>cc<=l);
    let v=T[i<0?(gasolina?5:3):i][col];
    if(gasoleo)v+=escalao(cc,[1500,2000,3000],col===0?[3.14,6.31,9.86,25.01]:col===1?[1.98,3.55,5.51,13.19]:[1.39,1.98,2.76,5.70]);
    return{valor:r2(v),cat:"A"};
  }
  const co2=+m.co2||0;if(!co2)return null;
  const wltp=d>="2018-09-01"; // desde setembro de 2018 os carros novos vêm com CO2 medido em WLTP
  let v=escalao(cc,[1250,1750,2500],[31.77,63.74,127.35,435.84])+escalao(co2,wltp?[140,205,260]:[120,180,250],[65.15,97.63,212.04,363.25]);
  if(d>"2017-01-01")v+=escalao(co2,wltp?[205,260]:[180,250],[0,31.77,63.74]);
  v*=ano===2007?1:ano===2008?1.05:ano===2009?1.1:1.15;
  if(gasoleo)v+=escalao(cc,[1250,1750,2500],[5.02,10.07,20.12,68.85]);
  return{valor:r2(v),cat:"B"};
}
/* o que falta para estimar o IUC deste carro */
function faltaIUC(p){const m=p.manut||{};if(!m.dataMatricula)return "a data da 1.ª matrícula";
  if(p.veiculo!=="mota"&&(m.categoria||"passageiros")!=="passageiros")return "o valor do IUC (a estimativa é só para ligeiros de passageiros e motas)";
  const f=[!m.cilindrada&&"a cilindrada",p.veiculo!=="mota"&&m.dataMatricula>="2007-07-01"&&!m.co2&&"o CO₂"].filter(Boolean);
  return (f.length?f.join(" e "):"o valor do IUC")+(f.length?" (no DUA) ou o valor do IUC":"")}
const valorIUC=p=>{const m=p.manut||{};if(m.iucValor)return{valor:+m.iucValor,est:false};const e=iucEstimado(p);return e?{valor:e.valor,est:true}:null};
/* IUC já pago: um registo de manutenção do tipo "impostos" (Impostos (IUC)) entre 60 dias antes do mês de pagamento e
   "depois" dias depois do fim desse mês (pagamento atrasado). Até 2026 conta o do próprio carro; a partir de 2027
   (pagamento da conta toda) basta o de um dos carros. */
const pagoIUC=(ps,mesIni,depois=0)=>{const [yy,mm]=mesIni.split("-").map(Number),fim=fimMes(yy,mm),de=somaDias(`${mesIni}-01`,-60),ate=somaDias(fim,depois);
  for(const p of ps)for(const r of p.manutencoes||[])if(r&&r.tipo==="impostos"&&!r.porMontar&&r.data>=de&&r.data<=ate)return r.data;return null};
/* quem regista o IUC nas manutenções (pelo menos um registo) recebe aviso se um pagamento passar sem registo */
const registaIUC=ps=>ps.some(p=>(p.manutencoes||[]).some(r=>r&&r.tipo==="impostos"));
function iuc(perfis,hoje){
  const cs=(perfis||[]).filter(p=>p.tipo!=="eletrico"&&p.manut&&(p.manut.dataMatricula||p.manut.dataMatriculaPT||p.manut.iucValor));
  if(!cs.length)return[];
  const y=+hoje.slice(0,4),out=[];
  const item=(id,mesIni,nome,detalhe)=>{const [yy,mm]=mesIni.split("-").map(Number),fim=fimMes(yy,mm),ini=`${mesIni}-01`;
    const dF=dias(hoje,fim),noMes=hoje>=ini&&hoje<=fim,etapa=etapaDe("iuc",dF);
    const texto=noMes?`Paga-se este mês, até ${dm(fim)}${detalhe}.`:`Próximo pagamento em ${MESES[mm-1]} de ${yy}${detalhe}.`;
    return{tipo:"iuc",nome,nivel:noMes?(dF<=7?"urgente":"breve"):"info",quando:fim,titulo:"IUC",antecedencia:antec("iuc"),
      texto:texto+" O documento de pagamento está no Portal das Finanças (Cidadãos → Veículos → IUC).",
      chave:etapa?`iuc|${id}|${mesIni}|${etapa}`:null,aviso:etapa?`IUC${nome?" do "+nome:""}: ${texto}`:null}};
  const atraso=(id,mesIni,nome)=>{const [yy,mm]=mesIni.split("-").map(Number),fim=fimMes(yy,mm);
    const texto=`Não tem registado o pagamento do IUC de ${MESES[mm-1]} de ${yy} (o prazo acabou a ${dm(fim)}). Se já pagou, registe-o em Manutenções (tipo "Impostos (IUC)"); se não, pague no Portal das Finanças: com atraso há juros e coima.`;
    return{tipo:"iuc",nome,nivel:"urgente",quando:fim,titulo:"IUC por pagar?",texto,chave:`iuc|${id}|${mesIni}|atraso`,aviso:`IUC${nome?" do "+nome:""}: ${texto}`}};
  /* até ao fim de 2026: carro a carro, no mês da matrícula */
  if(y<=2026)for(const p of cs){const dmx=p.manut.dataMatriculaPT||p.manut.dataMatricula;if(!dmx)continue; // importados: mês da matrícula portuguesa
    let mes=`${y}-${dmx.slice(5,7)}`;const fimM=fimMes(y,+dmx.slice(5,7));
    if(fimM<hoje){ // já passou este ano: se regista o IUC e não há registo deste, avisa (até 90 dias); o seguinte é pelo regime novo
      if(dias(fimM,hoje)<=90&&registaIUC([p])&&!pagoIUC([p],mes,90))out.push(atraso(p.id,mes,p.nome||""));
      continue}
    if(pagoIUC([p],mes))continue; // já registado como pago
    const v=valorIUC(p);out.push(item(p.id,mes,p.nome||"",v?` (${v.est?"estimativa: ":""}${eur(v.valor)})`:""))}
  /* a partir de 2027: todos os carros juntos */
  const vs=cs.map(valorIUC),soma=vs.every(Boolean)?Math.round(vs.reduce((a,x)=>a+x.valor,0)*100)/100:null,est=vs.some(x=>x&&x.est);
  if(registaIUC(cs))for(const ano of [y-1,y].filter(a=>a>=2027))for(const m of mesesIUC(ano,soma)){const mi=`${ano}-${String(m).padStart(2,"0")}`,f=fimMes(ano,m);
    if(f<hoje&&dias(f,hoje)<=90&&!pagoIUC(cs,mi,30))out.unshift(atraso("conta",mi,""))}
  for(const ano of [Math.max(y,2027),Math.max(y,2027)+1]){
    const ms=mesesIUC(ano,soma).filter(m=>fimMes(ano,m)>=hoje&&!pagoIUC(cs,`${ano}-${String(m).padStart(2,"0")}`));
    if(!ms.length)continue;
    const m=ms[0],n=mesesIUC(ano,soma).length,i=mesesIUC(ano,soma).indexOf(m)+1;
    const conh=vs.filter(Boolean),falta=cs.filter((p,k)=>!vs[k]).map(p=>`${p.nome||"carro"}: ${faltaIUC(p)}`);
    const det=soma==null?` (${conh.length?`estimado até agora ${eur(Math.round(conh.reduce((a,x)=>a+x.valor,0)*100)/100)}; `:""}para estimar o total, indique em Editar → Seguro e IUC — ${falta.join("; ")})`:n>1?` (prestação ${i} de ${n}; total anual ${est?"estimado ":""}${eur(soma)}${i===1?`; pode pagar tudo de uma vez já em ${MESES[m-1]}`:""})`:` (total anual ${est?"estimado ":""}${eur(soma)})`;
    if(y<=2026&&out.some(x=>x.titulo==="IUC"))break; // ainda há pagamentos de 2026 por fazer: mostra esses primeiro
    out.push(item("conta",`${ano}-${String(m).padStart(2,"0")}`,"",det));break;
  }
  return out;
}

/* Todos os lembretes da conta, do mais próximo para o mais distante */
/* o: {antecedencia: {inspecao:[90,30,7], ...}} (dias antes; sem um tipo, usa ANTEC_DEF) */
function calcular(perfis,hoje,o={}){
  hoje=hoje||S(new Date(Date.now()-new Date().getTimezoneOffset()*6e4));
  ANTEC=(o&&o.antecedencia)||{};
  const l=[];
  for(const p of perfis||[])for(const f of [revisao,inspecao,seguro]){const x=f(p,hoje);if(x)l.push({...x,perfil:p.id})}
  l.push(...iuc(perfis,hoje));
  const ord={urgente:0,breve:1,janela:2,info:3};
  return l.sort((a,b)=>ord[a.nivel]-ord[b.nivel]||String(a.quando||"9").localeCompare(String(b.quando||"9")));
}
/* Há alguma coisa a chamar a atenção (o "!" no botão da conta)? */
const atencao=l=>l.filter(x=>x.nivel==="urgente"||x.nivel==="breve");

/* Calendário (.ics) com as próximas datas. o.nome: nome do calendário subscrito (link "Adicionar ao calendário"),
   o.hoje: data fixa no DTSTAMP (para o conteúdo só mudar quando mudam as datas). Sem matrícula: só o nome do carro. */
function ics(lista,o={}){
  const esc=t=>String(t).replace(/[\\;,]/g,m=>"\\"+m).replace(/\n/g,"\\n");
  const stamp=o.hoje?o.hoje.replace(/-/g,"")+"T000000Z":new Date().toISOString().replace(/[-:]/g,"").slice(0,15)+"Z";
  const ev=lista.filter(x=>x.quando).map(x=>{const d=x.quando.replace(/-/g,""),fim=somaDias(x.quando,1).replace(/-/g,"");
    return ["BEGIN:VEVENT",`UID:${x.tipo}-${x.perfil||"conta"}-${d}@postos-abastecimento`,`DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${d}`,`DTEND;VALUE=DATE:${fim}`,`SUMMARY:${esc(x.titulo+(x.nome?" — "+x.nome:""))}`,`DESCRIPTION:${esc(x.texto)}`,
      "TRANSP:TRANSPARENT",...(x.antecedencia||[7]).flatMap(a=>["BEGIN:VALARM",`TRIGGER:-P${a}D`,"ACTION:DISPLAY",`DESCRIPTION:${esc(x.titulo+(x.nome?" — "+x.nome:""))}`,"END:VALARM"]),"END:VEVENT"].join("\r\n")});
  const cab=o.nome?[`X-WR-CALNAME:${esc(o.nome)}`,"X-WR-TIMEZONE:Europe/Lisbon","REFRESH-INTERVAL;VALUE=DURATION:PT6H","X-PUBLISHED-TTL:PT6H"]:[];
  return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Postos de Abastecimento//Lembretes//PT","CALSCALE:GREGORIAN","METHOD:PUBLISH",...cab,...ev,"END:VCALENDAR"].join("\r\n");
}
/* O calendário subscrito de uma conta: os carros escolhidos (fora = ids deixados de fora) e os tipos de lembrete ligados */
const CAL_NOME="Lembretes dos carros";
function calendario(perfis,o={}){
  const fora=new Set(o.fora||[]),t=o.tipos||{};
  const l=calcular((perfis||[]).filter(p=>!fora.has(p.id)),o.hoje,{antecedencia:t.antecedencia}).filter(x=>t[x.tipo]!==false);
  return ics(l,{nome:CAL_NOME,hoje:o.hoje});
}

const api={ANTEC_DEF,recallURL,IUC_TABELAS,iucEstimado,calcular,atencao,ics,calendario,prazosInspecao,mesesIUC,somaMeses};
if(typeof module!=="undefined"&&module.exports)module.exports=api;else raiz.Lembretes=api;
})(typeof window!=="undefined"?window:globalThis);
