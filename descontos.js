/* Cartões e programas de desconto do utilizador, e o preço final em cada posto.
   As regras estão em data/descontos.json (atualizadas por proposta semanal, aprovada pelo dono do site).
   O utilizador escolhe o que TEM (cartões, apps, contratos de energia); para cada posto o site aplica a
   melhor combinação possível e explica o que é preciso fazer para a obter.
   As escolhas ficam no navegador (e na conta, quando houver sessão iniciada). */
(function(){
  /* Postos que a DGEG tem com a marca errada, confirmados na lista da Moeve ou na página pontosab.pt da Alves Bandeira (igual a data/marcas-corrigidas.json).
     Cepsa = Moeve: contam como uma só marca. */
  const MARCA_CERTA={93125:"MOEVE",69162:"MOEVE",69110:"MOEVE",93366:"MOEVE",69183:"MOEVE",94481:"ALVES BANDEIRA",95322:"ALVES BANDEIRA"};
  window.marcaDoPosto=(marca,id)=>{const m=String(marca||"").trim();return MARCA_CERTA[+id]||(/^cepsa$/i.test(m)?"MOEVE":m)};
  const KEY="pp-descontos";
  const OLD={vodafone:"p-vodafone"}; // ids antigos
  const read=()=>{try{const p=JSON.parse(localStorage.getItem(KEY))||{};return{programas:(p.programas||[]).map(x=>OLD[x]||x),condicoes:[]}}catch(e){return{programas:[],condicoes:[]}}};
  const esc=t=>String(t??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const cent=v=>(Math.round(v*1000)/10).toLocaleString("pt-PT",{maximumFractionDigits:1})+" cênt.";
  const norm=s=>String(s||"").normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase().trim();
  /* A regra vale nesta marca? "*" = em todas (ex.: cashback do cartão com que se paga); b já normalizada */
  const daMarca=(r,b)=>(r.marcas||[]).some(m=>m==="*"||norm(m)===b);
  /* Dia no relógio de quem usa o site (toISOString dá o dia em UTC: no verão, à meia-noite ainda seria ontem) */
  const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const today=()=>iso(new Date());
  /* Tipo de combustível a partir do nome da DGEG: "gasolina", "gasoleo" ou "gas" (GPL, GNC, GNL) */
  const fuelType=f=>/gpl|gnc|gnl|g[áa]s natural/i.test(f)?"gas":/gas[óo]leo|biodiesel/i.test(f)?"gasoleo":/gasolina/i.test(f)?"gasolina":"outro";
  const canon=f=>norm(f).replace(/gasolina (simples|especial) (95|98)/,"gasolina $2 $1");
  const nice=b=>b==="*"?"Todas as marcas":b.length<=2?b:b.charAt(0)+b.slice(1).toLowerCase();

  const D={
    data:null, prefs:read(), onchange:null,
    /* Litros que cabem no depósito do veículo escolhido (perfil ativo). Descontos com mínimo (ex.: 40 € ou 20 litros)
       que não cabem num depósito cheio não contam; se só cabem quase cheio, ficam com um aviso (avisos). */
    tanque:null,
    setTanque(l){l=+l>0?+l:null;this.tanque=l},
    /* Litros mínimos para um desconto valer, a este preço (minLitros, minEuros, ou o 1.º escalão de escaloes) */
    minimo(r,price){const e=r.escaloes&&r.escaloes.length?r.escaloes[0][0]:0;return Math.max(r.minLitros||0,e,r.minEuros&&price>0?r.minEuros/price:0)},
    /* A regra tal como vale com um depósito de L litros: null se não cabe; com escalões (ex.: vale de 1 €, 3 € ou 5 € aos 20, 30 ou 40 L),
       o melhor escalão que cabe, em cênt./litro */
    _cabe(r,price,L){
      if(!L)return r;
      if(this.minimo(r,price)>L+1e-9)return null;
      if(r.escaloes&&r.escaloes.length){let b=null;for(const [l,v] of r.escaloes)if(l<=L){const pl=v/l;if(!b||pl>b.pl)b={l,pl}}
        return b?{...r,saldo:b.pl,_min:b.l}:null}
      return r;
    },
    /* Avisos para descontos que só valem com o depósito quase cheio (mínimo ≥ 70% do depósito) */
    _avisos(rs,price,L){
      if(!L)return[];
      return rs.map(r=>{const m=this.minimo(r,price); /* com escalões, conta o 1.º (com menos litros há um vale mais pequeno) */return m>0&&m>=0.7*L?{regra:r,litros:m,euros:r.minEuros||null}:null}).filter(Boolean);
    },
    avisoTxt(a){
      return(a.avisos||[]).map(x=>{const l=String(Math.ceil(x.litros)).replace(".",",");
        return `<span class="daviso">⚠️ ${esc(x.regra.titulo)}: precisa de abastecer pelo menos ${l} L${x.euros?` (${x.euros} €)`:""} e o depósito leva ${String(this.tanque).replace(".",",")} L. Se não for encher quase o depósito, não tem este desconto.</span>`}).join("");
    },
    async load(){this.injectCss();try{const r=await fetch("data/descontos.json",{cache:"no-cache"});if(r.ok)this.data=await r.json()}catch(e){}return this.data},
    save(){try{localStorage.setItem(KEY,JSON.stringify(this.prefs))}catch(e){}this.onchange&&this.onchange();this.renderButton()},
    setPrefs(p){this.prefs={programas:(p.programas||[]).map(x=>OLD[x]||x),condicoes:[]};try{localStorage.setItem(KEY,JSON.stringify(this.prefs))}catch(e){}this.onchange&&this.onchange();this.renderButton()},
    active(){return !!this.prefs.programas.length},
    prog(id){return(this.data?.programas||[]).find(p=>p.id===id)},
    has(id){return this.prefs.programas.includes(id)},
    add(id){
      const p=this.prog(id); if(!p||this.has(id))return;
      let l=this.prefs.programas;
      if(p.exclusivo)l=l.filter(x=>this.prog(x)?.exclusivo!==p.exclusivo); // ex.: só um plano Repsol de cada vez
      this.prefs.programas=[...l,id]; this.save();
    },
    addMany(ids){for(const id of ids){const p=this.prog(id);if(!p||this.has(id))continue;let l=this.prefs.programas;if(p.exclusivo)l=l.filter(x=>this.prog(x)?.exclusivo!==p.exclusivo);this.prefs.programas=[...l,id]}this.save()},
    remove(id){this.prefs.programas=this.prefs.programas.filter(x=>x!==id);this.save()},
    rules(){
      if(!this.data)return[];
      const has=new Set(this.prefs.programas), t=this._dia?iso(this._dia):today(); // num dia simulado, só contam as campanhas desse dia
      /* informativo: vantagem sem valor por litro (ex.: vale para o supermercado); nunca entra nas contas dos preços */
      return this.data.descontos.filter(r=>!r.informativo&&(r.requer||[]).every(x=>has.has(x))&&!(r.exclui||[]).some(x=>has.has(x))&&(!r.fim||r.fim>=t)&&(!r.inicio||r.inicio<=t)&&this.hoje(r));
    },
    /* Descontos só em certos dias: diasSemana [0=domingo … 6=sábado] e/ou diaMes (ex.: 15) */
    hoje(r,d=this._dia||new Date()){
      if(r.diasSemana&&!r.diasSemana.includes(d.getDay()))return false;
      if(r.diaMes&&r.diaMes!==d.getDate())return false;
      return true;
    },
    /* Melhor cenário: final = na bomba − desconto imediato; efetivo = final − saldo */
    /* id: número do posto na DGEG (para campanhas só em alguns postos, campo "postos"); sem id, conta como possível */
    /* Memória das contas: com milhares de postos, muitos têm a mesma marca, combustível e preço; e o "melhor possível"
       repete as mesmas contas com vários cartões. Limpa-se sozinha quando mudam as regras ou o dia. */
    _memo(nome,chave,fn){
      const dia=new Date().toDateString();
      if(this._m?.data!==this.data||this._m.dia!==dia){
        const ps=new Set();for(const r of this.data?.descontos||[])if(!r.informativo)for(const x of [...(r.postos||[]),...(r.semPostos||[])])ps.add(+x);
        this._m={data:this.data,dia,postos:ps,c:new Map()};
      }
      const k=nome+"|"+(this._dia?this._dia.toDateString():"")+"|"+chave;let v=this._m.c.get(k);
      if(v===undefined){v=fn();this._m.c.set(k,v)}
      return v;
    },
    /* A campanha vale neste posto? "postos": só nesses; "semPostos": em todos menos nesses (não aderentes) */
    noPosto(r,id){return id==null||((!r.postos||r.postos.includes(+id))&&!(r.semPostos||[]).includes(+id))},
    /* id só conta na chave se houver campanhas só nalguns postos e este for um deles */
    _idk(id){return id!=null&&this._m?.postos.has(+id)?id:id==null?"-":""},
    apply(brand,fuel,price,id){
      if(!this.data)return this._apply(brand,fuel,price,id);
      this._memo("","",()=>0); // prepara a memória (postos com campanhas próprias)
      return this._memo("a",[this.prefs.programas.join(","),brand,fuel,price,this._idk(id),this.tanque||""].join("|"),()=>this._apply(brand,fuel,price,id));
    },
    _apply(brand,fuel,price,id){
      const b=norm(brand), ft=fuelType(fuel||"");
      let rs=this.rules().filter(r=>!r.carregamento&&this.noPosto(r,id)&&daMarca(r,b)&&(!r.tipos||r.tipos.includes(ft))&&(!r.combustiveis||r.combustiveis.map(canon).includes(canon(fuel))));
      const L=this.tanque;rs=rs.map(r=>this._cabe(r,price,L)).filter(Boolean);
      if(!rs.length)return{price,final:price,efetivo:price,direto:0,saldo:0,regras:[],avisos:[]};
      /* Cashback em percentagem (ex.: 5% ao pagar com MB WAY): passa a cêntimos por litro com o preço deste posto */
      rs=rs.map(r=>r.percSaldo?{...r,saldo:(r.saldo||0)+price*r.percSaldo,_s0:r.saldo||0}:r);
      const cum=rs.filter(r=>r.cumulativo);
      /* Melhor = maior total; depois mais desconto na hora; depois os confirmados antes dos "a confirmar" */
      const conf=r=>r.estado&&r.estado!=="confirmado"?1:0;
      const nc=rs.filter(r=>!r.cumulativo).sort((a,b)=>((b.direto+b.saldo)-(a.direto+a.saldo))||(b.direto-a.direto)||(conf(a)-conf(b)));
      const best=nc[0];
      /* Alternativas com exatamente o mesmo desconto (ex.: cartão Fnac ou cartão Vodafone, com o mesmo plano) */
      const same=r=>best&&Math.abs((r.direto+r.saldo)-(best.direto+best.saldo))<1e-9&&Math.abs(r.direto-best.direto)<1e-9;
      const alternativas=nc.slice(1).filter(same);
      let use=[...(best?[best]:[]),...cum];
      const direto=use.reduce((a,r)=>a+(r.direto||0),0);
      /* o cashback é sobre o que se paga, já sem o desconto na hora */
      use=use.map(r=>r.percSaldo?{...r,saldo:r._s0+(price-direto)*r.percSaldo}:r);
      const saldo=use.reduce((a,r)=>a+(r.saldo||0),0);
      return{price,final:price-direto,efetivo:price-direto-saldo,direto,saldo,regras:use,alternativas,avisos:this._avisos(use,price,L)};
    },
    /* Faz contas com outros cartões (e outro dia), sem gravar nada */
    simular(progs,dia,fn){const op=this.prefs,od=this._dia;this.prefs={programas:progs,condicoes:[]};this._dia=dia||null;try{return fn()}finally{this.prefs=op;this._dia=od}},
    /* Preço "perfeito" num posto: o melhor possível hoje como se tivesse todos os cartões (respeitando os que não se juntam) */
    perfeito(brand,fuel,price,id){
      if(!this.data)return null;
      this._memo("","",()=>0);
      return this._memo("p",[brand,fuel,price,this._idk(id),this.tanque||""].join("|"),()=>this._perfeito(brand,fuel,price,id));
    },
    _perfeito(brand,fuel,price,id){
      const b=norm(brand), ft=fuelType(fuel||""), t=today();
      const rs=this.data.descontos.filter(r=>!r.carregamento&&!r.informativo&&this.noPosto(r,id)&&daMarca(r,b)&&(!r.tipos||r.tipos.includes(ft))&&(!r.combustiveis||r.combustiveis.map(canon).includes(canon(fuel)))&&(!r.fim||r.fim>=t)&&(!r.inicio||r.inicio<=t)&&this.hoje(r));
      if(!rs.length)return null;
      const calc=p=>this.simular(p,this._dia,()=>this.apply(brand,fuel,price,id));
      let best=null;
      for(const r of rs){
        const base=this.juntar([],r.requer||[]);
        /* com os descontos que se somam (cumulativos), sem tirar os cartões deste */
        let com=base;for(const c of rs.filter(x=>x.cumulativo&&x!==r)){const p=this.juntar(com,c.requer||[]);if(base.every(x=>p.includes(x)))com=p}
        for(const p of [base,com]){const a=calc(p);if(a.regras.length&&(!best||a.efetivo<best.efetivo-1e-9||(Math.abs(a.efetivo-best.efetivo)<1e-9&&p.length<best.progs.length)))best={...a,progs:[...new Set(a.regras.flatMap(x=>x.requer||[]))]}}
      }
      /* Tirar os cartões que não fazem falta (ex.: premierplus e Poupa Mais dão o mesmo vale; basta um) */
      if(best)for(const x of [...best.progs]){const menos=best.progs.filter(y=>y!==x),a=calc(menos);
        if(a.regras.length&&a.efetivo<=best.efetivo+1e-9)best={...a,progs:[...new Set(a.regras.flatMap(r=>r.requer||[]))]}}
      return best;
    },
    juntar(lista,ids){let l=[...lista];for(const id of ids){const p=this.prog(id);if(!p||l.includes(id))continue;if(p.exclusivo)l=l.filter(x=>this.prog(x)?.exclusivo!==p.exclusivo);l.push(id)}return l},
    /* Próximo dia (até 31) em que um desconto com dias marcados vale, antes de a campanha acabar */
    proximoDia(r){const d=new Date();for(let i=0;i<32;i++){const x=new Date(d.getFullYear(),d.getMonth(),d.getDate()+i,12);if(r.fim&&iso(x)>r.fim)return null;if(this.hoje(r,x))return x}return null},
    /* O que mais pode poupar nesta marca: cartões que ainda não tem, e os seus descontos que só valem noutros dias */
    mais(brand,fuel,price,ev,id){
      if(!this.data)return{extra:[],outrosDias:[]};
      const b=norm(brand), ft=ev?null:fuelType(fuel||""), t=today();
      const serve=r=>!r.informativo&&!!r.carregamento===!!ev&&this.noPosto(r,id)&&daMarca(r,b)&&(ev||((!r.tipos||r.tipos.includes(ft))&&(!r.combustiveis||r.combustiveis.map(canon).includes(canon(fuel)))))&&(!r.fim||r.fim>=t)&&(!r.inicio||r.inicio<=t);
      const val=a=>ev?(a.perc||0):(a.direto+a.saldo);
      const calc=(progs,dia)=>this.simular(progs,dia,()=>ev?this.applyEv(brand,1):this.apply(brand,fuel,price,id));
      const meus=this.prefs.programas, has=new Set(meus), extra=new Map(), outrosDias=[];
      for(const r of this.data.descontos.filter(serve)){
        const falta=(r.requer||[]).filter(x=>!has.has(x));
        const dia=this.hoje(r)?null:this.proximoDia(r);
        if(!dia&&!this.hoje(r))continue; // já não volta a valer antes de acabar
        if(!ev&&this.tanque&&this.minimo(r,price)>this.tanque+1e-9)continue; // não cabe no depósito do veículo escolhido
        if(!falta.length){if(dia)outrosDias.push(r);continue}
        if((r.exclui||[]).some(x=>has.has(x)))continue;
        const key=[...falta].sort().join("+")+"|"+(dia?r.quando:"");
        const ganho=val(calc(this.juntar(meus,falta),dia))-val(calc(meus,dia));
        if(ganho>1e-9&&(!extra.has(key)||extra.get(key).ganho<ganho))extra.set(key,{ids:falta,ganho,regra:r,quando:dia?r.quando:null});
      }
      return{extra:[...extra.values()].sort((x,y)=>y.ganho-x.ganho).slice(0,8),outrosDias};
    },
    renderMais(brand,fuel,price,ev,id){
      const m=this.mais(brand,fuel,price,ev,id);
      if(!m.extra.length&&!m.outrosDias.length)return"";
      const fmt=v=>ev?`+${Math.round(v*100)}% em saldo`:`+${cent(v)}/litro`;
      const own=r=>ev?`${Math.round((r.percSaldo||0)*100)}% em saldo`:[r.direto?`${cent(r.direto)} na hora`:"",r.saldo?`${cent(r.saldo)} em ${esc(r.saldoOnde||"saldo")}`:""].filter(Boolean).join(" + ");
      return `<div class="dmore">`
        +(m.outrosDias.length?`<div class="dmh">Os seus descontos noutros dias</div>${m.outrosDias.map(r=>`<div class="dmi"><div><strong>${esc(r.titulo)}</strong> <span class="dst">só ${esc(r.quando||"noutros dias")}</span></div><div>${own(r)}</div></div>`).join("")}`:"")
        +(m.extra.length?`<div class="dmh">${this.prefs.programas.length?"Como poupar mais aqui":"Descontos que pode ter aqui"}</div><p class="dlim" style="margin:0">O que ganharia, por cima do que já tem, se acrescentasse:</p>${m.extra.map(x=>`<div class="dmi"><div><strong class="dgain">${fmt(x.ganho)}</strong>${x.quando?` <span class="dst">só ${esc(x.quando)}</span>`:""} com ${x.ids.map(id=>`<b>${esc(this.prog(id)?.nome||id)}</b>`).join(" + ")}</div><div class="dlim">${esc(x.regra.condicoes||"")}</div><div><button type="button" class="dadd" data-dadd="${esc(x.ids.join(","))}">Já tenho, acrescentar</button>${x.regra.fonte?` <a href="${esc(x.regra.fonte)}" target="_blank" rel="noopener">Ver a campanha ↗</a>`:""}</div></div>`).join("")}`:"")
        +`</div>`;
    },
    /* Outras vantagens neste posto (regras "informativo", ex.: vale para o supermercado): só se mostram, não mudam preços.
       Aparecem a todos, com o cartão que é preciso; com o cartão já escolhido, diz "já tem". */
    renderVantagens(brand,id){
      if(!this.data)return"";
      const b=norm(brand), t=today();
      const rs=this.data.descontos.filter(r=>r.informativo&&(!r.postos||id!=null)&&this.noPosto(r,id)&&daMarca(r,b)&&(!r.fim||r.fim>=t)&&(!r.inicio||r.inicio<=t)&&this.hoje(r));
      if(!rs.length)return"";
      return rs.map(r=>{const req=r.requer||[], tem=req.length&&req.every(x=>this.has(x));
        return `<div class="dexp"><div><strong>${esc(r.titulo)}</strong>${r.vantagem?` · ${esc(r.vantagem)}`:""}${r.fim?` <span class="dlim">até ${esc(r.fim.split("-").reverse().join("/"))}</span>`:""}</div>
        <div>${esc(r.condicoes||"")}</div>
        <div><b>O que precisa:</b> ${req.length?req.map(x=>esc(this.prog(x)?.nome||x)).join(" + "):"nenhum cartão"}${tem?" (já tem)":""}.</div>
        ${r.comoUsar?`<div><b>Como usar:</b> ${esc(r.comoUsar)}</div>`:""}
        ${r.limite?`<div class="dlim">${esc(r.limite)}</div>`:""}
        <div class="dlim">Só informativo: não muda os preços nem as contas do site.</div>
        ${r.fonte?`<div><a href="${esc(r.fonte)}" target="_blank" rel="noopener">Ver a campanha ↗</a>${r.verificado?` · verificado a ${esc(r.verificado)}`:""}</div>`:""}</div>`}).join("");
    },
    /* Carregamentos elétricos: percentagem devolvida em saldo no operador (ex.: Repsol) */
    applyEv(operator,cost){
      const b=norm(operator), rs=this.rules().filter(r=>r.carregamento&&daMarca(r,b));
      if(!rs.length)return{cost,saldo:0,efetivo:cost,regras:[]};
      const best=rs.sort((x,y)=>(y.percSaldo||0)-(x.percSaldo||0))[0], saldo=cost*(best.percSaldo||0);
      return{cost,saldo,efetivo:cost-saldo,perc:best.percSaldo||0,regras:[best]};
    },
    /* Frase curta para a lista: "Lidl Plus + Plano Motor: −6 cênt. na hora + 4 cênt. em saldo My Repsol" */
    describe(a){
      if(!a.regras.length)return"";
      return a.regras.map(r=>esc(r.titulo)).join(" + ")+": "+
        [a.direto?`−${cent(a.direto)} na hora`:"",...this.saldos(a).map(([o,v])=>`${cent(v)} em ${esc(o)}`)].filter(Boolean).join(" + ");
    },
    /* Só os valores, sem os nomes dos cartões: "−6 cênt. na hora + 12,5 cênt. em vale bp" */
    resumo(a){return[a.direto?`−${cent(a.direto)} na hora`:"",...this.saldos(a).map(([o,v])=>`${cent(v)} em ${esc(o)}`)].filter(Boolean).join(" + ")},
    /* Saldos agrupados por destino: [["saldo Via Verde",0.05],["vale para o próximo abastecimento bp",0.125]] */
    saldos(a){
      const m=new Map();a.regras.filter(r=>r.saldo).forEach(r=>{const o=r.saldoOnde||"saldo";m.set(o,(m.get(o)||0)+r.saldo)});
      return[...m];
    },
    /* Explicação completa: o que é preciso, como usar, limites e fonte */
    explain(a){
      return(a.avisos&&a.avisos.length?`<div class="dexp">${this.avisoTxt(a)}</div>`:"")+a.regras.map(r=>`<div class="dexp"><div><strong>${esc(r.titulo)}</strong>${r.estado&&r.estado!=="confirmado"?` <span class="dst warn">a confirmar</span>`:""}${r.diasSemana||r.diaMes?` <span class="dst">só ${esc(r.quando||"hoje")}</span>`:""}</div>
        <div>${esc(r.condicoes||"")}</div>
        ${r.carregamento?"":""}<div><b>O que precisa:</b> ${(r.requer||[]).length?(r.requer||[]).map(id=>esc(this.prog(id)?.nome||id)).join(" + "):"nenhum cartão (aberta a todos os clientes)"}${(r.exclui||[]).length?` (sem ${(r.exclui||[]).filter(id=>this.prog(id)).map(id=>esc(this.prog(id).nome)).join(" nem ")})`.replace(/\(sem \)/,""):""}.</div>
        ${r.comoUsar?`<div><b>Como usar:</b> ${esc(r.comoUsar)}</div>`:""}
        ${r.limite?`<div class="dlim">${esc(r.limite)}</div>`:""}
        ${r.nota?`<div class="dlim">${esc(r.nota)}</div>`:""}
        ${r.fonte?`<div><a href="${esc(r.fonte)}" target="_blank" rel="noopener">Ver a campanha ↗</a>${r.verificado?` · verificado a ${esc(r.verificado)}`:""}</div>`:""}</div>`).join("")+this.altText(a);
    },
    /* "Também pode usar, com o mesmo desconto: Vodafone — cliente" */
    altText(a){
      if(!a.alternativas||!a.alternativas.length||!a.regras.length)return"";
      const main=new Set(a.regras[0].requer||[]);
      const names=[...new Set(a.alternativas.flatMap(r=>(r.requer||[]).filter(id=>!main.has(id))).map(id=>this.prog(id)?.nome).filter(Boolean))];
      if(!names.length)return"";
      return `<div class="dexp"><div><b>Também pode usar, com o mesmo desconto:</b> ${names.map(esc).join(", ")}.</div><div class="dlim">A Repsol só aplica um cartão de parceiro por abastecimento, por isso basta associar um deles.</div></div>`;
    },
    renderButton(){
      const b=document.getElementById("discBtn"); if(!b)return;
      const n=this.prefs.programas.length;
      b.innerHTML=`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/></svg>${n?`<span class="tl-x">Os meus cartões (${n})</span><span class="tl-m">Cartões (${n})</span>`:`<span class="tl-x">Os meus cartões de desconto</span><span class="tl-m">Cartões</span>`}`;
      b.setAttribute("aria-pressed",n?"true":"false");
    },

    /* ---------- Painel "Os meus cartões" ---------- */
    openPanel(){
      let dlg=document.getElementById("discDlg");
      if(!dlg){dlg=document.createElement("dialog");dlg.id="discDlg";dlg.className="dlg";document.body.appendChild(dlg);this.injectCss()}
      dlg.innerHTML=`<div class="dlgbox">
        <div class="dlghead"><h2>Os meus cartões de desconto</h2><button type="button" class="dlgx" data-close aria-label="Fechar">✕</button></div>
        <p class="dlgsub">Acrescente o que tem: cartões de cliente, apps, contratos de luz e gás. Em cada posto mostramos o preço com a melhor combinação possível e explicamos o que precisa de fazer para a obter.</p>
        <section><h3>O que tenho</h3><div class="mine" data-mine></div></section>
        <section><h3>Adicionar</h3>
          <input type="search" class="dsearch" data-q placeholder="Escreva, por exemplo: vodafone, lidl, repsol, sporting, caixa…" autocomplete="off" aria-label="Procurar cartão ou programa">
          <div class="dres" data-res role="listbox"></div>
          <details class="dall"><summary>Ver a lista completa por categoria</summary><div data-all></div></details>
        </section>
        <section><h3>O seu melhor desconto em cada marca</h3><div data-best></div></section>
        <p class="dlgsub">Descontos verificados nas páginas oficiais das campanhas e atualizados uma vez por semana. Confirme sempre as condições no posto. Última atualização: ${esc(this.data?.atualizado||"—")}.</p>
        <div class="dlgact"><button type="button" class="btn" data-close>Fechar</button></div>
      </div>`;
      const q=dlg.querySelector("[data-q]");
      const render=()=>{this.renderMine(dlg);this.renderResults(dlg,q.value);this.renderAll(dlg);this.renderBest(dlg)};
      q.oninput=()=>this.renderResults(dlg,q.value);
      dlg.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>dlg.close());
      dlg.onclick=e=>{const t=e.target.closest("[data-add],[data-rm]");if(!t)return;t.dataset.add?this.add(t.dataset.add):this.remove(t.dataset.rm);render();if(t.dataset.add){q.value="";this.renderResults(dlg,"");q.focus()}};
      render(); dlg.showModal(); setTimeout(()=>q.focus(),50);
    },
    renderMine(dlg){
      const l=this.prefs.programas.map(id=>this.prog(id)).filter(Boolean);
      dlg.querySelector("[data-mine]").innerHTML=l.length?l.map(p=>this.item(p)).join(""):`<p class="dempty">Ainda não acrescentou nenhum cartão. Procure abaixo pelo nome (ex.: vodafone, continente, poupa mais).</p>`;
    },
    item(p){const on=this.has(p.id);return `<div class="ditemw"><button type="button" class="ditem${on?" on":""}" ${on?`data-rm="${esc(p.id)}"`:`data-add="${esc(p.id)}"`}><span>${esc(p.nome)}</span><span class="dact">${on?"✓ Tenho · retirar":"+ Adicionar"}</span></button>${this.offerBox(p)}</div>`},
    /* Valor de uma regra em texto: "12,5 cênt./l em vale bp", "5% em cashback MB WAY", "10% em saldo (carregamentos)" */
    valor(r){
      if(r.informativo)return esc(r.vantagem||"vantagem sem valor por litro");
      if(r.carregamento)return `${Math.round((r.percSaldo||0)*100)}% em ${esc(r.saldoOnde||"saldo")} nos carregamentos`;
      return [r.direto?`${cent(r.direto)}/l na hora`:"",r.saldo?`${cent(r.saldo)}/l em ${esc(r.saldoOnde||"saldo")}`:"",r.percSaldo?`${Math.round(r.percSaldo*100)}% em ${esc(r.saldoOnde||"saldo")}`:""].filter(Boolean).join(" + ")||"vantagem sem valor fixo";
    },
    /* "O que dá": as ofertas em que este cartão entra. A mesma oferta com vários cartões parceiros (ex.: Plano Repsol + Ageas,
       Fnac, Lidl…) é uma só linha, com a lista dos cartões: não são descontos que se juntem, basta um deles. */
    ofertas(p){
      const t=today(), g=new Map();
      for(const r of(this.data?.descontos||[]).filter(r=>(r.requer||[]).includes(p.id)&&(!r.fim||r.fim>=t))){
        const outros=(r.requer||[]).filter(x=>x!==p.id&&this.prog(x));
        const k=JSON.stringify([r.marcas,this.valor(r),r.diasSemana,r.diaMes,r.quando,r.cumulativo,r.inicio>t?r.inicio:"",outros.length===1?"parceiro":r.id,r.carregamento]);
        g.has(k)?g.get(k).push({r,outros}):g.set(k,[{r,outros}]);
      }
      return [...g.values()];
    },
    offerBox(p){
      const t=today(), gs=this.ofertas(p), pt=d=>esc(d.split("-").reverse().join("/"));
      if(!gs.length)return"";
      const ate=r=>r.fim?`até ${pt(r.fim)}`:r.fimProvavel?`provavelmente até ${pt(r.fimProvavel)}`:"";
      const li=gs.map(g=>{
        const {r,outros}=g[0], varios=g.length>1, mesmo=f=>g.every(x=>f(x.r)===f(r));
        const marcas=(r.marcas||[]).map(nice).join(", "), fim=mesmo(ate), fonte=mesmo(x=>x.fonte), porConf=x=>x.estado&&x.estado!=="confirmado", conf=mesmo(porConf), cond=mesmo(x=>x.condicoes);
        const nomes=varios?g.map(x=>({n:this.prog(x.outros[0]).nome,r:x.r})).sort((a,b)=>a.n.localeCompare(b.n,"pt")):[];
        return `<li><div><strong>${esc(marcas)}</strong> · ${this.valor(r)}${r.diasSemana||r.diaMes?` <span class="dst">só ${esc(r.quando||"em certos dias")}</span>`:""}${conf&&porConf(r)?` <span class="dst warn">a confirmar</span>`:""}${r.inicio&&r.inicio>t?` <span class="dst">a partir de ${esc(r.inicio)}</span>`:""}${fim&&ate(r)?` <span class="dlim" title="${esc(r.fimProvavelNota||"")}">${ate(r)}</span>`:""}</div>
          ${cond?`<div class="dlim">${esc(r.condicoes||"")}</div>`:""}
          ${varios?`<details class="dparc"><summary>Com <b>um</b> destes ${g.length} cartões (só conta um por abastecimento)</summary><ul>${nomes.map(({n,r:x})=>`<li>${esc(n)}${conf||!porConf(x)?"":` <span class="dst warn">a confirmar</span>`}${fim||!ate(x)?"":` <span class="dlim">${ate(x)}</span>`}${fonte||!x.fonte?"":` <a href="${esc(x.fonte)}" target="_blank" rel="noopener" aria-label="Ver a campanha: ${esc(n)}">↗</a>`}${cond?"":`<div class="dlim">${esc(x.condicoes||"")}</div>`}</li>`).join("")}</ul></details>`
            :outros.length?`<div class="dlim"><b>Também precisa de:</b> ${outros.map(x=>esc(this.prog(x).nome)).join(" + ")}</div>`:""}
          ${r.cumulativo?`<div class="dlim">Soma-se aos outros descontos desta marca.</div>`:""}
          ${fonte&&r.fonte?`<a href="${esc(r.fonte)}" target="_blank" rel="noopener">Ver a campanha ↗</a>`:""}</li>`}).join("");
      const melhor=gs.length>1&&gs.filter(g=>!g[0].r.cumulativo).length>1;
      return `<details class="doffer"><summary>O que dá (${gs.length} ${gs.length===1?"oferta":"ofertas"})</summary>${melhor?`<p class="dlim" style="margin:6px 0 0">Estas ofertas são alternativas, não se juntam (a não ser as que dizem "soma-se"). O site escolhe a melhor para si.</p>`:""}<ul>${li}</ul></details>`;
    },
    renderResults(dlg,qv){
      const box=dlg.querySelector("[data-res]"), q=norm(qv);
      if(!q){box.innerHTML="";return}
      const words=q.split(/\s+/).filter(Boolean);
      const hits=(this.data?.programas||[]).filter(p=>{const hay=norm([p.nome,p.grupo,...(p.pesquisa||[])].join(" "));return words.every(w=>hay.includes(w))});
      if(!hits.length){box.innerHTML=`<p class="dempty">Nada encontrado para "${esc(qv)}". Se tem um cartão que dá desconto em combustível e não está aqui, peça-o em <a href="conta.html#ideas">Pedir uma funcionalidade</a>.</p>`;return}
      const groups={};hits.forEach(p=>(groups[p.grupo]=groups[p.grupo]||[]).push(p));
      box.innerHTML=Object.entries(groups).map(([g,ps])=>`<div class="dgrp">${esc(g)}</div>${ps.map(p=>this.item(p)).join("")}`).join("");
    },
    renderAll(dlg){
      const ps=this.data?.programas||[], order=this.data?.grupos||[...new Set(ps.map(p=>p.grupo))];
      dlg.querySelector("[data-all]").innerHTML=order.map(g=>{const l=ps.filter(p=>p.grupo===g);return l.length?`<div class="dgrp">${esc(g)}</div>${l.map(p=>this.item(p)).join("")}`:""}).join("");
    },
    renderBest(dlg){
      const ds=this.data?.descontos||[];
      const brands=[...new Set(ds.filter(r=>!r.carregamento).flatMap(r=>r.marcas||[]))].sort((a,b)=>(a==="*")-(b==="*")), evBrands=[...new Set(ds.filter(r=>r.carregamento).flatMap(r=>r.marcas||[]))];
      const out=brands.map(b=>{const a=this.apply(b,"Gasolina 95 simples",2);return a.regras.length?`<details class="dbest"><summary class="dbt">⛽ ${b==="*"?"Todas as outras marcas":esc(nice(b))}: <strong>${cent(a.direto+a.saldo)}/litro</strong> (${[a.direto?`${cent(a.direto)} na hora`:"",a.saldo?`${cent(a.saldo)} em saldo`:""].filter(Boolean).join(" + ")})</summary>${this.explain(a)}</details>`:""}).join("")
        +evBrands.map(b=>{const a=this.applyEv(b,100);return a.regras.length?`<details class="dbest"><summary class="dbt">⚡ ${esc(nice(b))} (carregamentos): <strong>${Math.round(a.perc*100)}% em saldo</strong></summary>${this.explain(a)}</details>`:""}).join("");
      dlg.querySelector("[data-best]").innerHTML=out||`<p class="dempty">Com o que escolheu ainda não há descontos registados. Acrescente cartões ou programas acima.</p>`;
    },
    injectCss(){
      if(document.getElementById("discCss"))return;
      const s=document.createElement("style");s.id="discCss";
      s.textContent=`dialog.dlg{border:1px solid var(--line);border-radius:12px;padding:0;max-width:min(640px,calc(100vw - 24px));width:100%;background:var(--surface);color:var(--fg);box-shadow:0 20px 60px rgba(0,0,0,.3)}
dialog.dlg::backdrop{background:rgba(10,16,26,.55)}
.dlgbox{padding:18px 20px;display:grid;gap:14px;max-height:86vh;overflow:auto}
.dlghead{display:flex;justify-content:space-between;align-items:center;gap:10px}
.dlgbox h2{font-family:var(--display);font-size:1.5rem;margin:0}
.dlgbox h3{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:0 0 6px}
.dlgx{border:0;background:none;color:var(--muted);font-size:1.2rem;cursor:pointer}
.dlgsub{margin:0;color:var(--muted);font-size:.88rem}
.mine{display:grid;gap:0}
.dchip{display:inline-flex;align-items:center;gap:6px;background:var(--accent);color:var(--surface);border-radius:999px;padding:5px 6px 5px 12px;font-size:.86rem;font-weight:600}
.dchip button{border:0;background:rgba(255,255,255,.25);color:inherit;border-radius:50%;width:22px;height:22px;cursor:pointer;font-size:.75rem}
.dsearch{width:100%;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg)}
.dres,.dall>div{display:grid;gap:4px;margin-top:6px}
.dgrp{font-size:.72rem;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-top:8px}
.ditem{display:flex;justify-content:space-between;align-items:center;gap:10px;width:100%;text-align:left;font:inherit;font-size:.92rem;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);cursor:pointer}
.ditem:hover{border-color:var(--accent)}
.ditem .dact{font-size:.8rem;font-weight:600;color:var(--accent);white-space:nowrap}
.ditem.on{border-color:var(--good)}.ditem.on .dact{color:var(--good)}
.dall summary{cursor:pointer;color:var(--accent);font-weight:600;margin-top:8px}
.dempty{margin:0;color:var(--muted);font-size:.88rem}
.dempty a{color:var(--accent)}
.dbest{border:1px solid var(--line);border-radius:8px;padding:10px 12px;display:grid;gap:6px;background:var(--bg)}
.dbt{font-size:.95rem}
.dexp{display:grid;gap:3px;font-size:.86rem}
details.dbest>summary{cursor:pointer;list-style-position:inside}
details.dbest[open]>summary{margin-bottom:6px}
.ditemw{display:grid;gap:2px;margin-bottom:6px}
.doffer{margin:-2px 0 6px 10px;font-size:.84rem}
.doffer summary{cursor:pointer;color:var(--accent);font-weight:600;font-size:.8rem}
.doffer ul{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:8px}
.doffer li{display:grid;gap:2px;border-left:3px solid var(--line);padding-left:8px}
.doffer a{color:var(--accent);font-size:.8rem}
.dparc>ul{gap:4px}.dparc li{border-left:0;padding-left:0;display:block}
.dmore{display:grid;gap:8px;margin-top:8px;font-size:.86rem}
.dmh{font-weight:700;font-size:.8rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-top:4px}
.dmi{display:grid;gap:3px;border-left:3px solid var(--good,#1d8a4a);padding:2px 0 2px 10px}
.dgain{color:var(--good,#1d8a4a)}
.dadd{font:inherit;font-size:.8rem;font-weight:600;border:1px solid var(--line);background:var(--surface);color:var(--accent);border-radius:999px;padding:3px 10px;cursor:pointer}
.dmi a{color:var(--accent);font-size:.8rem}
.dexp a{color:var(--accent)}
.dlim{color:var(--muted);font-size:.8rem}
.daviso{display:block;color:#b45f00;font-size:.82rem;font-weight:600}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .daviso{color:#ffb454}}
:root[data-theme="dark"] .daviso{color:#ffb454}
.dst{font-size:.7rem;border-radius:999px;padding:1px 8px;background:var(--accent-soft);color:var(--accent)}.dst.warn{background:#d97a00;color:#fff}
.dlgact{display:flex;gap:8px}
details.discd{margin:0 12px 8px 82px;font-size:.84rem}
details.discd summary{cursor:pointer;color:var(--good);font-weight:600}
details.discd .dexp{margin-top:6px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
@media (max-width:480px){details.discd{margin-left:12px}}`;
      document.head.appendChild(s);
    }
  };
  document.addEventListener("click",e=>{const b=e.target.closest("[data-dadd]");if(b){e.preventDefault();D.addMany(b.dataset.dadd.split(","))}});
  window.Discounts=D;
})();
