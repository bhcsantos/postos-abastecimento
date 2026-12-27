"""Modelo visual (HTML) dos emails do site. O texto simples continua a ir no mesmo email,
para os programas que não mostram HTML.

Feito com tabelas e estilos em linha (o que o Gmail, o Outlook e as apps de telemóvel aceitam).
Cores claras com contraste alto: no modo escuro, o Gmail e o Outlook invertem-nas sozinhos.
"""
import html, re
from marca import MARCA

NOME = MARCA["nome"]
AZUL, TEXTO, SUAVE, LINHA, FUNDO = "#1f4fa8", "#14202e", "#5b6878", "#d9dfe7", "#f3f5f8"
VERDE, VERMELHO = "#1d7a46", "#b3261e"

_URL = re.compile(r"https?://[^\s<>()]+[^\s<>().,;:!?]")


def botao_para(url, site):
    """Texto do botão conforme a página para onde leva."""
    u = (url or site).replace(site, "")
    for pref, txt in (("posto.html", "Abrir a ficha do posto"), ("conta.html#lembretes", "Ver os lembretes"),
                      ("conta.html#familia", "Abrir a família"), ("conta.html#ideas", "Ver o meu pedido"),
                      ("conta.html#alertas", "Ver os meus alertas"), ("conta.html", "Abrir a minha conta"),
                      ("admin.html", "Abrir a administração"), ("abastecimentos.html", "Ver e confirmar"),
                      ("previsao.html", "Ver a previsão")):
        if u.startswith(pref):
            return txt
    return "Abrir o site"


def _paragrafos(texto):
    out = []
    for bloco in re.split(r"\n\s*\n", (texto or "").strip()):
        if not bloco.strip():
            continue
        partes, pos = [], 0
        for m in _URL.finditer(bloco):
            partes.append(html.escape(bloco[pos:m.start()]))
            u = m.group(0)
            curto = re.sub(r"^https?://(www\.)?", "", u)
            curto = curto if len(curto) <= 45 else curto[:42] + "…"
            partes.append(f'<a href="{html.escape(u, quote=True)}" style="color:{AZUL};text-decoration:underline">{html.escape(curto)}</a>')
            pos = m.end()
        partes.append(html.escape(bloco[pos:]))
        out.append(f'<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:{TEXTO}">' + "".join(partes).replace("\n", "<br>") + "</p>")
    return "".join(out)


def _destaque(d):
    """d = {"rotulo": "Gasóleo simples", "valor": "2,084 €", "sub": "...", "cor": "#..."}"""
    cor = d.get("cor") or AZUL
    sub = f'<div style="font-size:14px;color:{SUAVE};margin-top:6px">{html.escape(d["sub"])}</div>' if d.get("sub") else ""
    return (f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border-collapse:separate">'
            f'<tr><td style="background:{FUNDO};border:1px solid {LINHA};border-left:4px solid {cor};border-radius:10px;padding:16px 18px">'
            f'<div style="font-size:13px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:{SUAVE}">{html.escape(d.get("rotulo") or "")}</div>'
            f'<div style="font-size:32px;font-weight:700;color:{cor};line-height:1.15;margin-top:4px">{html.escape(d.get("valor") or "")}</div>{sub}</td></tr></table>')


def _linhas(linhas):
    """linhas = [(rótulo, valor) ou (rótulo, valor, cor)]"""
    tr = []
    for i, x in enumerate(linhas):
        k, v, cor = x[0], x[1], (x[2] if len(x) > 2 else TEXTO)
        borda = f"border-top:1px solid {LINHA};" if i else ""
        tr.append(f'<tr><td style="{borda}padding:9px 0;font-size:14px;color:{SUAVE};vertical-align:top">{html.escape(str(k))}</td>'
                  f'<td align="right" style="{borda}padding:9px 0 9px 12px;font-size:15px;font-weight:600;color:{cor};vertical-align:top">{html.escape(str(v))}</td></tr>')
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px">{"".join(tr)}</table>'


def _acoes(acoes):
    """acoes = [(título ou "", [(texto do botão, url), …]), …]: o primeiro botão de cada grupo é o principal (verde), os outros só com contorno."""
    out = []
    for tit, botoes in acoes:
        if tit:
            out.append(f'<p style="margin:0 0 8px;font-size:14px;font-weight:600;color:{TEXTO}">{html.escape(tit)}</p>')
        for i, (txt, u) in enumerate(botoes):
            fundo, cor = (VERDE, "#ffffff") if i == 0 else ("#ffffff", VERDE)
            out.append(f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 10px;border-collapse:separate"><tr>'
                       f'<td style="background:{fundo};border:2px solid {VERDE};border-radius:8px"><a href="{html.escape(u, quote=True)}" '
                       f'style="display:inline-block;padding:11px 20px;font-size:15px;font-weight:600;color:{cor};text-decoration:none">{html.escape(txt)}</a></td></tr></table>')
    return "".join(out)


def montar(assunto, texto, url, site, rodape, botao=None, destaque=None, linhas=None, titulo=None, acoes=None):
    """Devolve o HTML completo do email."""
    corpo = (_destaque(destaque) if destaque else "") + _paragrafos(texto) + (_linhas(linhas) if linhas else "") + (_acoes(acoes) if acoes else "")
    if url:
        corpo += (f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 4px"><tr>'
                  f'<td style="background:{AZUL};border-radius:8px"><a href="{html.escape(url, quote=True)}" '
                  f'style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">'
                  f'{html.escape(botao or botao_para(url, site))} →</a></td></tr></table>')
    rod = _URL.sub(lambda m: f'<a href="{html.escape(m.group(0), quote=True)}" style="color:{SUAVE}">{html.escape(re.sub(r"^https?://", "", m.group(0)))}</a>',
                   html.escape(rodape or "")) if rodape else ""
    return f"""<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>{html.escape(assunto)}</title></head>
<body style="margin:0;padding:0;background:{FUNDO};font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">{html.escape((texto or "").strip().split(chr(10))[0][:140])}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{FUNDO}"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid {LINHA};border-radius:12px;overflow:hidden">
<tr><td style="background:{AZUL};padding:14px 22px;font-size:16px;font-weight:700;color:#ffffff"><img src="{site.rstrip("/")}/icons/icon-192.png" width="26" height="26" alt="" style="vertical-align:middle;margin-right:8px;border:0">{NOME}</td></tr>
<tr><td style="padding:22px 22px 18px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:{TEXTO}">{html.escape(titulo or assunto)}</h1>
{corpo}
</td></tr>
<tr><td style="padding:14px 22px 18px;border-top:1px solid {LINHA};font-size:12px;line-height:1.5;color:{SUAVE}">{rod}</td></tr>
</table></td></tr></table></body></html>"""
