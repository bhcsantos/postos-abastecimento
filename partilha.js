/* Partilhar (posto mais barato, ficha de um posto, abastecimento, recomendar o site).
   No telemóvel abre a janela de partilha do sistema (WhatsApp, Messenger, SMS…); no computador mostra uma
   pequena caixa com WhatsApp, Facebook, Telegram, email e "Copiar". Não guarda nem envia nada para o site.
   Com sessão iniciada, junta ao link o código de convite da pessoa (?amigo=), para contar os amigos que criam conta. */
(function () {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let caixa = null;
  function fechar() { if (caixa) { caixa.remove(); caixa = null; document.removeEventListener("keydown", tecla) } }
  function tecla(e) { if (e.key === "Escape") fechar() }
  async function copiar(t) {
    try { await navigator.clipboard.writeText(t); return true } catch (e) {
      const a = document.createElement("textarea"); a.value = t; a.style.position = "fixed"; a.style.opacity = "0"; document.body.appendChild(a); a.select();
      let ok = false; try { ok = document.execCommand("copy") } catch (e2) { } a.remove(); return ok
    }
  }
  function mostrar({ titulo, texto, url }) {
    fechar();
    const tudo = texto + "\n" + url, u = encodeURIComponent(url), t = encodeURIComponent(texto), tt = encodeURIComponent(tudo);
    const ops = [
      ["WhatsApp", "https://wa.me/?text=" + tt],
      ["Facebook", "https://www.facebook.com/sharer/sharer.php?u=" + u],
      ["Telegram", "https://t.me/share/url?url=" + u + "&text=" + t],
      ["Email", "mailto:?subject=" + encodeURIComponent(titulo || "") + "&body=" + tt]];
    caixa = document.createElement("div");
    caixa.className = "partilha-fundo";
    caixa.innerHTML = `<style>
.partilha-fundo{position:fixed;inset:0;z-index:9999;background:rgba(10,16,26,.45);display:grid;place-items:center;padding:16px}
.partilha-cx{background:var(--surface,#fff);color:var(--fg,#14202e);border:1px solid var(--line,#d9dfe7);border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,.25);width:min(100%,380px);padding:16px;display:grid;gap:12px;font:inherit}
.partilha-cx h2{margin:0;font-size:1.1rem}.partilha-cx p{margin:0;font-size:.9rem;color:var(--muted,#5b6878);white-space:pre-line;overflow-wrap:anywhere}
.partilha-ops{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.partilha-ops a,.partilha-ops button{font:inherit;font-weight:600;text-align:center;padding:10px;border-radius:10px;border:1px solid var(--line,#d9dfe7);background:var(--bg,#f3f5f8);color:var(--fg,#14202e);text-decoration:none;cursor:pointer}
.partilha-ops a:hover,.partilha-ops button:hover{border-color:var(--accent,#1f4fa8)}
.partilha-fim{justify-self:end;font:inherit;background:none;border:0;color:var(--accent,#1f4fa8);font-weight:600;cursor:pointer;padding:6px}
</style><div class="partilha-cx" role="dialog" aria-modal="true" aria-label="Partilhar"><h2>📤 Partilhar</h2><p>${esc(tudo)}</p>
<div class="partilha-ops">${ops.map(([n, h]) => `<a href="${esc(h)}" target="_blank" rel="noopener">${n}</a>`).join("")}<button type="button" data-copiar style="grid-column:1/-1">📋 Copiar texto e ligação</button></div>
<button type="button" class="partilha-fim">Fechar</button></div>`;
    caixa.addEventListener("click", e => { if (e.target === caixa || e.target.classList.contains("partilha-fim")) fechar() });
    caixa.querySelector("[data-copiar]").onclick = async e => { e.target.textContent = (await copiar(tudo)) ? "✓ Copiado" : "Não foi possível copiar" };
    document.body.appendChild(caixa); document.addEventListener("keydown", tecla);
    caixa.querySelector(".partilha-ops a").focus();
  }
  async function enviar(d) {
    /* Com sessão iniciada, os links do site levam o código de convite (?amigo=): quem criar conta por eles conta como amigo convidado */
    try {
      const A = window.Account, u = new URL(d.url, location.href);
      if (A && A.user && u.origin === location.origin && !u.searchParams.has("amigo")) { u.searchParams.set("amigo", A.user.uid); d = { ...d, url: u.href } }
    } catch (e) { }
    const tel = matchMedia("(pointer:coarse)").matches;
    if (navigator.share && tel) {
      try { await navigator.share({ title: d.titulo, text: d.texto, url: d.url }); return } catch (e) { if (e && e.name === "AbortError") return }
    }
    mostrar(d);
  }
  window.Partilha = { enviar, fechar };
})();
