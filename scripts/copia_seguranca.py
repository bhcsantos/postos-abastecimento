"""Cópia de segurança da base de dados (Firestore) e da lista de contas.

Corre uma vez por semana no GitHub Actions (.github/workflows/copia-seguranca.yml).
Exporta todas as coleções (incluindo subcoleções, ex.: users/{uid}/abastecimentos)
e a lista de contas (uid, email, nome, datas; sem palavras-passe) para um ficheiro JSON
comprimido. O workflow cifra-o com a palavra-passe BACKUP_PASSWORD antes de o guardar:
o repositório é público e a cópia nunca fica guardada sem cifra.

Segredos:
  FIREBASE_SERVICE_ACCOUNT  JSON da conta de serviço do Firebase

Uso:  python scripts/copia_seguranca.py SAIDA.json.gz
"""
import base64, gzip, json, os, sys
from datetime import datetime, timezone


def codificar(v):
    """Converte os tipos do Firestore em JSON (com marca de tipo, para se poder restaurar)."""
    from google.cloud.firestore_v1 import GeoPoint, DocumentReference
    if isinstance(v, dict):
        return {k: codificar(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [codificar(x) for x in v]
    if isinstance(v, datetime):
        return {"__tipo": "data", "v": v.isoformat()}
    if isinstance(v, GeoPoint):
        return {"__tipo": "geo", "lat": v.latitude, "lng": v.longitude}
    if isinstance(v, DocumentReference):
        return {"__tipo": "ref", "v": v.path}
    if isinstance(v, bytes):
        return {"__tipo": "bytes", "v": base64.b64encode(v).decode()}
    return v


def exportar_colecao(col, saida):
    n = 0
    for doc in col.stream():
        saida[doc.reference.path] = codificar(doc.to_dict())
        n += 1
        for sub in doc.reference.collections():
            n += exportar_colecao(sub, saida)
    # documentos que só existem como "pais" de subcoleções (sem dados próprios)
    for ref in col.list_documents():
        if ref.path not in saida:
            for sub in ref.collections():
                n += exportar_colecao(sub, saida)
    return n


def main():
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(2)
    sa_txt = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if not sa_txt:
        print("Falta o segredo FIREBASE_SERVICE_ACCOUNT."); sys.exit(1)
    import firebase_admin
    from firebase_admin import credentials, firestore, auth
    firebase_admin.initialize_app(credentials.Certificate(json.loads(sa_txt)))
    db = firestore.client()

    docs = {}
    resumo = {}
    for col in db.collections():
        resumo[col.id] = exportar_colecao(col, docs)

    contas = []
    for u in auth.list_users().iterate_all():
        contas.append({"uid": u.uid, "email": u.email, "nome": u.display_name, "verificado": u.email_verified,
                       "desativada": u.disabled, "fornecedores": [p.provider_id for p in u.provider_data],
                       "criada": u.user_metadata.creation_timestamp, "ultimoAcesso": u.user_metadata.last_sign_in_timestamp})

    copia = {"formato": 1, "feita": datetime.now(timezone.utc).isoformat(), "documentos": docs, "contas": contas}
    with gzip.open(sys.argv[1], "wt", encoding="utf-8") as f:
        json.dump(copia, f, ensure_ascii=False)
    # só números no registo do GitHub (o registo é público)
    print(f"Cópia feita: {len(docs)} documentos, {len(contas)} contas.")
    for c, n in sorted(resumo.items()):
        print(f"  {c}: {n} documentos (com subcoleções)")


if __name__ == "__main__":
    main()
