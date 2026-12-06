"""Verifica se as tabelas oficiais do IUC mudaram (Código do IUC no Portal das Finanças).

As taxas mudam normalmente com o Orçamento do Estado (publicado no fim de dezembro, em vigor a 1 de janeiro),
mas podem mudar noutras leis a meio do ano. Este script tira uma "impressão digital" das páginas dos artigos
9.º (categoria A), 10.º (categoria B), 13.º (categoria E) e do adicional do gasóleo: as notas de redação
("Redação da Lei n.º …"), o endereço e o conteúdo das imagens das tabelas e a lei mais recente do adicional.
Compara com data/iuc-tabelas.json (o estado com que lembretes.js foi feito). Se mudar, escreve o resumo em
iuc-mudancas.md e sai com código 2: o workflow abre um aviso (issue) e envia um email ao administrador.
Uso: python scripts/verificar_iuc.py [--gravar]   (--gravar atualiza data/iuc-tabelas.json depois de rever as tabelas)
"""
import hashlib, html, json, re, sys, urllib.request
from datetime import date

BASE = "https://info.portaldasfinancas.gov.pt"
PAGINAS = {"categoria A (art. 9.º)": "iuc9", "categoria B (art. 10.º)": "iuc10", "categoria E (art. 13.º)": "iuc13", "adicional do gasóleo": "iuc-adicional"}
UA = "postos-abastecimento/1.0 (verificação das tabelas do IUC; github.com/bhcsantos/postos-abastecimento)"
FICH = "data/iuc-tabelas.json"


def obter(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def texto(h):
    h = re.sub(r"(?s)<script.*?</script>|<style.*?</style>", " ", h)
    t = html.unescape(re.sub(r"<[^>]+>", " ", h)).replace("​", "")
    return re.sub(r"\s+", " ", t).strip()


def impressao(nome, pagina):
    h = obter(f"{BASE}/pt/informacao_fiscal/codigos_tributarios/iuc/Pages/{pagina}.aspx").decode("utf-8", "replace")
    if pagina == "iuc-adicional":
        t = texto(h)
        i = t.find("CÓDIGO DO IMPOSTO ÚNICO DE CIRCULAÇÃO")
        leis = re.findall(r"Lei n\.º [\d\-A-Z]+/\d{4}, de \d+ de \w+", t[i:] if i >= 0 else t)
        if not leis:
            raise RuntimeError(f"{nome}: não encontrei as leis na página")
        return {"lei_mais_recente": leis[0]}
    a = h.find("Artigo")
    b = h.find("Vers", a)
    seg = h[a:b if b > 0 else len(h)]
    if a < 0:
        raise RuntimeError(f"{nome}: não encontrei o artigo na página")
    imgs = {}
    for src in re.findall(r'<img[^>]+src="([^"]+)"', seg):
        imgs[src] = hashlib.sha256(obter(BASE + src if src.startswith("/") else src)).hexdigest()[:16]
    red = sorted(set(re.findall(r"Reda[çc][ãa]o [^)]{0,90}", texto(seg))))
    return {"redacao": red, "imagens": imgs}


def main():
    atual = {nome: impressao(nome, p) for nome, p in PAGINAS.items()}
    try:
        antes = json.load(open(FICH, encoding="utf-8"))
    except FileNotFoundError:
        antes = {}
    if "--gravar" in sys.argv:
        json.dump({"verificado": date.today().isoformat(), "paginas": atual}, open(FICH, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print("Gravado", FICH)
        return 0
    mud = [n for n in atual if atual[n] != antes.get("paginas", {}).get(n)]
    if not mud:
        print("Tabelas do IUC sem alterações desde", antes.get("verificado"))
        return 0
    linhas = [f"As tabelas do IUC no Portal das Finanças mudaram (verificado a {date.today():%d/%m/%Y}; última revisão no site: {antes.get('verificado', '—')}).", ""]
    for n in mud:
        linhas += [f"- **{n}**: {BASE}/pt/informacao_fiscal/codigos_tributarios/iuc/Pages/{PAGINAS[n]}.aspx",
                   f"  - antes: `{json.dumps(antes.get('paginas', {}).get(n), ensure_ascii=False)}`",
                   f"  - agora: `{json.dumps(atual[n], ensure_ascii=False)}`"]
    linhas += ["", "O que fazer: rever os valores das tabelas e atualizar `iucEstimado` em `lembretes.js` (e o ano em `IUC_TABELAS`);",
               "depois correr `python scripts/verificar_iuc.py --gravar` e fazer commit de `data/iuc-tabelas.json`."]
    open("iuc-mudancas.md", "w", encoding="utf-8").write("\n".join(linhas) + "\n")
    print("\n".join(linhas))
    return 2


if __name__ == "__main__":
    sys.exit(main())
