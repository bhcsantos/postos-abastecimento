/* Contas de utilizador (Firebase): login com Google ou email/palavra-passe, perfis, favoritos,
   locais, alertas e pedidos de funcionalidades. As preferências também ficam no navegador,
   por isso o site funciona sem conta; com conta, sincronizam entre dispositivos. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signOut, deleteUser, updateProfile,
  setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import "./planos.js"; // window.Planos: contas dos planos e extras
import { getFirestore, doc, getDoc, setDoc, deleteDoc, addDoc, collection, serverTimestamp, query, where,
  getDocs, orderBy, limit, updateDoc, runTransaction, arrayUnion, arrayRemove, deleteField, writeBatch } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Configuração pública da aplicação web (não é um segredo: a proteção está nas regras do Firestore)
const firebaseConfig = {
  apiKey: "AIzaSyA-5-wMzon_8dbas0BMYebbf8q58a16fxk",
  authDomain: "bhcsantos-postos-abastecimento.firebaseapp.com",
  projectId: "bhcsantos-postos-abastecimento",
  storageBucket: "bhcsantos-postos-abastecimento.firebasestorage.app",
  messagingSenderId: "299249541585",
  appId: "1:299249541585:web:2972248ef175c69fb2c0f0"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app); auth.languageCode = "pt";
const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});

const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
/* Dados que podem vir de outra conta (família, carro recebido, ficheiro importado): tira o que serviria para meter código
   na página (< > " e endereços javascript:). Datas do Firestore e outros objetos especiais ficam como estão. */
const limpo = v => typeof v === "string" ? (/^\s*(javascript|vbscript|data):/i.test(v) ? "" : v.replace(/[<>"]/g, ""))
  : Array.isArray(v) ? v.map(limpo)
  : v && typeof v === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(v)) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [limpo(k), limpo(x)]))
  : v;
const idCerto = d => !/[<>"]/.test(d.id);
/* Um abastecimento: além disso, os números têm de ser números e a data uma data */
const limpoFill = f => {
  const x = limpo(f);
  for (const k of ["km", "litros", "precoLitro", "total", "desconto", "saldoUsado"]) if (k in x && typeof x[k] !== "number") x[k] = null;
  if (!/^\d{4}-\d\d-\d\d/.test(x.data || "")) x.data = "2000-01-01";
  return x;
};
/* Aberta a partir de uma notificação (?msg=<mensagem>): guarda o número, para a marcar como lida, e limpa o endereço */
const msgAberta = (() => { try { const u = new URL(location.href), m = u.searchParams.get("msg"); if (!m) return null; u.searchParams.delete("msg"); history.replaceState(null, "", u.pathname + u.search + u.hash); return /^[a-z0-9]{1,40}$/.test(m) ? m : null } catch (e) { return null } })();
const uidShort = () => Math.random().toString(36).slice(2, 9);
const ERR = {
  "auth/invalid-credential": "Email ou palavra-passe errados.",
  "auth/wrong-password": "Email ou palavra-passe errados.",
  "auth/user-not-found": "Não existe nenhuma conta com este email.",
  "auth/email-already-in-use": "Já existe uma conta com este email. Entre com ela ou recupere a palavra-passe.",
  "auth/weak-password": "A palavra-passe tem de ter pelo menos 6 caracteres.",
  "auth/invalid-email": "O email não parece válido.",
  "auth/popup-closed-by-user": "A janela da Google foi fechada antes de terminar.",
  "auth/popup-blocked": "O navegador bloqueou a janela da Google. Permita janelas para este site e tente de novo.",
  "auth/requires-recent-login": "Por segurança, saia e volte a entrar antes de apagar a conta.",
  "auth/user-disabled": "Esta conta está bloqueada. Se acha que é um engano, escreva para ola@enchemais.pt.",
  "auth/too-many-requests": "Demasiadas tentativas. Espere uns minutos e tente de novo.",
  "auth/network-request-failed": "Sem ligação à internet. Verifique a rede e tente de novo.",
  "permission-denied": "O site ainda não tem permissão para guardar dados. O dono do site tem de publicar as regras do Firestore."
};
const msg = e => ERR[e?.code] || (e?.message ? `Não foi possível concluir: ${e.message}` : "Não foi possível concluir. Tente de novo.");

function localSnapshot() {
  const r = k => { try { return JSON.parse(localStorage.getItem(k)) } catch (e) { return null } };
  const fuel = r("pp-fuel") || 2101, desc = r("pp-descontos") || { programas: [], condicoes: [] }, ev = r("ev-f") || {};
  return {
    perfis: [
      { id: uidShort(), nome: "O meu carro", tipo: "combustivel", combustivel: fuel, deposito: null, consumo: null, descontos: desc },
      ...(ev.conn && ev.conn.length ? [{ id: uidShort(), nome: "O meu elétrico", tipo: "eletrico", fichas: ev.conn, potenciaMin: ev.pow || 0, bateria: null, consumo: null }] : [])
    ],
    percurso: r("route-v1") || []
  };
}

const A = {
  user: null, data: null, ready: null, _subs: [], _t: null,
  on(fn) { this._subs.push(fn); fn(this) },
  emit() { this._subs.forEach(f => { try { f(this) } catch (e) { console.error(e) } }); this.renderBadge(); this.applyProfile() },
  profile() { const d = this.data; if (!d || !d.perfis) return null; return d.perfis.find(p => p.id === d.perfilAtivo) || d.perfis[0] || null },
  isAdminPage: false,
  limpo,

  async loadUser(u) {
    this.user = u; this.loaded = true; this._admin = false; this._novosT = 0;
    if (!u) { this.data = null; this.emit(); return }
    try {
      const ref = doc(db, "users", u.uid), snap = await getDoc(ref);
      if (snap.exists()) this.data = limpo(snap.data());
      else {
        const s = localSnapshot();
        this.data = { nome: u.displayName || "", perfis: s.perfis, perfilAtivo: s.perfis[0].id, favoritos: [], locais: {}, alertas: [], percurso: s.percurso, emailAlertas: true, criado: serverTimestamp(), atualizado: serverTimestamp() };
        /* Veio pelo link de um amigo (?amigo=<uid>, nos últimos 30 dias): fica registado quem convidou (só agora, ao criar a conta) */
        try { const am = JSON.parse(localStorage.getItem("amigo") || "null"); if (am && am.uid && am.uid !== u.uid && Date.now() - am.t < 30 * 864e5) this.data.convidadoPor = am.uid; localStorage.removeItem("amigo") } catch (e) {}
        try { await setDoc(ref, this.data) }
        catch (e) { if (!this.data.convidadoPor) throw e; delete this.data.convidadoPor; await setDoc(ref, this.data) } // regras antigas: cria a conta sem o convite
      }
      // percurso: se o da conta estiver vazio e o do navegador não, fica o do navegador
      if (window.Route) {
        if ((this.data.percurso || []).length) { Route.list = this.data.percurso; try { localStorage.setItem("route-v1", JSON.stringify(Route.list)) } catch (e) {} Route.render(); Route.onchange && Route.onchange() }
        else if (Route.list.length) this.save({ percurso: Route.list });
      }
      this.error = null;
    } catch (e) {
      this.error = msg(e); console.error(e);
      /* conta bloqueada pela administração: diz porquê em vez de um erro técnico */
      if (e?.code === "permission-denied") try { if ((await getDoc(doc(db, "bloqueios", u.uid))).exists()) { this.data = null; this.error = ERR["auth/user-disabled"] } } catch (x) {}
    }
    if (this.data) { this.aplicarTransferencias(); await this.loadPlano(); await this.loadFamilia(); await this.loadTransferencias(); await this.loadReclamacoes() }
    this.emit();
    if (this.data) this.reservarMatriculas();
  },
  /* Guarda alterações na conta (com um pequeno atraso para juntar várias) */
  save(patch, now = false) {
    if (!this.user || !this.data) return Promise.resolve();
    Object.assign(this.data, patch);
    const grava = { ...patch }; if (grava.perfis) grava.perfis = grava.perfis.filter(p => !p.partilhado); // os carros partilhados são do Master
    if (patch.perfis && this.famPapel === "master") this.syncFamilia();
    const go = () => setDoc(doc(db, "users", this.user.uid), { ...grava, atualizado: serverTimestamp() }, { merge: true }).catch(e => { this.error = msg(e); console.error(e) });
    clearTimeout(this._t);
    if (now) return go();
    this._t = setTimeout(go, 600); return Promise.resolve();
  },
  setProfiles(perfis, ativo) { this.save({ perfis, perfilAtivo: ativo ?? this.data.perfilAtivo }, true); this.emit() },
  switchProfile(id) { this.save({ perfilAtivo: id }, true); this.emit() },
  applyProfile() {
    const p = this.profile();
    /* Cartões de desconto: são da pessoa, não do carro. Ficam iguais em todos os perfis da conta.
       Se a conta ainda não tem cartões mas este navegador tem, os do navegador passam para a conta (nunca se apagam). */
    if (window.Discounts && this.data && this.user) {
      const all = (this.data.perfis || []).map(x => (x.descontos && x.descontos.programas) || []);
      const conta = [...new Set(all.flat())];
      const local = Discounts.prefs.programas || [];
      if (conta.length) { if (JSON.stringify([...conta].sort()) !== JSON.stringify([...local].sort())) Discounts.setPrefs({ programas: conta }) }
      else if (local.length) this.saveDiscounts(local);
    }
    /* depósito do veículo escolhido: descontos com mínimo (ex.: 40 €) que não cabem não contam */
    if (window.Discounts && Discounts.setTanque) Discounts.setTanque(p && p.tipo !== "eletrico" ? p.deposito : null);
    if (typeof window.onProfile === "function") window.onProfile(p);
  },

  /* Grava os cartões de desconto em todos os perfis (são da pessoa, não do carro) */
  saveDiscounts(programas) {
    if (!this.data) return;
    (this.data.perfis || []).forEach(x => { x.descontos = { programas: [...programas], condicoes: [] } });
    this.save({ perfis: this.data.perfis });
  },
  /* Favoritos: {k:"fuel"|"ev", id, t, sub, lat, lng} */
  isFav(k, id) { return !!(this.data && (this.data.favoritos || []).some(f => f.k === k && f.id === id)) },
  toggleFav(item) {
    if (!this.user) { location.href = "conta.html?voltar=" + encodeURIComponent(location.pathname.split("/").pop() + location.search); return }
    const f = this.data.favoritos || [];
    this.save({ favoritos: this.isFav(item.k, item.id) ? f.filter(x => !(x.k === item.k && x.id === item.id)) : [...f, item] }, true);
    this.emit();
  },
  /* Alertas de preço: {id, posto, nome, combustivel, fuelId, limite} */
  setAlert(a) { const l = (this.data.alertas || []).filter(x => !(x.posto === a.posto && x.fuelId === a.fuelId)); if (a.limite) l.push(a); this.save({ alertas: l }, true); this.emit() },

  async loginGoogle() { return signInWithPopup(auth, new GoogleAuthProvider()) },
  async loginEmail(email, pass) { return signInWithEmailAndPassword(auth, email, pass) },
  async signupEmail(nome, email, pass) {
    const c = await createUserWithEmailAndPassword(auth, email, pass);
    if (nome) await updateProfile(c.user, { displayName: nome });
    sendEmailVerification(c.user).catch(() => {});
    return c;
  },
  async reset(email) { return sendPasswordResetEmail(auth, email) },
  async logout() { await signOut(auth) },
  async deleteAccount() {
    const u = this.user; if (!u) return;
    const mine = await getDocs(query(collection(db, "pedidos"), where("uid", "==", u.uid))).catch(() => null);
    if (mine) for (const d of mine.docs) await deleteDoc(d.ref).catch(() => {});
    const ab = await getDocs(collection(db, "users", u.uid, "abastecimentos")).catch(() => null);
    if (ab) for (const d of ab.docs) await deleteDoc(d.ref).catch(() => {});
    const ms = await getDocs(collection(db, "users", u.uid, "mensagens")).catch(() => null);
    if (ms) for (const d of ms.docs) await deleteDoc(d.ref).catch(() => {});
    await deleteDoc(doc(db, "codigos", u.uid)).catch(() => {});
    if (this.data?.calendario?.token) await deleteDoc(doc(db, "calendarios", this.data.calendario.token)).catch(() => {});
    if (this.famPapel === "master") await this.apagarFamilia().catch(() => {});
    if (this.famPapel === "membro") await this.sairFamilia().catch(() => {});
    for (const p of (this.data?.perfis || []).filter(x => !x.partilhado)) await this.libertarMatricula(p.matricula);
    await deleteDoc(doc(db, "users", u.uid));
    await deleteUser(u);
    ["pp-descontos", "route-v1"].forEach(k => { try { localStorage.removeItem(k) } catch (e) {} });
  },
  /* ---------- Calendário subscrito dos lembretes (calendarios/{token}; o Worker serve-o em /cal/{token}.ics) ----------
     O link é secreto (24 bytes ao acaso) e só deste utilizador. A página grava logo o conteúdo; o servidor (a cada 30 min)
     volta a gerá-lo, também quando o Master muda um carro partilhado. calendario: {token, fora: [ids de carros deixados de fora]} */
  CAL_BASE: "https://mobie-proxy.bhcsantos.workers.dev/cal/",
  calURL() { const t = this.data?.calendario?.token; return t ? this.CAL_BASE + t + ".ics" : null },
  _novoToken() { const b = crypto.getRandomValues(new Uint8Array(24)); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") },
  async calAtivar() {
    const ant = this.data.calendario || {};
    await this.save({ calendario: { token: this._novoToken(), fora: ant.fora || [] } }, true);
    if (ant.token) await deleteDoc(doc(db, "calendarios", ant.token)).catch(() => {});
    this._calUlt = null; await this.calPublicar(); this.emit();
  },
  async calDesligar() {
    const t = this.data.calendario?.token;
    await this.save({ calendario: null }, true);
    if (t) await deleteDoc(doc(db, "calendarios", t)).catch(() => {});
    this._calUlt = null; this.emit();
  },
  async calCarro(id, incluir) {
    const c = { ...(this.data.calendario || {}) }, f = new Set(c.fora || []);
    incluir ? f.delete(id) : f.add(id); c.fora = [...f];
    await this.save({ calendario: c }, true); await this.calPublicar();
  },
  /* grava o conteúdo atual (só se mudou desde a última vez nesta página) */
  async calPublicar() {
    const c = this.data?.calendario, L = window.Lembretes;
    if (!c?.token || !L?.calendario) return;
    const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    const ics = L.calendario(this.data.perfis || [], { hoje, fora: c.fora, tipos: this.data.lembretes || {} });
    if (ics === this._calUlt) return;
    this._calUlt = ics;
    await setDoc(doc(db, "calendarios", c.token), { uid: this.user.uid, ics, atualizado: serverTimestamp() }).catch(e => { this._calUlt = null; console.error(e) });
  },
  /* Código pessoal das faturas por email (criado pelo servidor até 15 minutos depois de criar a conta) */
  async invoiceCode() {
    if (!this.user) return null;
    const s = await getDoc(doc(db, "codigos", this.user.uid)).catch(() => null);
    return s && s.exists() ? s.data().codigo || null : null;
  },
  async exportData() {
    const u = this.user; if (!u) return null;
    const pedidos = await getDocs(query(collection(db, "pedidos"), where("uid", "==", u.uid))).then(s => s.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []);
    const abastecimentos = await this.listFills().catch(() => []);
    return { conta: { uid: u.uid, email: u.email, nome: u.displayName, criada: u.metadata.creationTime }, preferencias: this.data, pedidos, abastecimentos, mensagens: await this.mensagens().catch(() => []) };
  },
  /* Abastecimentos registados (users/{uid}/abastecimentos): km, litros, preço por litro, total, posto, perfil */
  /* Os abastecimentos de um carro partilhado em família ficam na conta do Master (users/{master}/abastecimentos, com "por" = quem registou) */
  _donos: new Map(),
  donoDe(perfilId) { const p = (this.data?.perfis || []).find(x => x.id === perfilId); return p && p.partilhado ? p.dono : this.user.uid },
  async listFills() {
    if (!this.user) return [];
    const s = await getDocs(query(collection(db, "users", this.user.uid, "abastecimentos"), orderBy("data", "desc")));
    const l = s.docs.filter(idCerto).map(d => ({ id: d.id, ...limpoFill(d.data()) }));
    this._donos = new Map(l.map(f => [f.id, this.user.uid]));
    for (const p of (this.data?.perfis || []).filter(x => x.partilhado)) {
      const r = await getDocs(query(collection(db, "users", p.dono, "abastecimentos"), where("perfil", "==", p.id))).catch(e => { console.error(e); return null });
      if (r) r.docs.filter(idCerto).forEach(d => { this._donos.set(d.id, p.dono); l.push({ id: d.id, ...limpoFill(d.data()) }) });
    }
    return l.sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
  },
  async addFill(x) {
    const dono = this.donoDe(x.perfil);
    return addDoc(collection(db, "users", dono, "abastecimentos"), { ...x, ...(dono !== this.user.uid ? { por: this.user.uid } : {}), criado: serverTimestamp() });
  },
  async updateFill(id, x) {
    const de = this._donos.get(id) || this.user.uid, para = "perfil" in x ? this.donoDe(x.perfil) : de;
    if (de === para) return updateDoc(doc(db, "users", de, "abastecimentos", id), x);
    /* mudou para um carro de outra conta (ex.: fatura por email de um carro partilhado): passa o registo para lá */
    const ref = doc(db, "users", de, "abastecimentos", id), s = await getDoc(ref);
    const novo = { ...s.data(), ...x }; delete novo.por; if (para !== this.user.uid) novo.por = this.user.uid;
    const r = await addDoc(collection(db, "users", para, "abastecimentos"), novo);
    await deleteDoc(ref); this._donos.delete(id); this._donos.set(r.id, para); return r;
  },
  /* exportar / importar um carro: abastecimentos de um perfil (de quem for o dono) e escrita em lote na conta */
  async fillsDoPerfil(pid) {
    const s = await getDocs(query(collection(db, "users", this.donoDe(pid), "abastecimentos"), where("perfil", "==", pid)));
    return s.docs.map(d => limpoFill(d.data())).sort((a, b) => String(a.data || "").localeCompare(String(b.data || "")));
  },
  async importarFills(pid, lista) {
    const OK = ['data', 'km', 'litros', 'precoLitro', 'total', 'desconto', 'combustivel', 'posto', 'esperado', 'cheio', 'nota', 'pendente', 'origem', 'avisos', 'saldoUsado'];
    const col = collection(db, "users", this.user.uid, "abastecimentos");
    for (let i = 0; i < lista.length; i += 400) {
      const b = writeBatch(db);
      for (const f of lista.slice(i, i + 400)) { const x = { perfil: pid, criado: serverTimestamp() }; for (const k of OK) if (f[k] !== undefined) x[k] = f[k]; b.set(doc(col), x) }
      await b.commit();
    }
    return lista.length;
  },
  /* apaga todos os abastecimentos de um carro (ao apagar o perfil): em lotes de 400 */
  async apagarFillsDoPerfil(pid) {
    const s = await getDocs(query(collection(db, "users", this.user.uid, "abastecimentos"), where("perfil", "==", pid)));
    for (let i = 0; i < s.docs.length; i += 400) { const b = writeBatch(db); s.docs.slice(i, i + 400).forEach(d => b.delete(d.ref)); await b.commit() }
    return s.size;
  },
  async deleteFill(id) { return deleteDoc(doc(db, "users", this._donos.get(id) || this.user.uid, "abastecimentos", id)) },

  /* ---------- Família: o Master partilha carros com os membros (familias/{master}, convites/{master}_{email}) ---------- */
  fam: null, famPapel: null, convites: [],
  async loadFamilia() {
    const u = this.user; this.fam = null; this.famPapel = null; this.convites = [];
    try {
      const own = await getDoc(doc(db, "familias", u.uid));
      if (own.exists()) { this.fam = { id: u.uid, ...limpo(own.data()) }; this.famPapel = "master" }
      else if (this.data.familia) {
        const s = await getDoc(doc(db, "familias", this.data.familia)).catch(() => null);
        if (s && s.exists() && (s.data().membros || []).includes(u.uid)) { this.fam = { id: s.id, ...limpo(s.data()) }; this.famPapel = "membro" }
        else this.save({ familia: null }); // saiu ou foi retirado da família
      }
    } catch (e) { console.error(e) }
    if (u.email) try {
      const c = await getDocs(query(collection(db, "convites"), where("email", "==", u.email.toLowerCase())));
      this.convites = c.docs.map(d => ({ id: d.id, ...limpo(d.data()) })).filter(x => x.master !== u.uid);
    } catch (e) { console.error(e) }
    this.juntarPartilhados();
  },
  /* Carros que o Master atribuiu a este membro: entram na lista de perfis (só nesta sessão; não se gravam na conta do membro) */
  juntarPartilhados() {
    const d = this.data, u = this.user, f = this.fam;
    if (!d || !u) return; // a sessão mudou (saída ou troca de conta) enquanto a família carregava
    const meus = (d.perfis || []).filter(p => !p.partilhado);
    const prog = [...new Set(meus.flatMap(p => (p.descontos && p.descontos.programas) || []))];
    const part = this.famPapel === "membro" ? Object.entries(f.carros || {}).filter(([id, l]) => l.includes(u.uid) && f.perfis && f.perfis[id])
      .map(([id]) => ({ ...f.perfis[id], id, partilhado: true, dono: f.id, donoNome: f.nomeMaster || "", descontos: { programas: [...prog], condicoes: [] } })) : [];
    d.perfis = [...meus, ...part];
    if (!d.perfis.some(p => p.id === d.perfilAtivo) && d.perfis[0]) d.perfilAtivo = d.perfis[0].id;
    /* cartões comuns da família: os novos juntam-se aos do membro (que os pode tirar depois) */
    if (this.famPapel === "membro") {
      const ja = d.familiaCartoes || [], novos = (f.cartoes || []).filter(x => !ja.includes(x));
      if (novos.length) { this.saveDiscounts([...new Set([...prog, ...novos])]); if (window.Discounts) Discounts.setPrefs({ programas: [...new Set([...prog, ...novos])] }) }
      if (JSON.stringify(ja) !== JSON.stringify(f.cartoes || [])) this.save({ familiaCartoes: [...(f.cartoes || [])] });
    }
  },
  _famRef() { return doc(db, "familias", this.user.uid) },
  async criarFamilia() {
    if (this.famPapel === "membro") throw { message: "Já faz parte de outra família. Saia dela primeiro." };
    if (this.fam) return this.fam;
    const f = { master: this.user.uid, nomeMaster: this.user.displayName || this.data.nome || this.user.email || "", membros: [], nomes: {}, carros: {}, perfis: {}, cartoes: [], atualizado: serverTimestamp() };
    await setDoc(this._famRef(), f); this.fam = { id: this.user.uid, ...f }; this.famPapel = "master"; return this.fam;
  },
  /* Fotografia dos carros partilhados (sem os cartões do Master), para os membros */
  _famPerfis(carros) {
    const o = {};
    for (const p of this.data.perfis || []) if (!p.partilhado && (carros[p.id] || []).length) { const c = { ...p }; delete c.descontos; o[p.id] = c }
    return o;
  },
  async _famGrava(mud) {
    const f = this.fam; Object.assign(f, mud);
    const ids = new Set((this.data.perfis || []).map(p => p.id));
    f.carros = Object.fromEntries(Object.entries(f.carros || {}).filter(([id]) => ids.has(id)).map(([id, l]) => [id, l.filter(x => (f.membros || []).includes(x))]).filter(([, l]) => l.length));
    f.perfis = this._famPerfis(f.carros);
    await updateDoc(this._famRef(), { carros: f.carros, perfis: f.perfis, cartoes: f.cartoes || [], nomeMaster: f.nomeMaster || "", ...("membros" in mud ? { membros: f.membros, nomes: f.nomes } : {}), atualizado: serverTimestamp() });
    this.emit();
  },
  syncFamilia() { clearTimeout(this._famT); this._famT = setTimeout(() => this.fam && this._famGrava({}).catch(e => console.error(e)), 800) },
  async convidar(email) {
    email = String(email || "").trim().toLowerCase();
    if (!/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) throw { message: "O email não parece válido." };
    if (email === (this.user.email || "").toLowerCase()) throw { message: "Não se pode convidar a si próprio." };
    if (!this.user.emailVerified) throw { message: "Confirme primeiro o seu email (veja a caixa de correio) e volte a entrar." };
    await this.criarFamilia();
    await setDoc(doc(db, "convites", this.user.uid + "_" + email), { master: this.user.uid, nomeMaster: String(this.fam.nomeMaster || "").slice(0, 80), email, criado: serverTimestamp() });
  },
  async convitesEnviados() {
    const s = await getDocs(query(collection(db, "convites"), where("master", "==", this.user.uid)));
    return s.docs.map(d => ({ id: d.id, ...d.data() }));
  },
  async cancelarConvite(id) { return deleteDoc(doc(db, "convites", id)) },
  async aceitarConvite(c) {
    if (!this.user.emailVerified) throw { message: "Confirme primeiro o seu email (veja a caixa de correio) e volte a entrar." };
    if (this.famPapel === "master" && (this.fam.membros || []).length) throw { message: "Tem a sua própria família com membros. Para entrar noutra, retire primeiro os membros da sua." };
    if (this.famPapel === "membro") throw { message: "Já faz parte de outra família. Saia dela primeiro." };
    if (this.famPapel === "master") { await deleteDoc(this._famRef()); this.fam = null; this.famPapel = null }
    await updateDoc(doc(db, "familias", c.master), { membros: arrayUnion(this.user.uid), ["nomes." + this.user.uid]: this.user.displayName || this.data.nome || this.user.email || "" });
    await deleteDoc(doc(db, "convites", c.id)).catch(() => {});
    await this.save({ familia: c.master, familiaCartoes: [] }, true);
    await this.loadFamilia(); this.emit();
  },
  async recusarConvite(c) { await deleteDoc(doc(db, "convites", c.id)); this.convites = this.convites.filter(x => x.id !== c.id); this.emit() },
  async sairFamilia() {
    if (this.famPapel !== "membro") return;
    await updateDoc(doc(db, "familias", this.fam.id), { membros: arrayRemove(this.user.uid), ["nomes." + this.user.uid]: deleteField() });
    await this.save({ familia: null }, true);
    this.fam = null; this.famPapel = null; this.juntarPartilhados(); this.save({ perfilAtivo: this.data.perfilAtivo }, true); this.emit();
  },
  async removerMembro(uid) {
    const f = this.fam, nomes = { ...(f.nomes || {}) }; delete nomes[uid];
    await this._famGrava({ membros: (f.membros || []).filter(x => x !== uid), nomes });
  },
  async atribuirCarro(perfilId, uid, sim) {
    const c = { ...(this.fam.carros || {}) }, l = new Set(c[perfilId] || []);
    sim ? l.add(uid) : l.delete(uid); c[perfilId] = [...l];
    await this._famGrava({ carros: c });
  },
  async cartoesComuns(lista) { await this._famGrava({ cartoes: [...lista] }) },
  async apagarFamilia() {
    for (const c of await this.convitesEnviados().catch(() => [])) await deleteDoc(doc(db, "convites", c.id)).catch(() => {});
    await deleteDoc(this._famRef()); this.fam = null; this.famPapel = null; this.emit();
  },

  /* ---------- Transferências de carros entre contas (transferencias/{id}; o servidor faz a mudança depois de aceite) ---------- */
  transfs: [],
  /* o servidor junta os carros recebidos em "recebidos" e marca os que saíram em "transferidos" (para uma página aberta não os repor) */
  aplicarTransferencias() {
    const d = this.data, fora = new Set(d.transferidos || []);
    let perfis = (d.perfis || []).filter(p => !fora.has(p.id));
    const novos = (d.recebidos || []).filter(r => !perfis.some(p => p.id === r.id));
    if (perfis.length === (d.perfis || []).length && !novos.length && !(d.recebidos || []).length) return;
    const prog = [...new Set(perfis.flatMap(p => (p.descontos && p.descontos.programas) || []))];
    perfis = [...perfis, ...novos.map(r => ({ ...r, descontos: { programas: [...prog], condicoes: [] } }))];
    if (!perfis.some(p => p.id === d.perfilAtivo) && perfis[0]) d.perfilAtivo = perfis[0].id;
    this.save({ perfis, perfilAtivo: d.perfilAtivo, recebidos: [] }, true);
  },
  async loadTransferencias() {
    const u = this.user, l = new Map();
    const junta = async q => { try { (await getDocs(q)).docs.forEach(d => l.set(d.id, { id: d.id, ...limpo(d.data()) })) } catch (e) { console.error(e) } };
    await junta(query(collection(db, "transferencias"), where("de", "==", u.uid)));
    if (u.email) await junta(query(collection(db, "transferencias"), where("email", "==", u.email.toLowerCase())));
    this.transfs = [...l.values()];
  },
  /* o dono propõe passar um carro (com o histórico) para a conta com este email */
  async transferirCarro(perfilId, email) {
    email = String(email || "").trim().toLowerCase();
    if (!/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) throw { message: "O email não parece válido." };
    if (email === (this.user.email || "").toLowerCase()) throw { message: "Esse é o email desta conta." };
    if (!this.user.emailVerified) throw { message: "Confirme primeiro o seu email (veja a caixa de correio) e volte a entrar." };
    const p = (this.data.perfis || []).find(x => x.id === perfilId && !x.partilhado); if (!p) throw { message: "Carro não encontrado." };
    if (this.transfs.some(t => t.perfil === perfilId && t.de === this.user.uid)) throw { message: "Já há uma transferência deste carro à espera." };
    await addDoc(collection(db, "transferencias"), { de: this.user.uid, nomeDe: String(this.user.displayName || this.data.nome || "").slice(0, 80), email, perfil: perfilId,
      nomeCarro: (p.nome + (p.matricula ? " (" + p.matricula + ")" : "")).slice(0, 120), estado: "proposto", criadoPor: this.user.uid, criado: serverTimestamp() });
    await this.loadTransferencias(); this.emit();
  },
  /* um membro pede para sair da família levando carros que lhe foram atribuídos (o Master tem de aprovar) */
  async pedirSaidaComCarros(ids) {
    if (this.famPapel !== "membro") return;
    if (!this.user.emailVerified) throw { message: "Confirme primeiro o seu email (veja a caixa de correio) e volte a entrar." };
    for (const id of ids) {
      const p = this.fam.perfis?.[id] || {};
      await addDoc(collection(db, "transferencias"), { de: this.fam.id, nomeDe: String(this.fam.nomeMaster || "").slice(0, 80), email: this.user.email.toLowerCase(), perfil: id,
        nomeCarro: ((p.nome || "Carro") + (p.matricula ? " (" + p.matricula + ")" : "")).slice(0, 120), estado: "pedido", saida: true, criadoPor: this.user.uid,
        nomePor: String(this.user.displayName || this.data.nome || "").slice(0, 80), criado: serverTimestamp() });
    }
    await this.loadTransferencias(); this.emit();
  },
  async aceitarTransferencia(t) {
    if (t.estado === "proposto" && !this.user.emailVerified) throw { message: "Confirme primeiro o seu email (veja a caixa de correio) e volte a entrar." };
    await updateDoc(doc(db, "transferencias", t.id), { estado: "aceite", para: t.estado === "pedido" ? t.criadoPor : this.user.uid });
    await this.loadTransferencias(); this.emit();
  },
  async recusarTransferencia(t) { await deleteDoc(doc(db, "transferencias", t.id)); await this.loadTransferencias(); this.emit() },

  /* ---------- Reclamações de propriedade de uma matrícula (reclamacoes/{id}) ---------- */
  reclamacoes: [],
  async loadReclamacoes() {
    try { const s = await getDocs(query(collection(db, "reclamacoes"), where("uid", "==", this.user.uid))); this.reclamacoes = s.docs.map(d => ({ id: d.id, ...d.data() })) }
    catch (e) { console.error(e); this.reclamacoes = [] }
  },
  async reclamarMatricula({ matricula, texto, foto, tipoFoto }) {
    const k = this._mk(matricula);
    if (this.reclamacoes.some(r => r.matricula === k && r.estado === "novo")) throw { message: "Já tem uma reclamação desta matrícula em análise." };
    await addDoc(collection(db, "reclamacoes"), { uid: this.user.uid, nome: this.user.displayName || this.data.nome || "", email: this.user.email || "", matricula: k,
      texto: String(texto || "").slice(0, 1000), ...(foto ? { foto, tipoFoto: tipoFoto || "image/jpeg" } : {}), estado: "novo", criado: serverTimestamp() });
    await this.loadReclamacoes(); this.emit();
  },
  async apagarReclamacao(id) { await deleteDoc(doc(db, "reclamacoes", id)); await this.loadReclamacoes(); this.emit() },
  /* administração */
  async listClaims() { const s = await getDocs(query(collection(db, "reclamacoes"), orderBy("criado", "desc"))); return s.docs.map(d => ({ id: d.id, ...d.data() })) },
  async donoMatricula(k) { const s = await getDoc(doc(db, "matriculas", k)).catch(() => null); return s && s.exists() ? s.data().uid : null },
  async decidirReclamacao(id, estado, resposta) {
    return updateDoc(doc(db, "reclamacoes", id), { estado, resposta: String(resposta || ""), foto: deleteField(), tipoFoto: deleteField(), decidido: serverTimestamp() });
  },

  /* ---------- Matrículas: cada uma só pode estar numa conta (matriculas/{AA00BB} = {uid}) ---------- */
  _mk: m => String(m || "").toUpperCase().replace(/[^A-Z0-9]/g, ""),
  /* devolve false se a matrícula já está noutra conta */
  async reservarMatricula(m) {
    const k = this._mk(m); if (!k) return true;
    try {
      const r = doc(db, "matriculas", k), s = await getDoc(r);
      if (s.exists()) return s.data().uid === this.user.uid;
      await setDoc(r, { uid: this.user.uid }); return true;
    } catch (e) { console.error(e); return true } // regras antigas ainda publicadas: não bloqueia
  },
  async libertarMatricula(m) { const k = this._mk(m); if (k) await deleteDoc(doc(db, "matriculas", k)).catch(() => {}) },
  async reservarMatriculas() {
    this.matriculasOcupadas = [];
    for (const p of (this.data.perfis || []).filter(x => !x.partilhado && x.matricula))
      if (!(await this.reservarMatricula(p.matricula))) this.matriculasOcupadas.push(p.matricula);
    if (this.matriculasOcupadas.length) this.emit();
  },
  async sendRequest(texto, pagina) {
    if (!this.user) throw { code: "auth/required" };
    /* Número sequencial (#1, #2…) para se poder falar de cada pedido: contador em contadores/pedidos, na mesma transação */
    const cRef = doc(db, "contadores", "pedidos"), pRef = doc(collection(db, "pedidos"));
    const base = { uid: this.user.uid, nome: this.user.displayName || "", texto, pagina: pagina || "", criado: serverTimestamp(), estado: "novo" };
    try {
      await runTransaction(db, async tx => {
        const c = await tx.get(cRef), numero = (c.exists() ? c.data().n : 0) + 1;
        tx.set(cRef, { n: numero });
        tx.set(pRef, { ...base, numero });
      });
      return pRef;
    } catch (e) {
      if (e && e.code === "permission-denied") return addDoc(collection(db, "pedidos"), base); // regras antigas ainda publicadas: grava sem número
      throw e;
    }
  },
  async myRequests() {
    if (!this.user) return [];
    const s = await getDocs(query(collection(db, "pedidos"), where("uid", "==", this.user.uid)));
    return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.criado?.seconds || 0) - (a.criado?.seconds || 0));
  },
  async allRequests() {
    const s = await getDocs(query(collection(db, "pedidos"), orderBy("criado", "desc")));
    return s.docs.map(d => ({ id: d.id, ...d.data() }));
  },
  /* Amostras de talões/faturas que não foi possível ler, enviadas com autorização do utilizador para melhorar a leitura (só os administradores as leem) */
  async sendSample(x) { if (!this.user) throw { code: "auth/required" }; return addDoc(collection(db, "amostras"), { ...x, uid: this.user.uid, criado: serverTimestamp() }) },
  async listSamples() { const s = await getDocs(query(collection(db, "amostras"), orderBy("criado", "desc"))); return s.docs.map(d => ({ id: d.id, ...d.data() })) },
  async deleteSample(id) { return deleteDoc(doc(db, "amostras", id)) },
  /* Leitura corrigida: apaga já o ficheiro e marca; o servidor avisa quem o enviou (email e notificação) e apaga o resto */
  async fixSample(id) { return updateDoc(doc(db, "amostras", id), { estado: "corrigido", dados: "", corrigidoEm: serverTimestamp() }) },
  /* preço lido de um talão, partilhado sem nome (só o posto, o combustível, o preço e o dia); o servidor junta-os em data/precos-vistos.json */
  async sharePrice(x) { if (!this.user) return; return addDoc(collection(db, "precosVistos"), { posto: +x.posto, combustivel: +x.combustivel, preco: +x.preco, data: String(x.data), uid: this.user.uid, criado: serverTimestamp() }) },
  /* Administrador: muda o estado e, se houver texto, acrescenta uma mensagem à conversa do pedido */
  async setRequestState(id, estado, texto) {
    const x = { estado };
    if (!["feito", "recusado"].includes(estado)) Object.assign(x, { arquivadoAdmin: false, arquivadoUser: false }); // pedido reaberto: sai do arquivo
    if (texto) Object.assign(x, { mensagens: arrayUnion({ de: "admin", texto, em: Date.now() }), respostaUser: false, arquivadoUser: false });
    await updateDoc(doc(db, "pedidos", id), x); this._novosT = 0; this.checkNovos();
  },
  /* Quem fez o pedido responde na conversa (o administrador é avisado) */
  async replyRequest(id, texto) { return updateDoc(doc(db, "pedidos", id), { mensagens: arrayUnion({ de: "user", texto, em: Date.now() }), respostaUser: true, arquivadoAdmin: false, arquivadoUser: false }) },
  /* Arquivar / desarquivar um pedido: "admin" só no lado do administrador, "user" só no lado de quem pediu */
  async archiveRequest(id, lado, sim) { await updateDoc(doc(db, "pedidos", id), { [lado === "admin" ? "arquivadoAdmin" : "arquivadoUser"]: !!sim }); if (lado === "admin") { this._novosT = 0; this.checkNovos() } },
  /* Conversa de um pedido: a resposta antiga (campo "resposta") aparece como primeira mensagem do administrador */
  conversa(x) { return [...(x.resposta ? [{ de: "admin", texto: x.resposta, em: null }] : []), ...(x.mensagens || [])] },
  /* ---------- Mensagens: cópia dos avisos (users/{uid}/mensagens), criada pelo servidor (scripts/notificacoes.py) ---------- */
  msgAberta,
  _msg(id) { return doc(db, "users", this.user.uid, "mensagens", id) },
  async mensagens() { if (!this.user) return []; return (await getDocs(query(collection(db, "users", this.user.uid, "mensagens"), orderBy("em", "desc"), limit(200)))).docs.map(d => ({ ...limpo(d.data()), id: d.id })) },
  async msgLida(id) { await updateDoc(this._msg(id), { lida: true }) },
  async msgLote(ids, apagar) { for (let i = 0; i < ids.length; i += 400) { const b = writeBatch(db); ids.slice(i, i + 400).forEach(id => apagar ? b.delete(this._msg(id)) : b.update(this._msg(id), { lida: true })); await b.commit() } },
  porLer(n) { if (n !== this._porLer) { this._porLer = n; this.renderBadge() } },
  /* contador 🔔 no topo de todas as páginas (só aparece quando há mensagens por ler) */
  async checkMensagens() {
    const uid = this.user?.uid;
    if (!uid) { this._porLer = 0; this._msgUid = null; return }
    if (this._msgUid === uid && Date.now() - this._msgT < 5 * 60e3) return;
    if (this._msgUid !== uid) this._porLer = 0;
    this._msgUid = uid; this._msgT = Date.now();
    try {
      if (msgAberta && !this._msgFeita) { this._msgFeita = true; await this.msgLida(msgAberta).catch(() => {}) }
      const n = (await getDocs(query(collection(db, "users", uid, "mensagens"), where("lida", "==", false), limit(20)))).size;
      if (this.user?.uid === uid) this.porLer(n);
    } catch (e) { }
  },
  /* Administradores: número de pedidos de funcionalidades ainda por ver (estado "novo"), no topo de todas as páginas */
  async checkNovos() {
    if (!this.user || this._novosUid === this.user.uid && Date.now() - (this._novosT || 0) < 5 * 60e3) return;
    this._novosUid = this.user.uid; this._novosT = Date.now();
    if (!(await this.isAdmin())) return;
    if (!this._admin) { this._admin = true; this.renderBadge() } // botão ⚙️ da administração no topo
    try {
      /* novos + pedidos em que o utilizador respondeu e ainda não houve resposta */
      const [a, b] = await Promise.all([getDocs(query(collection(db, "pedidos"), where("estado", "==", "novo"))), getDocs(query(collection(db, "pedidos"), where("respostaUser", "==", true)))]);
      const n = new Set([...a.docs, ...b.docs].filter(d => !d.data().arquivadoAdmin).map(d => d.id)).size;
      if (n !== this._novos) { this._novos = n; this.renderBadge() }
    } catch (e) { }
  },
  async isAdmin() { if (!this.user) return false; try { return (await getDoc(doc(db, "admins", this.user.uid))).exists() } catch (e) { return false } },
  msg,
  /* ---------- Planos: documento planos/{email} (só os administradores escrevem; o dono lê, com o email confirmado) ---------- */
  async loadPlano() {
    this.planoDoc = null; const u = this.user;
    if (!u || !u.email || !u.emailVerified) return;
    try { const s = await getDoc(doc(db, "planos", u.email.toLowerCase())); this.planoDoc = s.exists() ? s.data() : null } catch (e) { }
  },
  meuPlano() { return Planos.estado(this.planoDoc) },
  async listarPlanos() { return (await getDocs(collection(db, "planos"))).docs.map(d => ({ id: d.id, ...d.data() })) },
  async gravarPlano(email, nome, itens) {
    email = String(email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw { message: "O email não parece válido." };
    const ref = doc(db, "planos", email);
    if (!itens.length) return deleteDoc(ref);
    return setDoc(ref, { email, nome: nome || "", itens, atualizado: Date.now() });
  },
  /* Etiqueta das funcionalidades pagas (por agora só informativa: tudo grátis durante os testes) */
  plano(t) { return t === "familia" ? `<span class="premtag fam" title="Funcionalidade do plano Família — grátis durante os testes">👪 Família</span>` : `<span class="premtag" title="Funcionalidade Premium — grátis durante os testes">⭐ Premium</span>` },

  /* "!" no botão da conta quando há um lembrete do carro a chamar a atenção (revisão, inspeção, IUC, seguro; lembretes.js) */
  marcaLembretes() {
    const perfis = this.data?.perfis || [];
    if (!perfis.some(p => p && p.manut)) return;
    if (!window.Lembretes) {
      if (!this._lembP) this._lembP = new Promise(ok => { const s = document.createElement("script"); s.src = "lembretes.js"; s.onload = ok; s.onerror = ok; document.head.appendChild(s) });
      this._lembP.then(() => window.Lembretes && this.marcaLembretes()); return;
    }
    const t = this.data?.lembretes || {}, l = Lembretes.atencao(Lembretes.calcular(perfis, undefined, { antecedencia: t.antecedencia })).filter(x => t[x.tipo] !== false);
    const me = document.querySelector("#acctBox .acctbtn.me"); if (!me) return;
    me.querySelector(".lb")?.remove();
    if (!l.length) { me.title = "A minha conta"; return }
    const resumo = l.map(x => x.titulo + (x.nome ? " (" + x.nome + ")" : "")).join(", ");
    me.title = "A minha conta — lembretes: " + resumo; me.href = "conta.html#lembretes";
    me.insertAdjacentHTML("beforeend", `<span class="lb" aria-label="${l.length} ${l.length === 1 ? "lembrete" : "lembretes"}: ${esc(resumo)}">!</span>`);
  },

  /* ---------- Convidar amigos: link pessoal; o servidor conta os que criam conta, juntam um carro e registam um abastecimento ---------- */
  linkAmigo() { return this.user ? new URL("./?amigo=" + this.user.uid, location.href).href : "" },
  async meusAmigos() {
    if (!this.user) return [];
    const s = await getDocs(query(collection(db, "amigos"), where("por", "==", this.user.uid)));
    return s.docs.map(d => ({ id: d.id, ...d.data() }));
  },
  /* Administração: tabela das contas preparada pelo servidor (nome, email até ao @, n.º de carros e de abastecimentos) */
  async resumoContas() { const s = await getDoc(doc(db, "resumoContas", "atual")); return s.exists() ? s.data() : null },
  /* Bloquear e desbloquear contas: os dados ficam logo fechados pelas regras; o servidor fecha também a entrada (até 30 minutos) */
  async listarBloqueios() { return (await getDocs(collection(db, "bloqueios"))).docs.map(d => d.id) },
  async bloquear(uid, sim) { return sim ? setDoc(doc(db, "bloqueios", uid), { em: Date.now(), por: this.user.uid }) : deleteDoc(doc(db, "bloqueios", uid)) },
  async listarAmigos() { return (await getDocs(collection(db, "amigos"))).docs.map(d => ({ id: d.id, ...d.data() })) },
  async anularAmigo(id, sim) { await updateDoc(doc(db, "amigos", id), sim ? { estado: "anulado", anuladoPor: this.user.email || this.user.uid, anuladoEm: Date.now() } : { estado: "pendente" }) },

  /* Sugestão para convidar a família (abastecimentos e conta): só para quem tem carro, ainda não está numa família
     e não a fechou. aqui = "conta" mostra o botão que vai direto ao formulário da mesma página. */
  dicaFamilia(aqui) {
    const u = this.user, d = this.data;
    if (!u || !d || this.fam || (this.convites || []).length) return "";
    if (!(d.perfis || []).some(p => p && !p.partilhado)) return "";
    try { if (localStorage.getItem("famDica") === "x") return "" } catch (e) {}
    return `<div class="famdica" id="famDica"><span style="font-size:1.6rem">👪</span><div class="t"><strong>Partilhe o carro com quem vive consigo</strong>
      <p>Convide a família: cada pessoa entra com a sua conta, regista os abastecimentos no mesmo carro e todos veem o consumo, os gastos e os lembretes.</p>
      <a class="btn sm" href="${aqui === "conta" ? "#familia" : "conta.html#familia"}">Convidar alguém</a></div>
      <button type="button" class="x" aria-label="Fechar a sugestão" onclick="try{localStorage.setItem('famDica','x')}catch(e){};this.parentNode.remove()">✕</button></div>`;
  },

  /* Botão da conta no topo de cada página */
  renderBadge() {
    let box = document.getElementById("acctBox");
    const nav = document.querySelector("nav.tabs");
    if (!box && nav) {
      const bar = document.createElement("div"); bar.className = "topbar";
      nav.parentNode.insertBefore(bar, nav); bar.appendChild(nav);
      const right = document.createElement("div"); right.className = "topright"; bar.appendChild(right);
      const disc = document.getElementById("discBtn"); if (disc) right.appendChild(disc); // cartões de desconto, junto à conta
      box = document.createElement("div"); box.id = "acctBox"; box.className = "acct"; right.appendChild(box);
    }
    if (!box) return;
    const u = this.user, p = this.profile();
    if (!u) { box.innerHTML = `<a class="acctbtn" href="conta.html?voltar=${encodeURIComponent(location.pathname.split("/").pop() + location.search)}">Entrar</a>`; return }
    const ini = (u.displayName || u.email || "?").trim().charAt(0).toUpperCase();
    const perfis = this.data?.perfis || [];
    box.innerHTML = `${perfis.length > 1 ? `<label class="acctprof"><span class="sr">Perfil</span><select id="acctProf">${perfis.map(x => `<option value="${esc(x.id)}" ${p && x.id === p.id ? "selected" : ""}>${x.veiculo === "mota" ? "🏍️ " : x.tipo === "eletrico" ? "⚡ " : x.tipo === "hibrido" ? "⛽⚡ " : "⛽ "}${esc(x.nome)}${x.matricula ? " · " + esc(x.matricula) : ""}</option>`).join("")}</select></label>` : ""}
      ${this._novos ? `<a class="acctbtn novos" href="admin.html" title="${this._novos} ${this._novos === 1 ? "pedido novo" : "pedidos novos"} de funcionalidades" aria-label="${this._novos} ${this._novos === 1 ? "pedido novo" : "pedidos novos"}">📥<span class="nb">${this._novos}</span></a>` : ""}
      ${this._admin && !this._novos && !/admin\.html$/.test(location.pathname) ? `<a class="acctbtn adm" href="admin.html" title="Administração: pedidos, planos e receita" aria-label="Administração">⚙️</a>` : ""}
      ${(this.convites || []).length && !/conta\.html$/.test(location.pathname) ? `<a class="acctbtn conv" href="conta.html#familia" title="Tem um convite para entrar numa família" aria-label="Convite para a família">👪<span class="nb">${this.convites.length}</span></a>` : ""}
      ${this._porLer ? `<a class="acctbtn msgs" href="conta.html#mensagens" title="${this._porLer === 1 ? "1 mensagem por ler" : (this._porLer > 19 ? "20 ou mais" : this._porLer) + " mensagens por ler"}" aria-label="Mensagens por ler: ${this._porLer}">🔔<span class="nb">${this._porLer > 19 ? "20+" : this._porLer}</span></a>` : ""}
      <a class="acctbtn fills" href="abastecimentos.html" title="Registar um abastecimento (foto do talão)" aria-label="Os meus abastecimentos">🧾</a>
      <a class="acctbtn me" href="conta.html" title="A minha conta"><span class="av">${esc(ini)}</span><span class="nm">${esc((u.displayName || u.email || "").split(" ")[0])}</span></a>`;
    this.checkNovos(); this.checkMensagens(); this.marcaLembretes();
    const sel = document.getElementById("acctProf"); if (sel) sel.onchange = () => this.switchProfile(sel.value);
  }
};

/* Estilos do botão da conta (comuns a todas as páginas) */
const css = document.createElement("style");
css.textContent = `.topbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.topright{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;margin-left:auto}
.topright .discbtn{border-radius:10px;padding:9px 14px}
.acct{display:flex;align-items:center;gap:8px}
.acctbtn{display:inline-flex;align-items:center;gap:8px;padding:9px 16px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--fg);font-weight:600;text-decoration:none}
.acctbtn:hover{border-color:var(--accent)}
.acctbtn.me{padding:5px 12px 5px 5px;position:relative}
.acctbtn .lb{position:absolute;top:-6px;right:-6px;background:#c0392b;color:#fff;border-radius:999px;min-width:20px;height:20px;display:grid;place-items:center;font-size:.8rem;font-weight:800;box-shadow:0 0 0 2px var(--surface)}
.acctbtn .av{width:30px;height:30px;border-radius:50%;background:var(--accent);color:var(--surface);display:grid;place-items:center;font-weight:700}
.acctprof select{font:inherit;font-weight:600;padding:8px 10px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--fg);max-width:46vw}
/* PC: separadores e conta numa só linha; em páginas estreitas, os separadores encurtam ("Carregadores") e o perfil encolhe */
@media (min-width:601px){.topbar{flex-wrap:nowrap;container-type:inline-size}.topbar>nav.tabs{flex:none}.topright{flex:1 1 auto;min-width:0;flex-wrap:nowrap}.acct{min-width:0}.acctprof{min-width:0;flex:0 1 auto;display:flex}.acctprof select{max-width:100%;min-width:0;text-overflow:ellipsis}.topright .acctbtn,.topright .discbtn{flex:none}}
@container (max-width:980px){.topbar .tl-x{display:none}}
.acctbtn.fills,.acctbtn.adm{padding:6px 10px;font-size:1.1rem}
.acctbtn.novos,.acctbtn.msgs{position:relative;padding:6px 12px;gap:6px;border-color:#c0392b}
.acctbtn.conv{position:relative;padding:6px 12px;gap:6px;border-color:#1d7a46}
.acctbtn.conv .nb{background:#1d7a46;color:#fff;border-radius:999px;font-size:.78rem;font-weight:700;min-width:20px;height:20px;display:grid;place-items:center;padding:0 6px}
.famdica{display:flex;gap:12px;align-items:flex-start;background:var(--accent-soft,#e3ebf8);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.famdica .t{flex:1}.famdica p{margin:2px 0 8px}.famdica .x{background:none;border:0;font-size:1.1rem;cursor:pointer;color:inherit;padding:2px 6px}
.acctbtn.novos .nb,.acctbtn.msgs .nb{background:#c0392b;color:#fff;border-radius:999px;font-size:.78rem;font-weight:700;min-width:20px;height:20px;display:grid;place-items:center;padding:0 6px}
.premtag{display:inline-flex;align-items:center;gap:3px;font-size:.72rem;font-weight:700;line-height:1.5;border-radius:999px;padding:0 8px;background:#fff4d6;color:#7a5a00;border:1px solid #e8c45a;vertical-align:middle;white-space:nowrap;cursor:help;font-style:normal}
.premtag.fam{background:#e7f3ec;color:#1d6b40;border-color:#8cc7a4}
@media (prefers-color-scheme:dark){.premtag{background:#3a3014;color:#f3d277;border-color:#7a6422}.premtag.fam{background:#163325;color:#8fdcae;border-color:#2f6b4a}}
.ajuda{flex:none;width:26px;height:26px;border-radius:50%;border:1px solid var(--line);background:var(--surface);color:var(--accent);font:700 .9rem/1 system-ui,sans-serif;cursor:pointer;display:inline-grid;place-items:center;padding:0;vertical-align:middle;margin-left:6px}
.ajuda:hover{border-color:var(--accent)}
label .ajuda,.f .ajuda{width:20px;height:20px;font-size:.75rem;margin-left:4px}
.hbox{position:relative}.hbox>.ajuda.canto{position:absolute;top:8px;right:8px;margin:0}
dialog.ajudadlg{border:1px solid var(--line);border-radius:14px;padding:0;max-width:min(560px,calc(100vw - 32px));width:100%;background:var(--surface);color:var(--fg);box-shadow:0 12px 40px rgba(0,0,0,.35)}
dialog.ajudadlg::backdrop{background:rgba(0,0,0,.45)}
.ajudadlg .ad-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line)}
.ajudadlg .ad-h strong{font-size:1.05rem}
.ajudadlg .ad-x{border:0;background:none;color:var(--fg);font-size:1.4rem;line-height:1;cursor:pointer;padding:4px 8px}
.ajudadlg .ad-b{padding:12px 16px 16px;max-height:70vh;overflow:auto;line-height:1.5;font-size:.95rem}
.ajudadlg .ad-b p{margin:0 0 10px}.ajudadlg .ad-b ul{margin:0 0 10px;padding-left:20px}.ajudadlg .ad-b a{color:var(--accent)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media (max-width:520px){.acctbtn .nm{display:none}}`;
document.head.appendChild(css);

/* Botões de ajuda "?": <button class="ajuda" data-ajuda="ID" data-titulo="…">?</button> + <template id="ajuda-ID">texto</template>.
   Abre uma janela com a explicação completa; os textos visíveis ficam curtos. */
document.addEventListener("click", ev => {
  const b = ev.target.closest(".ajuda[data-ajuda]"); if (!b) return;
  ev.preventDefault(); ev.stopPropagation();
  const t = document.getElementById("ajuda-" + b.dataset.ajuda); if (!t) return;
  janela(b.dataset.titulo || "Ajuda", t.content.cloneNode(true));
});
function janela(titulo, conteudo) {
  let d = document.getElementById("ajudaDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "ajudaDlg"; d.className = "ajudadlg";
    d.innerHTML = `<div class="ad-h"><strong></strong><button type="button" class="ad-x" aria-label="Fechar">×</button></div><div class="ad-b"></div>`;
    d.querySelector(".ad-x").onclick = () => d.close();
    d.addEventListener("click", e => { if (e.target === d) d.close() }); // clicar fora fecha
    document.body.appendChild(d);
  }
  d.querySelector("strong").textContent = titulo;
  const b = d.querySelector(".ad-b"); if (typeof conteudo === "string") b.innerHTML = conteudo; else b.replaceChildren(conteudo);
  if (!d.open) d.showModal(); b.scrollTop = 0;
}
A.janela = janela;

/* ---------- Fora de Portugal: aviso uma vez por viagem (só com a localização que o utilizador já deu ao site) ---------- */
const PT_CONT = [[-8.88,41.87],[-8.74,41.96],[-8.64,42.06],[-8.48,42.1],[-8.2,42.16],[-8.1,42.05],[-8.15,41.9],[-8.05,41.82],[-7.9,41.88],[-7.6,41.88],[-7.45,41.86],[-7.2,41.88],[-6.98,41.97],[-6.57,41.97],[-6.2,41.6],[-6.25,41.45],[-6.45,41.25],[-6.7,41.12],[-6.93,41.02],[-6.8,40.33],[-7.03,39.67],[-7.53,39.66],[-7.0,39.1],[-7.2,38.75],[-7.0,38.25],[-6.92,38.15],[-7.05,38.05],[-7.22,38.02],[-7.3,37.85],[-7.45,37.53],[-7.4,37.1],[-7.9,36.9],[-8.99,36.8],[-9.9,38.7],[-9.6,41.95]];
function dentro(x, y, pol) { let c = false; for (let i = 0, j = pol.length - 1; i < pol.length; j = i++) { const [xi, yi] = pol[i], [xj, yj] = pol[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c } return c }
const emPortugal = (lat, lon) => dentro(lon, lat, PT_CONT) || (lat > 32.3 && lat < 33.3 && lon > -17.4 && lon < -16.1) || (lat > 36.8 && lat < 39.9 && lon > -31.6 && lon < -24.8);
const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch (e) {} } };
A.localizacao = async (lat, lon) => {
  if (!isFinite(lat) || !isFinite(lon)) return;
  if (emPortugal(lat, lon)) { ls.set("avisoForaPT", null); return }
  if (ls.get("avisoForaPT")) return; // já avisado nesta viagem
  ls.set("avisoForaPT", new Date().toISOString().slice(0, 10));
  let insp = "";
  try {
    await this_ready();
    const ps = (A.data?.perfis || []).filter(p => p.manut && p.manut.dataMatricula);
    if (ps.length) {
      if (!window.Lembretes) await new Promise((ok, ko) => { const sc = document.createElement("script"); sc.src = "lembretes.js"; sc.onload = ok; sc.onerror = ko; document.head.appendChild(sc) });
      const hoje = new Date().toISOString().slice(0, 10), lim = new Date(Date.now() + 75 * 864e5).toISOString().slice(0, 10);
      const l = Lembretes.calcular(ps, hoje).filter(x => x.tipo === "inspecao" && x.quando && x.quando <= lim);
      if (l.length) insp = `<p><b>Atenção:</b> ${l.map(x => `a inspeção ${x.nome ? "do " + esc(x.nome) : ""} é até ${x.quando.split("-").reverse().join("/")}`).join("; ")}.</p>`;
    }
  } catch (e) {}
  janela("🌍 Está fora de Portugal?", `<p>Os postos e os preços deste site são só de Portugal.</p>${insp}
    <p><b>Inspeção do carro:</b> hoje, um carro com matrícula portuguesa só pode fazer a inspeção periódica em Portugal. Se o prazo terminar durante a viagem, trate dela antes de sair ou logo ao voltar.</p>
    <p class="muted">Está em preparação uma regra europeia que vai permitir fazer a inspeção noutro país da UE, válida por 6 meses; quando entrar em vigor, este aviso é atualizado.</p>
    <p class="muted">Este aviso aparece uma vez por viagem e usa só a localização que já deu ao site; nada é guardado na sua conta.</p>`);
};
try { const am = new URLSearchParams(location.search).get("amigo"); if (am && /^[A-Za-z0-9]{10,64}$/.test(am)) localStorage.setItem("amigo", JSON.stringify({ uid: am, t: Date.now() })) } catch (e) {}
const this_ready = () => A.ready || Promise.resolve();
window.Account = A;
A.ready = new Promise(res => onAuthStateChanged(auth, async u => { await A.loadUser(u); res(A) }));

/* Sincronizar descontos e percurso com a conta quando mudam */
const hook = () => {
  if (window.Discounts && !Discounts._acct) {
    Discounts._acct = true; const orig = Discounts.save.bind(Discounts);
    Discounts.save = () => { orig(); if (A.user && A.data) A.saveDiscounts(Discounts.prefs.programas || []) };
  }
  if (window.Route && !Route._acct) {
    Route._acct = true; const orig = Route.save.bind(Route);
    Route.save = () => { orig(); if (A.user) A.save({ percurso: Route.list }) };
  }
};
hook(); window.addEventListener("load", hook);
A.renderBadge();
