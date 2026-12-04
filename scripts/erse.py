"""Preço Eficiente da ERSE (referência semanal para a gasolina 95 simples e o gasóleo simples).

A ERSE publica todas as semanas um relatório em PDF na página de supervisão dos preços dos combustíveis.
Lê o mais recente e grava data/erse.json com as últimas semanas:
  {"semanas": [{"de": "2026-11-30", "ate": "2026-12-06", "gasolina95": 1.854, "gasoleo": 2.022, "fonte": "..."}], "lido": "..."}
Só grava quando há uma semana nova (corre todos os dias com o histórico de preços).
"""
import io, json, os, re, sys, urllib.parse, urllib.request
from datetime import datetime, timezone

PAGINA = "https://www.erse.pt/combustiveis-e-gpl/supervisao-do-mercado/supervisao-dos-precos-de-combustiveis/"
UA = {"User-Agent": "postos-abastecimento (preço de referência; consulta semanal)"}
SAIDA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "erse.json")
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


def obter(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()


def data_pt(s):
    d, m, a = s.split("-")
    return f"{a}-{MESES.index(m.lower()) + 1:02d}-{int(d):02d}"


def ler_relatorio(pdf):
    from pypdf import PdfReader
    t = " ".join((p.extract_text() or "") for p in PdfReader(io.BytesIO(pdf)).pages[:7])
    t = re.sub(r"\s+", " ", t)
    sem = re.search(r"(\d{1,2}-[a-zç]+-\d{4}) a (\d{1,2}-[a-zç]+-\d{4})", t, re.I)
    m = re.search(r"Preço Eficiente situa-se em (\d,\d{3}) €/l na gasolina 95 simples e em (\d,\d{3}) €/l no gasóleo simples", t)
    if not (sem and m):
        return None
    g, d = (float(x.replace(",", ".")) for x in m.groups())
    if not (1 < g < 3 and 1 < d < 3):
        return None
    return {"de": data_pt(sem.group(1)), "ate": data_pt(sem.group(2)), "gasolina95": g, "gasoleo": d}


def main():
    html = obter(PAGINA).decode("utf-8", "ignore")
    links = re.findall(r'<a[^>]+href="([^"]+\.pdf)"[^>]*>\s*Semana de', html)
    if not links:
        print("Não encontrei o relatório semanal na página da ERSE."); sys.exit(1)
    url = urllib.parse.urljoin(PAGINA, urllib.parse.quote(links[0], safe="/:%"))
    r = ler_relatorio(obter(url))
    if not r:
        print(f"Não consegui ler o Preço Eficiente em {url}"); sys.exit(1)
    r["fonte"] = url
    atual = {"semanas": []}
    if os.path.exists(SAIDA):
        atual = json.load(open(SAIDA, encoding="utf-8"))
    semanas = [s for s in atual.get("semanas", []) if s["de"] != r["de"]]
    if any(s["de"] == r["de"] and s["gasolina95"] == r["gasolina95"] and s["gasoleo"] == r["gasoleo"] for s in atual.get("semanas", [])):
        print(f"Sem novidade: semana de {r['de']} já gravada."); return
    semanas = sorted(semanas + [r], key=lambda s: s["de"], reverse=True)[:12]
    out = {"semanas": semanas, "lido": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "pagina": PAGINA}
    json.dump(out, open(SAIDA, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"Preço Eficiente {r['de']} a {r['ate']}: gasolina 95 {r['gasolina95']} €/l, gasóleo {r['gasoleo']} €/l")


if __name__ == "__main__":
    main()
