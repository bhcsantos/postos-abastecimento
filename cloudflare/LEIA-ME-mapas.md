# Mapa de Portugal no Cloudflare (Protomaps)

O fundo dos mapas do site vem de um só ficheiro, `portugal.pmtiles`, com Portugal continental recortado do mapa
mundial da [Protomaps](https://protomaps.com) (dados do OpenStreetMap). Tem cerca de 650 MB e vai até ao zoom 15:
ruas, nomes e edifícios. O site lê só os bocados de que precisa.

- **Onde fica:** Cloudflare R2, bucket `postos-mapas`. O plano gratuito tem 10 GB e não cobra o tráfego.
- **Quem o serve:** o Worker `postos-mapas` (`cloudflare/mapas.js`), em `https://postos-mapas.bhcsantos.workers.dev/portugal.pmtiles`.
- **Quem o atualiza:** a tarefa do GitHub "Mapa de Portugal (Protomaps)" (`.github/workflows/mapa.yml`), a 2 de janeiro e a 2 de julho.
- **Reserva:** enquanto o ficheiro não existir, ou se falhar, o site usa os mosaicos do OpenStreetMap, como antes (`mapa.js`).

## Montar (uma vez)

1. **Ativar o R2:** no Cloudflare, *R2 Object Storage* → *Overview* → ativar. O Cloudflare pode pedir um meio de
   pagamento, mesmo no plano gratuito. Com 650 MB fica muito abaixo dos 10 GB gratuitos.
2. **Bucket:** *R2* → *Create bucket* → nome `postos-mapas` → *Create*.
3. **Chave para o GitHub enviar o ficheiro:**
   - *R2* → *Manage API tokens* (ou *API* → *Manage API Tokens*) → *Create API token*;
   - *Permissions*: **Object Read & Write**; *Specify bucket*: só `postos-mapas`; *TTL*: sem fim, ou longo;
   - *Create API Token*. Aparecem o **Access Key ID** e o **Secret Access Key** (só uma vez) e, na mesma página,
     o endereço `https://<ID da conta>.r2.cloudflarestorage.com`.
4. **Segredos no GitHub:** no repositório, *Settings* → *Secrets and variables* → **Actions** → *New repository secret*, três vezes:
   - `R2_ACCOUNT_ID`: o ID da conta, a parte antes de `.r2.cloudflarestorage.com`;
   - `R2_ACCESS_KEY_ID`: o Access Key ID;
   - `R2_SECRET_ACCESS_KEY`: o Secret Access Key.

   Não colar estes valores em mais lado nenhum.
5. **Primeiro envio:** no GitHub, *Actions* → "Mapa de Portugal (Protomaps)" → *Run workflow*. Demora 10 a 30 minutos.
   No fim, o R2 mostra `portugal.pmtiles` com cerca de 650 MB.
6. **Worker:**
   - *Workers & Pages* → *Create* → *Start with Hello World!* → nome **`postos-mapas`** → *Deploy*;
   - *Edit code*: apagar tudo, colar o conteúdo de `cloudflare/mapas.js` e *Deploy*;
   - *Settings* → *Bindings* → *Add* → **R2 bucket**: nome da variável `MAPAS`, bucket `postos-mapas` → *Deploy*.

7. **Ligar no site:** pedir para mudar `ATIVO` para `true` em `mapa.js`, ou mudá-lo diretamente no GitHub.

Para confirmar: abrir o site (de preferência numa janela privada). O mapa passa a ter o estilo novo e, em
baixo à direita, aparece "· Protomaps". No modo escuro, o mapa fica escuro a sério, sem as cores invertidas.

## Manutenção

- **Atualização:** a tarefa corre sozinha de 6 em 6 meses. Para atualizar antes, basta *Run workflow*.
- **Mudanças no Worker:** se `cloudflare/mapas.js` mudar no repositório, colar a versão nova no Worker (*Edit code* → *Deploy*).
- **Chave do R2:** se a chave for apagada ou expirar, a tarefa falha no passo "Enviar". O site continua com o
  mapa anterior. Basta criar uma chave nova e trocar os dois segredos `R2_…` no GitHub.
