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
from marcas_certas import marca_certa

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DIR = os.path.join(ROOT, "concelho")
API = "https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos"
MARCA = json.load(open(os.path.join(ROOT, "marca.json"), encoding="utf-8"))
NOME, SITE = MARCA["nome"], MARCA["site"]
TOKEN_CF = "3332dcaef2a74d74bb0eb96ec1a067f7"  # Cloudflare Web Analytics (público, igual ao das outras páginas)

FK = {2101: "gasoleo", 3201: "gasolina95", 1120: "gpl"}  # nomes no resumo em JSON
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
FIXAS = [("", "hourly", "1.0"), ("carregadores.html", "daily", "0.8"), ("precos/", "daily", "0.9"), ("concelho/", "daily", "0.8"),
         ("noticias/", "weekly", "0.6"), ("noticias/imposto-combustiveis-2027.html", "monthly", "0.7"),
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
            "marca": marca_certa(x.get("Marca"), x["Id"]), "loc": str(x.get("Localidade") or "").strip(),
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
.faq h3{font-size:1.05rem;margin:16px 0 4px}.faq h3:first-of-type{margin-top:4px}.faq p{color:var(--fg)}
.dist td.p{white-space:normal}.dist td.p small{font-weight:400;white-space:normal}@media (max-width:560px){.dist th:nth-child(3),.dist td:nth-child(3){display:table-cell}.dist table{font-size:.85rem}}
footer{display:flex;flex-wrap:wrap;gap:8px 20px;justify-content:center;padding-top:10px;border-top:1px solid var(--line);font-size:.9rem}
footer a{color:var(--accent);text-decoration:none;font-weight:600}
"""

NAV = ('<nav class="tabs" aria-label="Secções"><a class="logo" href="../" aria-label="{n}: página inicial">'
       '<img src="../icons/logo.svg" alt="" width="30" height="30"><span class="logo-n">{n}</span></a>'
       '<a href="../">⛽ Combustíveis</a><a href="../carregadores.html">⚡ Carregadores</a></nav>')


def pagina(titulo, descricao, url, corpo, ld=()):
    e = html.escape
    lds = "".join('<script type="application/ld+json">' + json.dumps(x, ensure_ascii=False).replace("</", "<\\/") + "</script>\n" for x in ld)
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
<link rel="stylesheet" href="../concelho/estilo.css">
{lds}</head>
<body>
<div class="wrap">
{NAV.format(n=e(NOME))}
{corpo}
<footer><a href="../">Combustíveis</a><a href="../precos/">Preços de hoje</a><a href="../concelho/">Preços por concelho</a><a href="../ajuda.html">Ajuda</a><a href="../sobre.html">Sobre</a><a href="../privacidade.html">Privacidade</a></footer>
</div>
<script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{{"token": "{TOKEN_CF}"}}'></script>
</body>
</html>
"""


def cent(v):
    """0.02 → 2 cêntimos; 0.015 → 1,5 cêntimos"""
    t = f"{abs(v) * 100:.1f}".replace(".", ",").removesuffix(",0")
    return f"{t} {'cêntimo' if t == '1' else 'cêntimos'}"


def art(t):
    return "a" if t.lower().startswith("gasolina") else "o"


def faq(pares):
    """Perguntas e respostas: o HTML visível e os dados estruturados (FAQPage) com o mesmo texto."""
    e = html.escape
    vis = ('<section class="card faq"><h2>Perguntas frequentes</h2>'
           + "".join(f"<h3>{e(q)}</h3><p>{e(r)}</p>" for q, r in pares) + "</section>")
    ld = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": r}} for q, r in pares]}
    return vis, ld


def migalhas(*itens):
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i, "name": n, "item": u} for i, (n, u) in enumerate(itens, 1)]}


def webpage(titulo, url, quando):
    return {"@context": "https://schema.org", "@type": "WebPage", "name": titulo, "url": url, "inLanguage": "pt-PT",
            "dateModified": quando.isoformat(timespec="minutes"),
            "isPartOf": {"@type": "WebSite", "name": NOME, "url": SITE},
            "publisher": {"@type": "Organization", "name": NOME, "url": SITE}}


def ler(nome):
    try:
        return json.load(open(os.path.join(ROOT, "data", nome), encoding="utf-8"))
    except Exception:
        return {}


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
    resumo_c = {}

    for d, c in concelhos:
        s = slugs[(d, c)]
        url = f"{SITE}concelho/{s}.html"
        secs, resumo, total, perguntas, rj, spread = [], [], set(), [], {}, None
        for fid, nome, curto in FUELS:
            ps = sorted(dados[fid].get((d, c), []), key=lambda p: (p["preco"], p["nome"]))
            if not ps:
                continue
            total.update(p["id"] for p in ps)
            precos = [p["preco"] for p in ps]
            med, mais = statistics.mean(precos), ps[0]
            difc = round((med - mais["preco"]) * 100, 1)
            rj[FK[fid]] = {"media": round(med, 3), "min": mais["preco"], "max": ps[-1]["preco"], "n": len(ps),
                           "posto": mais["nome"] or mais["marca"], "id": mais["id"], "localidade": mais["loc"]}
            if spread is None and len(ps) > 1 and fid != 1120:
                spread = (curto, ps[-1]["preco"] - mais["preco"])
            onde = ", ".join(x for x in (mais["morada"], mais["loc"]) if x)
            perguntas.append((f"Onde está {art(curto)} {curto} mais barat{art(curto)} {em(c)} hoje?",
                              f"Hoje, {hoje}, {art(curto)} {nome.lower().replace('gpl auto', 'GPL Auto')} mais barat{art(curto)} {em(c)} está a {eur(mais['preco'])} por litro "
                              f"no posto {mais['nome'] or mais['marca']}{' (' + onde + ')' if onde else ''}, segundo a DGEG. "
                              f"A média {de(c)} é {eur(med)}, em {len(ps)} {'posto' if len(ps) == 1 else 'postos'}."))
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
        perguntas.append((f"Como pagar menos pelo combustível {em(c)}?",
                          ("Compare os postos" + (f" (hoje, {'no' if spread[0].startswith('gasó') else 'na'} {spread[0]}, a diferença entre o mais barato e o mais caro {de(c)} é de {cent(spread[1])} por litro)" if spread and spread[1] >= 0.005 else "")
                          + f" e use os cartões de desconto que já tem. No mapa do {NOME} ({SITE}) junta os seus cartões e vê o preço final em cada posto.")))
        fq = faq(perguntas)
        titulo = f"Gasóleo e gasolina mais baratos {em(c)} hoje · {NOME}"
        corpo = (f'<p class="migalhas"><a href="../">Início</a> › <a href="./">Preços por concelho</a> › '
                 f'<a href="./#{slug(d)}">Distrito {e(DPREP.get(d, "de"))} {e(d)}</a> › {e(c)}</p>'
                 f'<h1>Combustível mais barato <span>{e(em(c))}</span></h1>'
                 f'<p class="lead">Os preços dos {len(total)} postos {e(de(c))} ({e(d)}), publicados pela DGEG. '
                 f'Atualizado a {hoje}, às {hora}. Confirme sempre o preço no posto.</p>'
                 f'<div class="resumo">{"".join(resumo)}</div>'
                 f'<a class="btn" href="../?d={DISTRITOS[d]}&amp;c={urllib.request.quote(c)}">🗺️ Ver no mapa, com preços em direto e os seus descontos</a>'
                 + "".join(secs) + fq[0] +
                 f'<p class="nota">Os preços com desconto dependem dos cartões que tem (Repsol, Galp e Continente, bp, Lidl Plus…). '
                 f'No mapa do {e(NOME)} pode juntar os seus cartões e ver o que paga de facto em cada posto.</p>'
                 + (f'<section class="card"><h2>Outros concelhos do distrito {e(DPREP.get(d, "de"))} {e(d)}</h2><div class="lista">'
                    + "".join(f'<a href="{slugs[(d, x)]}.html">{e(x)}</a>' for x in viz) + '</div></section>' if viz else ""))
        out[f"concelho/{s}.html"] = pagina(titulo, desc, url, corpo, [
            webpage(titulo, url, quando), fq[1],
            migalhas((NOME, SITE), ("Preços por concelho", f"{SITE}concelho/"), (c, url))])
        resumo_c[f"{d}/{c}"] = {"url": url, **rj}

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

    # página nacional: o preço de hoje em Portugal (a pergunta mais feita no Google e aos assistentes de IA)
    out.update(nacional(dados, quando, resumo_c, slugs))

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


def nacional(dados, quando, resumo_c, slugs):
    """precos/index.html (preço de hoje em Portugal), precos/resumo.json e llms.txt."""
    e = html.escape
    hoje, hora, dia = quando.strftime("%d/%m/%Y"), quando.strftime("%H:%M"), quando.strftime("%Y-%m-%d")
    url = f"{SITE}precos/"
    nac, dist = {}, {}
    for fid, nome, curto in FUELS:
        todos = sorted(({**p, "concelho": c, "distrito": d} for (d, c), ps in dados[fid].items() for p in ps),
                       key=lambda p: (p["preco"], p["nome"]))
        if not todos:
            continue
        nac[fid] = {"media": statistics.mean(p["preco"] for p in todos), "todos": todos}
        for (d, c), ps in dados[fid].items():
            dist.setdefault(d, {}).setdefault(fid, []).extend({**p, "concelho": c} for p in ps)
    if 2101 not in nac:
        return {}
    sitio = lambda p: f"{p['nome'] or p['marca']}, {p['concelho']}" + (f" ({p['distrito']})" if p.get("distrito") else "")

    # resumo, perguntas e cartões
    cartoes, perguntas, linhas_llms = [], [], []
    for fid, nome, curto in FUELS:
        if fid not in nac:
            continue
        n, t = nac[fid], nac[fid]["todos"]
        cartoes.append(f'<div><small>{e(nome)} · média nacional</small><b>{eur(n["media"])}</b>'
                       f'<small>Mais barato: {eur(t[0]["preco"])} ({e(sitio(t[0]))}) · {len(t)} postos</small></div>')
        perguntas.append((f"Quanto custa {art(curto)} {curto} hoje em Portugal?",
                          f"Hoje, {hoje}, {art(curto)} {nome.lower().replace('gpl auto', 'GPL Auto')} custa em média {eur(n['media'])} por litro "
                          f"nos {len(t)} postos de Portugal continental com preço na DGEG. O mais barato está a {eur(t[0]['preco'])} "
                          f"no posto {sitio(t[0])}; o mais caro a {eur(t[-1]['preco'])}."))
        linhas_llms.append(f"- {nome}: média {eur(n['media'])} por litro em {len(t)} postos; mais barato {eur(t[0]['preco'])} "
                           f"({sitio(t[0])}).")

    # por distrito (média e mais barato)
    md = {d: {fid: statistics.mean(p["preco"] for p in ps) for fid, ps in v.items()} for d, v in dist.items()}
    ordem = sorted((d for d in md if 2101 in md[d]), key=lambda d: md[d][2101])
    if ordem:
        perguntas.append(("Qual é o distrito com o gasóleo mais barato?",
                          f"Hoje, {hoje}, o gasóleo simples é mais barato, em média, no distrito {DPREP.get(ordem[0], 'de')} {ordem[0]} "
                          f"({eur(md[ordem[0]][2101])}) e mais caro no distrito {DPREP.get(ordem[-1], 'de')} {ordem[-1]} ({eur(md[ordem[-1]][2101])})."))
    linhas_d = []
    for d in sorted(md, key=slug):
        cel = []
        for fid in (2101, 3201):
            ps = sorted(dist[d].get(fid, []), key=lambda p: p["preco"])
            cel.append(f'<td class="p">{eur(md[d][fid])}<small>desde {eur(ps[0]["preco"])} · {e(ps[0]["concelho"])}</small></td>' if ps else '<td class="p">—</td>')
        linhas_d.append(f'<tr><td><a href="../concelho/#{slug(d)}">{e(d)}</a></td>{"".join(cel)}</tr>')
    tab_d = ('<section class="card dist"><h2>Por distrito</h2><table><thead><tr><th>Distrito</th><th class="p">Gasóleo simples · média</th>'
             f'<th class="p">Gasolina 95 · média</th></tr></thead><tbody>{"".join(linhas_d)}</tbody></table>'
             '<p class="media">Toque no distrito para ver os concelhos.</p></section>')

    # previsão da próxima semana e referência da ERSE
    extra, prev = [], ler("previsao.json")
    if prev.get("semanaFim", "") >= dia and prev.get("gasoleo") is not None:
        mov = lambda v: "fique igual" if abs(v) < 0.0005 else f"{'suba' if v > 0 else 'desça'} cerca de {cent(v)}"
        txt = (f"Para a semana de {ddmm(prev['semanaInicio'])} a {ddmm(prev['semanaFim'])}, a estimativa do setor é que o gasóleo "
               f"{mov(prev['gasoleo'])} e a gasolina {mov(prev.get('gasolina', 0))} por litro. É uma estimativa: cada posto decide o seu preço.")
        perguntas.append(("O preço dos combustíveis vai subir ou descer na próxima semana?", txt))
        extra.append(f'<section class="card"><h2>Próxima semana</h2><p>{e(txt)}</p>'
                     + (f'<p class="media">Fonte: <a href="{e(prev["url"])}" rel="noopener">{e(prev.get("fonte", "estimativa do setor"))}</a></p>' if prev.get("url") else "")
                     + '</section>')
        linhas_llms.append(f"- Próxima semana: {txt}")
    er = ler("erse.json").get("semanas") or []
    er = next((x for x in er if x.get("de", "") <= dia <= x.get("ate", "")), er[0] if er else None)
    if er and er.get("gasoleo") and er.get("ate", "") >= (quando - timedelta(days=14)).strftime("%Y-%m-%d"):
        txt = (f"Na semana de {ddmm(er['de'])} a {ddmm(er['ate'])}, o Preço Eficiente da ERSE (uma referência calculada com as cotações, "
               f"os custos e os impostos) {'é' if er['ate'] >= dia else 'foi'} {eur(er['gasoleo'])} no gasóleo simples e {eur(er['gasolina95'])} na gasolina 95 simples. "
               f"A média nacional hoje está {cent(nac[2101]['media'] - er['gasoleo'])} {'acima' if nac[2101]['media'] >= er['gasoleo'] else 'abaixo'} no gasóleo.")
        extra.append(f'<section class="card"><h2>Referência da ERSE</h2><p>{e(txt)}</p>'
                     f'<p class="media"><a href="{e(er.get("fonte", "https://www.erse.pt/"))}" rel="noopener">Fonte: ERSE</a></p></section>')
        linhas_llms.append(f"- Referência: {txt}")
    perguntas += [
        ("De onde vêm estes preços?",
         f"Da DGEG (Direção-Geral de Energia e Geologia), que publica os preços que cada posto comunica. Esta página é atualizada todos os dias de manhã; "
         f"o mapa do {NOME} ({SITE}) mostra os preços em direto, posto a posto. Confirme sempre o preço no posto."),
        ("Como posso pagar menos pelo combustível?",
         f"Escolha o posto mais barato perto de si e use os cartões e apps de desconto que já tem (Continente, Repsol, Galp, bp, Lidl Plus, Pingo Doce…). "
         f"No {NOME} junta os seus cartões e vê o preço final em cada posto, já com os descontos, sem registo obrigatório.")]

    top = []
    for fid, nome, curto in FUELS[:2]:
        t = [{**p, "loc": p["concelho"] if p["loc"] == p["concelho"] else f"{p['loc']}, {p['concelho']}"} for p in nac[fid]["todos"][:TOP]]
        top.append(f'<section class="card"><h2>{e(nome)}: os {len(t)} postos mais baratos do país</h2>{tabela(t)}</section>')
    fq = faq(perguntas)
    titulo = f"Preço dos combustíveis hoje em Portugal ({quando.strftime('%d/%m')}) · {NOME}"
    desc = (f"Preço médio de hoje ({hoje}): gasóleo {eur(nac[2101]['media'])}"
            + (f", gasolina 95 {eur(nac[3201]['media'])}" if 3201 in nac else "")
            + ". Os postos mais baratos, as médias por distrito e a previsão para a próxima semana, com dados da DGEG.")
    corpo = (f'<p class="migalhas"><a href="../">Início</a> › Preços de hoje</p>'
             f'<h1>Preço dos combustíveis <span>hoje em Portugal</span></h1>'
             f'<p class="lead">Médias e postos mais baratos de Portugal continental, com os preços publicados pela DGEG. '
             f'Atualizado a {hoje}, às {hora}.</p><div class="resumo">{"".join(cartoes)}</div>'
             f'<a class="btn" href="../">🗺️ Ver o mapa com os preços em direto e os seus descontos</a>'
             + "".join(extra) + tab_d + "".join(top) + fq[0]
             + f'<p class="nota">Procura um concelho? Veja os <a href="../concelho/">preços por concelho</a>.</p>')
    out = {"precos/index.html": pagina(titulo, desc, url, corpo, [
        webpage(titulo, url, quando), fq[1], migalhas((NOME, SITE), ("Preços de hoje", url))])}

    # resumo em JSON (para quem quiser ler os números sem abrir as páginas)
    out["precos/resumo.json"] = json.dumps({
        "atualizado": quando.isoformat(timespec="minutes"), "fonte": "DGEG (precoscombustiveis.dgeg.gov.pt), via " + SITE,
        "unidade": "euros por litro, preço na bomba sem descontos",
        "nacional": {FK[fid]: {"media": round(v["media"], 3), "min": v["todos"][0]["preco"], "max": v["todos"][-1]["preco"],
                               "n": len(v["todos"]), "posto": v["todos"][0]["nome"], "id": v["todos"][0]["id"],
                               "concelho": v["todos"][0]["concelho"]} for fid, v in nac.items()},
        "distritos": {d: {FK[fid]: round(m, 3) for fid, m in v.items()} for d, v in sorted(md.items())},
        "concelhos": resumo_c}, ensure_ascii=False, separators=(",", ":"))

    # llms.txt: apresentação do site para os assistentes de IA (formato llmstxt.org)
    out["llms.txt"] = f"""# {NOME}

> {NOME} ({SITE}) é um site português gratuito com os preços dos combustíveis de todos os postos de Portugal continental, a partir dos dados oficiais da DGEG (Direção-Geral de Energia e Geologia). Mostra os postos no mapa e o preço final de cada um já com os cartões e apps de desconto do utilizador (Continente, Repsol, Galp, bp, Lidl Plus e outros). Também tem carregadores elétricos, registo de abastecimentos e alertas de preço.

Os preços mudam todos os dias. Para responder a perguntas sobre preços, use as páginas abaixo (atualizadas todos os dias de manhã) e indique a data. Para o preço em direto de um posto, a ficha do posto ou o mapa.

## Preços de hoje ({hoje}, {hora}, Portugal continental, preço na bomba)

{chr(10).join(linhas_llms)}

## Páginas

- [Preço dos combustíveis hoje em Portugal]({url}): médias nacionais e por distrito, os postos mais baratos do país, previsão da próxima semana e referência da ERSE.
- [Preços por concelho]({SITE}concelho/): uma página por concelho com os 10 postos mais baratos de gasóleo, gasolina 95 e GPL (ex.: {SITE}concelho/{slugs.get(("Porto", "Matosinhos"), "matosinhos")}.html).
- [Mapa com preços em direto]({SITE}): todos os postos, filtros por combustível, marca e distância, e o preço com os descontos do utilizador.
- [Ficha de um posto]({SITE}posto.html?id=66686): preços, horário, serviços e comparação com a média do concelho (o número é o da DGEG).
- [Carregadores elétricos]({SITE}carregadores.html): onde há carregadores, tipo de ficha, potência e quais estão livres (sem preços).
- [Ajuda]({SITE}ajuda.html): como funciona cada parte do site.
- [Sobre]({SITE}sobre.html): quem faz o site e de onde vêm os dados.

## Dados

- [Resumo em JSON]({url}resumo.json): médias e mínimos nacionais, por distrito e por concelho (com o posto mais barato de cada combustível), atualizado todos os dias.

## Notas

- Fonte dos preços: DGEG. Cada posto comunica os seus preços; podem mudar durante o dia. Confirme sempre no posto.
- Os preços com desconto dependem dos cartões de cada pessoa; o mapa calcula-os depois de o utilizador escolher os seus cartões.
- Contacto: {MARCA.get("emailContacto", "")}
"""
    return out


def main():
    dados = {fid: linhas(fetch(fid)) for fid, _, _ in FUELS}
    n = sum(len(v) for v in dados[2101].values())
    if n < 1000:
        sys.exit(f"A DGEG devolveu poucos postos ({n}); nada foi gravado.")
    out = gerar(dados, lisboa())
    os.makedirs(DIR, exist_ok=True)
    os.makedirs(os.path.join(ROOT, "precos"), exist_ok=True)
    novos = {os.path.normpath(os.path.join(ROOT, k)) for k in out}
    for f in os.listdir(DIR):  # concelhos que deixaram de ter postos
        p = os.path.normpath(os.path.join(DIR, f))
        if p not in novos:
            os.remove(p)
    for k, v in out.items():
        with open(os.path.join(ROOT, k), "w", encoding="utf-8") as f:
            f.write(v)
    print(f"Páginas de concelhos: {sum(k.startswith('concelho/') and k.endswith('.html') for k in out) - 1} concelhos, "
          f"{n} postos com gasóleo; página nacional, resumo.json e llms.txt")


if __name__ == "__main__":
    main()
