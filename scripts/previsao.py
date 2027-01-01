"""Guarda a previsão de preços dos combustíveis para a semana seguinte (data/previsao.json).

Não há fonte oficial: a estimativa do setor sai às sextas-feiras (ACP e imprensa), com base nas
cotações do fecho de quinta. Esta tarefa lê a página do Ativos.pt, que publica essa estimativa
em formato estável, e guarda só os números (variação em €/litro e a semana a que se aplica).
Corre à sexta à tarde e ao sábado de manhã (GitHub Actions).

Antes disso (quinta e sexta), o site calcula uma estimativa provisória a partir do preço de
referência diário da ENSE: média dos dias úteis desta semana menos a média da semana anterior.
Nos testes com as semanas de novembro de 2026, com 4 ou 5 dias, acertou sempre no sentido (sobe/desce)
e ficou quase sempre a menos de 1 cênt. da estimativa do setor (uma vez a 3,7 cênt.). Com 3 dias falhou o sentido.
Quando a do setor sai, substitui a provisória.
"""
import html, json, os, re, ssl, sys, urllib.request
from datetime import date, datetime, timedelta, timezone

URL = "https://www.ativos.pt/combustiveis/precos-proxima-semana"
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "previsao.json")
MESES = {m: i + 1 for i, m in enumerate(["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
                                          "agosto", "setembro", "outubro", "novembro", "dezembro"])}


def texto(url):
    req = urllib.request.Request(url, headers={"User-Agent": "postos-abastecimento (previsao semanal)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        s = r.read().decode("utf-8", "ignore")
    s = re.sub(r"<script.*?</script>|<style.*?</style>|<svg.*?</svg>", " ", s, flags=re.S)
    s = html.unescape(re.sub(r"<[^>]+>", " ", s))
    return re.sub(r"\s+", " ", s)


ENSE = "https://www.ense-epe.pt/precos-de-referencia/"
# O servidor da ENSE não envia o certificado intermédio da Sectigo; juntamo-lo aqui (é público)
# para a verificação TLS funcionar sem a desligar.
CERT_ENSE = os.path.join(os.path.dirname(__file__), "certs", "sectigo-public-server-auth-ca-ov-r36.pem")


def ense_series(hoje):
    ctx = ssl.create_default_context()
    ctx.load_verify_locations(cafile=CERT_ENSE)
    req = urllib.request.Request(ENSE, headers={"User-Agent": "postos-abastecimento (previsao semanal)"})
    with urllib.request.urlopen(req, timeout=60, context=ctx) as r:
        s = r.read().decode("utf-8", "ignore")
    out = {}
    for nome, chave in (("gasolina", "gasolina"), ("diesel", "gasoleo")):
        m = re.search(r"var " + nome + r"\s*=\s*\{\s*labels:\s*\[([^\]]*)\].*?data:\s*\[([^\]]*)\]", s, flags=re.S)
        if not m:
            return None
        datas = re.findall(r"(\d{2})/(\d{2})/(\d{4})", m.group(1))
        vals = [float(x) for x in re.findall(r"\d+\.\d+", m.group(2))]
        if len(datas) != len(vals) or len(vals) < 6:
            return None
        out[chave] = {date(int(a), int(mo), int(d)): v for (d, mo, a), v in zip(datas, vals) if 0.5 < v < 3}
    return out


def ense_estimativa(hoje):
    """Variação prevista para a semana que começa na próxima segunda (None se ainda não há dias suficientes)."""
    serie = ense_series(hoje)
    if not serie:
        return None
    seg = hoje - timedelta(days=hoje.weekday())          # segunda desta semana
    prox = seg + timedelta(days=7)
    res = {"semanaInicio": prox.isoformat(), "semanaFim": (prox + timedelta(days=6)).isoformat()}
    for k, ser in serie.items():
        esta = [v for d, v in ser.items() if seg <= d <= min(hoje, seg + timedelta(days=4))]
        ant = [v for d, v in ser.items() if seg - timedelta(days=7) <= d <= seg - timedelta(days=3)]
        if len(esta) < 4 or len(ant) < 4:
            return None
        res[k] = round(sum(esta) / len(esta) - sum(ant) / len(ant), 3)
        res["dias"] = len(esta)
    res["ate"] = max(d for d in serie["gasolina"] if d <= min(hoje, seg + timedelta(days=4))).isoformat()
    return res


def cent(v):
    v = v.replace("−", "-").replace(",", ".").replace("+", "")
    return round(float(v) / 100, 4)


def semana(t, hoje):
    m = re.search(r"Semana de (\d{1,2})(?: de (\w+))? a (\d{1,2}) de (\w+)", t)
    if not m:
        return None
    d1, m1, d2, m2 = m.group(1), m.group(2) or m.group(4), m.group(3), m.group(4)
    mi, mf = MESES.get(m1.lower()), MESES.get(m2.lower())
    if not mi or not mf:
        return None
    ano_i = hoje.year + (1 if mi < hoje.month - 6 else 0) - (1 if mi > hoje.month + 6 else 0)
    ano_f = ano_i + (1 if mf < mi else 0)
    return date(ano_i, mi, int(d1)), date(ano_f, mf, int(d2))


def setor(hoje):
    t = texto(URL)
    w = semana(t, hoje)
    g = re.search(r"Gasóleo simples\s+([+\-−]?\d+(?:,\d+)?) cênt\./l", t, flags=re.I)
    b = re.search(r"Gasolina 95\s+([+\-−]?\d+(?:,\d+)?) cênt\./l", t, flags=re.I)
    if not (w and g and b):
        return None
    return {
        "semanaInicio": w[0].isoformat(), "semanaFim": w[1].isoformat(),
        "gasoleo": cent(g.group(1)), "gasolina": cent(b.group(1)),
        "fonte": "Estimativa do setor publicada às sextas-feiras (ACP e imprensa), recolhida do Ativos.pt",
        "url": URL, "obtido": datetime.now(timezone.utc).isoformat(timespec="minutes"),
    }


def main():
    hoje = datetime.now(timezone.utc).date()
    antigo = {}
    try:
        antigo = json.load(open(OUT, encoding="utf-8"))
    except FileNotFoundError:
        pass
    try:
        novo = setor(hoje)
    except Exception as e:
        print(f"Ativos.pt: {e}")
        novo = None
    est = None
    if hoje.weekday() <= 4:  # de segunda a sexta: estimativa provisória da ENSE para a semana seguinte
        try:
            est = ense_estimativa(hoje)
        except Exception as e:
            print(f"ENSE: {e}")
    if est and not (novo and novo["semanaInicio"] >= est["semanaInicio"]) \
            and not (antigo.get("semanaInicio", "") >= est["semanaInicio"] and not antigo.get("provisoria")):
        # A do setor para essa semana ainda não saiu: fica a provisória (sem entrar no histórico)
        est.update({"provisoria": True, "url": ENSE, "obtido": datetime.now(timezone.utc).isoformat(timespec="minutes"),
                    "fonte": f"Cálculo do site com o preço de referência diário da ENSE ({est['dias']} de 5 dias úteis)"})
        est["historico"] = antigo.get("historico", [])
        if {k: antigo.get(k) for k in ("semanaInicio", "gasoleo", "gasolina", "dias")} == {k: est.get(k) for k in ("semanaInicio", "gasoleo", "gasolina", "dias")}:
            print("Provisória sem alterações."); return
        with open(OUT, "w", encoding="utf-8") as f:
            json.dump(est, f, ensure_ascii=False, indent=1)
        print(f"Provisória (ENSE, {est['dias']} dias) {est['semanaInicio']}: gasóleo {est['gasoleo']:+.3f} €/l, gasolina {est['gasolina']:+.3f} €/l")
        return
    if not novo:
        # Cada erro manda um email ao dono. Página ainda sem valores (atraso, feriado) não é erro:
        # só falha ao domingo à tarde, se a previsão da semana seguinte continuar por sair.
        agora = datetime.now(timezone.utc)
        segunda = (hoje + timedelta(days=7 - hoje.weekday())).isoformat()
        aviso = "Não encontrei a previsão na página (sem valores ou com outro formato). Nada foi alterado."
        if hoje.weekday() == 6 and agora.hour >= 15 and (antigo.get("semanaInicio", "") < segunda or antigo.get("provisoria")):
            sys.exit(aviso)
        print(aviso)
        return
    hist = [h for h in antigo.get("historico", []) if h.get("semanaInicio") != novo["semanaInicio"]]
    hist.append({k: novo[k] for k in ("semanaInicio", "semanaFim", "gasoleo", "gasolina")})
    novo["historico"] = hist[-52:]
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(novo, f, ensure_ascii=False, indent=1)
    print(f"Semana {novo['semanaInicio']} a {novo['semanaFim']}: gasóleo {novo['gasoleo']:+.3f} €/l, gasolina {novo['gasolina']:+.3f} €/l")


if __name__ == "__main__":
    main()
