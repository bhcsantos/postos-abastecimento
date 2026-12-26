"""Valida os ficheiros de dados do site (corre no GitHub Actions em cada alteração)."""
import glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
erros = []

for f in sorted(glob.glob(os.path.join(ROOT, "data", "*.json"))):
    try:
        json.load(open(f, encoding="utf-8"))
    except Exception as e:
        erros.append(f"{os.path.relpath(f, ROOT)}: JSON inválido ({e})")

d = json.load(open(os.path.join(ROOT, "data", "descontos.json"), encoding="utf-8"))
progs = {p["id"] for p in d["programas"]}
data_ok = re.compile(r"^\d{4}-\d{2}-\d{2}$")
vistos = set()
for p in d["programas"]:
    for q in p.get("implica") or []:
        if q not in progs: erros.append(f"programa {p['id']}: implica {q}, que não existe")
for r in d["descontos"]:
    i = r.get("id")
    if not i: erros.append(f"regra sem id: {r.get('titulo')}"); continue
    if i in vistos: erros.append(f"{i}: id repetido")
    vistos.add(i)
    for campo in ("titulo", "marcas"):
        if not r.get(campo): erros.append(f"{i}: falta '{campo}'")
    for q in (r.get("requer") or []) + (r.get("exclui") or []):
        if q not in progs: erros.append(f"{i}: o programa '{q}' não existe")
    for campo in ("inicio", "fim", "fimProvavel", "verificado"):
        v = r.get(campo)
        if v is not None and not data_ok.match(str(v)): erros.append(f"{i}: '{campo}' com data inválida ({v})")
    if r.get("inicio") and r.get("fim") and r["inicio"] > r["fim"]:
        erros.append(f"{i}: começa ({r['inicio']}) depois de acabar ({r['fim']})")
    # regras só da Moeve: precisam de "listaMoeve", para scripts/moeve_gow.py lhes manter os postos em dia
    if r.get("marcas") == ["MOEVE"] and not r.get("carregamento") and r.get("listaMoeve") not in ("semGow", "semDeco", "soDeco"):
        erros.append(f"{i}: regra da Moeve sem 'listaMoeve' (semGow, semDeco ou soDeco)")
    for campo in ("direto", "saldo"):
        v = r.get(campo)
        if v is not None and not (isinstance(v, (int, float)) and 0 <= v < 1):
            erros.append(f"{i}: '{campo}' fora do normal ({v} €/litro)")

# marcas corrigidas: a lista do site (descontos.js) e a do servidor têm de ser iguais
import pathlib
_r = pathlib.Path(__file__).resolve().parent.parent
_js = re.search(r"MARCA_CERTA=\{([^}]*)\}", (_r / "descontos.js").read_text(encoding="utf-8"))
_js = dict(re.findall(r'(\d+):"([^"]+)"', _js.group(1))) if _js else {}
if _js != json.loads((_r / "data" / "marcas-corrigidas.json").read_text(encoding="utf-8"))["postos"]:
    erros.append("MARCA_CERTA em descontos.js não é igual a data/marcas-corrigidas.json")

todas = {u for r in d["descontos"] for u in [r.get("fonte")] + list(r.get("fontes") or []) if u} | {p.get("fonte") for p in d["programas"] if p.get("fonte")}
for x in d.get("fontesSemVerificacao", []):
    if x.get("url") not in todas: erros.append(f"fontesSemVerificacao: {x.get('url')} não é fonte de nenhuma regra")
    s = x.get("substituta")
    if s and s not in todas: erros.append(f"fontesSemVerificacao: a substituta {s} não é fonte de nenhuma regra")
    if s and s in {y["url"] for y in d["fontesSemVerificacao"]}: erros.append(f"fontesSemVerificacao: a substituta {s} também está bloqueada")

if erros:
    print("\n".join(erros)); print(f"\n{len(erros)} problema(s) nos dados."); sys.exit(1)
print(f"Dados válidos: {len(d['programas'])} programas, {len(d['descontos'])} regras de desconto.")
