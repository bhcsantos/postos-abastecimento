"""Páginas por concelho para o Google ("Gasóleo mais barato em Matosinhos").

Corre uma vez por dia, depois do histórico (GitHub Actions). Pede à DGEG os preços de Portugal
continental (gasóleo simples, gasolina 95 simples e GPL Auto) e escreve:
  - concelho/<nome>.html: os 10 postos mais baratos de cada combustível, a média do concelho
    e ligações para a ficha de cada posto, para o mapa (já no concelho) e para os concelhos vizinhos;
  - concelho/index.html: todos os concelhos, por distrito, com o gasóleo mais barato;
  - sitemap.xml: as páginas públicas do site, as dos concelhos e as fichas dos postos.
São páginas estáticas (o Google lê-as sem correr JavaScript); os preços em direto estão no mapa.
"""
import html, json, os, re, statistics, sys, unicodedata, urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DIR = os.path.join(ROOT, "concelho")
API = "https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos"
MARCA = json.load(open(os.path.join(ROOT, "marca.json"), encoding="utf-8"))
NOME, SITE = MARCA["nome"], MARCA["site"]
TOKEN_CF = "3332dcaef2a74d74bb0eb96ec1a067f7"  # Cloudflare Web Analytics (público, igual ao das outras páginas)

FUELS = [(2101, "Gasóleo simples", "gasóleo"), (3201, "Gasolina 95 simples", "gasolina 95"), (1120, "GPL Auto", "GPL")]
TOP = 10
DISTRITOS = {"Aveiro": 1, "Beja": 2, "Braga": 3, "Bragança": 4, "Castelo Branco": 5, "Coimbra": 6, "Évora": 7, "Faro": 8,
             "Guarda": 9, "Leiria": 10, "Lisboa": 11, "Portalegre": 12, "Porto": 13, "Santarém": 14, "Setúbal": 15,
             "Viana do Castelo": 16, "Vila Real": 17, "Viseu": 18}
DPREP = {"Guarda": "da", "Porto": "do"}
# Concelhos que não usam "de" (o mesmo que CPREP em index.html): "do" → "no", "da" → "na"
CPREP = {"Porto": "do", "Maia": "da", "Trofa": "da", "Póvoa de Varzim": "da", "Póvoa de Lanhoso": "da", "Lousã": "da",
         "Nazaré": "da", "Figueira da Foz": "da", "Amadora": "da", "Guarda": "da", "Golegã": "da", "Mealhada": "da",
         "Batalha": "da", "Moita": "da", "Marinha Grande": "da", "Murtosa": "da", "Sertã": "da", "Chamusca": "da",
         "Azambuja": "da", "Lourinhã": "da", "Mêda": "da", "Covilhã": "da", "Anadia": "da", "Entroncamento": "do",
         "Cartaxo": "do", "Barreiro": "do", "Seixal": "do", "Montijo": "do", "Bombarral": "do", "Cadaval": "do",
         "Crato": "do", "Fundão": "do", "Sabugal": "do", "Redondo": "do", "Alandroal": "do", "Gavião": "do",
         "Sardoal": "do", "Alvito": "do", "Peso da Régua": "do", "Marco de Canaveses": "do"}
# Páginas fixas do mapa do site
FIXAS = [("", "hourly", "1.0"), ("carregadores.html", "daily", "0.8"), ("concelho/", "daily", "0.8"),
         ("ajuda.html", "weekly", "0.6"), ("sobre.html", "monthly", "0.5"), ("privacidade.html", "monthly", "0.3")]


def em(c):
    return {"do": "no", "da": "na"}.get(CPREP.get(c), "em") + " " + c


def de(c):
    return CPREP.get(c, "de") + " " + c


def slug(s):
    s = unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def eur(v):
    return f"{v:.3f}".replace(".", ",") + " €"


def lisboa():
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo("Europe/Lisbon"))
    except Exception:
        return datetime.now(timezone.utc)


def fetch(fid):
    req = urllib.request.Request(f"{API}?idsTiposComb={fid}&qtdPorPagina=5000&pagina=1",
                                 headers={"User-Agent": "postos-abastecimento (paginas dos concelhos)"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)["resultado"] or []


def linhas(rows):
    """Linhas da DGEG → postos com preço, por concelho."""
    out = {}
    for x in rows:
        try:
            p = float(str(x["Preco"]).replace("€", "").replace(",", ".").strip())
        except (ValueError, KeyError):
            continue
        c, d = str(x.get("Municipio") or "").strip(), str(x.get("Distrito") or "").strip()
        if p <= 0 or not c or d not in DISTRITOS:
            continue
        out.setdefault((d, c), []).append({
            "id": x["Id"], "nome": re.sub(r"\s+", " ", str(x.get("Nome") or "")).strip(),
            "marca": str(x.get("Marca") or "").strip(), "loc": str(x.get("Localidade") or "").strip(),
            "morada": str(x.get("Morada") or "").strip(), "preco": round(p, 3),
            "data": str(x.get("DataAtualizacao") or "")[:10]})
    return out


CSS = """*,*::before,*::after{box-sizing:border-box}
:root{--bg:#f3f5f8;--surface:#fff;--fg:#14202e;--muted:#5b6878;--line:#d9dfe7;--accent:#1f4fa8;--accent-soft:#e3ebf8;--good:#1d7a46;
--display:"Barlow Condensed","Arial Narrow",system-ui,sans-serif;--body:"Barlow",system-ui,-apple-system,sans-serif;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0f1520;--surface:#172030;--fg:#e7edf5;--muted:#9aa8b9;--line:#2a3647;--accent:#7fa8ec;--accent-soft:#1f2e48;--good:#5cc98a;color-scheme:dark}}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--body);font-size:16px;line-height:1.5}
.wrap{max-width:900px;margin:0 auto;padding:18px max(16px,env(safe-area-inset-right,0px)) 48px max(16px,env(safe-area-inset-left,0px));display:grid;gap:22px}
nav.tabs{display:inline-flex;gap:4px;padding:4px;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 1px 3px rgba(20,32,46,.08);max-width:100%;justify-self:start}
nav.tabs a{display:inline-flex;align-items:center;gap:8px;padding:10px 18px;border-radius:9px;text-decoration:none;color:var(--fg);font-weight:600;white-space:nowrap}
nav.tabs a:hover{background:var(--accent-soft)}
nav.tabs a.logo{padding:6px 14px 6px 8px;font-weight:800;font-size:1.05rem;border-right:1px solid var(--line);border-radius:9px 0 0 9px}
nav.tabs a.logo img{width:30px;height:30px;border-radius:7px}
@media (max-width:520px){nav.tabs a{padding:10px;font-size:.92rem}nav.tabs a.logo .logo-n{display:none}}
.migalhas{font-size:.9rem;color:var(--muted)}.migalhas a{color:var(--accent);text-decoration:none}
h1{font-family:var(--display);font-size:clamp(2rem,6vw,3rem);line-height:1.05;margin:0;text-wrap:balance}
h1 span{color:var(--accent);background:linear-gradient(transparent 62%,#ffd04a99 62%)}
h2{font-family:var(--display);font-size:clamp(1.5rem,4vw,1.9rem);line-height:1.1;margin:0 0 10px}
p{margin:0}.lead{font-size:1.08rem;color:var(--muted)}
.btn{font:inherit;font-weight:700;border-radius:10px;padding:12px 20px;text-decoration:none;display:inline-flex;align-items:center;gap:8px;background:linear-gradient(#ffd04a,#f0a818);color:#17398a;border:1px solid #e09a10;justify-self:start}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:18px}
.resumo{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}
.resumo div{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.resumo b{display:block;font-family:var(--display);font-size:1.8rem;line-height:1.1;color:var(--good)}
.resumo small{color:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:.95rem}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:.8rem;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.03em}
td.p{text-align:right;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}th.p{text-align:right}
td a{color:var(--accent);font-weight:600;text-decoration:none}td small{display:block;color:var(--muted)}
.n{color:var(--muted);width:1.5em}
td{overflow-wrap:anywhere}@media (max-width:560px){th:nth-child(3),td:nth-child(3){display:none}}
.media{margin-top:8px;color:var(--muted);font-size:.92rem}
.lista{display:flex;flex-wrap:wrap;gap:6px 14px}.lista a{color:var(--accent);text-decoration:none}
.lista span{color:var(--muted);font-size:.9rem}.lista .i{white-space:nowrap;color:inherit;font-size:1rem}
.nota{font-size:.88rem;color:var(--muted)}
footer{display:flex;flex-wrap:wrap;gap:8px 20px;justify-content:center;padding-top:10px;border-top:1px solid var(--line);font-size:.9rem}
footer a{color:var(--accent);text-decoration:none;font-weight:600}
"""

NAV = ('<nav class="tabs" aria-label="Secções"><a class="logo" href="../" aria-label="{n}: página inicial">'
       '<img src="../icons/logo.svg" alt="" width="30" height="30"><span class="logo-n">{n}</span></a>'
       '<a href="../">⛽ Combustíveis</a><a href="../carregadores.html">⚡ Carregadores</a></nav>')


def pagina(titulo, descricao, url, corpo):
    e = html.escape
    return f"""<!doctype html>
<html lang="pt-PT">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1f4fa8">
<link rel="icon" href="../icons/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="../icons/apple-touch-icon.png">
<title>{e(titulo)}</title>
<meta name="description" content="{e(descricao)}">
<link rel="canonical" href="{e(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{e(NOME)}">
<meta property="og:title" content="{e(titulo)}">
<meta property="og:description" content="{e(descricao)}">
<meta property="og:url" content="{e(url)}">
<meta property="og:locale" content="pt_PT">
<meta property="og:image" content="{SITE}icons/partilha.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Barlow:wght@400;500;600&display=swap">
<link rel="stylesheet" href="estilo.css">
</head>
<body>
<div class="wrap">
{NAV.format(n=e(NOME))}
{corpo}
<footer><a href="../">Combustíveis</a><a href="./">Preços por concelho</a><a href="../ajuda.html">Ajuda</a><a href="../sobre.html">Sobre</a><a href="../privacidade.html">Privacidade</a></footer>
</div>
<script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{{"token": "{TOKEN_CF}"}}'></script>
</body>
</html>
"""


def ddmm(s):
    return f"{s[8:10]}/{s[5:7]}" if len(s) >= 10 else ""


def tabela(postos):
    e = html.escape
    tr = []
    for i, p in enumerate(postos, 1):
        sub = ", ".join(x for x in (p["morada"], p["loc"]) if x)
        tr.append(f'<tr><td class="n">{i}</td><td><a href="../posto.html?id={p["id"]}">{e(p["nome"] or p["marca"])}</a>'
                  f'<small>{e(sub)}</small></td><td>{e(p["marca"])}</td><td class="p">{eur(p["preco"])}'
                  f'<small>{ddmm(p["data"])}</small></td></tr>')
    return ('<table><thead><tr><th class="n">#</th><th>Posto</th><th>Marca</th><th class="p">Preço · atualizado</th></tr></thead>'
            f'<tbody>{"".join(tr)}</tbody></table>')


def gerar(dados, quando):
    """dados: {fid: {(distrito, concelho): [postos]}} → {caminho relativo: conteúdo}"""
    e = html.escape
    concelhos = sorted({k for v in dados.values() for k in v}, key=lambda k: (k[0], slug(k[1])))
    por_distrito = {}
    for d, c in concelhos:
        por_distrito.setdefault(d, []).append(c)
    slugs = {}
    for d, c in concelhos:  # o mesmo nome em dois distritos (raro): junta o distrito
        s = slug(c)
        slugs[(d, c)] = s if sum(1 for k in concelhos if slug(k[1]) == s) == 1 else f"{s}-{slug(d)}"
    hoje = quando.strftime("%d/%m/%Y")
    hora = quando.strftime("%H:%M")
    out = {"concelho/estilo.css": CSS}

    for d, c in concelhos:
        s = slugs[(d, c)]
        url = f"{SITE}concelho/{s}.html"
        secs, resumo, total = [], [], set()
        for fid, nome, curto in FUELS:
            ps = sorted(dados[fid].get((d, c), []), key=lambda p: (p["preco"], p["nome"]))
            if not ps:
                continue
            total.update(p["id"] for p in ps)
            precos = [p["preco"] for p in ps]
            med, mais = statistics.mean(precos), ps[0]
            difc = round((med - mais["preco"]) * 100, 1)
            resumo.append(f'<div><small>{e(nome)} mais barato</small><b>{eur(mais["preco"])}</b>'
                          f'<small>{e(mais["nome"] or mais["marca"])}{", " + e(mais["loc"]) if mais["loc"] else ""}'
                          + (" · " + f"{difc:.1f}".replace(".", ",") + " cênt. abaixo da média" if difc >= 0.1 else "") + '</small></div>')
            mapa = f'../?d={DISTRITOS[d]}&amp;c={urllib.request.quote(c)}&amp;f={fid}'
            secs.append(f'<section class="card"><h2>{e(nome)}: os {min(TOP, len(ps))} postos mais baratos {e(em(c))}</h2>'
                        f'{tabela(ps[:TOP])}<p class="media">Média {e(de(c))}: <b>{eur(med)}</b> em {len(ps)} '
                        f'{"posto" if len(ps) == 1 else "postos"} · mais caro: {eur(ps[-1]["preco"])} · '
                        f'<a href="{mapa}">ver todos no mapa</a></p></section>')
        if not secs:
            continue
        g = dados[2101].get((d, c)) or dados[3201].get((d, c)) or []
        g = sorted(g, key=lambda p: p["preco"])
        desc = (f"Os postos mais baratos {em(c)} hoje ({hoje}): "
                + (f"gasóleo desde {eur(g[0]['preco'])}. " if dados[2101].get((d, c)) else "")
                + f"Preços da DGEG em {len(total)} postos, com mapa e os seus cartões de desconto.")
        viz = [x for x in por_distrito[d] if x != c]
        corpo = (f'<p class="migalhas"><a href="../">Início</a> › <a href="./">Preços por concelho</a> › '
                 f'<a href="./#{slug(d)}">Distrito {e(DPREP.get(d, "de"))} {e(d)}</a> › {e(c)}</p>'
                 f'<h1>Combustível mais barato <span>{e(em(c))}</span></h1>'
                 f'<p class="lead">Os preços dos {len(total)} postos {e(de(c))} ({e(d)}), publicados pela DGEG. '
                 f'Atualizado a {hoje}, às {hora}. Confirme sempre o preço no posto.</p>'
                 f'<div class="resumo">{"".join(resumo)}</div>'
                 f'<a class="btn" href="../?d={DISTRITOS[d]}&amp;c={urllib.request.quote(c)}">🗺️ Ver no mapa, com preços em direto e os seus descontos</a>'
                 + "".join(secs) +
                 f'<p class="nota">Os preços com desconto dependem dos cartões que tem (Repsol, Galp e Continente, bp, Lidl Plus…). '
                 f'No mapa do {e(NOME)} pode juntar os seus cartões e ver o que paga de facto em cada posto.</p>'
                 + (f'<section class="card"><h2>Outros concelhos do distrito {e(DPREP.get(d, "de"))} {e(d)}</h2><div class="lista">'
                    + "".join(f'<a href="{slugs[(d, x)]}.html">{e(x)}</a>' for x in viz) + '</div></section>' if viz else ""))
        out[f"concelho/{s}.html"] = pagina(f"Gasóleo e gasolina mais baratos {em(c)} hoje · {NOME}", desc, url, corpo)

    # índice: todos os concelhos, por distrito, com o gasóleo mais barato
    blocos = []
    for d in sorted(por_distrito, key=slug):
        itens = []
        for c in por_distrito[d]:
            if f"concelho/{slugs[(d, c)]}.html" not in out:
                continue
            g = dados[2101].get((d, c))
            itens.append(f'<span class="i"><a href="{slugs[(d, c)]}.html">{e(c)}</a>'
                         + (f' <span>{eur(min(p["preco"] for p in g))}</span>' if g else "") + "</span>")
        blocos.append(f'<section class="card" id="{slug(d)}"><h2>Distrito {e(DPREP.get(d, "de"))} {e(d)}</h2>'
                      f'<div class="lista">{"".join(itens)}</div></section>')
    corpo = (f'<p class="migalhas"><a href="../">Início</a> › Preços por concelho</p>'
             f'<h1>Preços dos combustíveis <span>por concelho</span></h1>'
             f'<p class="lead">Escolha o seu concelho para ver os postos mais baratos de gasóleo, gasolina 95 e GPL. '
             f'Ao lado de cada concelho está o gasóleo simples mais barato. Preços da DGEG de {hoje}, às {hora}.</p>'
             f'<a class="btn" href="../">🗺️ Ver o mapa com os preços em direto</a>' + "".join(blocos))
    out["concelho/index.html"] = pagina(f"Preços dos combustíveis por concelho · {NOME}",
                                        "O gasóleo, a gasolina e o GPL mais baratos em cada concelho de Portugal continental, "
                                        "com os preços da DGEG atualizados todos os dias.", f"{SITE}concelho/", corpo)

    # mapa do site
    dia = quando.strftime("%Y-%m-%d")
    urls = [f"  <url><loc>{SITE}{u}</loc><changefreq>{f}</changefreq><priority>{p}</priority></url>" for u, f, p in FIXAS]
    urls += [f"  <url><loc>{SITE}{k}</loc><lastmod>{dia}</lastmod><changefreq>daily</changefreq><priority>0.7</priority></url>"
             for k in sorted(out) if k.endswith(".html") and not k.endswith("index.html")]
    # fichas de todos os postos com preço (o Google lê o título e a descrição que a página põe ao abrir)
    ids = sorted({p["id"] for v in dados.values() for ps in v.values() for p in ps}, key=lambda x: int(x) if str(x).isdigit() else 0)
    urls += [f"  <url><loc>{SITE}posto.html?id={i}</loc><changefreq>daily</changefreq><priority>0.5</priority></url>" for i in ids]
    out["sitemap.xml"] = ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                          + "\n".join(urls) + "\n</urlset>\n")
    return out


def main():
    dados = {fid: linhas(fetch(fid)) for fid, _, _ in FUELS}
    n = sum(len(v) for v in dados[2101].values())
    if n < 1000:
        sys.exit(f"A DGEG devolveu poucos postos ({n}); nada foi gravado.")
    out = gerar(dados, lisboa())
    os.makedirs(DIR, exist_ok=True)
    novos = {os.path.normpath(os.path.join(ROOT, k)) for k in out}
    for f in os.listdir(DIR):  # concelhos que deixaram de ter postos
        p = os.path.normpath(os.path.join(DIR, f))
        if p not in novos:
            os.remove(p)
    for k, v in out.items():
        with open(os.path.join(ROOT, k), "w", encoding="utf-8") as f:
            f.write(v)
    print(f"Páginas de concelhos: {len(out) - 3} concelhos, {n} postos com gasóleo")


if __name__ == "__main__":
    main()
