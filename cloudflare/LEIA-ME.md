# Agendador no Cloudflare

Os agendamentos do GitHub Actions atrasam-se ou são saltados quando os servidores do GitHub estão
carregados (ex.: a previsão de sexta, 04/12/2026, esperou uma hora). O Worker `agendador.js` corre no
Cloudflare a cada 15 minutos, à hora certa, e manda o GitHub correr:

- **Avisos** (`notificacoes.yml`): a cada 15 minutos (alertas de preço, pedidos, faturas por email, campanhas);
- **Previsão** (`previsao.yml`): sexta das 07:00 às 11:45 UTC a cada 15 minutos, sexta à tarde de hora a
  hora, sábado e domingo às 09:00 e 18:00, segunda às 07:00.

Os agendamentos do próprio GitHub ficam como reserva. Plano gratuito do Cloudflare; o GitHub Actions é
gratuito em repositórios públicos.

## Montar (uma vez)

1. **Token do GitHub** — <https://github.com/settings/personal-access-tokens/new> (token de acesso fino):
   - *Token name*: `postos-agendador`; *Expiration*: 1 ano (anotar a data para o renovar);
   - *Repository access*: **Only select repositories** → `postos-abastecimento`;
   - *Permissions* → *Repository permissions* → **Actions: Read and write** (o resto fica sem acesso);
   - *Generate token* e copiar (só aparece uma vez). Não o colar em mais lado nenhum.
2. **Cloudflare** — criar conta gratuita em <https://dash.cloudflare.com/sign-up>.
3. **Worker** — *Workers & Pages* → *Create* → *Start with Hello World!* → nome `postos-agendador` → *Deploy*.
   Depois *Edit code*, apagar tudo, colar o conteúdo de `cloudflare/agendador.js` e *Deploy*.
4. **Segredo** — no Worker: *Settings* → *Variables and Secrets* → *Add* → tipo **Secret**,
   nome `GITHUB_TOKEN`, valor = o token do passo 1 → *Deploy*.
5. **Agendamento** — no Worker: *Settings* → *Trigger Events* → *Add* → *Cron Triggers* →
   expressão `*/15 * * * *` → *Add*.

Para confirmar: no GitHub, *Actions* → "Avisos (email e push)": aparecem execuções novas a cada 15 minutos
com o evento `workflow_dispatch`. No Cloudflare, o Worker → *Logs* mostra `ok: notificacoes.yml`.

## Manutenção

- Quando o token expirar, as execuções a cada 15 minutos param (os agendamentos do GitHub continuam).
  Criar um token novo igual e substituir o segredo `GITHUB_TOKEN`.
- Se `agendador.js` mudar no repositório, colar a versão nova no Worker (*Edit code* → *Deploy*).
- O endereço público do Worker (`…workers.dev`) não dispara nada; só mostra o que correria naquele momento.
