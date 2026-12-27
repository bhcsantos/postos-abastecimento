/* Leitor de talões (talao.js): textos de talões verdadeiros, sem dados pessoais.
   Correr: node tests/talao.js */
const {lerTalao,pontosNome,limparKm,fuelLinha}=require("../talao.js");
let erros=0;
const ver=(nome,tem,quer)=>{const a=JSON.stringify(tem),b=JSON.stringify(quer);if(a!==b){erros++;console.error(`ERRO ${nome}: deu ${a}, devia dar ${b}`)}};
const so=(r,ks)=>Object.fromEntries(ks.map(k=>[k,r[k]]));

/* Plenergy: "EUR/L" e "Litros" em linhas seguidas, "SP95+" e a conta do ISP no meio */
const PLENERGY=`PLENERGY
PLENERGY PORT, UNIPESSOAL LDA
MATOSINHOS I
Av. Da Boavista n. 1837
4100-137 PORTO
PORTO Venta por Aceptador
Data : 2026-12-26 13:48
Bomba : 5
Produto :E5-SP95+
EUR/L : 1,779
Litros : 35,95
EUR Total C/IVA: 63,96
Valores Incluidos:
Imp. Prod. Petroliferos(ISP) 0,634
E/L
ISP = 0,634E/L * 35,95L = 22,79
E
Sobrecusto Biocombustivel 0,0679E/L
Emissão de CO2 (kgCO2eq/L) 1,9
Energia: Fossil-87,00% Renovavel-13,
00%
Total pago : 63,96 Euros
Total de Reducao ISP+IVA: 22,79
Totais de Taxas sobre combustivei
s
Imp. Valor Acrescentado(IVA) 11,96E
Imp. Prod. Petroliferos(ISP) 22,79E
EUR Total S/IVA: 52,00E
TAXA IVA: 23,00%`;
const CERTO={litros:35.95,preco:1.779,total:63.96,data:"2026-12-26",fuel:3205,marca:"PLENERGY",coerente:true};
ver("Plenergy",so(lerTalao(PLENERGY),Object.keys(CERTO)),CERTO);
/* a mesma foto mal lida: sem o nome da marca, sem o número dos litros; a marca vem do NIF no QR e os litros da conta do ISP */
const MAL="Produto :E5-SP95+\nEUR/L ! : 9\nitros 195\nEUR Total C/IVA: 63,96\nE/L\nISP = B,634E/L 4 35,95 = 22,79\nLitros : 3 195\nTotal pago : 63,96 Euros";
ver("Plenergy mal lido",so(lerTalao(MAL,{nif:"516697030",total:63.96}),["litros","preco","total","fuel","marca"]),{litros:35.95,preco:1.779,total:63.96,fuel:3205,marca:"PLENERGY"});
ver("Plenergy lido na página",so(lerTalao("PLENERGY\nProduto ;E5-SP9S5+\nEUR/L 7\nLitros ; 3885\nEUR Total C/IVA: 63,96\nSP = B,634E/L * 35,951= 22,79\nTotal pago : 63,96 Euros"),["litros","preco","total","fuel","marca"]),{litros:35.95,preco:1.779,total:63.96,fuel:3205,marca:"PLENERGY"});
/* leituras que já funcionavam e têm de continuar */
ver("litros com unidade",so(lerTalao("GALP\nGASOLEO SIMPLES\n40,00 L x 1,700 EUR/L\nTOTAL 68,00 EUR"),["litros","preco","total","fuel","marca"]),{litros:40,preco:1.7,total:68,fuel:2101,marca:"GALP"});
ver("unidade na linha de baixo",lerTalao("GASOLINA 95\n30,50\nLITROS\nTOTAL 52,00 EUR").litros,30.5);
for(const [l,f] of [["E5-SP95+",3205],["E5-SP95",3201],["GASOLINA 95",3201],["GASOLEO A+",2105],["DIESEL+",2105],["GASOLEO A",2101],["E5-SP98+",3405]])ver(l,fuelLinha(l),f);
/* Plenergy: o posto vem da linha do nome, mesmo com o número ou uma letra mal lidos */
for(const [l,n,p] of [["MATOSINHOS I","PLENERGY -  MATOSINHOS I",10],["MATOSINHOS |","PLENERGY -  MATOSINHOS I",10],["MAT0SINHOS l","PLENERGY -  MATOSINHOS I",10],["MATOSINHOS","PLENERGY -  MATOSINHOS I",6],
  ["VILA NOVA DE GAIA III","PLENERGY - VILA NOVA DE GAIA III",10],["VILA NOVA DE GAIA |||","PLENERGY - VILA NOVA DE GAIA III",10],["VILA NOVA DE GAIA III","PLENERGY - VILA NOVA DE GAIA I",0],["PACOS DE FERREIRA I","PLENERGY - PAÇOS DE FERREIRA I",10],
  ["SANTA MARIA DA FEIRA","PLENERGY - SANTA MARIA DA FEIRA",10],["MATOS ÍNHOS 1","PLENERGY -  MATOSINHOS I",10],["ATOSINHOS |","PLENERGY -  MATOSINHOS I",10],["MATOS INHOS II","PLENERGY -  MATOSINHOS I",0],["4100-137 PORTO","PLENERGY -  MATOSINHOS I",0]])ver(l+" / "+n,pontosNome("PLENERGY PORT, UNIPESSOAL LDA\n"+l+"\nAv. X n. 1",n),p);
/* km do painel com décimas ou com ponto dos milhares */
for(const [t,k] of [["116075.6 km","116075"],["116075,6","116075"],["116075. 6 km","116075"],["116.075 km","116075"],["116 075","116 075"]])ver("km "+t,limparKm(t).replace(/km/,"").trim(),k);

if(erros){console.error(`${erros} erro(s) no leitor de talões.`);process.exit(1)}
console.log("Leitor de talões certo.");
