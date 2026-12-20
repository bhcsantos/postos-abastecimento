"""Avisa o Bing (e os outros motores do IndexNow) das páginas atualizadas.

O ChatGPT, o Copilot e outros assistentes pesquisam no Bing: quanto mais depressa o Bing
souber que as páginas mudaram, mais frescos são os preços que citam.
Corre depois de gravar as páginas dos concelhos. Envia as páginas de preços todos os dias
e as fichas dos postos só à segunda-feira (são muitas e mudam menos).
A chave é pública por natureza: o ficheiro <chave>.txt na raiz do site prova que o site é nosso.
"""
import glob, json, os, re, sys, urllib.request
from datetime import datetime, timezone

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SITE = json.load(open(os.path.join(ROOT, "marca.json"), encoding="utf-8"))["site"]


def main():
    chaves = [os.path.basename(f)[:-4] for f in glob.glob(os.path.join(ROOT, "*.txt")) if re.fullmatch(r"[0-9a-f]{32}\.txt", os.path.basename(f))]
    if not chaves:
        sys.exit("Falta o ficheiro da chave do IndexNow na raiz.")
    urls = re.findall(r"<loc>([^<]+)</loc>", open(os.path.join(ROOT, "sitemap.xml"), encoding="utf-8").read())
    todos = "--todos" in sys.argv or datetime.now(timezone.utc).weekday() == 0
    urls = [u.replace("&amp;", "&") for u in urls if todos or "posto.html" not in u][:10000]
    host = re.sub(r"^https?://|/$", "", SITE)
    corpo = json.dumps({"host": host, "key": chaves[0], "keyLocation": f"{SITE}{chaves[0]}.txt", "urlList": urls}).encode()
    req = urllib.request.Request("https://api.indexnow.org/indexnow", data=corpo, method="POST",
                                 headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "EncheMais-IndexNow/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        print(f"IndexNow: {len(urls)} endereços enviados (resposta {r.status})")


if __name__ == "__main__":
    main()
