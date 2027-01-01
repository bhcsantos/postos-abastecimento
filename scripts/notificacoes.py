"""Envio de avisos por email (Gmail) e notificações push. Corre no GitHub Actions a cada 30 minutos.

Avisos:
  1. Alertas de preço: quando o preço de um posto fica igual ou abaixo do limite que o utilizador definiu
     (avisa uma vez; volta a avisar se descer mais, ou depois de o preço voltar a subir acima do limite).
  2. Previsão da semana: às sextas, quando sai a estimativa nova (data/previsao.json), para quem a pediu.
  3. Pedidos de funcionalidades: aos administradores quando chega um pedido novo; a quem fez o pedido
     quando o estado muda ou há mensagem nova na conversa (e o administrador quando o utilizador responde).
  4. Talões enviados para melhorar a leitura: aos administradores.
  5. Campanhas dos meus cartões (quem ativou "avisoCampanhas"): uma vez por dia, a partir das 9h em Lisboa,
     quando começa (ou é acrescentada ao site) uma campanha que vale com os cartões de um dos seus perfis,
     e na véspera do último dia de uma campanha dessas.
  7. Lembretes dos carros (revisão, inspeção, IUC, seguro): uma vez por dia, a partir das 9h em Lisboa; as contas
     são as de lembretes.js (o mesmo da página), corrido no Node por scripts/lembretes-cli.js. Cada aviso sai uma vez.
  7c. Resumo semanal aos administradores: à segunda-feira, a partir das 9h em Lisboa (ou já, com --resumo). Só números.
  6. Preços vistos nos talões (coleção precosVistos, partilhados sem nome quando a DGEG não tem o preço do posto
     atualizado): junta-os em data/precos-vistos.json (só posto, combustível, preço, dia e quantos) e apaga os
     registos com mais de 8 dias.

Segredos do GitHub (Settings → Secrets and variables → Actions):
  FIREBASE_SERVICE_ACCOUNT  JSON da conta de serviço do Firebase (acesso à base de dados e às contas)
  GMAIL_USER                endereço Gmail do site (lê as faturas; envia se não houver Brevo)
  GMAIL_APP_PASSWORD        palavra-passe de aplicação do Google (não é a palavra-passe normal)
  BREVO_SMTP_USER/KEY       (opcional) login e chave SMTP do Brevo: os emails saem de avisos@ do domínio (ver envio.py)

As chaves VAPID das notificações push são derivadas da chave privada da conta de serviço (não é preciso
outro segredo); a chave pública fica em data/push.json para o site a usar ao pedir autorização.
Também envia os convites para a família e faz as transferências de carros aceites (carro, histórico e
matrícula passam de conta; ver transferir()).
As notificações push não tocam de noite: das 22h às 8h (ao sábado, domingo e feriados nacionais até às 10h)
ficam guardadas em pushPendentes/{uid} e saem juntas na primeira corrida depois dessa hora. Os emails seguem na hora.
"""
import base64, hashlib, json, os, re, smtplib, subprocess, sys, time, urllib.request
from datetime import date, datetime, timedelta, timezone
from email.message import EmailMessage
import email_html
from marca import MARCA
from marcas_certas import marca_certa
from envio import Envio
from visitas import ler_visitas

SITE = MARCA["site"]
NOME, CURTO = MARCA["nome"], MARCA["nomeCurto"]


def data_pt(t):
    """'2026-12-07 00:05' → '07/12/2026 às 00:05'."""
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?", str(t or ""))
    return (f"{m[3]}/{m[2]}/{m[1]}" + (f" às {m[4]}" if m[4] else "")) if m else (t or "—")
ROOT = os.path.join(os.path.dirname(__file__), "..")
API = "https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/GetDadosPosto?id="
ESTADO = {"novo": "Recebido", "analise": "Em análise", "planeado": "Planeado", "feito": "Feito", "recusado": "Recusado"}
DRY = "--teste" in sys.argv  # mostra o que enviaria, sem enviar nem gravar


def agora():
    return datetime.now(timezone.utc)


# ---------- chaves VAPID derivadas da conta de serviço ----------
def vapid(sa):
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives import serialization
    seed = hashlib.sha256(("vapid-postos-abastecimento|" + sa["private_key"]).encode()).digest()
    n = int("FFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551", 16)
    d = int.from_bytes(seed, "big") % (n - 1) + 1
    key = ec.derive_private_key(d, ec.SECP256R1())
    pub = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    return pem, base64.urlsafe_b64encode(pub).decode().rstrip("=")


# ---------- envio ----------
# Tipos de aviso que cada pessoa escolhe em A minha conta → Avisos (users/{uid}.avisos = {tipo: {email, push}}).
TIPOS_AVISO = ("alertas", "lembretes", "previsao", "campanhas", "faturas", "pedidos")


def quer(u, tipo, canal):
    """A pessoa quer este tipo de aviso por este meio ("email" ou "push")? Sem escolha gravada: o email segue
    o interruptor antigo (emailAlertas) e as notificações vão para quem as ativou num dispositivo."""
    u = u or {}
    v = ((u.get("avisos") or {}).get(tipo) or {}).get(canal)
    if v is not None:
        return v is not False
    return u.get("emailAlertas", True) is not False if canal == "email" else True


def nome_limpo(t, omissao="", n=60):
    """Nome escrito por um utilizador, para pôr num email a outra pessoa: numa linha, curto e sem endereços
    (senão servia para mandar publicidade ou burlas em nome do site)."""
    t = re.sub(r"\s+", " ", str(t or "")).strip()
    if re.search(r"https?:|www\.|\w\.(com|net|org|pt|eu|io|info|xyz|top|ru|link|site|online|shop|app|co|me|ly)\b", t, re.I) and "@" not in t:
        return omissao
    return t[:n].strip() or omissao


LIMITE_EMAILS = 10  # emails por dia que uma conta pode fazer chegar a outras pessoas (convites e transferências)

def pode_enviar(db, uid):
    """Conta mais um email de hoje desta conta; False se já chegou ao limite (fica para amanhã)."""
    ref = db.collection("limites").document(str(uid)); x = ref.get().to_dict() or {}
    dia = lisboa().strftime("%Y-%m-%d"); n = x.get("n", 0) if x.get("dia") == dia else 0
    if n >= LIMITE_EMAILS:
        return False
    if not DRY: ref.set({"dia": dia, "n": n + 1})
    return True


class Correio:
    def __init__(self):
        self.envio, self.n = Envio("avisos"), 0

    def enviar(self, para, assunto, texto, url=SITE, rodape=None, botao=None, destaque=None, linhas=None, titulo=None):
        if not para or not self.envio.ok:
            return False
        if DRY:
            print(f"[email] {para}: {assunto}\n{texto}\n"); return True
        m = EmailMessage()
        assunto = re.sub(r"\s+", " ", assunto).strip()[:200]  # uma quebra de linha no assunto fazia falhar o envio
        try:
            m["To"], m["Subject"] = para, assunto
        except Exception as e:
            print("Endereço inválido:", e); return False
        rod = rodape or f"Recebe este email porque o pediu em {NOME}. Para deixar de receber, desligue a opção em A minha conta: {SITE}conta.html"
        extra = ("\n\n" + "\n".join(f"{x[0]}: {x[1]}" for x in linhas)) if linhas else ""
        topo = (f"{destaque.get('rotulo')}: {destaque.get('valor')}" + (f" ({destaque['sub']})" if destaque.get("sub") else "") + "\n\n") if destaque else ""
        m.set_content(topo + texto + extra + f"\n\n{url}\n\n—\n" + rod)
        m.add_alternative(email_html.montar(assunto, texto, url, SITE, rod, botao, destaque, linhas, titulo), subtype="html")
        try:
            self.envio.enviar(m); self.n += 1; return True
        except Exception as e:
            print("Falhou o email para", para, e); return False

    def fechar(self):
        self.envio.fechar()


def com_msg(url, mid):
    """Junta ?msg=<mensagem> ao endereço: ao abrir a página, a mensagem fica marcada como lida (account.js)."""
    base, _, alvo = url.partition("#")
    return base + ("&" if "?" in base else "?") + "msg=" + mid + ("#" + alvo if alvo else "")


class Push:
    def __init__(self, pem, db):
        self.pem, self.db, self.n = pem, db, 0
        self.bloqueadas = set()  # contas bloqueadas pela administração: não recebem avisos

    def guardar(self, uid, titulo, corpo, url, tipo):
        """Guarda o aviso em users/{uid}/mensagens (A minha conta → Mensagens) e devolve o seu número.
        O número sai do conteúdo e do dia: se a mesma verificação se repetir, não fica em duplicado."""
        mid = hashlib.sha256(f"{uid}|{tipo}|{titulo}|{corpo}|{lisboa():%Y-%m-%d}".encode()).hexdigest()[:20]
        if DRY:
            print(f"[mensagem] {uid}: {titulo}"); return mid
        from google.api_core.exceptions import AlreadyExists
        try:
            self.db.collection("users").document(uid).collection("mensagens").document(mid).create(
                {"titulo": titulo[:200], "corpo": (corpo or "")[:3000], "url": url, "tipo": tipo, "em": int(agora().timestamp() * 1000), "lida": False})
        except AlreadyExists:
            pass
        except Exception as e:
            print("Mensagem não guardada:", type(e).__name__); return None
        return mid

    def enviar(self, uid, data, titulo, corpo, url, forcar=False, tipo=None, curto=None):
        """tipo: o tipo do aviso (TIPOS_AVISO, "admin" ou "familia"); com ele, o aviso fica também guardado nas Mensagens
        da conta, mesmo sem notificações ativas (só não fica se a pessoa desligou esse aviso por email e por notificação).
        curto: texto para a notificação, se for diferente do da mensagem. Devolve True se a notificação seguiu."""
        subs = (data or {}).get("push") or []
        if not uid or uid in self.bloqueadas:
            return False
        if tipo and (quer(data, tipo, "email") or quer(data, tipo, "push")):
            mid = self.guardar(uid, titulo, corpo, url, tipo)
            if mid:
                # campanhas e previsão não têm página própria: a notificação abre a mensagem; as outras vão direitas ao assunto
                url = f"{SITE}conta.html?msg={mid}#mensagens" if tipo in ("campanhas", "previsao") else com_msg(url, mid)
        if not subs or (tipo and not quer(data, tipo, "push")):
            return False
        corpo = curto or re.sub(r"\s*\n\s*", " · ", (corpo or "").strip())
        if len(corpo) > 200: corpo = corpo[:199].rstrip() + "…"
        if not forcar and silencio():
            # de noite não toca (ver silencio()): fica guardada e sai de manhã; os emails seguem na hora
            if DRY:
                print(f"[push adiada para as 8h] {uid}: {titulo} — {corpo}"); return True
            from google.cloud.firestore_v1 import ArrayUnion
            self.db.collection("pushPendentes").document(uid).set(
                {"msgs": ArrayUnion([{"titulo": titulo, "corpo": corpo, "url": url, "em": agora().isoformat()}])}, merge=True)
            return True
        from pywebpush import webpush, WebPushException
        from py_vapid import Vapid01
        chave = Vapid01.from_pem(self.pem.encode())
        ok, vivas = False, []
        for s in subs:
            if DRY:
                print(f"[push] {uid}: {titulo} — {corpo}"); vivas.append(s); ok = True; continue
            try:
                webpush({"endpoint": s["endpoint"], "keys": s["keys"]}, json.dumps({"title": titulo, "body": corpo, "url": url}),
                        vapid_private_key=chave, vapid_claims={"sub": "mailto:" + (os.environ.get("GMAIL_USER") or "postos@example.com")}, ttl=86400)
                vivas.append(s); ok = True; self.n += 1
            except WebPushException as e:
                code = getattr(e.response, "status_code", 0)
                print("Resposta do serviço de push:", code, (getattr(e.response, "text", "") or "")[:200])
                if code not in (404, 410):
                    vivas.append(s)
                print("Push falhou", code)
            except Exception as e:
                vivas.append(s); print("Push falhou", e)
        if len(vivas) != len(subs) and not DRY:
            self.db.collection("users").document(uid).update({"push": vivas})
        return ok


    def enviar_adiadas(self, users):
        """Às 8h: envia as notificações guardadas durante a noite (várias do mesmo utilizador vão juntas)."""
        if silencio():
            return
        for d in self.db.collection("pushPendentes").stream():
            msgs = (d.to_dict() or {}).get("msgs") or []
            if msgs:
                if len(msgs) == 1:
                    m = msgs[0]; self.enviar(d.id, users.get(d.id), m["titulo"], m["corpo"], m["url"], forcar=True)
                else:
                    corpo = " · ".join(m["titulo"] for m in msgs)
                    self.enviar(d.id, users.get(d.id), f"{len(msgs)} avisos desde ontem à noite", corpo, SITE + "conta.html#mensagens", forcar=True)
            if not DRY:
                d.reference.delete()


def pascoa(ano):
    """Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher)."""
    a, b, c = ano % 19, ano // 100, ano % 100
    d, e = b // 4, b % 4
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    mes = (h + l - 7 * m + 114) // 31
    return date(ano, mes, (h + l - 7 * m + 114) % 31 + 1)


def feriado(d):
    """Feriados nacionais obrigatórios em Portugal (o Carnaval e os municipais não contam)."""
    if (d.month, d.day) in {(1, 1), (4, 25), (5, 1), (6, 10), (8, 15), (10, 5), (11, 1), (12, 1), (12, 8), (12, 25)}:
        return True
    p = pascoa(d.year)
    return d in (p - timedelta(days=2), p, p + timedelta(days=60))


def silencio(t=None):
    """Horas sem notificações push (hora de Lisboa): das 22h às 8h; ao sábado, domingo e feriados até às 10h."""
    t = t or lisboa()
    folga = t.weekday() >= 5 or feriado(t.date())
    return t.hour >= 22 or t.hour < (10 if folga else 8)


def preco(v):
    try: return round(float(str(v).replace("€/litro", "").replace("€", "").replace(",", ".").strip()), 3)
    except ValueError: return None


def lisboa():
    from zoneinfo import ZoneInfo
    return datetime.now(ZoneInfo("Europe/Lisbon"))


def ddmm(s):
    return datetime.strptime(s, "%Y-%m-%d").strftime("%d/%m")


def campanhas_do_dia(regras, avisadas, hoje):
    """Campanhas que começaram (ou entraram no site) e que acabam amanhã.
    avisadas: ids cujo início já foi avisado (None na primeira vez: tudo o que já está ativo conta como avisado).
    Devolve (comecaram, acabam_amanha, avisadas_novas)."""
    amanha = (datetime.strptime(hoje, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")
    ativa = lambda r: (not r.get("inicio") or r["inicio"] <= hoje) and (not r.get("fim") or r["fim"] >= hoje)
    ativas = [r for r in regras if ativa(r)]
    if avisadas is None:
        return [], [], {r["id"] for r in ativas}
    comecaram = [r for r in ativas if r["id"] not in avisadas]
    acabam = [r for r in ativas if r.get("fim") == amanha]
    return comecaram, acabam, set(avisadas) | {r["id"] for r in comecaram}


def texto_campanhas(comecaram, acabam):
    """Texto do aviso das campanhas, por grupos: (quantas, texto completo com uma linha por campanha, texto curto para a notificação)."""
    dia = lambda r: datetime.strptime(r["fim"], "%Y-%m-%d").strftime("%d/%m")
    unicos = lambda l: list(dict.fromkeys(l))
    a = unicos(r["titulo"] + (f" (até {dia(r)})" if r.get("fim") else "") for r in comecaram if r not in acabam)
    b = unicos(r["titulo"] for r in acabam)
    grupos = []
    if a: grupos.append(("Começou" if len(a) == 1 else "Começaram", a))
    if b: grupos.append((("Acaba" if len(b) == 1 else "Acabam") + f" amanhã ({dia(acabam[0])})", b))
    corpo = "\n\n".join(f"{g}:\n" + "\n".join("• " + x for x in l) for g, l in grupos)
    if b: corpo += "\n\nAlgumas campanhas são renovadas. Se for o caso, atualizamos o site assim que estiver confirmado."
    return len(a) + len(b), corpo, " · ".join(f"{g}: {', '.join(l)}" for g, l in grupos)


def vale_para(r, u):
    """A regra vale com os cartões de algum perfil do utilizador (o mesmo critério do site)."""
    for pf in u.get("perfis") or []:
        tem = set(((pf or {}).get("descontos") or {}).get("programas") or [])
        if tem and all(x in tem for x in r.get("requer") or []) and not any(x in tem for x in r.get("exclui") or []):
            return True
    return False


def agregar_vistos(docs, refs, hoje):
    """docs: [{posto, combustivel, preco, data}]; refs: {(posto, combustivel): último preço conhecido na DGEG}.
    Fica, por posto e combustível, o dia mais recente (até 7 dias) e a mediana dos preços desse dia.
    Descarta preços a mais de 20% do último preço da DGEG desse posto (erro de leitura ou abuso)."""
    lim = (datetime.strptime(hoje, "%Y-%m-%d") - timedelta(days=7)).strftime("%Y-%m-%d")
    grupos, vistos = {}, set()
    for d in sorted(docs, key=lambda x: str(x.get("criado") or ""), reverse=True):
        try:
            posto, comb, preco, dia = int(d["posto"]), int(d["combustivel"]), float(d["preco"]), str(d["data"])[:10]
        except (KeyError, TypeError, ValueError):
            continue
        if not (lim <= dia <= hoje) or not (0.5 < preco < 4):
            continue
        ref = refs.get((posto, comb))
        if ref and abs(preco / ref - 1) > 0.2:
            continue
        chave = (d.get("uid"), posto, comb, dia)
        if d.get("uid") and chave in vistos:
            continue  # o mesmo utilizador conta uma vez por posto, combustível e dia (o registo mais recente)
        vistos.add(chave)
        grupos.setdefault((posto, comb), []).append((dia, preco))
    out = {}
    for (posto, comb), l in grupos.items():
        dia = max(x[0] for x in l)
        v = sorted(x[1] for x in l if x[0] == dia)
        med = v[len(v) // 2] if len(v) % 2 else (v[len(v) // 2 - 1] + v[len(v) // 2]) / 2
        out.setdefault(str(posto), {})[str(comb)] = {"preco": round(med, 3), "data": dia, "n": len(v)}
    return out


def eur(v):
    return f"{v:.3f}".replace(".", ",") + " €"


# Código pessoal para as faturas por email (ponto 29): 4 caracteres sem os que se confundem (0/O, 1/I/L).
# Só é pedido quando não é possível confirmar que o email veio mesmo do endereço da conta (ver faturas_email.py).
LETRAS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

# ---------- planos: aviso antes de uma oferta acabar (as contas são as de planos.js) ----------
NOMES_PLANO = {"premium": "⭐ Premium", "familia": "👪 Família", "carro": "🚗 carro extra", "pessoa": "👤 pessoa extra"}
DIA_MS = 86400000


def _ativo(it, t):
    return (it.get("inicio") or 0) <= t and (it.get("fim") is None or it["fim"] > t)


def _fim_encadeado(itens, tipo, t):
    """Fim do plano seguindo os itens encadeados (como em planos.js); None = sem fim. Devolve também o último item."""
    cur, ultimo, mudou = t, None, True
    while mudou:
        mudou = False
        for it in itens:
            if it.get("tipo") != tipo or (it.get("inicio") or 0) > cur or (it.get("fim") is not None and it["fim"] <= cur):
                continue
            if it.get("fim") is None:
                return None, it
            cur, ultimo, mudou = it["fim"], it, True
    return cur, ultimo


def avisos_planos(docs, t, ja):
    """Ofertas a acabar: aviso 7 dias e 1 dia antes. docs = documentos planos/{email}; ja = {email: chaves já enviadas}.
    Só avisa quando o fim vem de uma oferta (os pagamentos terão a renovação do serviço de pagamentos).
    Devolve [(email, chaves novas, fim em ms, nome do que acaba, plano que fica)]."""
    out = []
    for d in docs:
        email, itens = d.get("email"), d.get("itens") or []
        if not email: continue
        at = [it for it in itens if _ativo(it, t)]
        plano = "familia" if any(i.get("tipo") == "familia" for i in at) else "premium" if any(i.get("tipo") == "premium" for i in at) else None
        fins = []
        if plano:
            fim, ult = _fim_encadeado(itens, plano, t)
            if fim is not None and ult and ult.get("origem") != "pago":
                fica = "premium" if plano == "familia" and any(i.get("tipo") == "premium" and _ativo(i, fim) for i in itens) else None
                fins.append((plano + "|" + str(fim), fim, "plano " + NOMES_PLANO[plano], fica))
        for it in at:  # extras oferecidos
            if it.get("tipo") in ("carro", "pessoa") and it.get("origem") != "pago" and it.get("fim") is not None:
                q = int(it.get("qtd") or 1)
                nome = (f"{q} carro extra" if q == 1 else f"{q} carros extra") if it["tipo"] == "carro" else (f"{q} pessoa extra" if q == 1 else f"{q} pessoas extra")
                fins.append((it["tipo"] + "|" + str(it.get("id")), it["fim"], nome, None))
        for chave, fim, nome, fica in fins:
            dias = (fim - t) / DIA_MS
            if dias > 7: continue
            janela = "1" if dias <= 1 else "7"
            k = janela + "|" + chave
            if k in ja.get(email, set()) or (janela == "7" and "1|" + chave in ja.get(email, set())): continue
            novas = [k] + (["7|" + chave] if janela == "1" else [])
            out.append((email, novas, fim, nome, fica))
    return out


def transferir(db, t, tid):
    """Passa um carro (perfil) e o histórico de abastecimentos de uma conta para outra. Devolve (ok, motivo).
    Os carros recebidos vão para users/{para}.recebidos (a página junta-os aos perfis) e o id antigo fica em
    users/{de}.transferidos (para uma página aberta não o repor)."""
    import secrets
    from google.cloud.firestore_v1 import ArrayUnion, ArrayRemove, DELETE_FIELD
    de, para, pid = t.get("de"), t.get("para"), t.get("perfil")
    if not (de and para and pid) or de == para:
        return False, "dados incompletos"
    u_de, u_para = db.collection("users").document(de), db.collection("users").document(para)
    d_de, d_para = (u_de.get().to_dict() or {}), u_para.get()
    if not d_para.exists:
        return False, "a conta que recebe não existe"
    perfis = d_de.get("perfis") or []
    carro = next((p for p in perfis if p.get("id") == pid), None)
    if not carro:
        return False, "o carro já não está na conta"
    novo_id = secrets.token_hex(4)[:7]
    novo = {k: v for k, v in carro.items() if k not in ("descontos",)}
    novo["id"] = novo_id
    n = 0
    if not DRY:
        lote, k = db.batch(), 0
        for f in db.collection("users").document(de).collection("abastecimentos").where("perfil", "==", pid).stream():
            x = f.to_dict(); x["perfil"] = novo_id; x.pop("por", None)
            lote.set(u_para.collection("abastecimentos").document(f.id), x); lote.delete(f.reference); k += 2; n += 1
            if k >= 400: lote.commit(); lote, k = db.batch(), 0
        lote.commit()
        resto = [p for p in perfis if p.get("id") != pid]
        upd = {"perfis": resto, "transferidos": ArrayUnion([pid])}
        if d_de.get("perfilAtivo") == pid: upd["perfilAtivo"] = resto[0]["id"] if resto else ""  # pode ficar sem carros (ex.: vendeu o único)
        u_de.update(upd)
        u_para.update({"recebidos": ArrayUnion([novo])})
        fam = db.collection("familias").document(de); fd = fam.get()
        if fd.exists:
            fu = {f"carros.{pid}": DELETE_FIELD, f"perfis.{pid}": DELETE_FIELD}
            if t.get("saida") and t.get("criadoPor"):
                fu["membros"] = ArrayRemove([t["criadoPor"]]); fu[f"nomes.{t['criadoPor']}"] = DELETE_FIELD
            fam.update(fu)
        # a matrícula só passa se for mesmo de quem transfere (o campo do carro é texto livre: podia ter a de outra pessoa)
        mat = re.sub(r"[^A-Z0-9]", "", str(carro.get("matricula") or "").upper())
        if mat:
            ref = db.collection("matriculas").document(mat); s = ref.get()
            if not s.exists or (s.to_dict() or {}).get("uid") == de: ref.set({"uid": para})
        db.collection("transferencias").document(tid).delete()
    return True, f"{n} abastecimento(s)"


def mover_matricula(db, r):
    """Reclamação aceite: a matrícula passa para quem reclamou e sai do(s) carro(s) do antigo dono.
    Devolve o uid do antigo dono (ou None)."""
    k = r.get("matricula") or ""
    ref = db.collection("matriculas").document(k); s = ref.get()
    antigo = (s.to_dict() or {}).get("uid") if s.exists else None
    if DRY:
        return antigo
    ref.set({"uid": r["uid"]})
    if antigo and antigo != r["uid"]:
        u = db.collection("users").document(antigo); d = u.get().to_dict() or {}
        perfis = d.get("perfis") or []
        novos = [{**p, "matricula": ""} if re.sub(r"[^A-Z0-9]", "", str(p.get("matricula") or "").upper()) == k else p for p in perfis]
        if novos != perfis:
            u.update({"perfis": novos})
        fam = db.collection("familias").document(antigo); fd = fam.get()
        if fd.exists:
            fp = (fd.to_dict() or {}).get("perfis") or {}
            for pid, c in fp.items():
                if re.sub(r"[^A-Z0-9]", "", str(c.get("matricula") or "").upper()) == k:
                    fam.update({f"perfis.{pid}.matricula": ""})
    return antigo


def criar_codigos(db, users):
    import secrets
    existentes = {d.id: (d.to_dict() or {}).get("codigo") for d in db.collection("codigos").stream()}
    usados = set(existentes.values())
    for uid in users:
        if existentes.get(uid):
            continue
        c = "".join(secrets.choice(LETRAS) for _ in range(4))
        while c in usados:
            c = "".join(secrets.choice(LETRAS) for _ in range(4))
        usados.add(c)
        db.collection("codigos").document(uid).set({"codigo": c})
        print(f"Código das faturas criado para {uid}")


def limpar_fills_orfaos(db, users):
    """Limpeza feita uma única vez (pedida pelo dono a 08/12/2026): apaga os abastecimentos de carros que já não existem
    em nenhum perfil da conta (perfis apagados antes de "apagar o perfil" passar a apagar o histórico, v127).
    Ficam: os pendentes e os sem carro (faturas por email por atribuir), os das últimas 48 horas e as contas sem a lista de perfis."""
    try:
        marca = db.collection("sistema").document("limpezas")
        feito = (marca.get().to_dict() or {}).get("fillsOrfaos")
        if not feito:
            limite, n, contas = agora() - timedelta(hours=48), 0, 0
            for uid in list(users):
                u = db.collection("users").document(uid).get().to_dict() or {}  # lido agora: as transferências desta passagem já mudaram perfis
                if not isinstance(u.get("perfis"), list):
                    continue
                ids = {p.get("id") for p in u["perfis"] if isinstance(p, dict)}
                apagar = []
                for d in db.collection("users").document(uid).collection("abastecimentos").stream():
                    f = d.to_dict() or {}
                    pid, cr = f.get("perfil"), f.get("criado")
                    if not pid or pid in ids or f.get("pendente"):
                        continue
                    if cr is not None and hasattr(cr, "timestamp") and cr.timestamp() > limite.timestamp():
                        continue
                    apagar.append(d.reference)
                if apagar:
                    contas += 1; n += len(apagar)
                    if not DRY:
                        for i in range(0, len(apagar), 400):
                            b = db.batch()
                            for r in apagar[i:i + 400]: b.delete(r)
                            b.commit()
            print(f"Limpeza: {n} abastecimento(s) de carros apagados em {contas} conta(s){' (simulação)' if DRY else ''}")
            if not DRY:
                marca.set({"fillsOrfaos": agora().isoformat(), "fillsOrfaosApagados": n}, merge=True)
    except Exception as e:
        print("Limpeza: erro", e)


TOKEN_CAL = re.compile(r"^[A-Za-z0-9_-]{20,64}$")


def perfis_do_calendario(uid, u, familias):
    """Carros que entram no calendário de uma conta: os seus e, se for membro de uma família, os atribuídos pelo Master."""
    perfis = [p for p in (u.get("perfis") or []) if p and not p.get("partilhado")]
    for fid, f in familias.items():
        if fid == uid or uid not in (f.get("membros") or []): continue
        for pid, quem in (f.get("carros") or {}).items():
            p = (f.get("perfis") or {}).get(pid)
            if p and uid in (quem or []): perfis.append({**p, "id": pid, "partilhado": True})
    return perfis


def calendarios(db, users, hoje):
    cals, dono = [], {}
    familias = None
    for uid, u in users.items():
        c = u.get("calendario") or {}
        t = c.get("token")
        if not isinstance(t, str) or not TOKEN_CAL.match(t): continue
        if familias is None: familias = {d.id: d.to_dict() for d in db.collection("familias").stream()}
        cals.append({"token": t, "perfis": perfis_do_calendario(uid, u, familias), "fora": c.get("fora") or [], "tipos": u.get("lembretes") or {}})
        dono[t] = uid
    existentes = {d.id: d.to_dict() for d in db.collection("calendarios").stream()}
    n_apag = 0
    for t, x in existentes.items():  # links trocados ou desligados
        if t not in dono and not DRY:
            db.collection("calendarios").document(t).delete(); n_apag += 1
    if not cals:
        print(f"Calendários: nenhum ativo; {n_apag} antigo(s) apagado(s)"); return
    p = subprocess.run(["node", os.path.join(ROOT, "scripts", "calendario-cli.js")], input=json.dumps({"hoje": hoje, "cals": cals}),
                       capture_output=True, text=True, timeout=120)
    if p.returncode: raise RuntimeError(p.stderr[-500:])
    n_mud = 0
    for t, ics in json.loads(p.stdout or "{}").items():
        e = existentes.get(t) or {}
        if e.get("ics") == ics and e.get("uid") == dono[t]: continue
        n_mud += 1
        if not DRY:
            db.collection("calendarios").document(t).set({"uid": dono[t], "ics": ics, "atualizado": agora()})
    print(f"Calendários: {len(cals)} ativo(s), {n_mud} atualizado(s), {n_apag} antigo(s) apagado(s)")


def resumo_semanal(users, contas, fills, t_ms, dias=7):
    """Números da semana para os administradores (sem dados pessoais).
    contas: [(criada_ms, ultimo_login_ms)]; fills: [(criado_ms ou None, origem)]."""
    ini = t_ms - dias * 86400000
    novos = sum(1 for c, _ in contas if c and c >= ini)
    ativos = sum(1 for _, l in contas if l and l >= ini)
    ab_sem = [o for c, o in fills if c and c >= ini]
    alertas = sum(len(u.get("alertas") or []) for u in users.values())
    com_alerta = sum(1 for u in users.values() if u.get("alertas"))
    carros = sum(len(u.get("perfis") or []) for u in users.values())
    push = sum(1 for u in users.values() if u.get("push"))
    return [
        ("Contas novas", str(novos)), ("Contas no total", str(len(contas))),
        ("Contas que entraram na semana", str(ativos)),
        ("Abastecimentos registados", str(len(ab_sem))), ("… dos quais por email", str(sum(1 for o in ab_sem if o == "email"))),
        ("Abastecimentos no total", str(len(fills))),
        ("Alertas de preço ativos", f"{alertas} (em {com_alerta} contas)"),
        ("Carros", str(carros)), ("Contas com notificações push", str(push)),
    ], novos


def resumo_contas(users, contas, fills, admins=()):
    """Tabela das contas para a administração: só nome, início do email (até ao @), n.º de carros e de abastecimentos
    (e o identificador técnico, para o botão de bloquear). contas: [(uid, nome, email)]; fills: [(dono, por, pendente)]. Num carro partilhado em família, o abastecimento conta para quem o registou."""
    n = {}
    for dono, por, pendente in fills:
        if not pendente:  # os que chegam por email só contam depois de confirmados
            n[por or dono] = n.get(por or dono, 0) + 1
    l = [{"id": uid, "admin": uid in admins, "nome": str((users.get(uid) or {}).get("nome") or nome or "")[:80], "email": str(email or "").split("@")[0][:64],
          "carros": len((users.get(uid) or {}).get("perfis") or []), "abastecimentos": n.get(uid, 0)} for uid, nome, email in contas]
    return sorted(l, key=lambda x: (-x["abastecimentos"], -x["carros"], x["nome"].lower()))


AMIGOS_POR_MES = 5  # regra do dono (20/12/2026): a cada 5 amigos válidos, 1 mês de Premium; sem limite de meses


def falta_amigo(verificado, tem_carro, tem_fill, carro_repetido=False):
    """O que falta para um amigo convidado contar (lista vazia = conta)."""
    falta = []
    if not verificado: falta.append("confirmar o email")
    if not tem_carro: falta.append("juntar um carro com matrícula")
    elif carro_repetido: falta.append("um carro que ainda não tenha contado noutro convite")
    if not tem_fill: falta.append("registar um abastecimento")
    return falta


def mais_um_mes(ms):
    """Mesmo dia do mês seguinte (31/01 → 28 ou 29/02)."""
    import calendar
    d = datetime.fromtimestamp(ms / 1000, timezone.utc)
    a, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return int(d.replace(year=a, month=m, day=min(d.day, calendar.monthrange(a, m)[1])).timestamp() * 1000)


def meses_upgrade(itens_amigo):
    """Meses para quem convidou, pelo plano que o amigo PAGOU: Premium → 1, Família → 2 (ofertas não contam)."""
    pagos = {it.get("tipo") for it in (itens_amigo or []) if it.get("origem") == "pago"}
    return 2 if "familia" in pagos else 1 if "premium" in pagos else 0


def premios_amigos(itens, validos, t, upgrades=None):
    """Meses de Premium que ainda faltam dar a quem convidou:
       - ids amigos-1, amigos-2…: um por cada 5 amigos válidos;
       - ids amigos-<uid>-1, amigos-<uid>-2: por cada amigo que passou a pagar (upgrades = {uid: meses, nome}).
    Cada mês começa quando acaba o Premium que já tem (oferecido ou pago), para não se perder."""
    ja = {it.get("id") for it in itens}
    todos, novos = list(itens), []
    pedidos = [(f"amigos-{k}", f"Convites: {k * AMIGOS_POR_MES} amigos") for k in range(1, validos // AMIGOS_POR_MES + 1)]
    for uid, (meses, nome) in sorted((upgrades or {}).items()):
        pedidos += [(f"amigos-{uid[:12]}-{k}", f"Convites: {nome} passou a {'Família' if meses == 2 else 'Premium'} (mês {k} de {meses})")
                    for k in range(1, meses + 1)]
    for iid, nota in pedidos:
        if iid in ja: continue
        fim, _ = _fim_encadeado(todos, "premium", t)
        if fim is None: break  # Premium sem fim: não há nada a acrescentar
        ini = max(fim, t)
        it = {"id": iid, "tipo": "premium", "qtd": 1, "inicio": ini, "fim": mais_um_mes(ini), "origem": "oferta",
              "nota": nota, "criado": t, "por": "servidor (convites)"}
        todos.append(it); novos.append(it)
    return novos


def processar_amigos(db, auth, firestore, users, mail, email_de):
    """Secção 11 do main (convites de amigos); à parte para se poder testar no emulador."""
    import hashlib
    col = db.collection("amigos")
    ant = {d.id: d.to_dict() for d in col.stream()}
    carros_usados = {x.get("carro"): k for k, x in ant.items() if x.get("estado") == "valido" and x.get("carro")}
    mudou = 0
    for uid, u in users.items():
        por = u.get("convidadoPor")
        if not por or por == uid or por not in users: continue
        a = ant.get(uid) or {}
        if a.get("estado") in ("valido", "anulado"): continue
        try:
            au = auth.get_user(uid)
        except Exception:
            continue
        if not a and int(agora().timestamp() * 1000) - (au.user_metadata.creation_timestamp or 0) > 2 * DIA_MS:
            # a conta já existia (ex.: apagou os dados e voltou a entrar pelo link): não conta
            if not DRY: col.document(uid).set({"por": por, "nome": (u.get("nome") or "Amigo").split()[0][:30], "estado": "anulado",
                                               "falta": ["a conta já existia antes do convite"], "criado": firestore.SERVER_TIMESTAMP})
            continue
        verificado = bool(au.email_verified) or any(p.provider_id in ("google.com", "apple.com") for p in au.provider_data)
        carro = None
        for m in db.collection("matriculas").where("uid", "==", uid).limit(1).stream():
            carro = hashlib.sha256(("enchemais:" + m.id).encode()).hexdigest()[:24]  # só um resumo: quem convidou não vê a matrícula
        repetido = bool(carro and carros_usados.get(carro) not in (None, uid))
        tem_fill = any(not (f.to_dict() or {}).get("pendente")
                       for f in db.collection("users").document(uid).collection("abastecimentos").limit(10).stream())
        falta = falta_amigo(verificado, bool(carro), tem_fill, repetido)
        novo = {"por": por, "nome": (u.get("nome") or au.display_name or "Amigo").split()[0][:30], "falta": falta,
                "estado": "pendente" if falta else "valido", "carro": carro if not falta else None}
        if not a: novo["criado"] = firestore.SERVER_TIMESTAMP
        if not falta: novo["validado"] = firestore.SERVER_TIMESTAMP; carros_usados[carro] = uid
        if {k: a.get(k) for k in ("por", "nome", "falta", "estado")} == {k: novo[k] for k in ("por", "nome", "falta", "estado")}: continue
        mudou += 1
        if DRY: print("Amigos:", uid[:6], novo["estado"], falta); continue
        col.document(uid).set(novo, merge=True)
        ant[uid] = {**a, **novo}
        if not falta:
            n = sum(1 for x in ant.values() if x.get("por") == por and x.get("estado") == "valido")
            r = n % AMIGOS_POR_MES
            mail.enviar(email_de(por), f"{novo['nome']} conta como convite válido ({r or AMIGOS_POR_MES} de {AMIGOS_POR_MES})",
                        f"{novo['nome']} criou conta no {NOME} pelo seu link, juntou um carro e registou um abastecimento. Obrigado!\n\n"
                        + ("Completou 5 convites: tem mais 1 mês de Premium." if r == 0 else
                           f"Faltam {AMIGOS_POR_MES - r} para ganhar mais 1 mês de Premium."),
                        SITE + "conta.html#amigos", rodape=f"Recebe este email porque convidou amigos para o {NOME}.")
    # prémios: 1 mês de Premium por cada 5 válidos, e por cada amigo que passa a pagar (Premium 1 mês, Família 2)
    t_ms = int(agora().timestamp() * 1000)
    conta, ups = {}, {}
    planos = {d.id: d.to_dict() or {} for d in db.collection("planos").stream()}
    for uid, x in ant.items():
        if x.get("estado") == "valido": conta[x.get("por")] = conta.get(x.get("por"), 0) + 1
        if x.get("estado") == "anulado" or not x.get("por"): continue
        try:
            em = (auth.get_user(uid).email or "").lower()
        except Exception:
            continue
        m = meses_upgrade((planos.get(em) or {}).get("itens"))
        if m: ups.setdefault(x["por"], {})[uid] = (m, x.get("nome") or "Um amigo")
    dados = 0
    for por in set(conta) | set(ups):
        n = conta.get(por, 0)
        if n < AMIGOS_POR_MES and not ups.get(por): continue
        try:
            ap = auth.get_user(por)
        except Exception:
            continue
        if not ap.email or not (ap.email_verified or any(p.provider_id in ("google.com", "apple.com") for p in ap.provider_data)): continue
        ref = db.collection("planos").document(ap.email.lower())
        pd = ref.get().to_dict() or {}
        novos = premios_amigos(pd.get("itens") or [], n, t_ms, ups.get(por))
        if not novos: continue
        dados += len(novos)
        if DRY: print("Amigos: prémio para", por[:6], len(novos)); continue
        ref.set({"email": ap.email.lower(), "nome": pd.get("nome") or ap.display_name or "", "itens": (pd.get("itens") or []) + novos,
                 "atualizado": t_ms}, merge=True)
        planos[ap.email.lower()] = {**pd, "itens": (pd.get("itens") or []) + novos}
        up = [it for it in novos if it["id"].count("-") == 2]
        if up:
            mail.enviar(ap.email, f"Ganhou {len(up)} {'mês' if len(up) == 1 else 'meses'} de Premium",
                        "Um amigo que convidou passou a um plano pago: " + "; ".join(sorted({it["nota"].removeprefix("Convites: ").split(" (")[0] for it in up}))
                        + f".\n\nJuntámos {len(up)} {'mês' if len(up) == 1 else 'meses'} de Premium ao seu plano. Obrigado por recomendar o {NOME}!",
                        SITE + "conta.html#plano", rodape=f"Recebe este email porque convidou amigos para o {NOME}.")
    print(f"Amigos: {sum(1 for x in ant.values() if x.get('estado') == 'valido')} válido(s), {mudou} mudança(s), {dados} mês(es) de Premium dado(s)")


def main():
    sa_txt = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if not sa_txt:
        print("Falta o segredo FIREBASE_SERVICE_ACCOUNT; nada a fazer."); return
    sa = json.loads(sa_txt)
    import firebase_admin
    from firebase_admin import credentials, firestore, auth
    firebase_admin.initialize_app(credentials.Certificate(sa))
    db = firestore.client()
    pem, pub = vapid(sa)
    # chave pública para o site (só muda se a conta de serviço mudar)
    pj = os.path.join(ROOT, "data", "push.json")
    try: atual = json.load(open(pj))
    except Exception: atual = {}
    if atual.get("vapidPublicKey") != pub:
        json.dump({"vapidPublicKey": pub}, open(pj, "w"))
        print("Chave pública VAPID atualizada em data/push.json")

    mail, push = Correio(), Push(pem, db)
    push.bloqueadas = bloqueadas = {d.id for d in db.collection("bloqueios").stream()}
    emails = {}
    def email_de(uid):
        if uid in bloqueadas:
            return None
        if uid not in emails:
            try: emails[uid] = auth.get_user(uid).email
            except Exception: emails[uid] = None
        return emails[uid]

    users = {d.id: d.to_dict() for d in db.collection("users").stream()}
    criar_codigos(db, users)
    push.enviar_adiadas(users)
    sistema = db.collection("sistema").document("notificacoes")
    sis = (sistema.get().to_dict() or {})

    # 0a) contas bloqueadas em admin.html (bloqueios/{uid}): fecha a entrada no Firebase; ao desbloquear, volta a abri-la.
    #     Só reabre as que foram fechadas por aqui (lista em sistema/notificacoes), nunca uma desativada à mão na consola.
    fechadas = set(sis.get("contasFechadas") or [])
    if bloqueadas != fechadas and not DRY:
        for uid in bloqueadas ^ fechadas:
            fechar = uid in bloqueadas
            try:
                auth.update_user(uid, disabled=fechar)
                if fechar: auth.revoke_refresh_tokens(uid)
                (fechadas.add if fechar else fechadas.discard)(uid)
            except auth.UserNotFoundError:  # a conta já não existe: limpa o registo
                db.collection("bloqueios").document(uid).delete(); fechadas.discard(uid)
            except Exception as e:
                print("Bloqueio de conta falhou; tenta outra vez na próxima execução:", type(e).__name__)
        sistema.set({"contasFechadas": sorted(fechadas)}, merge=True)
        print(f"Contas bloqueadas: {len(fechadas)}")

    # 0) teste: notificação push para os administradores (workflow_dispatch com "teste")
    if "--teste-push" in sys.argv:
        for d in db.collection("admins").stream():
            u = users.get(d.id) or {}
            print(f"Teste push para {d.id}: {len(u.get('push') or [])} dispositivo(s)")
            push.enviar(d.id, u, "Teste de notificação", "Se está a ver isto, as notificações do site funcionam neste dispositivo.", SITE + "conta.html#avisos", forcar=True)
        mail.fechar(); print(f"Notificações push enviadas: {push.n}"); return

    # 1) alertas de preço
    fichas = {}
    for uid, u in users.items():
        alertas, mudou = u.get("alertas") or [], False
        for a in alertas:
            pid = a.get("posto")
            if not pid: continue
            if pid not in fichas:
                try:
                    with urllib.request.urlopen(urllib.request.Request(API + str(pid), headers={"User-Agent": "postos-abastecimento (alertas)"}), timeout=30) as r:
                        fichas[pid] = json.load(r).get("resultado")
                except Exception:
                    fichas[pid] = None
            p = fichas[pid]
            if not p: continue
            c = next((x for x in p.get("Combustiveis") or [] if x.get("TipoCombustivel") == a.get("combustivel")), None)
            v = preco(c.get("Preco")) if c else None
            if v is None: continue
            lim, av = float(a.get("limite") or 0), a.get("avisado")
            if v <= lim + 1e-9:
                if not av or v < float(av.get("preco", 9)) - 1e-9:
                    titulo = f"{a.get('nome') or p.get('Nome')}: {a.get('combustivel')} a {eur(v)}"
                    corpo = f"O preço baixou para {eur(v)} (o seu alerta era {eur(lim)})."
                    url = f"{SITE}posto.html?id={pid}"
                    env = False
                    if quer(u, "alertas", "email"):
                        dif = round((lim - v) * 100, 1)
                        env |= mail.enviar(email_de(uid), "Alerta de preço: " + titulo,
                            f"O preço baixou para {eur(v)}, abaixo do seu alerta de {eur(lim)}.", url,
                            destaque={"rotulo": a.get("combustivel") or "Preço", "valor": eur(v), "cor": email_html.VERDE,
                                      "sub": f"O seu alerta: {eur(lim)}" + (f" · {str(dif).replace('.', ',')} cênt. abaixo" if dif > 0 else "")},
                            titulo=f"O preço baixou em {a.get('nome') or p.get('Nome')}",
                            linhas=[("Posto", p.get("Nome") or "—"), ("Marca", marca_certa(p.get("Marca"), pid) or "—"), ("Atualizado na DGEG", data_pt(c.get("DataAtualizacao")))])
                    env |= push.enviar(uid, u, "Alerta de preço", f"{titulo} (alerta: {eur(lim)})", url, tipo="alertas")
                    if env:
                        a["avisado"] = {"preco": v, "data": agora().strftime("%Y-%m-%d %H:%M")}; mudou = True
            elif av:
                a.pop("avisado", None); mudou = True  # voltou a subir: o próximo recuo avisa outra vez
        if mudou and not DRY:
            db.collection("users").document(uid).update({"alertas": alertas})

    # 2) previsão da semana (quando sai uma nova)
    try:
        prev = json.load(open(os.path.join(ROOT, "data", "previsao.json"), encoding="utf-8"))
    except Exception:
        prev = None
    if prev and prev.get("semanaInicio") and not prev.get("provisoria") and not prev.get("semAvisos") and sis.get("previsaoEnviada") != prev["semanaInicio"]:
        hoje = (agora() + timedelta(hours=1)).strftime("%Y-%m-%d")
        if hoje < prev["semanaInicio"]:
            def txt(x): return "sem alteração" if abs(x) < 0.0005 else (f"desce {abs(x)*100:.1f}".replace(".", ",") if x < 0 else f"sobe {x*100:.1f}".replace(".", ",")) + " cênt./l"
            ini = datetime.strptime(prev["semanaInicio"], "%Y-%m-%d").strftime("%d/%m")
            fim = datetime.strptime(prev["semanaFim"], "%Y-%m-%d").strftime("%d/%m")
            corpo = f"Gasóleo: {txt(prev['gasoleo'])}\nGasolina: {txt(prev['gasolina'])}"
            for uid, u in users.items():
                if not u.get("previsao"): continue
                if quer(u, "previsao", "email"):
                    cor = lambda x: email_html.VERDE if x < -0.0005 else (email_html.VERMELHO if x > 0.0005 else email_html.SUAVE)
                    seta = lambda x: ("▼ " if x < -0.0005 else "▲ " if x > 0.0005 else "") + txt(x)
                    mail.enviar(email_de(uid), f"Preços na próxima semana ({ini} a {fim})", "Estimativa do setor para a próxima semana (não oficial).",
                                linhas=[("Gasóleo", seta(prev["gasoleo"]), cor(prev["gasoleo"])), ("Gasolina", seta(prev["gasolina"]), cor(prev["gasolina"]))])
                push.enviar(uid, u, f"Próxima semana ({ini} a {fim})", corpo + "\n\nÉ uma estimativa do setor, não oficial.", SITE, tipo="previsao", curto=corpo.replace("\n", " · "))
            if not DRY:
                sistema.set({"previsaoEnviada": prev["semanaInicio"]}, merge=True)

    # 3) pedidos de funcionalidades
    admins = [d.id for d in db.collection("admins").stream()]
    for d in db.collection("pedidos").stream():
        x, ref, upd = d.to_dict(), d.reference, {}
        if not x.get("notificadoAdmin"):
            for aid in admins:
                t = f"Pedido novo{(' #' + str(x['numero'])) if x.get('numero') else ''} de {x.get('nome') or 'um utilizador'}"
                mail.enviar(email_de(aid), CURTO + ": " + t, (x.get("texto") or "") + f"\n\nPágina: {x.get('pagina') or '—'}", SITE + "admin.html")
                push.enviar(aid, users.get(aid), t, (x.get("texto") or "")[:120], SITE + "admin.html", tipo="admin")
            upd["notificadoAdmin"] = True
        msgs = x.get("mensagens") or []
        num = (' #' + str(x['numero'])) if x.get('numero') else ''
        do_admin = [m for m in msgs if m.get("de") == "admin"]
        do_user = [m for m in msgs if m.get("de") == "user"]
        # respostas do utilizador na conversa: avisar os administradores
        if len(do_user) > (x.get("avisadasUser") or 0):
            for aid in admins:
                t = f"Resposta ao pedido{num} de {x.get('nome') or 'um utilizador'}"
                mail.enviar(email_de(aid), CURTO + ": " + t, do_user[-1].get("texto") or "", SITE + "admin.html")
                push.enviar(aid, users.get(aid), t, (do_user[-1].get("texto") or "")[:120], SITE + "admin.html", tipo="admin")
            upd["avisadasUser"] = len(do_user)
        # mudança de estado ou mensagem nova do administrador: avisar quem pediu
        # (sem mensagens novas, a marca fica no formato antigo para não repetir avisos já enviados)
        marca = f"{x.get('estado')}|{x.get('resposta') or ''}" + (f"|{len(do_admin)}" if do_admin else "")
        if x.get("estado") != "novo" and x.get("avisadoEstado") != marca and x.get("uid"):
            u = users.get(x["uid"]) or {}
            ultima = do_admin[-1]["texto"] if do_admin else x.get("resposta")
            t = f"O seu pedido{num} está: {ESTADO.get(x.get('estado'), x.get('estado'))}"
            if do_admin and x.get("avisadoEstado", "").split("|")[0] == x.get("estado"):
                t = f"Nova resposta ao seu pedido{num}"
            corpo = f"Pedido: {(x.get('texto') or '')[:300]}" + (f"\n\nResposta: {ultima}" if ultima else "") + "\n\nPode responder na página da sua conta."
            if quer(u, "pedidos", "email"):
                mail.enviar(email_de(x["uid"]), CURTO + ": " + t, corpo, SITE + "conta.html#ideas")
            push.enviar(x["uid"], u, t, ultima or (x.get("texto") or ""), SITE + "conta.html#ideas", tipo="pedidos")
            upd["avisadoEstado"] = marca
        if upd and not DRY:
            ref.update(upd)

    # 4) talões/faturas enviados para melhorar a leitura
    for d in db.collection("amostras").stream():
        x = d.to_dict()
        # leitura corrigida pelo administrador: avisar quem enviou e apagar o que resta (o ficheiro já foi apagado)
        if x.get("estado") == "corrigido":
            uid = x.get("uid")
            if uid:
                u = users.get(uid) or {}
                t = "Já conseguimos ler o seu talão"
                corpo = (f"Obrigado por ter enviado o talão{(' da ' + x['marca']) if x.get('marca') else ''} que o site não conseguiu ler. "
                         "A leitura já foi melhorada: pode tentar outra vez em Abastecimentos → Registar (fotografia ou ficheiro do talão).\n\n"
                         "O ficheiro que enviou já foi apagado.")
                if quer(u, "pedidos", "email"):
                    mail.enviar(email_de(uid), t, corpo, SITE + "abastecimentos.html")
                push.enviar(uid, u, t, "A leitura já foi melhorada: pode tentar outra vez.", SITE + "abastecimentos.html", tipo="pedidos")
            if not DRY: d.reference.delete()
            print("Talão corrigido: quem o enviou foi avisado")
            continue
        if x.get("notificado"): continue
        if x.get("pedido"):  # o pedido associado já avisa os administradores (ponto 3)
            if not DRY: d.reference.update({"notificado": True})
            continue
        for aid in admins:
            t = f"Talão por ler enviado ({x.get('marca') or 'marca desconhecida'})"
            mail.enviar(email_de(aid), CURTO + ": " + t, f"Ficheiro: {x.get('nome')} ({round((x.get('tamanho') or 0)/1024)} KB). Veja-o e apague-o na página de administração.", SITE + "admin.html")
            push.enviar(aid, users.get(aid), t, x.get("nome") or "", SITE + "admin.html", tipo="admin")
        if not DRY: d.reference.update({"notificado": True})

    # 5) campanhas dos meus cartões (uma vez por dia)
    agl = lisboa(); hoje_l = agl.strftime("%Y-%m-%d")
    if agl.hour >= 9 and sis.get("campanhasDia") != hoje_l:
        try:
            regras = json.load(open(os.path.join(ROOT, "data", "descontos.json"), encoding="utf-8"))["descontos"]
        except Exception as e:
            regras = None; print("Campanhas: não consegui ler data/descontos.json", e)
        if regras is not None:
            av = sis.get("campanhasAvisadas")
            comecaram, acabam, novas = campanhas_do_dia(regras, set(av) if av is not None else None, hoje_l)
            n_av = 0
            for uid, u in users.items():
                if not u.get("avisoCampanhas"): continue
                c = [r for r in comecaram if vale_para(r, u)]
                f = [r for r in acabam if vale_para(r, u)]
                if not c and not f: continue
                n_c, corpo, curto = texto_campanhas(c, f)
                t = "Campanha dos seus cartões" if n_c == 1 else f"{n_c} campanhas dos seus cartões"
                if quer(u, "campanhas", "email"):
                    mail.enviar(email_de(uid), t, corpo + "\n\nVeja as condições de cada campanha em Cartões, no topo da página do site.\nPode desligar estes avisos na sua conta.", SITE)
                push.enviar(uid, u, t, corpo, SITE + "#cartoes", tipo="campanhas", curto=curto)
                n_av += 1
            print(f"Campanhas: {len(comecaram)} começaram, {len(acabam)} acabam amanhã; {n_av} utilizador(es) avisado(s)")
            if not DRY:
                sistema.set({"campanhasDia": hoje_l, "campanhasAvisadas": sorted(novas)}, merge=True)

    # 6) mensagens com mais de 90 dias: apagadas uma vez por dia
    if sis.get("mensagensDia") != hoje_l and not DRY:
        try:
            velhas = int(agora().timestamp() * 1000) - 90 * 86400000
            for uid in users:
                for d in db.collection("users").document(uid).collection("mensagens").where("em", "<", velhas).stream():
                    d.reference.delete()
            sistema.set({"mensagensDia": hoje_l}, merge=True)
        except Exception as e:
            print("Mensagens antigas: erro", type(e).__name__)

    # 7) lembretes dos carros: revisão, inspeção, IUC e seguro (uma vez por dia, a partir das 9h em Lisboa).
    #    As contas são as do site (lembretes.js, corrido no Node); cada aviso sai uma só vez (coleção lembretesEnviados).
    if agl.hour >= 9 and sis.get("lembretesDia") != hoje_l:
        try:
            ent = [{"uid": uid, "perfis": u.get("perfis") or [], "tipos": u.get("lembretes") or {}}
                   for uid, u in users.items() if any((p or {}).get("manut") for p in (u.get("perfis") or []))]
            p = subprocess.run(["node", os.path.join(ROOT, "scripts", "lembretes-cli.js")], input=json.dumps({"hoje": hoje_l, "users": ent}),
                               capture_output=True, text=True, timeout=120)
            if p.returncode: raise RuntimeError(p.stderr[-500:])
            n_l = 0
            for x in json.loads(p.stdout or "[]"):
                uid, u = x["uid"], users.get(x["uid"]) or {}
                ref = db.collection("lembretesEnviados").document(uid)
                ja = set((ref.get().to_dict() or {}).get("chaves") or [])
                novos = [a for a in x["avisos"] if a["chave"] not in ja]
                if not novos: continue
                t = novos[0]["titulo"] + (f" e mais {len(novos) - 1}" if len(novos) > 1 else "") + " — lembrete do seu carro"
                corpo = "\n\n".join(a["texto"] for a in novos)
                if quer(u, "lembretes", "email"):
                    mail.enviar(email_de(uid), t, corpo + "\n\nVeja as próximas datas e mude os dados do carro em A minha conta.\nPode desligar cada tipo de lembrete na sua conta.", SITE + "conta.html#lembretes")
                push.enviar(uid, u, t, "\n".join(a["texto"] for a in novos), SITE + "conta.html#lembretes", tipo="lembretes")
                n_l += 1
                if not DRY:
                    # guarda as chaves (as de datas que já passaram deixam de ser precisas: fica só o último ano)
                    lim = (agora() - timedelta(days=400)).strftime("%Y-%m-%d")
                    manter = [c for c in ja if c.startswith("rev|") or not (m := re.search(r"\d{4}-\d{2}(-\d{2})?", c)) or m.group(0) >= lim[:len(m.group(0))]]
                    ref.set({"chaves": sorted(set(manter) | {a["chave"] for a in novos})})
            print(f"Lembretes: {len(ent)} conta(s) com dados de manutenção; {n_l} avisada(s)")
            if not DRY:
                sistema.set({"lembretesDia": hoje_l}, merge=True)
        except Exception as e:
            print("Lembretes: erro", e)

    # 7a) planos: aviso por email 7 dias e 1 dia antes de uma oferta acabar (uma vez por dia, a partir das 10h em Lisboa).
    #     Cada aviso sai uma só vez (coleção planosAvisos/{email}, só o servidor a lê). Os administradores recebem um resumo.
    if agl.hour >= 10 and sis.get("planosDia") != hoje_l:
        try:
            docs = [d.to_dict() for d in db.collection("planos").stream()]
            ja = {d.id: set((d.to_dict() or {}).get("chaves") or []) for d in db.collection("planosAvisos").stream()}
            t_ms = int(agora().timestamp() * 1000)
            resumo = []
            for email, novas, fim, nome, fica in avisos_planos(docs, t_ms, ja):
                quando = datetime.fromtimestamp(fim / 1000, timezone.utc).astimezone(agl.tzinfo).strftime("%d/%m/%Y")
                depois = (f"Depois continua com o plano {NOMES_PLANO[fica]}." if fica else
                          "Depois a conta volta ao plano Grátis." if nome.startswith("plano ") else
                          "Depois os limites voltam aos do seu plano.")
                corpo = (f"A oferta que lhe fizemos ({nome}) acaba a {quando}. {depois}\n\n"
                         "Os seus carros, abastecimentos e definições ficam todos guardados. "
                         "Durante os testes do site continua a poder usar todas as funcionalidades.\n\n"
                         f"Veja o seu plano em A minha conta.")
                ok = mail.enviar(email, f"A sua oferta ({nome}) acaba a {quando}", corpo, SITE + "conta.html#plano",
                                 rodape=f"Recebe este email porque tem uma oferta no site {NOME}.")
                if ok and not DRY:
                    ref = db.collection("planosAvisos").document(email)
                    ref.set({"chaves": sorted(ja.get(email, set()) | set(novas))})
                    ja.setdefault(email, set()).update(novas)
                resumo.append(f"{email}: {nome} acaba a {quando}")
            if resumo:
                for aid in [d.id for d in db.collection("admins").stream()]:
                    mail.enviar(email_de(aid), f"{CURTO}: {len(resumo)} oferta(s) a acabar", "Avisámos estas contas:\n\n" + "\n".join(resumo) +
                                "\n\nPode prolongar em Administração → Planos e receita.", SITE + "admin.html#planos")
            print(f"Planos: {len(docs)} conta(s) com plano; {len(resumo)} aviso(s) de oferta a acabar")
            if not DRY:
                sistema.set({"planosDia": hoje_l}, merge=True)
        except Exception as e:
            print("Planos: erro", e)

    # 7c) resumo semanal para os administradores: à segunda-feira, a partir das 9h em Lisboa (uma vez por semana).
    #     Só números (visitas, contas, abastecimentos, alertas), sem nomes nem emails.
    semana = "%d-W%02d" % agl.isocalendar()[:2]
    if (agl.weekday() == 0 and agl.hour >= 9 and sis.get("resumoSemana") != semana) or "--resumo" in sys.argv:
        try:
            contas = [(u.user_metadata.creation_timestamp, u.user_metadata.last_sign_in_timestamp)
                      for u in auth.list_users().iterate_all()]
            fills = []
            for d in db.collection_group("abastecimentos").select(["criado", "origem"]).stream():
                x = d.to_dict() or {}; c = x.get("criado")
                fills.append((int(c.timestamp() * 1000) if hasattr(c, "timestamp") else None, x.get("origem")))
            linhas, novos = resumo_semanal(users, contas, fills, int(agora().timestamp() * 1000))
            visitas, aviso_visitas = ler_visitas(SITE.split("/")[2])
            linhas = visitas + linhas
            de = (agl - timedelta(days=7)).strftime("%d/%m")
            for aid in [d.id for d in db.collection("admins").stream()]:
                mail.enviar(email_de(aid), f"{CURTO}: resumo da semana ({de} a {agl.strftime('%d/%m')})",
                            "Os números dos últimos 7 dias. " + aviso_visitas,
                            SITE + "admin.html#contas", rodape=f"Recebe este email por ser administrador de {NOME}.",
                            destaque={"rotulo": "Contas novas", "valor": str(novos)}, linhas=linhas, titulo="Resumo da semana")
            print("Resumo semanal:", "; ".join(f"{a}: {b}" for a, b in linhas))
            if not DRY:
                sistema.set({"resumoSemana": semana}, merge=True)
        except Exception as e:
            print("Resumo semanal: erro", e)

    # 7d) tabela das contas para a administração (resumoContas/atual, só os administradores a leem): de 3 em 3 horas,
    #     para não ler os abastecimentos todos em cada execução. O email completo nunca é gravado aqui.
    t_ms = int(agora().timestamp() * 1000)
    if t_ms - (sis.get("resumoContas") or 0) >= 175 * 60000:
        try:
            contas = [(u.uid, u.display_name, u.email) for u in auth.list_users().iterate_all()]
            fills = [(d.reference.parent.parent.id, (d.to_dict() or {}).get("por"), (d.to_dict() or {}).get("pendente"))
                     for d in db.collection_group("abastecimentos").select(["por", "pendente"]).stream()]
            lista = resumo_contas(users, contas, fills, {d.id for d in db.collection("admins").stream()})
            if not DRY:
                db.collection("resumoContas").document("atual").set({"contas": lista, "em": t_ms})
                sistema.set({"resumoContas": t_ms}, merge=True)
            print(f"Tabela das contas: {len(lista)} contas")
        except Exception as e:
            print("Tabela das contas: erro", e)

    # 7b) calendários subscritos (link secreto por conta, servido pelo Worker em /cal/<token>.ics):
    #     carros da própria conta e, para um membro da família, os que o Master lhe atribuiu; cada pessoa
    #     escolhe os carros (calendario.fora). Só grava quando o conteúdo muda; apaga os links antigos.
    try:
        calendarios(db, users, hoje_l)
    except Exception as e:
        print("Calendários: erro", e)

    # 8) convites para a família: um email para a pessoa convidada (uma vez por convite; no máximo 5 por Master e por corrida)
    try:
        por_master = {}
        for d in db.collection("convites").stream():
            x = d.to_dict()
            if x.get("enviado") or not x.get("email"): continue
            m = x.get("master"); por_master[m] = por_master.get(m, 0) + 1
            if por_master[m] > 5 or not pode_enviar(db, m): continue
            quem = nome_limpo(x.get("nomeMaster"), "Um utilizador")
            ok = mail.enviar(x["email"], f"{quem} convidou-o para a família no site {NOME}",
                f"{quem} quer partilhar consigo um ou mais carros no site {NOME}: vê os carros que lhe forem "
                f"atribuídos e regista os abastecimentos deles (consumos, gastos, lembretes).\n\n"
                f"Para aceitar, entre no site com este email ({x['email']}) e vá a A minha conta → Família. "
                f"Se não conhece quem o convidou, ignore este email.", SITE + "conta.html#familia",
                rodape="Recebe este email porque alguém indicou este endereço para o convidar. Não volta a receber outro deste convite.")
            if ok and not DRY: d.reference.update({"enviado": True})
    except Exception as e:
        print("Convites: erro", e)

    # 9) transferências de carros: avisa quem tem de aceitar/autorizar e faz a mudança das aceites
    try:
        for d in db.collection("transferencias").stream():
            t = d.to_dict(); carro = nome_limpo(t.get("nomeCarro"), "um carro", 80)
            nome_de, nome_por = nome_limpo(t.get("nomeDe")), nome_limpo(t.get("nomePor"))
            if t.get("estado") == "aceite":
                ok, motivo = transferir(db, t, d.id)
                print(f"Transferência {d.id}: {'feita' if ok else 'falhou'} ({motivo})")
                if ok:
                    corpo = f"O carro {carro} e o histórico de abastecimentos passaram para a conta {t.get('email')}."
                    mail.enviar(email_de(t["de"]), f"Transferência concluída: {carro}", corpo, SITE + "conta.html")
                    mail.enviar(t.get("email"), f"Recebeu o carro {carro}", f"O carro {carro} já está nos seus perfis, com o histórico de abastecimentos." +
                        (" Saiu da família." if t.get("saida") else ""), SITE + "conta.html")
                elif not DRY:  # não dá para fazer (ex.: o carro já foi apagado): cancela e avisa quem a criou
                    d.reference.delete()
                    mail.enviar(email_de(t.get("criadoPor")), f"Transferência cancelada: {carro}", f"Não foi possível transferir o carro {carro}: {motivo}.", SITE + "conta.html")
                continue
            if t.get("avisado") or not pode_enviar(db, t.get("criadoPor")): continue
            if t.get("estado") == "proposto":
                ok = mail.enviar(t.get("email"), f"{nome_de or 'Alguém'} quer passar-lhe o carro {carro}",
                    f"{nome_de or 'Um utilizador'} quer passar o carro {carro}, com o histórico de abastecimentos, para a sua conta no site {NOME}.\n\n"
                    f"Para aceitar, entre no site com este email ({t.get('email')}) e vá a A minha conta → Perfis. Se não conhece quem enviou, ignore este email.",
                    SITE + "conta.html", rodape="Recebe este email porque alguém indicou este endereço para lhe passar um carro.")
            else:
                ok = mail.enviar(email_de(t.get("de")), f"{nome_por or 'Um membro'} pede para sair da família com o carro {carro}",
                    f"{nome_por or 'Um membro da família'} pediu para sair da família e levar o carro {carro}, com o histórico, para a conta própria.\n\n"
                    f"Para autorizar ou recusar, vá a A minha conta → Perfis.", SITE + "conta.html")
                push.enviar(t.get("de"), users.get(t.get("de")), "Pedido de saída da família", f"{nome_por or 'Um membro'} quer levar o carro {carro}", SITE + "conta.html", tipo="familia")
            if ok and not DRY: d.reference.update({"avisado": True})
    except Exception as e:
        print("Transferências: erro", e)

    # 10) reclamações de propriedade de matrículas: avisa os administradores; depois de decididas, muda a matrícula e avisa
    try:
        for d in db.collection("reclamacoes").stream():
            r = d.to_dict(); k = r.get("matricula") or ""; mat = f"{k[:2]}-{k[2:4]}-{k[4:]}"
            if r.get("estado") == "novo" and not r.get("avisado"):
                for aid in admins:
                    t = f"Reclamação da matrícula {mat}"
                    mail.enviar(email_de(aid), CURTO + ": " + t, f"{r.get('nome') or 'Um utilizador'} ({r.get('email') or ''}) diz que comprou o carro {mat}, que está noutra conta."
                        + (" Juntou o documento." if r.get("foto") else " Não juntou o documento.") + " Decida na página de administração.", SITE + "admin.html#matriculas")
                    push.enviar(aid, users.get(aid), t, r.get("nome") or "", SITE + "admin.html#matriculas", tipo="admin")
                if not DRY: d.reference.update({"avisado": True})
            elif r.get("estado") in ("aceite", "recusado") and not r.get("processado"):
                if r["estado"] == "aceite":
                    antigo = mover_matricula(db, r)
                    print(f"Reclamação {d.id}: matrícula {mat} passou para a conta que reclamou")
                    mail.enviar(email_de(r.get("uid")), f"Matrícula {mat}: reclamação aceite",
                        f"A matrícula {mat} já está na sua conta. Grave-a no seu carro em A minha conta → Perfis → Editar. O histórico de abastecimentos do antigo dono não passa para a sua conta."
                        + (f"\n\nMensagem do administrador: {r['resposta']}" if r.get("resposta") else ""), SITE + "conta.html")
                    if antigo and antigo != r.get("uid"):
                        mail.enviar(email_de(antigo), f"Matrícula {mat} passou para o novo dono",
                            f"O novo dono do carro {mat} provou a propriedade e a matrícula passou para a conta dele. O carro continua na sua conta, sem matrícula, "
                            f"com o histórico de abastecimentos. Se já não tem o carro, pode apagá-lo em A minha conta → Perfis.", SITE + "conta.html")
                else:
                    mail.enviar(email_de(r.get("uid")), f"Matrícula {mat}: reclamação recusada",
                        "A reclamação da matrícula não foi aceite." + (f"\n\nMotivo: {r['resposta']}" if r.get("resposta") else "")
                        + "\n\nPode fazer um pedido novo, com o documento do carro, em A minha conta (ao gravar a matrícula).", SITE + "conta.html")
                if not DRY: d.reference.update({"processado": True})
    except Exception as e:
        print("Reclamações: erro", e)

    # 11) convites de amigos (link pessoal ?amigo=<uid>): a conta nova guarda convidadoPor (só ao ser criada; as regras
    #     não deixam mudar). Conta quando tem o email confirmado (ou entrou pela Google/Apple), um carro com matrícula
    #     reservada na conta (a mesma matrícula só conta uma vez, mesmo que a conta seja apagada e criada de novo)
    #     e 1 abastecimento registado. Estado em amigos/{uid do amigo} (quem convidou vê os seus; o admin pode anular).
    #     A cada 5 válidos, 1 mês de Premium em planos/{email}; avisa quem convidou por email.
    try:
        processar_amigos(db, auth, firestore, users, mail, email_de)
    except Exception as e:
        print("Amigos: erro", e)

    # 6) preços vistos nos talões → data/precos-vistos.json
    try:
        col = db.collection("precosVistos")
        docs, velhos = [], []
        limite = agora() - timedelta(days=8)
        for d in col.stream():
            x = d.to_dict()
            c = x.get("criado")
            if c and c < limite:
                velhos.append(d.reference)
            else:
                docs.append(x)
        refs = {}
        DG = "https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos?idsTiposComb={}&qtdPorPagina=5000&pagina=1"
        for fid in sorted({int(x.get("combustivel") or 0) for x in docs} - {0}):
            try:
                with urllib.request.urlopen(urllib.request.Request(DG.format(fid), headers={"User-Agent": "postos-abastecimento (precos vistos)"}), timeout=60) as r:
                    for y in json.load(r).get("resultado") or []:
                        v = preco(y.get("Preco"))
                        if v: refs[(int(y["Id"]), fid)] = v
            except Exception as e:
                print("Preços vistos: DGEG indisponível", fid, e)
        try:
            for y in json.load(open(os.path.join(ROOT, "data", "escondidos.json"), encoding="utf-8")).get("postos") or []:
                for k, v in (y.get("p") or {}).items():
                    refs.setdefault((int(y["id"]), int(k)), float(v))
        except Exception:
            pass
        novo = {"postos": agregar_vistos(docs, refs, lisboa().strftime("%Y-%m-%d"))}
        pv = os.path.join(ROOT, "data", "precos-vistos.json")
        try: antes = json.load(open(pv, encoding="utf-8"))
        except Exception: antes = None
        if antes != novo:
            json.dump(novo, open(pv, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            print(f"Preços vistos: {sum(len(v) for v in novo['postos'].values())} preço(s) em data/precos-vistos.json")
        if velhos and not DRY:
            for ref in velhos: ref.delete()
            print(f"Preços vistos: apagados {len(velhos)} registo(s) com mais de 8 dias")
    except Exception as e:
        print("Preços vistos: erro", e)

    limpar_fills_orfaos(db, users)

    mail.fechar()
    print(f"Emails enviados: {mail.n} · notificações push: {push.n}")


if __name__ == "__main__":
    main()
