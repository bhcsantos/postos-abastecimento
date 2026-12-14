"""Verificação automática das campanhas de desconto (data/descontos.json).

Corre todos os dias no GitHub Actions:
  * todos os dias: campanhas que terminam hoje ou amanhã, e as que terminaram nos últimos 7 dias
    (para confirmar se foram prolongadas);
  * às segundas-feiras (ou quando se pede com --tudo): visita a página de cada campanha e compara
    o texto com o da semana anterior, para saber quais mudaram ou deixaram de abrir.
    Só conta o texto sobre combustível (frases com cêntimos, litros, saldo, desconto imediato, etc.):
    uma loja nova, um menu ou outra campanha da mesma página não fazem aviso. As frases ficam em
    data/verificacao-textos.json, e o aviso mostra as que saíram e as que entraram.

Escreve o resultado em data/verificacao-descontos.json (que a revisão semanal lê) e, se houver algo a
rever, abre um "issue" no GitHub com a etiqueta "descontos" (ou comenta no que já estiver aberto),
o que faz chegar um email ao dono do repositório.
"""
import hashlib, html, json, os, re, subprocess, sys, urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.join(os.path.dirname(__file__), "..")
DESC = os.path.join(ROOT, "data", "descontos.json")
OUT = os.path.join(ROOT, "data", "verificacao-descontos.json")
TEXTOS = os.path.join(ROOT, "data", "verificacao-textos.json")
COMPARACAO = "frases-combustivel"  # muda quando muda a forma de comparar: a 1.ª vez só guarda, não avisa
UA = {"User-Agent": "Mozilla/5.0 (postos-abastecimento; verificação semanal das campanhas)",
      "Accept-Language": "pt-PT,pt;q=0.9"}


def hoje():
    return (datetime.now(timezone.utc) + timedelta(hours=1)).date()  # Portugal continental, com margem


# Palavras que indicam texto sobre o desconto no combustível
TERMOS = re.compile(r"(?i)c[êe]nt(?:imo)?s?\b|c[êe]nt\.|\blitros?\b|€\s*/\s*l(?:itro)?\b|/\s*l\b|combust[íi]ve|gasolineira|abastec"
                    r"|saldo\s+my|desconto\s+(?:imediato|direto)|neotech|adblue|gas[óo]leo|gasolina|\bgpl\b|postos aderentes|\bbp\b")


def frases(t):
    """Frases da página que falam do desconto no combustível. Nas frases muito compridas (listas de
    parceiros, menus sem pontuação) fica só o trecho à volta de cada palavra."""
    out, vistos = [], set()
    for s in re.split(r"(?<=[.!?;])\s+|\s+[-–•·]\s+", t):
        s = s.strip()
        if not s or not TERMOS.search(s):
            continue
        partes = [s]
        if len(s) > 300:
            spans = []
            for m in TERMOS.finditer(s):
                a = s.rfind(" ", 0, max(0, m.start() - 80)) + 1
                b = s.find(" ", m.end() + 80)
                b = len(s) if b < 0 else b
                if spans and a <= spans[-1][1]:
                    spans[-1][1] = max(spans[-1][1], b)
                else:
                    spans.append([a, b])
            partes = [s[a:b] for a, b in spans]
        for p in partes:
            if p not in vistos:
                vistos.add(p); out.append(p)
    return out


def texto(url):
    """(impressão digital, frases). Nos PDFs não há frases: compara-se o ficheiro inteiro."""
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=45) as r:
        raw = r.read()
        tipo = r.headers.get("Content-Type", "")
    if "pdf" in tipo or url.lower().endswith(".pdf"):
        return hashlib.sha256(raw).hexdigest(), None
    t = raw.decode("utf-8", "replace")
    t = re.sub(r"(?is)<(script|style|noscript|svg|head)[^>]*>.*?</\1>", " ", t)
    t = re.sub(r"(?s)<[^>]+>", " ", t)
    t = html.unescape(t)
    t = re.sub(r"\s+", " ", t).strip()
    f = frases(t)
    return hashlib.sha256("\n".join(f).encode()).hexdigest(), f


def corta(s, n=180):
    return s if len(s) <= n else s[:n - 1] + "…"


def gh(*args, input=None):
    return subprocess.run(["gh", *args], input=input, text=True, capture_output=True)


def main():
    tudo = "--tudo" in sys.argv or hoje().weekday() == 0
    d = json.load(open(DESC, encoding="utf-8"))
    prog = {p["id"]: p for p in d["programas"]}
    try:
        antes = json.load(open(OUT, encoding="utf-8"))
    except FileNotFoundError:
        antes = {}
    t = hoje()
    fmt = lambda s: datetime.strptime(s, "%Y-%m-%d").strftime("%d/%m/%Y")

    # 1) datas de fim
    # "fimProvavel": regras sem data própria que, em princípio, acabam com outras (ex.: parceiros Repsol);
    # contam como fim para o aviso, mas o site continua a mostrá-las até se confirmar
    termina, terminou, provaveis = [], [], {}
    for r in d["descontos"]:
        f = r.get("fim") or r.get("fimProvavel")
        if not f:
            continue
        fim = datetime.strptime(f, "%Y-%m-%d").date()
        item = {"id": r["id"], "titulo": r["titulo"] + ("" if r.get("fim") else " (data provável)"), "fim": f, "fonte": r.get("fonte", "")}
        if not r.get("fim"):
            # agrupa as regras de data provável (uma linha por data), para o aviso não ficar enorme
            g = provaveis.setdefault(f, {"id": "provavel-" + f, "n": 0, "fim": f, "fonte": r.get("fimProvavelFonte") or r.get("fonte", ""),
                                         "nota": r.get("fimProvavelNota", "")})
            g["n"] += 1
            continue
        if t <= fim <= t + timedelta(days=1):
            termina.append(item)
        elif t - timedelta(days=7) <= fim < t:
            terminou.append(item)
    for f, g in provaveis.items():
        fim = datetime.strptime(f, "%Y-%m-%d").date()
        item = {"id": g["id"], "titulo": f"{g['n']} regras sem data própria (data provável; {g['nota']})",
                "fim": f, "fonte": g["fonte"]}
        if t <= fim <= t + timedelta(days=1):
            termina.append(item)
        elif t - timedelta(days=7) <= fim < t:
            terminou.append(item)

    # 2) páginas das campanhas (às segundas)
    hashes = antes.get("hashes", {})
    mesma_forma = antes.get("comparacao") == COMPARACAO  # senão, esta volta só guarda a base
    try:
        textos = json.load(open(TEXTOS, encoding="utf-8")) if mesma_forma else {}
    except FileNotFoundError:
        textos = {}
    mudou, falhou, manuais = [], [], []
    if tudo:
        urls = {}
        for r in d["descontos"]:
            for u in [r.get("fonte")] + list(r.get("fontes") or []):
                if u and u.startswith("http"):
                    urls.setdefault(u, []).append(r["titulo"])
        for p in d["programas"]:
            if p.get("fonte", "").startswith("http"):
                urls.setdefault(p["fonte"], []).append(p["nome"])
        novos, novos_txt = {}, {}
        # páginas que bloqueiam leituras automáticas (data/descontos.json → "fontesSemVerificacao"):
        # não se abrem; as que têm substituta ficam por conta dela, as outras vão para a lista "ver à mão"
        sem = {x["url"]: x for x in d.get("fontesSemVerificacao", [])}
        for u in [u for u in urls if u in sem]:
            if not sem[u].get("substituta"):
                manuais.append({"url": u, "motivo": sem[u].get("motivo", ""), "campanhas": sorted(set(urls[u]))[:5]})
            del urls[u]
        for u, quem in sorted(urls.items()):
            try:
                h, fr = texto(u)
                novos[u] = h
                if fr is not None:
                    novos_txt[u] = fr
                if mesma_forma and u in hashes and hashes[u] != h and (fr is None or u in textos):
                    x = {"url": u, "campanhas": sorted(set(quem))[:5]}
                    if fr is not None and u in textos:
                        velhas, novas = set(textos[u]), set(fr)
                        x["saiu"] = [corta(s) for s in textos[u] if s not in novas][:6]
                        x["entrou"] = [corta(s) for s in fr if s not in velhas][:6]
                    mudou.append(x)
            except Exception as e:
                falhou.append({"url": u, "erro": str(e)[:120], "campanhas": sorted(set(quem))[:5]})
                if u in hashes:
                    novos[u] = hashes[u]
                if u in textos:
                    novos_txt[u] = textos[u]
        hashes, textos = novos, novos_txt
        with open(TEXTOS, "w", encoding="utf-8") as f:
            json.dump(textos, f, ensure_ascii=False, indent=1, sort_keys=True)

    res = {"verificado": t.isoformat(), "paginasVerificadas": tudo, "terminaEmBreve": termina,
           "terminouRecentemente": terminou, "paginasQueMudaram": mudou, "paginasSemAcesso": falhou, "paginasVerAMao": manuais,
           "hashes": hashes,
           "comparacao": COMPARACAO if tudo else antes.get("comparacao"), "ultimaVerificacaoPaginas": t.isoformat() if tudo else antes.get("ultimaVerificacaoPaginas")}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1, sort_keys=False)

    # 3) aviso no GitHub (issue com a etiqueta "descontos")
    partes = []
    if termina:
        partes.append("**Terminam hoje ou amanhã** (confirmar se são prolongadas):\n" + "\n".join(
            f"- {x['titulo']}: até {fmt(x['fim'])} — {x['fonte']}" for x in termina))
    if terminou:
        partes.append("**Terminaram nos últimos 7 dias** (já não aparecem no site; confirmar se houve prolongamento ou campanha nova):\n" + "\n".join(
            f"- {x['titulo']}: terminou a {fmt(x['fim'])} — {x['fonte']}" for x in terminou))
    if mudou:
        def linhas(x):
            s = f"- {x['url']} ({', '.join(x['campanhas'])})"
            s += "".join(f"\n  - ➖ {f}" for f in x.get("saiu", []))
            s += "".join(f"\n  - ➕ {f}" for f in x.get("entrou", []))
            return s
        partes.append("**Textos sobre combustível que mudaram desde a semana passada** (➖ saiu, ➕ entrou):\n" + "\n".join(map(linhas, mudou)))
    novas_falhas = [x for x in falhou if x["url"] not in {y["url"] for y in antes.get("paginasSemAcesso", [])}]
    if novas_falhas:
        partes.append("**Páginas que deixaram de abrir** (podem ter mudado de endereço ou bloquear acessos automáticos):\n" + "\n".join(
            f"- {x['url']} — {x['erro']}" for x in novas_falhas))
    if manuais and t.day <= 7:  # na primeira verificação de páginas de cada mês
        partes.append("**Ver à mão** (estas páginas bloqueiam leituras automáticas, mas abrem no navegador; "
                      "confirmar os valores e, se algo mudou, dizer ao Claude):\n" + "\n".join(
            f"- {x['url']} ({', '.join(x['campanhas'])})" for x in manuais))
    print("\n\n".join(partes) or "Nada a rever.")
    if not partes or not os.environ.get("GH_TOKEN"):
        return
    corpo = "\n\n".join(partes) + "\n\nA revisão semanal (segunda-feira) vai propor as alterações num pull request. Lista completa em `data/verificacao-descontos.json`."
    gh("label", "create", "descontos", "--color", "1d7a46", "--description", "Campanhas de desconto a rever", "--force")
    aberto = gh("issue", "list", "--label", "descontos", "--state", "open", "--json", "number", "--jq", ".[0].number").stdout.strip()
    if aberto:
        gh("issue", "comment", aberto, "--body-file", "-", input=f"### Verificação de {t.strftime('%d/%m/%Y')}\n\n" + corpo)
    else:
        gh("issue", "create", "--title", f"Descontos a rever ({t.strftime('%d/%m/%Y')})", "--label", "descontos", "--body-file", "-", input=corpo)


if __name__ == "__main__":
    main()
