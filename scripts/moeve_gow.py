"""Postos Moeve/Cepsa que aderem ao clube Gow (corre uma vez por semana, .github/workflows/moeve-gow.yml).

Lê a lista oficial da Moeve (os postos vêm dentro da página, em JSON), cruza-a com os postos da DGEG pela
localização e atualiza em data/descontos.json as listas "semPostos"/"postos" das regras com o campo "listaMoeve":
  semGow  -> semPostos = postos sem o clube Gow
  semDeco -> semPostos = postos sem o clube Gow ou sem o cartão DECO
  soDeco  -> postos    = postos com o cartão DECO mas sem o clube Gow
Se a página não abrir ou a lista vier estranha, não grava nada (fica a última lista boa) e abre um aviso no
GitHub com a etiqueta "descontos". Se houver mudanças, grava-as e diz quais foram no mesmo aviso.

  python scripts/moeve_gow.py            atualiza
  python scripts/moeve_gow.py --ver      só mostra, sem gravar nem avisar
"""
import json, math, os, re, subprocess, sys, unicodedata, urllib.request
from marcas_certas import marca_certa

LISTA = "https://pt.moeveglobal.com/pt/perto-de-si/postos-abastecimento"
DGEG = "https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos?idsTiposComb={}&qtdPorPagina=5000&pagina=1"
FUELS = [2101, 2105, 3201, 3205, 3405, 1120]
GOW = "TARJETAS_CLUB_MOEVE_GOW-TARJETAS_CLUBE_CEPSA_GOW-TARJETAS_CLUB_CEPSA_GOW"  # o filtro "club-gow" da Moeve
DECO = "TARJETAS_DECO"
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DESC = os.path.join(ROOT, "data", "descontos.json")
MIN_LISTA, MIN_GOW, MIN_DGEG = 200, 0.5, 150  # abaixo disto a lista está incompleta
MAX_MUDANCAS = 25  # mais do que isto numa semana é estranho: ver à mão
PERTO = 0.3  # km


class Estranho(Exception):
    pass


def abrir(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; postos-abastecimento)"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read().decode("utf-8")


def ler_moeve(html):
    m = re.search(r'<script id="ng-state"[^>]*>(.*?)</script>', html, re.S)
    if not m:
        raise Estranho("a página da Moeve abriu, mas sem a lista de postos (pode ter mudado ou bloqueado a leitura)")
    postos = [x for v in json.loads(m.group(1)).values() if isinstance(v, dict) and isinstance(v.get("b"), dict)
              for x in v["b"].get("storesInfo") or [] if x.get("countryCode") == "PT"]
    gow = sum(GOW in x["services"] for x in postos)
    if len(postos) < MIN_LISTA or gow < MIN_GOW * len(postos):
        raise Estranho(f"a lista da Moeve parece incompleta ({len(postos)} postos em Portugal, {gow} com clube Gow)")
    return postos


def ler_dgeg():
    r = {}
    for f in FUELS:
        for x in json.loads(abrir(DGEG.format(f))).get("resultado") or []:
            r[x["Id"]] = {"id": x["Id"], "marca": x["Marca"], "nome": x["Nome"], "morada": x["Morada"] or "", "cp": x.get("CodPostal") or "", "lat": x["Latitude"], "lon": x["Longitude"]}
    with open(os.path.join(ROOT, "data", "escondidos.json"), encoding="utf-8") as fh:  # sem preço há 10 dias: a pesquisa esconde-os
        for x in json.load(fh).get("postos") or []:
            r.setdefault(x["id"], {"id": x["id"], "marca": x["b"], "nome": x["n"], "morada": x.get("a") or "", "cp": x.get("cp") or "", "lat": x["lat"], "lon": x["lon"]})
    todos = list(r.values())
    r = [x for x in todos if marca_certa(x["marca"], x["id"]).upper() in ("CEPSA", "MOEVE")]
    if len(r) < MIN_DGEG:
        raise Estranho(f"a DGEG só devolveu {len(r)} postos Moeve/Cepsa")
    return r, todos


def palavras(s):
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    return {w for w in re.findall(r"[a-z]{4,}", s)} - {"moeve", "cepsa", "posto", "estrada", "nacional", "avenida"}


def km(a, b):
    return 6371 * math.hypot(math.radians(a["lat"] - b["latitude"]),
                             math.radians(a["lon"] - b["longitude"]) * math.cos(math.radians(a["lat"])))


def cruzar(dgeg, moeve):
    """{id da DGEG: posto da Moeve}. Com dois no mesmo sítio (a Moeve tem coordenadas repetidas), decide pelo nome."""
    r = {}
    for x in dgeg:
        perto = sorted(((km(x, y), y) for y in moeve), key=lambda t: t[0])
        if perto[0][0] > PERTO:
            continue
        juntos = [y for k, y in perto if k <= perto[0][0] + 0.05]
        r[x["id"]] = max(juntos, key=lambda y: len(palavras(x["nome"]) & palavras(y["name"])))
    return r


def marcas_erradas(todos, dgeg, moeve):
    """Postos da lista da Moeve que a DGEG tem com outra marca: mesmo sítio, mesmo código postal e mesma rua."""
    r = []
    for y in moeve:
        if min(km(x, y) for x in dgeg) <= PERTO:
            continue
        for x in todos:
            if km(x, y) <= PERTO and str(x["cp"])[:4] == str(y["postalCode"])[:4] and palavras(x["morada"]) & palavras(y["address"]):
                r.append((x, y))
    return r


def listas(par):
    g = {i for i, y in par.items() if GOW in y["services"]}
    d = {i for i, y in par.items() if DECO in y["services"]}
    t = set(par)
    return {"semGow": t - g, "semDeco": t - (g & d), "soDeco": d - g}


def aplicar(dados, novas, vistos):
    """Muda as listas das regras; um posto que hoje não se conseguiu ver fica como estava. Devolve as mudanças por lista."""
    mud = {}
    for r in dados["descontos"]:
        qual = r.get("listaMoeve")
        if not qual:
            continue
        campo = "postos" if qual == "soDeco" else "semPostos"
        antes = set(r.get(campo) or [])
        nova = novas[qual] | (antes - vistos)
        mud.setdefault(qual, (set(), set()))
        mud[qual][0].update(nova - antes)
        mud[qual][1].update(antes - nova)
        r[campo] = sorted(nova)
    if not mud:
        raise Estranho("nenhuma regra em data/descontos.json tem o campo listaMoeve")
    n = max(len(a | b) for a, b in mud.values())
    if n > MAX_MUDANCAS:
        raise Estranho(f"mudariam {n} postos de uma vez; confirmar à mão antes de gravar")
    return mud


def gh(*args, texto=None):
    return subprocess.run(["gh", *args], input=texto, text=True, capture_output=True)


def avisar(texto):
    print(texto)
    if not os.environ.get("GH_TOKEN") or "--ver" in sys.argv:
        return
    texto = "### Moeve: postos com clube Gow\n\n" + texto
    gh("label", "create", "descontos", "--color", "1d7a46", "--description", "Campanhas de desconto a rever", "--force")
    aberto = gh("issue", "list", "--label", "descontos", "--state", "open", "--json", "number", "--jq", ".[0].number").stdout.strip()
    r = gh("issue", "comment", aberto, "--body-file", "-", texto=texto) if aberto else gh(
        "issue", "create", "--title", "Moeve: postos com clube Gow", "--label", "descontos", "--body-file", "-", texto=texto)
    if r.returncode:
        print("Não consegui abrir o aviso:", r.stderr[:300])


def main():
    try:
        moeve = ler_moeve(abrir(LISTA))
        dgeg, todos = ler_dgeg()
        par = cruzar(dgeg, moeve)
        with open(DESC, encoding="utf-8") as f:
            dados = json.load(f)
        mud = aplicar(dados, listas(par), set(par))
    except Exception as e:
        avisar(f"Não atualizei a lista: {str(e)[:300]}.\n\nO site continua com a última lista boa. Ver à mão: {LISTA}/club-gow")
        return
    print(f"{len(moeve)} postos na lista da Moeve, {sum(GOW in x['services'] for x in moeve)} com clube Gow; {len(par)} de {len(dgeg)} da DGEG encontrados.")
    erradas = marcas_erradas(todos, dgeg, moeve)
    if erradas:  # só avisa: a correção é feita à mão, em data/marcas-corrigidas.json e descontos.js
        avisar("Postos da lista da Moeve que a DGEG tem com outra marca (confirmar e corrigir em `data/marcas-corrigidas.json` e `descontos.js`):\n" + "\n".join(
            f"- {x['id']} {x['nome'].strip()} ({x['marca']}), {x['morada']} — na Moeve: {y['name'].strip()}, {y['address'].strip()}" for x, y in erradas))
    if not any(a or b for a, b in mud.values()):
        print("Sem mudanças.")
        return
    nome = {x["id"]: x["nome"].strip() for x in dgeg}
    t = {"semGow": ("sem o clube Gow (perdem os descontos)", "agora com o clube Gow (ganham os descontos)"),
         "semDeco": ("sem o desconto DECO + Gow", "agora com o desconto DECO + Gow"),
         "soDeco": ("só com o cartão DECO, sem o Gow", "que já não são \"só DECO\"")}
    partes = [f"**{len(s)} posto(s) {t[q][i]}:** " + ", ".join(f"{nome.get(p, 'posto')} ({p})" for p in sorted(s))
              for q, m in mud.items() for i, s in enumerate(m) if s]
    if "--ver" not in sys.argv:
        with open(DESC, "w", encoding="utf-8") as f:
            f.write(json.dumps(dados, ensure_ascii=False, indent=1) + "\n")
    avisar("O site foi atualizado com a lista oficial da Moeve.\n\n" + "\n\n".join(partes))


if __name__ == "__main__":
    main()
