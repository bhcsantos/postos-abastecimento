"""Faturas enviadas por email: lê a caixa do Gmail do site, cria abastecimentos "pendentes" e responde ao utilizador.

O utilizador reencaminha a fatura (PDF, foto, ou o próprio email da fatura) para <GMAIL_USER com +faturas>,
por exemplo o emailFaturas de marca.json, a partir do email da sua conta no site. Pode escrever os km no
corpo do email ("km 123456") ou juntar uma foto do conta-quilómetros. Este script (GitHub Actions, junto com os avisos):

  1. procura no Gmail os emails enviados para o endereço +faturas;
  2. identifica a conta pelo remetente;
  3. lê o anexo (PDF com texto, ou imagem/PDF digitalizado com o Tesseract) ou o texto do email;
  4. tenta reconhecer o posto (marca + código postal + nome) na lista da DGEG;
  5. grava em users/{uid}/abastecimentos um registo com pendente=true e os avisos encontrados
     (valores em falta, contas que não batem certo, km abaixo do último registo…);
  6. responde ao remetente com o que leu e o que falta confirmar;
  7. manda o email para o lixo. Os ficheiros não são guardados em lado nenhum.

Segredos: os mesmos dos avisos (FIREBASE_SERVICE_ACCOUNT, GMAIL_USER, GMAIL_APP_PASSWORD; e BREVO_SMTP_USER/KEY para as respostas saírem de faturas@ do domínio).
"""
import email, imaplib, io, json, os, re, shutil, smtplib, subprocess, sys, unicodedata, urllib.request
from datetime import datetime, timedelta, timezone
from email.header import decode_header, make_header
from email.message import EmailMessage
import email_html
from marca import MARCA
from marcas_certas import marca_certa
from envio import Envio
from notificacoes import Push, vapid, quer
from email.utils import parseaddr
from urllib.parse import quote

SITE = MARCA["site"]
NOME = MARCA["nome"]
DGEG = "https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos"
FUELS = {2101: "Gasóleo simples", 2105: "Gasóleo especial", 3201: "Gasolina 95 simples",
         3205: "Gasolina 95 especial", 3405: "Gasolina 98 especial", 1120: "GPL Auto"}
MARCAS = ["REPSOL", "GALP", "BP", "MOEVE", "CEPSA", "PRIO", "SHELL", "INTERMARCHÉ", "INTERMARCHE", "AUCHAN",
          "ALVES BANDEIRA", "PETROPRIX", "PLENERGY", "PINGO DOCE", "LECLERC", "JUMBO", "CONTINENTE"]
DRY = "--teste" in sys.argv


def sem_acentos(s):
    return unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode()


def nr(s):
    return float(re.sub(r"\s", "", s).replace(",", "."))


# ---------- leitura do talão: o mesmo algoritmo da página (talao.js), corrido no Node ----------
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def ler_talao(textos, qr=None):
    """textos: um ou mais textos lidos do mesmo talão (variantes da foto); fica o mais coerente."""
    if isinstance(textos, str):
        textos = [textos]
    p = subprocess.run(["node", os.path.join(RAIZ, "scripts", "ler-talao.js")], input=json.dumps({"textos": textos, "qr": qr}),
                       capture_output=True, text=True, timeout=60)
    if p.returncode:
        raise RuntimeError("ler-talao.js: " + p.stderr[-500:])
    r = json.loads(p.stdout or "{}")
    r.setdefault("itens", None)
    return r


def limpar_km(t):
    """"116.075" -> 116075 e "116075.6 km" -> 116075: tira as décimas do painel (como limparKm em talao.js)."""
    t = re.sub(r"(?<=\d{5})(?:[ \t]?[.,][ \t]?|[ \t])\d(?=[ \t]*km\b)", "", t, flags=re.I)  # "116075 6 km", "116075. 6 km"
    return re.sub(r"(?<=\d{3})[.,][ \t]?\d(?!\d)", " ", re.sub(r"(?<=\d)[.,](?=\d{3}(?!\d))", "", t))


def ler_km(corpo):
    """Km escritos pelo utilizador no topo do email (antes da mensagem reencaminhada)."""
    topo = re.split(r"-{3,}\s*(Forwarded|Mensagem encaminhada|Mensagem original|Original Message)|^\s*(De|From):", corpo, flags=re.I | re.M)[0]
    topo = limpar_km(topo)
    m = re.search(r"\bkms?\b\s*[:=]?\s*([\d][\d .]{2,9}\d)", topo, re.I) or re.search(r"([\d][\d .]{2,9}\d)\s*kms?\b", topo, re.I)
    if not m:
        return None
    v = int(re.sub(r"[ .]", "", m.group(1)))
    return v if 100 <= v <= 2_000_000 else None


PALAVRAS_TALAO = re.compile(r"litro|\bl\b|iva|nif|contribuinte|total|eur|€|gas[oó]leo|gasolina|diesel|bomba|fatura|factura|tal[aã]o|pre[cç]o", re.I)


def parece_talao(textos):
    """Fatura/talão (várias palavras de fatura) e não a foto do painel do carro."""
    return any(len(set(m.group(0).lower() for m in PALAVRAS_TALAO.finditer(t))) >= 3 for t in textos)


def textos_km(dados):
    """Lê a foto do conta-quilómetros: só números, com e sem inverter as cores (mostradores claros em fundo escuro)."""
    if not tesseract_ok():
        return []
    import pytesseract
    from PIL import Image, ImageOps
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(dados))).convert("L")
    except Exception:
        return []
    if min(img.size) < 300:  # logótipos e ícones dos emails das faturas: não são fotos do painel
        return []
    if max(img.size) > 2000:
        img.thumbnail((2000, 2000))
    base = ImageOps.autocontrast(img, cutoff=2)
    textos = []
    for im in (base, ImageOps.invert(base), _sem_sombra(img)):
        for psm in ("11", "6"):
            try:
                textos.append(pytesseract.image_to_string(im, config=f"--psm {psm} -c tessedit_char_whitelist=0123456789.,"))
            except Exception:
                pass
    for im in (base, ImageOps.invert(base)):  # leitura normal, para ver o "km" a seguir ao número
        try:
            textos.append(pytesseract.image_to_string(im, config="--psm 11"))
        except Exception:
            pass
    return textos


def numeros_km(textos):
    """Números de 3 a 7 algarismos lidos na foto (como lerKm na página), com quantas leituras os viram."""
    from collections import Counter
    textos = [limpar_km(t) for t in textos]
    c = Counter(v for t in textos for v in {int(x) for x in re.findall(r"\d{3,7}", re.sub(r"[^\d\s]", " ", t))} if 100 <= v <= 2_000_000)
    for t in textos:  # número seguido de "km" (ex.: "123 456 km"): conta mais
        for m in re.finditer(r"(\d[\d .]{2,8}\d|\d{3,7})\s*km\b", t, re.I):
            v = int(re.sub(r"[ .]", "", m.group(1)))
            if 100 <= v <= 2_000_000:
                c[v] += 3
    return c


def km_da_foto(nums, ult):
    """Com registos anteriores: o menor número acima do último (até +5 000 km).
    Sem registos: o número com 4 ou mais algarismos visto em mais leituras (os números do mostrador variam de leitura para leitura)."""
    if not nums:
        return None
    if ult:
        ok = [v for v in nums if ult < v < ult + 5000]
        return min(ok) if ok else None
    grandes = [(n, v) for v, n in nums.items() if v >= 1000]
    return max(grandes)[1] if grandes else None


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
    subprocess.run(["sudo", "apt-get", "install", "-y", "-qq", "tesseract-ocr", "tesseract-ocr-por", "libzbar0"], capture_output=True)
    return bool(shutil.which("tesseract"))


def ler_qr(img):
    """Código QR da AT (total, data, NIF), como na página. Precisa do libzbar0; sem ele, segue sem QR."""
    try:
        from pyzbar.pyzbar import decode
        for k in (1, 0.5):
            im = img if k == 1 else img.resize((round(img.width * k), round(img.height * k)))
            for c in decode(im):
                t = c.data.decode("utf-8", "replace")
                if re.search(r"(^|\*)A:\d{9}\*", t):
                    return t
        # QR pequeno na foto inteira: procura por partes (quadrados sobrepostos, de baixo para cima, onde o QR costuma estar)
        for div in (2, 3, 4):
            lado = max(img.size) // div
            if lado < 200:
                break
            passo = lado // 2
            for y in range(max(img.height - lado, 0), -passo, -passo):
                for x in range(0, max(img.width - passo, 1), passo):
                    for c in decode(img.crop((x, max(y, 0), min(x + lado, img.width), min(max(y, 0) + lado, img.height)))):
                        t = c.data.decode("utf-8", "replace")
                        if re.search(r"(^|\*)A:\d{9}\*", t):
                            return t
    except Exception:
        pass
    return None


def _recorte(img):
    """Como na página: numa versão pequena, colunas e depois linhas com muito branco = o papel."""
    import numpy as np
    q = min(1, 400 / max(img.size))
    sm = np.asarray(img.resize((max(1, round(img.width * q)), max(1, round(img.height * q)))), dtype=np.float32) > 170
    H, W = sm.shape
    x0, x1, y0, y1 = 0, W - 1, 0, H - 1
    cs = np.where(sm.mean(0) > 0.35)[0]
    if len(cs) > W * 0.12:
        x0, x1 = int(cs[0]), int(cs[-1])
    rs = np.where(sm[:, x0:x1 + 1].mean(1) > 0.5)[0]
    if len(rs) > H * 0.12:
        y0, y1 = int(rs[0]), int(rs[-1])
    p = 4
    x, y = max(0, (x0 - p) / q), max(0, (y0 - p) / q)
    return img.crop((int(x), int(y), int(min(img.width, x + (x1 - x0 + 1 + 2 * p) / q)), int(min(img.height, y + (y1 - y0 + 1 + 2 * p) / q))))


def _contraste(img):
    """Como na página: cinzento com o contraste aumentado à volta da média."""
    import numpy as np
    from PIL import Image
    a = np.asarray(img, dtype=np.float32)
    return Image.fromarray(np.clip((a - a.mean()) * 1.6 + 128, 0, 255).astype(np.uint8))


def _sem_sombra(img, r=25):
    """Divide pela imagem desfocada: tira sombras e reflexos de fotos tiradas à mesa."""
    import numpy as np
    from PIL import Image, ImageFilter
    a = np.asarray(img, dtype=np.float32)
    f = np.asarray(img.filter(ImageFilter.GaussianBlur(r)), dtype=np.float32) + 1
    return Image.fromarray(np.clip(a / f * 235, 0, 255).astype(np.uint8))


def textos_imagem(dados):
    """Lê a foto de várias maneiras (o Tesseract do servidor não é igual ao do navegador) e devolve (textos, qr);
    o ler-talao.js fica com a leitura mais coerente."""
    if not tesseract_ok():
        return [], None
    import pytesseract
    from PIL import Image, ImageOps
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(dados))).convert("L")
    if max(img.size) > 3000:
        img.thumbnail((3000, 3000))
    qr = ler_qr(img)
    pag = _recorte(img)
    pag2 = pag.copy()
    if max(pag2.size) > 2000:
        pag2.thumbnail((2000, 2000))
    ss = _sem_sombra(img)
    variantes = [(_contraste(pag2), "--psm 4"), (_sem_sombra(pag), "--psm 4"),
                 (ss.resize((ss.width * 2, ss.height * 2), Image.LANCZOS) if max(ss.size) <= 2500 else ss, "--psm 4")]
    textos = []
    for im, cfg in variantes:
        try:
            textos.append(pytesseract.image_to_string(im, lang="por", config=cfg))
        except Exception:
            pass
    return textos, qr


def texto_pdf_digitalizado(dados):
    """PDF sem texto: converte a 1.ª página em imagem (pdftoppm) e lê-a."""
    if not shutil.which("pdftoppm") and not DRY:
        subprocess.run(["sudo", "apt-get", "install", "-y", "-qq", "poppler-utils"], capture_output=True)
    try:
        p = subprocess.run(["pdftoppm", "-r", "200", "-f", "1", "-l", "1", "-png", "-", "-"], input=dados, capture_output=True, timeout=60)
        return textos_imagem(p.stdout) if p.stdout else ([], None)
    except Exception:
        return [], None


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


def pontos_nome(texto, nome):
    """Linha do talão com o nome do posto (Plenergy: "MATOSINHOS I"): 10 com o mesmo número, 6 se o número não se ler, 0 se não for.
    Igual a pontosNome em talao.js."""
    def lim(s):
        s = re.sub(r"[|!]", "I", sem_acentos(str(s or "").upper())).replace("PLENERGY", " ")
        return re.sub(r"[^A-Z0-9]+", " ", s).split()

    def num(w):
        if re.fullmatch(r"[I1L]{1,3}", w or ""):
            return "I" * len(w)
        return w if re.fullmatch(r"IV|V|VI|VII|VIII|IX|X", w or "") else None

    def lev(a, b):
        p = list(range(len(b) + 1))
        for i, x in enumerate(a, 1):
            c = [i]
            for j, y in enumerate(b, 1):
                c.append(min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (x != y)))
            p = c
        return p[-1]

    n = lim(nome)
    nn = num(n[-1]) if n else None
    base = n[:-1] if nn else n
    alvo, m = "".join(base), 0
    if len(alvo) < 4:
        return 0
    for linha in str(texto or "").split("\n"):
        w = lim(linha)
        # k > len(base): palavra partida pela leitura ("MATOS INHOS I")
        for k in range(len(base), min(len(base) + 1, len(w)) + 1):
            if len(w) > k + 2 or lev("".join(w[:k]), alvo) > len(alvo) // 6:
                continue
            ln = num(w[k]) if len(w) > k else None
            m = max(m, 10 if ln == nn else 6 if ln is None else 0)
    return m


def adivinhar_posto(r, texto, fid, leituras=()):
    """leituras: todas as leituras da mesma foto; o nome do posto pode só estar legível numa que não seja a escolhida para os valores."""
    if not r.get("marca"):
        return None
    marca = r["marca"]
    cand = [x for x in postos(fid) if marca_certa(x.get("Marca"), x.get("Id")).upper().replace("CEPSA", "MOEVE") == marca]
    # código postal: igual +3, mesma zona +1 (não exclui outros: a DGEG às vezes tem um código diferente do talão)
    PAL = r"[A-Z]{4,}|\b[IVX]{1,4}\b"
    T = set(re.findall(PAL, sem_acentos(texto.upper())))
    def pont(x):
        palavras = set(re.findall(PAL, sem_acentos((str(x.get("Nome", "")) + " " + str(x.get("Morada", "")) + " " + str(x.get("Localidade", ""))).upper())))
        cp = str(x.get("CodPostal", ""))
        return (max(pontos_nome(t, x.get("Nome")) for t in (texto, *leituras)) if marca == "PLENERGY" else 0) + len(palavras & T) + (3 if r.get("cp") and cp == r["cp"] else 1 if r.get("cp") and cp[:4] == r["cp"][:4] else 0)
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


def nome_carro(p):
    return p.get("nome") or p.get("matricula") or "meu carro"


def ja_registado(fills, data, total):
    """Já há um abastecimento gravado com o mesmo dia e o mesmo total (ex.: registado à mão antes de reencaminhar a fatura)."""
    return bool(data and total and any(not f.get("pendente") and f.get("data") == data and abs((f.get("total") or 0) - total) < 0.011 for f in fills))


def botoes_gravar(id_, perfis, perfil, fuel):
    """Botões "Gravar" do email: um por carro que use este combustível, com o carro escolhido em primeiro lugar (até 4).
    Abrem a página Abastecimentos, que grava com a sessão da pessoa (sem sessão, pede para entrar)."""
    def usa(p):
        fl = [int(c) for c in (p.get("combustiveis") or [p.get("combustivel")]) if c]
        return p.get("tipo") != "eletrico" and (not fuel or not fl or int(fuel) in fl)
    outros = [p for p in perfis if p.get("id") and p.get("id") != perfil.get("id") and usa(p)]
    lista = ([perfil] if perfil.get("id") else []) + outros[:3]
    nomes = [nome_carro(p) for p in lista]
    def rot(p):
        n = nome_carro(p)
        return f"{n} ({p['matricula']})" if nomes.count(n) > 1 and p.get("matricula") and p["matricula"] != n else n
    return [(f"✓ Gravar no {rot(p)}" if len(lista) > 1 else "✓ Está certo, gravar",
             f"{SITE}abastecimentos.html?gravar={quote(id_, safe='')}&carro={quote(str(p['id']), safe='')}") for p in lista]


def main():
    sa_txt, user, pw = os.environ.get("FIREBASE_SERVICE_ACCOUNT"), os.environ.get("GMAIL_USER"), os.environ.get("GMAIL_APP_PASSWORD")
    if not (sa_txt and user and pw):
        print("Faltam segredos; nada a fazer."); return
    alias = user.replace("@", "+faturas@", 1)
    im = imaplib.IMAP4_SSL("imap.gmail.com")
    im.login(user, pw)
    im.select("INBOX")
    # Também os que chegam pelo endereço do domínio (faturas@…), que o Cloudflare reencaminha para o alias
    dominio = "faturas@" + MARCA["site"].split("//", 1)[-1].strip("/")
    procura = " OR ".join(f"{c}:{e}" for e in (alias, dominio) for c in ("to", "deliveredto"))
    typ, data = im.search(None, "X-GM-RAW", f'"{procura}"')
    ids = data[0].split() if typ == "OK" else []
    print(f"{len(ids)} email(s) para {alias} ou {dominio}")
    if not ids:
        im.logout(); return
    import firebase_admin
    from firebase_admin import credentials, firestore, auth
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(json.loads(sa_txt)))
    db = firestore.client()
    envio = Envio("faturas")
    push = Push(vapid(json.loads(sa_txt))[0], db)

    def responder(para, assunto, texto, acoes=None):
        m = EmailMessage()
        m["To"], m["Subject"] = para, assunto
        rod = f"Resposta automática do site {NOME}. O anexo não foi guardado."
        extra = "".join(f"\n\n{t + chr(10) if t else ''}" + "\n".join(f"{b}: {u}" for b, u in bs) for t, bs in acoes or [])
        m.set_content(texto + extra + f"\n\nVer e {'corrigir' if acoes else 'confirmar'}: {SITE}abastecimentos.html\n\n—\n" + rod)
        m.add_alternative(email_html.montar(assunto, texto, SITE + "abastecimentos.html", SITE, rod, botao="Ver e corrigir" if acoes else None, acoes=acoes), subtype="html")
        if DRY:
            print("[resposta]", para, assunto, "\n", texto + extra)
        else:
            envio.enviar(m)

    for num in ids:
        typ, md = im.fetch(num, "(RFC822)")
        msg = email.message_from_bytes(md[0][1])
        remetente = parseaddr(msg.get("From", ""))[1].lower()
        assunto = str(make_header(decode_header(msg.get("Subject", ""))))
        try:
            u = auth.get_user_by_email(remetente)
        except Exception:
            # só responde a quem mandou mesmo o email (senão, um remetente falsificado fazia o site escrever a terceiros)
            if remetente_confirmado(msg, remetente): responder(remetente, "Não encontrei a sua conta", f"Recebemos o email \"{assunto}\", mas não há nenhuma conta no site {NOME} com o endereço {remetente}.\nReencaminhe a fatura a partir do email com que entra no site, ou crie uma conta em {SITE}conta.html.")
            if not DRY: im.store(num, "+X-GM-LABELS", "\\Trash")
            continue
        if u.disabled or db.collection("bloqueios").document(u.uid).get().exists:
            print("Conta bloqueada: email apagado sem o ler")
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
        textos, qr, lidos = [], None, []
        for i, (tipo, dados) in enumerate(anexos[:6]):
            ts, q = ([texto_pdf(dados)], None) if tipo == "pdf" else ([], None)
            if tipo == "pdf" and len(re.sub(r"\s", "", ts[0])) < 40:
                ts, q = texto_pdf_digitalizado(dados)
            elif tipo == "img":
                ts, q = textos_imagem(dados)
            ts = [t for t in ts if len(re.sub(r"\s", "", t)) > 40]
            lidos.append((i, ts, q))
        # o talão é o anexo com palavras de fatura (ou, se nenhum as tiver, o primeiro com texto)
        talao = next((x for x in lidos if x[1] and (x[2] is not None or parece_talao(x[1]))), None) \
            or next((x for x in lidos if x[1]), None)
        if talao:
            textos, qr = talao[1], talao[2]
        # as outras fotos podem ser do conta-quilómetros
        fotos_km = [anexos[i][1] for i, ts, q in lidos if anexos[i][0] == "img" and (not talao or i != talao[0]) and not (ts and parece_talao(ts))]
        if not textos:
            textos = [corpo]  # a fatura pode vir no próprio corpo do email
        r_todo = ler_talao(textos, qr)
        texto = textos[r_todo.pop("_variante", 0) if len(textos) > 1 else 0]
        r_todo.pop("_nota", None)
        if not r_todo.get("itens") and not any(r_todo.get(k) for k in ("litros", "total", "preco", "marca")):
            # nada de uma fatura (nem litros, nem total, nem preço, nem marca): não cria um abastecimento vazio
            print(f"Sem fatura legível: {assunto!r}")
            responder(remetente, "Não encontrei nenhuma fatura",
                      f"Recebemos o email \"{assunto}\", mas não encontrámos nele uma fatura de combustível (litros, total ou posto), por isso não registámos nada.\n"
                      "Reencaminhe o email da fatura com o PDF ou a foto em anexo, ou com a fatura no texto do email.")
            if not DRY: im.store(num, "+X-GM-LABELS", "\\Trash")
            continue
        km = ler_km(corpo)
        nums_km = numeros_km([t for d in fotos_km for t in textos_km(d)]) if km is None and fotos_km else []
        ud = db.collection("users").document(u.uid).get().to_dict() or {}
        perfis = ud.get("perfis") or []
        fills = [d.to_dict() for d in db.collection("users").document(u.uid).collection("abastecimentos").stream()]
        # talão com vários abastecimentos: um pendente por cada (podem ser de carros diferentes)
        partes = [dict(r_todo, litros=x["litros"], preco=x["preco"], total=x["total"], desconto=x["desconto"],
                       saldo=x["saldo"], fuel=x["fuel"] or r_todo.get("fuel")) for x in r_todo["itens"]] if r_todo.get("itens") else [r_todo]
        blocos, resumo, acoes = [], [], []
        def ult_km(p):
            return max([f.get("km") or 0 for f in fills if f.get("perfil") == p.get("id") and not f.get("pendente")] or [0])
        # km da foto para escolher o carro: um número logo a seguir ao último registo de algum carro
        km_pista = km or next((v for v in nums_km for p in perfis if ult_km(p) and 0 < v - ult_km(p) <= 3000), None)
        for n_parte, r in enumerate(partes, 1):
            perfil, motivo, certo = escolher_perfil(perfis, ud.get("perfilAtivo"), corpo, texto, r.get("fuel"), km_pista, fills)
            fid = r.get("fuel") or int(perfil.get("combustivel") or 2101)
            posto = adivinhar_posto(r, texto, fid, textos) if r.get("marca") else None
            avisos = [f"Talão com {len(partes)} abastecimentos: este é o {n_parte}.º ({FUELS.get(r.get('fuel'), 'combustível')}). Confirme o carro e os km de cada um."] if len(partes) > 1 else []
            if not r.get("litros") or not r.get("total"):
                avisos.append("Não consegui ler os litros ou o total: complete-os.")
            if r.get("litros") and r.get("preco") and r.get("total") and abs(r["litros"] * r["preco"] - r.get("desconto", 0) - r.get("saldo", 0) - r["total"]) > 0.06:
                avisos.append(f"{r['litros']:.2f} L × {eur(r['preco'], 3)} não dá o total {eur(r['total'])}: algum valor foi mal lido.")
            if not r.get("data"):
                avisos.append("Não encontrei a data: usei a data de hoje.")
            if not certo:
                avisos.append(f"Tem mais de um carro e não consegui saber qual: ficou no \"{perfil.get('nome') or 'perfil ativo'}\". Confirme o carro (da próxima vez, escreva a matrícula ou o nome do carro no email).")
            ult = ult_km(perfil)
            km_foto = None if km is not None or not fotos_km else km_da_foto(nums_km, ult)
            if km_foto:
                avisos.append("Km lidos da foto do conta-quilómetros: confirme o valor.")
            elif km is None and fotos_km:
                avisos.append("Não consegui ler os km na foto do conta-quilómetros: acrescente-os na app (ou escreva \"km 123456\" no email da próxima vez).")
            elif km is None:
                avisos.append("Sem quilómetros: escreva \"km 123456\" no email ou junte uma foto do conta-quilómetros, ou acrescente-os na app.")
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
            repetido = ja_registado(fills, r.get("data"), r.get("total"))
            if repetido:
                avisos.append("Já tem um abastecimento gravado com este dia e este total: veja se não é o mesmo.")
            hoje = (datetime.now(timezone.utc) + timedelta(hours=1)).strftime("%Y-%m-%d")
            x = {"perfil": perfil.get("id", ""), "data": r.get("data") or hoje, "km": km or km_foto, "litros": r.get("litros"), "precoLitro": r.get("preco"),
                 "total": r.get("total"), "desconto": r.get("desconto") or None, "saldoUsado": r.get("saldo") or None, "combustivel": fid, "cheio": True, "posto": posto, "esperado": None,
                 "pendente": True, "origem": "email", "avisos": avisos, "criado": firestore.SERVER_TIMESTAMP}
            ref = db.collection("users").document(u.uid).collection("abastecimentos").document()
            # tudo lido e coerente (litros, preço, total, data, posto e km): o email leva o botão para gravar logo
            km_x = km or km_foto
            if (r.get("litros") and r.get("preco") and r.get("total") and r.get("data") and posto and km_x and km_x > ult and not repetido
                    and abs(r["litros"] * r["preco"] - (r.get("desconto") or 0) - (r.get("saldo") or 0) - r["total"]) <= 0.06):
                acoes.append((f"Abastecimento {n_parte} de {len(partes)}: {r['litros']:.2f} L · {eur(r['total'])}".replace(".", ",") if len(partes) > 1 else "",
                              botoes_gravar(ref.id, perfis, perfil, r.get("fuel"))))
            if DRY:
                print("[abastecimento]", u.uid, {k: v for k, v in x.items() if k != "criado"})
            else:
                db.collection("users").document(u.uid).collection("abastecimentos").document(ref.id).set(x)
            linhas = ([f"— Abastecimento {n_parte} de {len(partes)} —"] if len(partes) > 1 else []) + [f"Carro: {perfil.get('nome') or '—'}{(' · ' + perfil['matricula']) if perfil.get('matricula') else ''} ({motivo})", f"Data: {'/'.join(reversed(x['data'].split('-')))}", f"Posto: {posto['marca'] + ' · ' + posto['nome'] if posto else (r.get('marca') or 'por indicar')}",
                      f"Combustível: {FUELS.get(fid, '')}", f"Litros: {r['litros']:.2f}".replace(".", ",") if r.get("litros") else "Litros: por ler",
                      f"Preço por litro: {eur(r['preco'], 3)}" if r.get("preco") else "Preço por litro: por ler",
                      f"Total: {eur(r['total'])}" if r.get("total") else "Total: por ler", (f"Quilómetros: {km:,}".replace(",", " ") if km else f"Quilómetros: {km_foto:,} (lidos da foto)".replace(",", " ") if km_foto else "Quilómetros: por indicar")]
            resumo.append(" · ".join(x for x in [posto["marca"] + " " + posto["nome"] if posto else r.get("marca"),
                                                    f"{r['litros']:.2f} L".replace(".", ",") if r.get("litros") else None,
                                                    eur(r["total"]) if r.get("total") else None] if x))
            blocos.append("\n".join(linhas) + ("\n\nA verificar:\n- " + "\n- ".join(avisos) if avisos else "\n\nTudo parece certo."))
        varios = len(partes) > 1
        responder(remetente, f"Abastecimentos recebidos (confirme)" if varios else f"Abastecimento recebido ({'confirme' if avisos else 'por confirmar'})",
                  ("Lemos a fatura que reencaminhou. Tinha " + str(len(partes)) + " abastecimentos e criámos um pendente para cada:\n\n" if varios
                   else "Lemos a fatura que reencaminhou e criámos um abastecimento pendente:\n\n") + "\n\n".join(blocos) + ("\n\nSe está tudo certo, carregue no botão" + (" do carro certo" if any(len(b) > 1 for _, b in acoes) else "") + ": fica logo gravado. Para corrigir, abra a app." if acoes
                                                      else "\n\nAbra a app para confirmar ou corrigir."), acoes)
        # notificação no telemóvel/computador (se a pessoa as ativou); de noite fica para a manhã, como os outros avisos
        try:
            if quer(ud, "faturas", "push"): push.enviar(u.uid, ud, f"{len(partes)} abastecimentos por confirmar" if varios else "Abastecimento por confirmar",
                        (" | ".join(resumo) or "Recebemos a sua fatura") + ". Toque para confirmar.", SITE + "abastecimentos.html")
        except Exception as e:
            print("Push da fatura falhou:", e)
        if not DRY:
            im.store(num, "+X-GM-LABELS", "\\Trash")
    envio.fechar()
    im.logout()


if __name__ == "__main__":
    main()
