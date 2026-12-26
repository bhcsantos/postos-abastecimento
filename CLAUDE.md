# Regras para o Claude neste repositório

Site estático (GitHub Pages) de preços de combustíveis e descontos em Portugal, com conta (Firebase Auth + Firestore).
Mapa dos ficheiros: `README.md`. O que está decidido e por fazer: `PENDENTES.md` (ler antes de propor coisas novas).

## Escrever
- Tudo em **português de Portugal**: respostas, textos do site, commits, comentários.
- Frases curtas e claras; o dono não é programador.
- Cada funcionalidade nova ou alterada fica descrita em `ajuda.html` no mesmo commit.

## Publicar (cada alteração ao site)
1. Subir `VERSAO` em `sw.js` (ex.: `v173` → `v174`). Só dados (`data/*.json`) não precisam.
2. Testar localmente o que se puder:
   - `python tests/dados.py`
   - `node tests/descontos.js` (motor dos descontos; sempre que mudar `descontos.js` ou `data/descontos.json`)
   - `node tests/talao.js` (leitor de talões; sempre que mudar `talao.js`)
   - `tests/regras.js` no emulador, sempre que mudar `firestore.rules` (o comando está no início do ficheiro)
   - `python scripts/marca.py --verificar`
   - `python -m py_compile scripts/*.py`
   - `node --check` nos `.js` mexidos.
3. Publicar:
   ```
   git fetch -q origin main && git rebase -q FETCH_HEAD && git push -q origin HEAD:main
   ```
4. Esperar pelo workflow `testes.yml` do commit:
   ```
   gh run list -R bhcsantos/postos-abastecimento -w testes.yml -L 1 --json headSha,status,conclusion
   ```
   (`sleep` está bloqueado: esperar com `timeout 10 tail -f /dev/null` num ciclo.)

## Testar no navegador
- Playwright já está instalado: `require('playwright')`, `chromium.launch()`.
- Não há servidor local: servir os ficheiros com `page.route` / `context.route` a ler do disco.
- Firebase em teste:
  ```
  npx firebase emulators:exec --only firestore,auth --project demo-t "node X.cjs"
  ```
- Motor dos descontos sem navegador: carregar `descontos.js` em Node com `window`, `localStorage` e `document` falsos, pôr `Discounts.data` a partir de `data/descontos.json` e chamar `Discounts.apply(marca, combustível, preço, 1)`.

## Não fazer
- Não mudar: o projeto Firebase (`bhcsantos-postos-abastecimento`), o nome do repositório, o formato de exportação `postos-abastecimento/carro` e a semente das chaves VAPID em `scripts/notificacoes.py`.
- O nome do site escreve-se sempre **EncheMais** (E e M maiúsculos, junto). Minúsculas só em endereços: `enchemais.pt`, emails, redes sociais.
- Nome do site: só em `marca.json` (aplicar com `python scripts/marca.py`). Não escolher nem aplicar um nome novo sem o dono pedir (ponto 37).
- Não guardar talões, faturas nem DUA sem consentimento; apagar cópias de teste. Não pôr dados pessoais (nome, NIF, morada, matrícula) no repositório.
- Não mexer diretamente nos dados do Firestore do dono: dar-lhe ficheiros para importar.
- `firestore.rules` e os workers do Cloudflare são publicados pelo dono: dizer-lhe quando mudarem.
- Segredos só nos secrets do GitHub ou do Cloudflare, postos pelo dono; nunca pedir nem mostrar valores.
- Páginas com proteção anti-robô ou login: não contornar. Procurar outra fonte oficial, ou pedir ao dono uma captura.
- Não deixar capturas de ecrã nem ficheiros de teste no repositório: usar a pasta temporária.

## Descontos (`data/descontos.json`)
- Cada regra tem `fonte`/`fontes`, `verificado` (data) e `nota` com o que foi confirmado e onde.
- Valores em €/litro: `direto` (na hora) e `saldo` (para depois). `cumulativo: false` → o site escolhe o melhor.
- `marcas: ["*"]`: a regra vale em todas as marcas (ex.: cashback do cartão com que se paga).
- `requer` não aceita "ou": para vários cartões, uma cópia da regra por cartão.
- O verificador diário (`scripts/verifica_descontos.py`) só compara as frases sobre combustível de cada página e abre ou comenta um aviso no GitHub com a etiqueta `descontos`.
- Páginas que bloqueiam leituras automáticas vão para `fontesSemVerificacao` em `data/descontos.json`: com `substituta` (outra fonte que abre) o verificador ignora-as; sem ela entram na lista "ver à mão", que o aviso mostra no início de cada mês.
- `postos`: a regra só vale nesses postos (números da DGEG); `semPostos`: vale em todos menos nesses. Regras só da Moeve levam `listaMoeve` (`semGow` ou `semDeco`): `scripts/moeve_gow.py` atualiza-lhes as listas todas as segundas; não as mudar à mão.
