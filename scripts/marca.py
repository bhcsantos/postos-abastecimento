"""Nome do site num só sítio: marca.json, na raiz do repositório.

- Os scripts do servidor (emails, notificações) fazem `from marca import MARCA` e leem o nome sempre de lá.
- As páginas são ficheiros estáticos (títulos, manifesto da app, textos). Para mudar o nome nelas:
      1. edite marca.json;
      2. corra  python scripts/marca.py
  O script troca o nome antigo (guardado em scripts/marca-aplicada.json) pelo novo em todas as páginas
  e no manifesto, e guarda o novo como aplicado. Depois é só subir a versão em sw.js e publicar.
- python scripts/marca.py --verificar  (corre nos testes) falha se marca.json mudou e não foi aplicado,
  ou se o nome antigo ficou esquecido nalguma página.

Não mudam com o nome (são identificadores, não texto para as pessoas): o projeto Firebase, o nome do
repositório, o formato de exportação "postos-abastecimento/carro" e a semente das chaves das notificações.
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FICH = os.path.join(ROOT, "marca.json")
APLICADA = os.path.join(ROOT, "scripts", "marca-aplicada.json")
MARCA = json.load(open(FICH, encoding="utf-8"))

# Ficheiros com o nome escrito (o texto que as pessoas veem). O manifesto trata-se à parte.
PAGINAS = ["index.html", "carregadores.html", "posto.html", "conta.html", "abastecimentos.html", "ajuda.html",
           "sobre.html", "privacidade.html", "admin.html", "sw.js", "lembretes.js", "README.md"]
CAMPOS = ["nome", "emailFaturas", "emailContacto"]  # trocados como texto; "nomeCurto" e "site" só se usam no manifesto e no servidor


def _ler(p):
    return open(os.path.join(ROOT, p), encoding="utf-8").read()


def aplicar():
    antiga = json.load(open(APLICADA, encoding="utf-8"))
    mudou = []
    for p in PAGINAS:
        t = n = _ler(p)
        for c in CAMPOS:
            if antiga[c] != MARCA[c]:
                n = n.replace(antiga[c], MARCA[c])
        if n != t:
            open(os.path.join(ROOT, p), "w", encoding="utf-8").write(n); mudou.append(p)
    mp = os.path.join(ROOT, "manifest.webmanifest")
    m = json.load(open(mp, encoding="utf-8"))
    if (m.get("name"), m.get("short_name")) != (MARCA["nome"], MARCA["nomeCurto"]):
        m["name"], m["short_name"] = MARCA["nome"], MARCA["nomeCurto"]
        open(mp, "w", encoding="utf-8").write(json.dumps(m, ensure_ascii=False, indent=1) + "\n"); mudou.append("manifest.webmanifest")
    json.dump(MARCA, open(APLICADA, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("Alterados:", ", ".join(mudou) if mudou else "nenhum (já estava aplicado)")
    print("Falta: subir VERSAO em sw.js e publicar.")


def verificar():
    erros = []
    antiga = json.load(open(APLICADA, encoding="utf-8"))
    if {c: antiga.get(c) for c in MARCA} != MARCA:
        erros.append("marca.json mudou mas não foi aplicado: corra  python scripts/marca.py")
    m = json.load(open(os.path.join(ROOT, "manifest.webmanifest"), encoding="utf-8"))
    if m.get("name") != antiga["nome"] or m.get("short_name") != antiga["nomeCurto"]:
        erros.append("manifest.webmanifest não tem o nome de marca.json")
    for p in PAGINAS:
        if p != "README.md" and p.endswith(".html") and antiga["nome"] not in _ler(p):
            erros.append(f"{p}: o título não tem o nome do site ({antiga['nome']})")
    # o nome escreve-se sempre igual (ex.: "EncheMais", nunca "Enchemais" nem "Enche Mais"); em minúsculas só
    # dentro de endereços (enchemais.pt, nome@…, @enchemais.pt)
    partes = re.findall(r"[A-ZÀ-Ý][a-zà-ÿ]*|[a-zà-ÿ]+", antiga["nome"])
    padrao = re.compile(r"(?i)(?<![\w./@-])" + r"[\s-]?".join(map(re.escape, partes)) + r"(?![\w.@])")
    for p in PAGINAS + ["manifest.webmanifest"]:
        for n, linha in enumerate(_ler(p).splitlines(), 1):
            for m in padrao.finditer(linha):
                if m.group(0) != antiga["nome"]:
                    erros.append(f"{p}:{n}: \"{m.group(0)}\" — escreve-se \"{antiga['nome']}\"")
    if erros:
        print("\n".join(erros)); sys.exit(1)
    print("Marca OK:", antiga["nome"])


if __name__ == "__main__":
    verificar() if "--verificar" in sys.argv else aplicar()
