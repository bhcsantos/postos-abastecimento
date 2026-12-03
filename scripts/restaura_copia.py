"""Restaura uma cópia de segurança feita por copia_seguranca.py.

Passos (no seu computador):
  1. GitHub → Actions → "Cópia de segurança" → escolher uma execução → descarregar "copia-seguranca".
  2. Decifrar (pede a palavra-passe BACKUP_PASSWORD):
       openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in copia.json.gz.enc -out copia.json.gz
  3. Ver o que seria restaurado (não escreve nada):
       python scripts/restaura_copia.py copia.json.gz
  4. Restaurar a sério (precisa do JSON da conta de serviço do Firebase num ficheiro):
       python scripts/restaura_copia.py copia.json.gz --escrever --conta-servico conta.json [--so users/ABC]

Por omissão só escreve documentos que não existem ou que mudaram; nunca apaga nada.
As contas (emails/palavras-passe) não são recriadas: a lista serve para saber que contas havia.
"""
import base64, gzip, json, sys
from datetime import datetime


def descodificar(v, db):
    if isinstance(v, list):
        return [descodificar(x, db) for x in v]
    if isinstance(v, dict):
        t = v.get("__tipo")
        if t == "data": return datetime.fromisoformat(v["v"])
        if t == "geo":
            from google.cloud.firestore_v1 import GeoPoint
            return GeoPoint(v["lat"], v["lng"])
        if t == "ref": return db.document(v["v"]) if db else v["v"]
        if t == "bytes": return base64.b64decode(v["v"])
        return {k: descodificar(x, db) for k, x in v.items()}
    return v


def main():
    a = sys.argv[1:]
    if not a:
        print(__doc__); sys.exit(2)
    copia = json.load(gzip.open(a[0], "rt", encoding="utf-8"))
    so = a[a.index("--so") + 1] if "--so" in a else ""
    docs = {k: v for k, v in copia["documentos"].items() if k.startswith(so)}
    print(f"Cópia de {copia['feita']}: {len(docs)} documentos" + (f" (só {so})" if so else "") + f", {len(copia['contas'])} contas.")
    if "--escrever" not in a:
        por = {}
        for k in docs: por[k.split("/")[0]] = por.get(k.split("/")[0], 0) + 1
        for c, n in sorted(por.items()): print(f"  {c}: {n}")
        print("Nada foi escrito. Use --escrever --conta-servico FICHEIRO para restaurar."); return
    import firebase_admin
    from firebase_admin import credentials, firestore
    firebase_admin.initialize_app(credentials.Certificate(a[a.index("--conta-servico") + 1]))
    db = firestore.client()
    escritos = 0
    for caminho, dados in docs.items():
        ref = db.document(caminho)
        novo = descodificar(dados, db)
        atual = ref.get()
        if atual.exists and atual.to_dict() == novo:
            continue
        ref.set(novo); escritos += 1
    print(f"Restaurados {escritos} documentos (os restantes já estavam iguais).")


if __name__ == "__main__":
    main()
