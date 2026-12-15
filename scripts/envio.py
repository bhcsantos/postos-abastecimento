"""Envio dos emails do site (avisos, lembretes, respostas às faturas).

Se existirem os segredos BREVO_SMTP_USER e BREVO_SMTP_KEY, os emails saem pelo Brevo com um endereço do
domínio (ex.: "EncheMais <avisos@enchemais.pt>"), assinados pelo domínio, e as respostas vão para o
emailContacto de marca.json. Sem esses segredos, ou se o Brevo falhar ao ligar, saem pelo Gmail
(GMAIL_USER e GMAIL_APP_PASSWORD), como antes.
"""
import os, smtplib

from marca import MARCA

DOMINIO = MARCA["site"].split("//", 1)[-1].strip("/")


class Envio:
    def __init__(self, conta="avisos"):
        self.conta, self.smtp, self.de, self.responder_para = conta, None, None, None
        self.brevo = (os.environ.get("BREVO_SMTP_USER"), os.environ.get("BREVO_SMTP_KEY"))
        self.gmail = (os.environ.get("GMAIL_USER"), os.environ.get("GMAIL_APP_PASSWORD"))
        self.ok = all(self.brevo) or all(self.gmail)

    def _ligar(self):
        if all(self.brevo):
            try:
                s = smtplib.SMTP("smtp-relay.brevo.com", 587, timeout=30)
                s.starttls(); s.login(*self.brevo)
                self.smtp, self.de, self.responder_para = s, f"{self.conta}@{DOMINIO}", MARCA.get("emailContacto")
                print(f"Emails pelo Brevo, de {self.de}")
                return
            except Exception as e:
                print("Brevo indisponível, a enviar pelo Gmail:", e)
        if all(self.gmail):
            s = smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30)
            s.login(*self.gmail)
            self.smtp, self.de, self.responder_para = s, self.gmail[0], None

    def enviar(self, m):
        """Envia uma EmailMessage já com To, Subject e conteúdo; põe o remetente certo."""
        if self.smtp is None:
            self._ligar()
        if self.smtp is None:
            raise RuntimeError("sem forma de enviar emails (faltam segredos)")
        del m["From"], m["Reply-To"]
        # pelo domínio: "EncheMais | Avisos <avisos@…>" (como nos remetentes do Brevo); pelo Gmail: "EncheMais <…>"
        nome = f"{MARCA['nome']} | {self.conta.capitalize()}" if self.responder_para else MARCA["nome"]
        m["From"] = f"{nome} <{self.de}>"
        if self.responder_para:
            m["Reply-To"] = self.responder_para
        self.smtp.send_message(m)

    def fechar(self):
        if self.smtp:
            try: self.smtp.quit()
            except Exception: pass
