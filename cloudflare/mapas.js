// Worker "postos-mapas": serve o mapa de Portugal (portugal.pmtiles) guardado no Cloudflare R2.
// O site lê só os bocados de que precisa (pedidos "Range"). Cada bocado fica 1 dia na cache do Cloudflare,
// para poupar leituras ao R2. Só responde ao site autorizado (e a localhost, para testes).
//
// Ligação ao R2: em Settings → Bindings → R2 bucket, nome da variável MAPAS, bucket postos-mapas.

const PERMITIDOS = ["https://bhcsantos.github.io", "https://enchemais.pt", "https://www.enchemais.pt"];
const FICHEIRO = "portugal.pmtiles";

// Versão do ficheiro (ETag), guardada 10 minutos: entra na chave da cache, para que um mapa novo
// (enviado de 6 em 6 meses) não se misture com bocados do anterior que ainda estejam em cache.
let versao = null, versaoEm = 0;
async function etagAtual(env) {
  if (!versao || Date.now() - versaoEm > 600000) {
    const h = await env.MAPAS.head(FICHEIRO);
    versao = h ? h.httpEtag : null; versaoEm = Date.now();
  }
  return versao;
}

function cors(origin) {
  const ok = PERMITIDOS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return ok ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, If-Match",
    "Access-Control-Expose-Headers": "ETag, Content-Range, Content-Length, Accept-Ranges",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  } : null;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get("Origin") || "";
    const c = cors(origin);
    if (req.method === "OPTIONS") return new Response(null, { status: c ? 204 : 403, headers: c || {} });
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Método não permitido", { status: 405 });
    if (url.pathname !== "/" + FICHEIRO) return new Response("Não encontrado", { status: 404 });
    if (origin && !c) return new Response("Origem não autorizada", { status: 403 });

    const range = req.headers.get("Range") || "";
    if (range && !/^bytes=\d+-\d+$/.test(range)) return new Response("Range inválido", { status: 416 });
    const etag = await etagAtual(env);
    if (!etag) return new Response("Mapa ainda não enviado", { status: 404, headers: c || {} });
    const chave = new Request(`${url.origin}/${FICHEIRO}?v=${encodeURIComponent(etag)}&r=${encodeURIComponent(range)}`);
    const cache = caches.default;
    let res = await cache.match(chave);
    if (!res) {
      const obj = await env.MAPAS.get(FICHEIRO, range ? { range: req.headers } : {});
      if (!obj) return new Response("Mapa ainda não enviado", { status: 404, headers: c || {} });
      const h = new Headers();
      obj.writeHttpMetadata(h);
      h.set("ETag", obj.httpEtag);
      h.set("Accept-Ranges", "bytes");
      h.set("Cache-Control", "public, max-age=86400");
      let status = 200;
      if (range && obj.range) {
        const ini = obj.range.offset, fim = ini + obj.range.length - 1;
        h.set("Content-Range", `bytes ${ini}-${fim}/${obj.size}`);
        h.set("Content-Length", String(obj.range.length));
        status = 206;
      } else {
        h.set("Content-Length", String(obj.size));
      }
      if (!range) { // o ficheiro inteiro (centenas de MB): passa direto, sem cache
        const out = new Response(req.method === "HEAD" ? null : obj.body, { status, headers: h });
        if (c) for (const [k, v] of Object.entries(c)) out.headers.set(k, v);
        return out;
      }
      // A cache do Cloudflare não guarda respostas 206: guarda-se como 200 com a chave do bocado pedido
      const corpo = await obj.arrayBuffer();
      ctx.waitUntil(cache.put(chave, new Response(corpo, { status: 200, headers: h })));
      res = new Response(corpo, { status, headers: h });
    } else if (range) {
      res = new Response(res.body, { status: 206, headers: res.headers });
    }
    const out = new Response(req.method === "HEAD" ? null : res.body, res);
    if (c) for (const [k, v] of Object.entries(c)) out.headers.set(k, v);
    return out;
  },
};
