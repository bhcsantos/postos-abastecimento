"""Faturas enviadas por email: lê a caixa do Gmail do site, cria abastecimentos "pendentes" e responde ao utilizador.

O utilizador reencaminha a fatura (PDF, foto, ou o próprio email da fatura) para <GMAIL_USER com +faturas>,
por exemplo tanquecerto+faturas@gmail.com, a partir do email da sua conta no site. Pode escrever os km no
corpo do email ("km 123456"). Este script (GitHub Actions, junto com os avisos):

  1. procura no Gmail os emails enviados para o endereço +faturas;
  2. identifica a conta pelo remetente;
  3. lê o anexo (PDF com texto, ou imagem/PDF digitalizado com o Tesseract) ou o texto do email;
  4. tenta reconhecer o posto (marca + código postal + nome) na lista da DGEG;
  5. grava em users/{uid}/abastecimentos um registo com pendente=true e os avisos encontrados
     (valores em falta, contas que não batem certo, km abaixo do último registo…);
  6. responde ao remetente com o que leu e o que falta confirmar;
  7. manda o email para o lixo. Os ficheiros não são guardados em lado nenhum.

Segredos: os mesmos dos avisos (FIREBASE_SERVICE_ACCOUNT, GMAIL_USER, GMAIL_APP_PASSWORD).
"""
import email, imaplib, io, json, os, re, shutil, smtplib, subprocess, sys, unicodedata, urllib.request
from datetime import datetime, timedelta, timezone
from email.header import decode_header, make_header
from email.message import EmailMessage
from email.utils import parseaddr

SITE = "https://bhcsantos.github.io/postos-abastecimento/"
DGEG = "https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos"
FUELS = {2101: "Gasóleo simples", 2105: "Gasóleo especial", 3201: "Gasolina 95 simples",
         3205: "Gasolina 95 especial", 3405: "Gasolina 98 especial", 1120: "GPL Auto"}
MARCAS = ["REPSOL", "GALP", "BP", "MOEVE", "CEPSA", "PRIO", "SHELL", "INTERMARCHÉ", "INTERMARCHE", "AUCHAN",
          "ALVES BANDEIRA", "PETROPRIX", "PINGO DOCE", "LECLERC", "JUMBO", "CONTINENTE"]
DRY = "--teste" in sys.argv


def sem_acentos(s):
    return unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode()


def nr(s):
    return float(re.sub(r"\s", "", s).replace(",", "."))


# ---------- leitura do talão (igual à da página abastecimentos.html) ----------
def ler_talao(t):
    T = t.upper().replace("|", " ")
    T = re.sub(r"(\d)\s*[,.]\s*(\d)", r"\1,\2", T)
    r = {}
    m = re.search(r"(\d{1,3},\d{2,3})\s*(L|LT|LTS|LITROS)\b", T) or re.search(r"(QTD|QUANT[A-Z.]*|LITROS|VOLUME|LTS)[^\d\n]{0,15}(\d{1,3},\d{2,3})", T)
    if m:
        r["litros"] = nr(m.group(2) if re.search(r"\d", m.group(2) or "") else m.group(1))
    m = re.search(r"(\d,\d{3})\s*(€|EUR)?\s*/\s*L", T) or re.search(r"(P\.?\s?UNIT[A-Z.]*|PRE[CÇ]O(\s*/\s*L)?|PVP|UNIT[A-Z.]*)[^\d\n]{0,15}(\d,\d{3})", T)
    if m:
        r["preco"] = nr(m.group(3) if m.lastindex and m.lastindex >= 3 and m.group(3) else m.group(1))
    if "preco" not in r:
        c = [nr(x) for x in re.findall(r"\b(\d,\d{3})\b", T) if 0.7 < nr(x) < 3.5]
        if c:
            r["preco"] = c[0]
    # descontos: soma as várias linhas; se houver uma linha com o total dos descontos, usa só essa
    # saldo de cartão/app usado para pagar (ex.: "Desc. My Repsol Comb") fica à parte: não é desconto
    # (se o valor não estiver na mesma linha, procura nas linhas seguintes até um separador; ex.: Petroprix "Desc. Comercial")
    ld, ls = [], []
    linhas = T.split("\n")
    for i, l in enumerate(linhas):
        if re.search(r"DESC(?!RI)[A-Z.]*|PROMO[A-Z.]*|CAMPANHA|SALDO", l):
            v = re.findall(r"\d{1,3},\d{2}(?!\d)", l)
            if not v:
                seg = []
                for x in linhas[i + 1:i + 9]:
                    if re.search(r"[-=]{5,}", x) or re.search(r"[A-Z]{3,}", x):
                        break
                    seg.append(x)
                v = re.findall(r"\d{1,3},\d{2}(?!\d)", " ".join(seg))
            if v and nr(v[-1]) > 0:
                (ls if re.search(r"MY\s*REPSOL|SALDO|WAYLET", l) else ld).append(("TOTAL" in l, nr(v[-1])))
    if ls:
        r["saldo"] = round(sum(v for _, v in ls), 2)
    if ld:
        tot = [v for t, v in ld if t]
        r["desconto"] = tot[0] if tot else round(sum(v for _, v in ld), 2)
    # total: primeiro "TOTAL DOCUMENTO/A PAGAR…" com o valor em € (pode estar nas linhas seguintes), senão o 1.º "TOTAL"
    m = re.search(r"TOTAL\s*(DOCUMENTO|A\s*PAGAR|PAGO|FATURA)[\s\S]{0,80}?(\d{1,4},\d{2})\s*(€|EUR)", T) \
        or re.search(r"TOTAL\s*(DOCUMENTO|A\s*PAGAR|PAGO|FATURA)?\s*:?\s*(?:€|EUR)\s*(\d{1,4},\d{2})\b", T) \
        or re.search(r"(TOTAL|A\s*PAGAR|VALOR|MONTANTE|PAGO)[^\d\n]{0,40}(\d{1,4},\d{2})\b", T)
    if m and nr(m.group(2)) > 0:
        r["total"] = nr(m.group(2))
    # litros sem unidade (ex.: Moeve "16.13 023574 03 S-CH 95 1.908 30.78"): numa linha, quantidade × preço = valor
    fl = None
    if "litros" not in r:
        for l in T.split("\n"):
            ns = [nr(x) for x in re.findall(r"(?<![\d,])\d{1,4},\d{1,3}(?![\d,])", l)]
            hit = next(((q, p, v) for i, q in enumerate(ns) for j, p in enumerate(ns) for v in ns[j + 1:]
                        if i < j and 0.7 < p < 3.5 and q > 1 and abs(q * p - v) <= 0.02), None)
            if hit:
                r.setdefault("preco", hit[1])
                r["litros"] = hit[0]
                fl = fuel_linha(l)
                break
    if "total" not in r:
        c = [nr(x) for x in re.findall(r"\b(\d{1,4},\d{2})\b", T) if 2 < nr(x) < 500]
        if c:
            r["total"] = max(c)
    m = re.search(r"\b(\d{2})[-/.](\d{2})[-/.](\d{4}|\d{2})\b", T) or re.search(r"\b(\d{4})[-/.](\d{2})[-/.](\d{2})\b", T)
    if m:
        a, b, c = m.groups()
        y, mo, d = (a, b, c) if len(a) == 4 else ("20" + c if len(c) == 2 else c, b, a)
        if 1 <= int(mo) <= 12 and 1 <= int(d) <= 31 and int(y) >= 2020:
            r["data"] = f"{y}-{mo}-{d}"
    # ignora a legenda do rodapé (ex.: Repsol "%EF | %R | CO2 … Gasoli.95 / Gasoleos / Autogas")
    TF = "\n".join(l for l in T.split("\n") if not re.search(r"CO2|ENERGIA|SCE/L|RENOV|F[OÓ]SSIL", l))
    adit = re.search(r"ADIT|ULTIMATE|V-?POWER|NEOTECH|EVOLOGIC|\bMAX\b|[ÓO]PTIMA|ACTIVE|ESPECIAL|PREMIUM|\bPREM\b|[0-9]PREM\b|PLUS", TF)
    if fl:
        r["fuel"] = fl
    elif re.search(r"GPL|AUTOG[AÁ]S", TF):
        r["fuel"] = 1120
    elif re.search(r"GAS[OÓ]LEO|DIESEL|\bGASOIL", TF):
        r["fuel"] = 2105 if adit else 2101
    elif re.search(r"EFITEC\s?98|\b98\b", TF) and re.search(r"GASOLINA|SP\s?98|SEM\s*CHUMBO|EFITEC", TF):
        r["fuel"] = 3405
    elif re.search(r"GASOLINA|SP\s?95|SEM\s*CHUMBO|\b95\b|EFITEC", TF):
        r["fuel"] = 3205 if adit else 3201
    mk = next((x for x in MARCAS if re.search(r"\b" + re.escape(x) + r"\b", T)), None)
    if mk:
        r["marca"] = {"CEPSA": "MOEVE", "INTERMARCHE": "INTERMARCHÉ"}.get(mk, mk)
    cp = re.search(r"\b(\d{4})-(\d{3})\b", T)
    if cp:
        r["cp"] = cp.group(0)
    # saldo pago como forma de pagamento (ex.: "PAG. SALDO GOW"): o total do talão inclui-o → total pago = total − saldo
    if r.get("saldo") and r.get("litros") and r.get("preco") and r.get("total") \
            and abs(r["litros"] * r["preco"] - r.get("desconto", 0) - r["total"]) <= 0.06:
        r["total"] = round(r["total"] - r["saldo"], 2)
    if r.get("litros") and r.get("preco") and not r.get("total"):
        r["total"] = round(r["litros"] * r["preco"] - r.get("desconto", 0) - r.get("saldo", 0), 2)
    if r.get("litros") and r.get("total") and not r.get("preco"):
        r["preco"] = round((r["total"] + r.get("desconto", 0) + r.get("saldo", 0)) / r["litros"], 3)
    if r.get("preco") and r.get("total") and not r.get("litros"):
        r["litros"] = round((r["total"] + r.get("desconto", 0) + r.get("saldo", 0)) / r["preco"], 2)
    r["itens"] = itens_talao(T, r)
    return r


def fuel_linha(l):
    adit = re.search(r"ADIT|ULTIMATE|V-?POWER|NEOTECH|EVOLOGIC|\bMAX\b|[ÓO]PTIMA|ACTIVE|ESPECIAL|PREM|PLUS", l)
    if re.search(r"GPL|AUTOG[AÁ]S", l): return 1120
    if re.search(r"GAS[OÓ]LEO|DIESEL|GASOIL", l): return 2105 if adit else 2101
    if re.search(r"(?<![\d,])98(?![\d,])|EFITEC\s?98", l): return 3405
    if re.search(r"(?<![\d,])95(?![\d,])|GASOLINA|CHUMBO|EFITEC\s?95", l): return 3205 if adit else 3201
    return None


def itens_talao(T, r):
    """Talão com vários abastecimentos (ex.: gasolina 98 e 95): uma linha por artigo com quantidade × preço = valor;
    os descontos das linhas seguintes são desse artigo; o saldo usado é repartido na proporção do valor.
    Devolve a lista (2 ou mais) ou None."""
    linhas, it, cur = T.split("\n"), [], None
    for i, l in enumerate(linhas):
        ns = [nr(x) for x in re.findall(r"(?<![\d,])\d{1,4},\d{1,3}(?![\d,])", l)]
        hit = next(({"litros": q, "preco": p, "valor": v} for a, q in enumerate(ns) for b, p in enumerate(ns) for v in ns[b + 1:]
                    if a < b and 0.7 < p < 3.5 and q > 1 and abs(q * p - v) <= 0.02), None)
        if hit:
            if any(x["litros"] == hit["litros"] and x["valor"] == hit["valor"] for x in it):
                cur = None; continue
            cur = {**hit, "fuel": fuel_linha(l) or r.get("fuel"), "desconto": 0.0}
            it.append(cur); continue
        if not cur:
            continue
        if re.search(r"T\.?\s?IVA|TOTAL|SUBTOTAL|[-=_*]{5,}", l):
            cur = None; continue
        if re.search(r"DESC(?!RI)", l) and not re.search(r"MY\s*REPSOL|SALDO|WAYLET", l):
            v = re.findall(r"\d{1,3},\d{2}(?!\d)", l)
            if not v and i + 1 < len(linhas) and not re.search(r"[A-Z]{3,}", linhas[i + 1]):
                v = re.findall(r"\d{1,3},\d{2}(?!\d)", linhas[i + 1])
            if v:
                cur["desconto"] = round(cur["desconto"] + nr(v[-1]), 2)
    if len(it) < 2:
        return None
    liq = [x["valor"] - x["desconto"] for x in it]
    soma, saldo = sum(liq), r.get("saldo") or 0
    resto = saldo
    for k, x in enumerate(it):
        parte = round(resto, 2) if k == len(it) - 1 else round(saldo * liq[k] / soma, 2)
        resto -= parte
        x["saldo"], x["total"] = parte, round(liq[k] - parte, 2)
    return it


def ler_km(corpo):
    """Km escritos pelo utilizador no topo do email (antes da mensagem reencaminhada)."""
    topo = re.split(r"-{3,}\s*(Forwarded|Mensagem encaminhada|Mensagem original|Original Message)|^\s*(De|From):", corpo, flags=re.I | re.M)[0]
    m = re.search(r"\bkms?\b\s*[:=]?\s*([\d][\d .]{2,9}\d)", topo, re.I) or re.search(r"([\d][\d .]{2,9}\d)\s*kms?\b", topo, re.I)
    if not m:
        return None
    v = int(re.sub(r"[ .]", "", m.group(1)))
    return v if 100 <= v <= 2_000_000 else None


# ---------- anexos ----------
def texto_pdf(dados):
    from pypdf import PdfReader
    try:
        rd = PdfReader(io.BytesIO(dados))
        return "\n".join((p.extract_text() or "") for p in rd.pages[:3])
    except Exception:
        return ""


def tesseract_ok():
    if shutil.which("tesseract"):
        return True
    if DRY:
        return False
    subprocess.run(["sudo", "apt-get", "install", "-y", "-qq", "tesseract-ocr", "tesseract-ocr-por"], capture_output=True)
    return bool(shutil.which("tesseract"))


def texto_imagem(dados):
    if not tesseract_ok():
        return ""
    import pytesseract
    from PIL import Image, ImageOps
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(dados))).convert("L")
    if max(img.size) > 2000:
        img.thumbnail((2000, 2000))
    return pytesseract.image_to_string(img, lang="por")


def texto_pdf_digitalizado(dados):
    """PDF sem texto: converte a 1.ª página em imagem (pdftoppm) e lê-a."""
    if not shutil.which("pdftoppm") and not DRY:
        subprocess.run(["sudo", "apt-get", "install", "-y", "-qq", "poppler-utils"], capture_output=True)
    try:
        p = subprocess.run(["pdftoppm", "-r", "200", "-f", "1", "-l", "1", "-png", "-", "-"], input=dados, capture_output=True, timeout=60)
        return texto_imagem(p.stdout) if p.stdout else ""
    except Exception:
        return ""


def corpo_e_anexos(msg):
    corpo, html, anexos = "", "", []
    for part in msg.walk():
        if part.get_content_maintype() == "multipart":
            continue
        ct, fn = part.get_content_type(), part.get_filename()
        dados = part.get_payload(decode=True) or b""
        if fn or ct in ("application/pdf",) or ct.startswith("image/"):
            if ct == "application/pdf" or (fn or "").lower().endswith(".pdf"):
                anexos.append(("pdf", dados))
            elif ct.startswith("image/"):
                anexos.append(("img", dados))
        elif ct == "text/plain":
            corpo += dados.decode(part.get_content_charset() or "utf-8", "replace") + "\n"
        elif ct == "text/html":
            html += dados.decode(part.get_content_charset() or "utf-8", "replace")
    if not corpo and html:
        corpo = re.sub(r"<(br|/p|/div|/tr)[^>]*>", "\n", html, flags=re.I)
        corpo = re.sub(r"<[^>]+>", " ", corpo)
        corpo = re.sub(r"&nbsp;", " ", corpo)
    return corpo, anexos


# ---------- posto: marca + código postal + nome ----------
_postos = {}


def postos(fid):
    if fid not in _postos:
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{DGEG}?idsTiposComb={fid}&qtdPorPagina=5000&pagina=1", headers={"User-Agent": "postos-abastecimento (faturas)"}), timeout=60) as r:
                _postos[fid] = json.load(r).get("resultado") or []
        except Exception:
            _postos[fid] = []
        # postos que a DGEG escondeu por não atualizarem o preço (data/escondidos.json): também podem estar no talão
        try:
            ids = {x.get("Id") for x in _postos[fid]}
            esc = json.load(open(os.path.join(os.path.dirname(__file__), "..", "data", "escondidos.json"), encoding="utf-8")).get("postos") or []
            _postos[fid] += [{"Id": x["id"], "Nome": x["n"], "Marca": x["b"], "Morada": x.get("a") or "", "CodPostal": x.get("cp") or "",
                              "Localidade": x.get("locn") or "", "Distrito": ""} for x in esc if str(fid) in (x.get("p") or {}) and x["id"] not in ids]
        except Exception:
            pass
    return _postos[fid]


def adivinhar_posto(r, texto, fid):
    if not r.get("marca"):
        return None
    marca = r["marca"]
    cand = [x for x in postos(fid) if {"CEPSA": "MOEVE"}.get(str(x.get("Marca", "")).strip().upper(), str(x.get("Marca", "")).strip().upper()) == marca]
    # código postal: igual +3, mesma zona +1 (não exclui outros: a DGEG às vezes tem um código diferente do talão)
    PAL = r"[A-Z]{4,}|\b[IVX]{1,4}\b"
    T = set(re.findall(PAL, sem_acentos(texto.upper())))
    def pont(x):
        palavras = set(re.findall(PAL, sem_acentos((str(x.get("Nome", "")) + " " + str(x.get("Morada", "")) + " " + str(x.get("Localidade", ""))).upper())))
        cp = str(x.get("CodPostal", ""))
        return len(palavras & T) + (3 if r.get("cp") and cp == r["cp"] else 1 if r.get("cp") and cp[:4] == r["cp"][:4] else 0)
    cand = sorted(cand, key=pont, reverse=True)
    if cand and pont(cand[0]) >= 2 and (len(cand) == 1 or pont(cand[0]) > pont(cand[1])):
        x = cand[0]
        return {"id": x["Id"], "nome": str(x["Nome"]).strip(), "marca": marca, "distrito": x.get("Distrito") or ""}
    return None


def escolher_perfil(perfis, ativo, corpo, texto, fuel, km, fills):
    """Em que carro pôr o abastecimento: matrícula > nome do carro > combustível > quilómetros > perfil ativo.
    Devolve (perfil, motivo, certo)."""
    carros = [p for p in perfis if p.get("tipo") != "eletrico"] or perfis
    if len(carros) <= 1:
        return (carros[0] if carros else {}), "único carro", True
    sem = lambda t: re.sub(r"[^A-Z0-9]", "", sem_acentos(str(t).upper()))
    tudo = sem(corpo + " " + texto)
    m = [p for p in carros if p.get("matricula") and sem(p["matricula"]) in tudo]
    if len(m) == 1:
        return m[0], f"matrícula {m[0]['matricula']}", True
    topo = sem_acentos(re.split(r"-{3,}\s*(Forwarded|Mensagem encaminhada)", corpo, flags=re.I)[0].upper())
    m = [p for p in carros if p.get("nome") and len(p["nome"]) >= 3 and sem_acentos(p["nome"].upper()) in topo]
    if not m:  # basta uma palavra distintiva do nome (ex.: "BMW", "Clio")
        def palavras(p): return [w for w in re.findall(r"[A-Z0-9]{3,}", sem_acentos(str(p.get("nome", "")).upper())) if not w.isdigit()]
        m = [p for p in carros if any(re.search(r"\b" + w + r"\b", topo) and all(w not in palavras(q) for q in carros if q is not p) for w in palavras(p))]
    if len(m) == 1:
        return m[0], f"nome \"{m[0].get('nome')}\" no email", True
    if fuel:
        m = [p for p in carros if fuel in [int(x) for x in (p.get("combustiveis") or [p.get("combustivel")]) if x]]
        if len(m) == 1:
            return m[0], "único carro com este combustível", True
    if km:
        delta = []
        for p in carros:
            ks = [f.get("km") for f in fills if f.get("perfil") == p.get("id") and f.get("km") and not f.get("pendente")]
            if ks and 0 < km - max(ks) <= 3000:
                delta.append((km - max(ks), p))
        if len(delta) == 1:
            return delta[0][1], "quilómetros a seguir aos do último registo", True
    p = next((p for p in carros if p.get("id") == ativo), carros[0])
    return p, "perfil ativo", False


def eur(v, d=2):
    return f"{v:.{d}f}".replace(".", ",") + " €"


def remetente_confirmado(msg, remetente):
    """O Gmail confirma o remetente (DMARC) no primeiro cabeçalho Authentication-Results, que é o dele.
    Um email com o remetente falsificado não passa: aí só é aceite com o código pessoal da conta."""
    ar = (msg.get_all("Authentication-Results") or [""])[0]
    if not ar.strip().lower().startswith("mx.google.com"):
        return False
    dominio = remetente.rsplit("@", 1)[-1].lower()
    m = re.search(r"dmarc=(\w+)[^;]*header\.from=([\w.-]+)", ar, re.I)
    return bool(m and m.group(1).lower() == "pass" and m.group(2).lower() == dominio)


def main():
    sa_txt, user, pw = os.environ.get("FIREBASE_SERVICE_ACCOUNT"), os.environ.get("GMAIL_USER"), os.environ.get("GMAIL_APP_PASSWORD")
    if not (sa_txt and user and pw):
        print("Faltam segredos; nada a fazer."); return
    alias = user.replace("@", "+faturas@", 1)
    im = imaplib.IMAP4_SSL("imap.gmail.com")
    im.login(user, pw)
    im.select("INBOX")
    typ, data = im.search(None, "X-GM-RAW", f'"to:{alias}"')
    ids = data[0].split() if typ == "OK" else []
    print(f"{len(ids)} email(s) para {alias}")
    if not ids:
        im.logout(); return
    import firebase_admin
    from firebase_admin import credentials, firestore, auth
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(json.loads(sa_txt)))
    db = firestore.client()
    smtp = smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30)
    smtp.login(user, pw)

    def responder(para, assunto, texto):
        m = EmailMessage()
        m["From"], m["To"], m["Subject"] = f"Postos de Abastecimento <{user}>", para, assunto
        m.set_content(texto + f"\n\nVer e confirmar: {SITE}abastecimentos.html\n\n—\nResposta automática do site Postos de Abastecimento. O anexo não foi guardado.")
        if DRY:
            print("[resposta]", para, assunto, "\n", texto)
        else:
            smtp.send_message(m)

    for num in ids:
        typ, md = im.fetch(num, "(RFC822)")
        msg = email.message_from_bytes(md[0][1])
        remetente = parseaddr(msg.get("From", ""))[1].lower()
        assunto = str(make_header(decode_header(msg.get("Subject", ""))))
        try:
            u = auth.get_user_by_email(remetente)
        except Exception:
            responder(remetente, "Não encontrei a sua conta", f"Recebemos o email \"{assunto}\", mas não há nenhuma conta no site Postos de Abastecimento com o endereço {remetente}.\nReencaminhe a fatura a partir do email com que entra no site, ou crie uma conta em {SITE}conta.html.")
            if not DRY: im.store(num, "+X-GM-LABELS", "\\Trash")
            continue
        corpo, anexos = corpo_e_anexos(msg)
        if not remetente_confirmado(msg, remetente):
            cod = (db.collection("codigos").document(u.uid).get().to_dict() or {}).get("codigo")
            if not cod or not re.search(r"#?\b" + re.escape(cod) + r"\b", f"{assunto}\n{corpo}", re.I):
                print(f"Remetente não confirmado e sem código: {remetente}")
                responder(remetente, "Fatura não registada: falta o seu código",
                          f"Recebemos o email \"{assunto}\" com o seu endereço, mas não foi possível confirmar que foi enviado por si.\n"
                          f"Por segurança, reencaminhe-o de novo com o seu código pessoal no assunto (por exemplo, \"Fatura #XXXX\"). "
                          f"O código está na página Abastecimentos, na caixa \"Ou por email\".\nSe não foi você, pode ignorar esta mensagem.")
                if not DRY: im.store(num, "+X-GM-LABELS", "\\Trash")
                continue
        texto = ""
        for tipo, dados in anexos:
            t = texto_pdf(dados) if tipo == "pdf" else ""
            if tipo == "pdf" and len(re.sub(r"\s", "", t)) < 40:
                t = texto_pdf_digitalizado(dados)
            elif tipo == "img":
                t = texto_imagem(dados)
            if len(re.sub(r"\s", "", t)) > 40:
                texto = t; break
        if not texto:
            texto = corpo  # a fatura pode vir no próprio corpo do email
        r_todo = ler_talao(texto)
        km = ler_km(corpo)
        ud = db.collection("users").document(u.uid).get().to_dict() or {}
        perfis = ud.get("perfis") or []
        fills = [d.to_dict() for d in db.collection("users").document(u.uid).collection("abastecimentos").stream()]
        # talão com vários abastecimentos: um pendente por cada (podem ser de carros diferentes)
        partes = [dict(r_todo, litros=x["litros"], preco=x["preco"], total=x["total"], desconto=x["desconto"],
                       saldo=x["saldo"], fuel=x["fuel"] or r_todo.get("fuel")) for x in r_todo["itens"]] if r_todo.get("itens") else [r_todo]
        blocos = []
        for n_parte, r in enumerate(partes, 1):
            perfil, motivo, certo = escolher_perfil(perfis, ud.get("perfilAtivo"), corpo, texto, r.get("fuel"), km, fills)
            fid = r.get("fuel") or int(perfil.get("combustivel") or 2101)
            posto = adivinhar_posto(r, texto, fid) if r.get("marca") else None
            avisos = [f"Talão com {len(partes)} abastecimentos: este é o {n_parte}.º ({FUELS.get(r.get('fuel'), 'combustível')}). Confirme o carro e os km de cada um."] if len(partes) > 1 else []
            if not r.get("litros") or not r.get("total"):
                avisos.append("Não consegui ler os litros ou o total: complete-os.")
            if r.get("litros") and r.get("preco") and r.get("total") and abs(r["litros"] * r["preco"] - r.get("desconto", 0) - r.get("saldo", 0) - r["total"]) > 0.06:
                avisos.append(f"{r['litros']:.2f} L × {eur(r['preco'], 3)} não dá o total {eur(r['total'])}: algum valor foi mal lido.")
            if not r.get("data"):
                avisos.append("Não encontrei a data: usei a data de hoje.")
            if not certo:
                avisos.append(f"Tem mais de um carro e não consegui saber qual: ficou no \"{perfil.get('nome') or 'perfil ativo'}\". Confirme o carro (da próxima vez, escreva a matrícula ou o nome do carro no email).")
            ult = max([f.get("km") or 0 for f in fills if f.get("perfil") == perfil.get("id") and not f.get("pendente")] or [0])
            if km is None:
                avisos.append("Sem quilómetros: escreva \"km 123456\" no email da próxima vez, ou acrescente-os na app.")
            elif ult and km <= ult:
                avisos.append(f"Os km ({km:,}) são menos do que no último registo ({ult:,}): confirme se escreveu bem.".replace(",", " "))
            elif ult and km - ult > 3000:
                avisos.append(f"{km - ult:,} km desde o último registo: confirme o valor.".replace(",", " "))
            if r.get("fuel") and perfil.get("tipo") != "eletrico":
                fl = [int(x) for x in (perfil.get("combustiveis") or [perfil.get("combustivel")]) if x]
                if fl and r["fuel"] not in fl:
                    avisos.append(f"A fatura diz {FUELS[r['fuel']]}, que não está no perfil do carro.")
            if r.get("marca") and not posto:
                avisos.append(f"Não consegui saber qual o posto {r['marca']}: escolha-o na app.")
            hoje = (datetime.now(timezone.utc) + timedelta(hours=1)).strftime("%Y-%m-%d")
            x = {"perfil": perfil.get("id", ""), "data": r.get("data") or hoje, "km": km, "litros": r.get("litros"), "precoLitro": r.get("preco"),
                 "total": r.get("total"), "desconto": r.get("desconto") or None, "saldoUsado": r.get("saldo") or None, "combustivel": fid, "cheio": True, "posto": posto, "esperado": None,
                 "pendente": True, "origem": "email", "avisos": avisos, "criado": firestore.SERVER_TIMESTAMP}
            if DRY:
                print("[abastecimento]", u.uid, {k: v for k, v in x.items() if k != "criado"})
            else:
                db.collection("users").document(u.uid).collection("abastecimentos").add(x)
            linhas = ([f"— Abastecimento {n_parte} de {len(partes)} —"] if len(partes) > 1 else []) + [f"Carro: {perfil.get('nome') or '—'}{(' · ' + perfil['matricula']) if perfil.get('matricula') else ''} ({motivo})", f"Data: {x['data']}", f"Posto: {posto['marca'] + ' · ' + posto['nome'] if posto else (r.get('marca') or 'por indicar')}",
                      f"Combustível: {FUELS.get(fid, '')}", f"Litros: {r['litros']:.2f}" if r.get("litros") else "Litros: por ler",
                      f"Preço por litro: {eur(r['preco'], 3)}" if r.get("preco") else "Preço por litro: por ler",
                      f"Total: {eur(r['total'])}" if r.get("total") else "Total: por ler", f"Quilómetros: {km:,}".replace(",", " ") if km else "Quilómetros: por indicar"]
            blocos.append("\n".join(linhas) + ("\n\nA verificar:\n- " + "\n- ".join(avisos) if avisos else "\n\nTudo parece certo."))
        varios = len(partes) > 1
        responder(remetente, f"Abastecimentos recebidos (confirme)" if varios else f"Abastecimento recebido ({'confirme' if avisos else 'por confirmar'})",
                  ("Lemos a fatura que reencaminhou. Tinha " + str(len(partes)) + " abastecimentos e criámos um pendente para cada:\n\n" if varios
                   else "Lemos a fatura que reencaminhou e criámos um abastecimento pendente:\n\n") + "\n\n".join(blocos) + "\n\nAbra a app para confirmar ou corrigir.")
        if not DRY:
            im.store(num, "+X-GM-LABELS", "\\Trash")
    smtp.quit()
    im.logout()


if __name__ == "__main__":
    main()
