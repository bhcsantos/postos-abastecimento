"""Marca certa de um posto, quando a DGEG a tem errada (data/marcas-corrigidas.json)."""
import json, os

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "marcas-corrigidas.json"), encoding="utf-8") as _f:
    CERTAS = {int(k): v for k, v in json.load(_f)["postos"].items()}


def marca_certa(marca, pid):
    try:
        return CERTAS.get(int(pid)) or str(marca or "").strip()
    except (TypeError, ValueError):
        return str(marca or "").strip()
