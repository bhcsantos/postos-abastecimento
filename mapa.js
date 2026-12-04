/* Fundo dos mapas.
   Usa o mapa de Portugal continental da Protomaps (dados do OpenStreetMap), num só ficheiro guardado no nosso
   Cloudflare R2 e servido pelo Worker postos-mapas (ver cloudflare/LEIA-ME-mapas.md). Tem modo escuro próprio.
   Se esse ficheiro não responder (ainda não existe, ou falha), usa os mosaicos do OpenStreetMap, como antes. */
(function(){
  const ATIVO=false; // passa a true quando o ficheiro estiver no R2 e o Worker montado (ver o LEIA-ME)
  const PM="https://postos-mapas.bhcsantos.workers.dev/portugal.pmtiles";
  const LIB="https://cdn.jsdelivr.net/npm/protomaps-leaflet@5.1.0/dist/protomaps-leaflet.js";
  const ATR='© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">colaboradores do OpenStreetMap</a>';
  let pronto=null;
  /* O ficheiro existe e a biblioteca carregou? (no máximo 2,5 s; depois fica o OpenStreetMap) */
  function verificar(){
    if(pronto)return pronto;
    if(!ATIVO)return pronto=Promise.resolve(false);
    const ficheiro=fetch(PM,{headers:{Range:"bytes=0-126"}}).then(r=>r.status===206||r.ok).catch(()=>false);
    const lib=window.protomapsL?Promise.resolve(true):new Promise(ok=>{const s=document.createElement("script");s.src=LIB;s.onload=()=>ok(!!window.protomapsL);s.onerror=()=>ok(false);document.head.appendChild(s)});
    const tempo=new Promise(ok=>setTimeout(()=>ok(false),2500));
    return pronto=Promise.race([Promise.all([ficheiro,lib]).then(([a,b])=>a&&b),tempo]);
  }
  window.fundoMapa=function(map){
    let camada=null;
    if(map.options.maxZoom==null)map.setMaxZoom(19); // os grupos de postos precisam já do zoom máximo (a camada só chega depois)
    const osm=()=>{camada=L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:ATR}).addTo(map)};
    verificar().then(ok=>{
      if(!ok){osm();return}
      const escuro=matchMedia("(prefers-color-scheme: dark)");
      const por=()=>{
        const nova=protomapsL.leafletLayer({url:PM,flavor:escuro.matches?"dark":"light",lang:"pt",maxDataZoom:15,maxZoom:19,
          attribution:ATR+' · <a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a>'});
        nova.addTo(map);if(camada)map.removeLayer(camada);camada=nova;
        map.getContainer().classList.add("pm"); // o mapa já tem modo escuro: sem o filtro que inverte as cores
      };
      por();escuro.addEventListener?.("change",por);
    });
  };
})();
