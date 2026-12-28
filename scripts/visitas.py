"""Visitas ao site na última semana, lidas do Cloudflare Web Analytics (só totais; o Cloudflare não identifica pessoas).

Usado pelo resumo semanal (scripts/notificacoes.py). Segredos do GitHub:
  CLOUDFLARE_ANALYTICS_TOKEN  chave só de leitura (Account → Account Analytics → Read)
  R2_ACCOUNT_ID               número da conta Cloudflare (já existia, para o mapa)
Sem a chave, ou se o Cloudflare falhar, o resumo segue na mesma, sem as visitas. O valor da chave nunca é escrito no registo.
"""
import json, os, urllib.error, urllib.request
from datetime import datetime, timedelta, timezone

API = "https://api.cloudflare.com/client/v4/graphql"
NOMES = {"/": "Página inicial", "/carregadores.html": "Carregadores", "/conta.html": "A minha conta", "/abastecimentos.html": "Abastecimentos",
         "/ajuda.html": "Ajuda", "/precos/": "Preço de hoje", "/posto.html": "Ficha do posto", "/admin.html": "Administração", "/concelho/": "Lista de concelhos"}
# A mesma origem chega com vários nomes (site, telemóvel e app): junta-se tudo num só
ORIGENS = (("reddit", "Reddit"), ("facebook", "Facebook"), ("instagram", "Instagram"), ("linkedin", "LinkedIn"), ("google", "Google"), ("bing", "Bing"))


def _consulta(robos):
    # bot: 0 = sem robôs. Se o Cloudflare deixar de aceitar esse filtro, repete-se sem ele.
    f = "{requestHost: $host, datetime_geq: $%s, datetime_lt: $%s" + ("}" if robos else ", bot: 0}")
    no = "rumPageloadEventsAdaptiveGroups"
    return ("query($conta: string!, $host: string!, $antes: Time!, $ini: Time!, $fim: Time!) { viewer { accounts(filter: {accountTag: $conta}) {"
            f" semana: {no}(limit: 1, filter: {f % ('ini', 'fim')}) {{ count sum {{ visits }} }}"
            f" anterior: {no}(limit: 1, filter: {f % ('antes', 'ini')}) {{ count sum {{ visits }} }}"
            f" origens: {no}(limit: 30, orderBy: [sum_visits_DESC], filter: {f % ('ini', 'fim')}) {{ sum {{ visits }} dimensions {{ refererHost }} }}"
            f" paginas: {no}(limit: 50, orderBy: [count_DESC], filter: {f % ('ini', 'fim')}) {{ count dimensions {{ requestPath }} }}"
            " } } }")


def _pedir(token, consulta, variaveis):
    r = urllib.request.Request(API, json.dumps({"query": consulta, "variables": variaveis}).encode(),
                               {"Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "postos-abastecimento (resumo semanal)"})
    try:
        with urllib.request.urlopen(r, timeout=30) as x:
            j = json.load(x)
    except urllib.error.HTTPError as e:
        try: j = json.load(e)
        except Exception: j = {}
        if not j.get("errors"): raise RuntimeError(f"HTTP {e.code}")
    if j.get("errors"):
        raise RuntimeError("; ".join(str(e.get("message")) for e in j["errors"])[:300])
    contas = ((j.get("data") or {}).get("viewer") or {}).get("accounts") or []
    if not contas: raise RuntimeError("o Cloudflare não devolveu a conta (número da conta ou permissão da chave)")
    return contas[0]


def _n(v):
    return f"{int(v):,}".replace(",", " ")


def _somar(pares):
    d = {}
    for k, v in pares:
        if v: d[k] = d.get(k, 0) + v
    return sorted(d.items(), key=lambda x: -x[1])


def linhas_visitas(dados, host):
    """Linhas para o email: visitas (com a semana anterior), páginas abertas, de onde vieram e páginas mais vistas."""
    def total(k):
        g = dados.get(k) or []
        return (sum(x["sum"]["visits"] for x in g), sum(x["count"] for x in g))
    (v, p), (v0, p0) = total("semana"), total("anterior")
    # passados 7 dias o Cloudflare só guarda uma amostra: a semana anterior é uma estimativa
    com = lambda a, b: _n(a) + (f" (semana anterior: cerca de {_n(b)})" if b else "")
    out = [("Visitas ao site", com(v, v0)), ("Páginas abertas", com(p, p0))]
    def origem(h):
        h = h.lower().removeprefix("www.")
        return next((nome for p, nome in ORIGENS if p in h.split(".")), h)
    origens = _somar((origem(x["dimensions"].get("refererHost") or ""), x["sum"]["visits"]) for x in dados.get("origens") or [])
    origens = [(h, n) for h, n in origens if h != host][:5]
    if origens: out.append(("De onde vieram", ", ".join(f"{h or 'direto ou sem origem'} {_n(n)}" for h, n in origens)))
    def pagina(c):
        c = (c or "/").split("?")[0]
        if c.endswith("/index.html"): c = c[:-10]
        return NOMES.get(c, c)
    pag = _somar((pagina(x["dimensions"].get("requestPath")), x["count"]) for x in dados.get("paginas") or [])[:5]
    if pag: out.append(("Páginas mais vistas", ", ".join(f"{a} {_n(b)}" for a, b in pag)))
    return out


def ler_visitas(host, agora=None):
    """Devolve (linhas, aviso): as linhas para o email, ou [] e a frase que explica porque faltam."""
    limpa = lambda k: "".join((os.environ.get(k) or "").split())  # tira espaços e mudanças de linha que venham ao copiar
    token, conta = limpa("CLOUDFLARE_ANALYTICS_TOKEN"), limpa("R2_ACCOUNT_ID").removeprefix("https://").split(".")[0]
    if not token or not conta:
        print("Visitas: falta o segredo", "CLOUDFLARE_ANALYTICS_TOKEN" if not token else "R2_ACCOUNT_ID")
        return [], "As visitas ao site estão no Cloudflare (Web Analytics)."
    fim = agora or datetime.now(timezone.utc)
    iso = lambda d: (fim - timedelta(days=d)).strftime("%Y-%m-%dT%H:%M:%SZ")
    var = {"conta": conta, "host": host, "antes": iso(14), "ini": iso(7), "fim": iso(0)}
    erros = []
    for robos in (False, True):
        try:
            linhas = linhas_visitas(_pedir(token, _consulta(robos), var), host)
            if robos: print("Visitas: lidas sem o filtro de robôs")
            return linhas, "As visitas são do Cloudflare: não contam quem usa bloqueadores de anúncios" + (", mas podem incluir robôs." if robos else ".")
        except Exception as e:
            erros.append(f"{type(e).__name__}: {e}".replace(token, "***").replace(conta, "***"))
    print("Visitas: não foi possível ler.", " | ".join(erros))
    return [], "Desta vez não foi possível ler as visitas. Pode vê-las no Cloudflare (Web Analytics)."
