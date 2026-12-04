# Coisas a tratar

Lista do que ficou combinado para mais tarde.

- Cada ponto tem um número fixo, para se poder dizer "ponto 7 resolvido".
- Quando um ponto fica feito, sai da lista e o número não volta a ser usado. O histórico fica nos commits.
- Pontos novos recebem o número seguinte ao maior já usado (último usado: 38).

## Funcionalidades

19. **Conta Gmail própria do site** (o dono do site cria-a esta semana). Quando estiver criada:
   - ativar a verificação em 2 passos e criar uma palavra-passe de aplicação;
   - atualizar no GitHub (Settings → Secrets and variables → **Actions**) os segredos `GMAIL_USER` e `GMAIL_APP_PASSWORD`;
   - trocar o endereço para reencaminhar faturas (`bhcsantos+postos@gmail.com` → `<nova conta>+postos@gmail.com`) em `abastecimentos.html` e na política de privacidade;
   - correr a tarefa de avisos à mão para confirmar o envio dos emails e a leitura da caixa.

34. **Conta paga para mais de um veículo (ideia para o futuro).** Gratuito: 1 carro; pago: vários carros. Por decidir:
   - preço e forma (mensal/anual);
   - serviço de pagamentos (ex.: Stripe, ou Stripe/MB WAY através de um intermediário português);
   - o que acontece aos carros a mais quando a subscrição acaba (ficam só de leitura?);
   - se há outras vantagens pagas (ex.: leitura de talões com IA, ponto 24);
   - faturação e IVA;
   - termos de utilização e alteração da política de privacidade.

   Técnico: o limite tem de ser garantido nas regras do Firestore (não só na página), com o estado da subscrição gravado por um serviço do lado do servidor (Worker da Cloudflare ou GitHub Actions) a partir dos avisos do serviço de pagamentos.

## Descontos por confirmar ou acrescentar

13. **Outras marcas,** quando houver ligações: Prio, Intermarché, Shell, Auchan (carregamentos), Pingo Doce (postos próprios), etc. Já feitas: Moeve, Petroprix e Shell (V-Power Weekend). Prio: sem descontos por litro para particulares (só cartão de frota para empresas e o "Amigo Chama Amigo" de 3 € na app). Intermarché: o site bloqueia a leitura automática; as campanhas conhecidas são pontuais (10 € no Cartão Poupança por 50 € abastecidos, com poucos dias de aviso). Para acrescentar, o dono do site envia capturas da página.

## Para o dono do site testar ou confirmar

21. **Abastecimentos com faturas reais.** Testar:
    - a foto de um talão verdadeiro e do conta-quilómetros;
    - o PDF de uma fatura recebida por email;
    - reencaminhar uma fatura para o endereço +postos com a matrícula e os km no texto.

    Se algum não for bem lido, enviar o ficheiro (pela própria app ou aqui, com os dados pessoais tapados).
22. **Alerta de preço de ponta a ponta.** Criar um alerta num posto com um valor acima do preço atual e confirmar que chegam o email e a notificação (até cerca de 1 hora).

36. **Agendador no Cloudflare: renovar o token do GitHub até 15/11/2027** (expira a **04/12/2027**). Montado a 04/12/2026 e a funcionar. Quando expirar, os avisos voltam a depender dos agendamentos do GitHub (atrasos de até 1 hora); criar um token igual e substituir o segredo `GITHUB_TOKEN` no Worker (ver `cloudflare/LEIA-ME.md`).
37. **Novo nome por decidir (logótipo escolhido a 04/12/2026, ainda não aplicar).** Logótipo: gota índigo (#6366f1 → #4338ca) com raio amarelo (#facc15), que junta combustível e elétrico; evitar laranja, verde e vermelho, que lembram as marcas.
    - **Lista curta** (.pt e .com livres a 04/12/2026): **PoupaKm**, **CadaKm**, **BomDesvio**, **RodaBarata**. Também **DescontoCerto** (.pt livre; o .com está estacionado na GoDaddy).
    - Outras com .pt livre: KmLeve, KmFácil, MaisKm, CadaCêntimo, PoupaVia, ParagemCerta, CadaGota, GotaCerta, GotaConta, PoupaVolt, ContaGota.
    - Postos de parte: **PoupaGota** (já existe uma equipa da Shell Eco-Marathon com esse nome) e **PostoCerto** (postocerto.pt é um comparador de combustíveis de outra pessoa, em desenvolvimento).
    - Falta escolher o nome e confirmar o Gmail. Depois:
    - comprar o domínio e apontar o DNS (Cloudflare) para o GitHub Pages;
    - Email Routing para o Gmail;
    - mudar o nome, o logótipo e os ícones no site;
    - acrescentar o domínio aos *Authorized domains* do Firebase.

    Ao mudar de endereço, os utilizadores têm de voltar a entrar e voltar a ligar as notificações.

## Sugestões (por decidir)

24. **Ler talões com IA (Claude).** Mais fiável do que a leitura no telemóvel, sobretudo no conta-quilómetros e em talões amarrotados. Custa cerca de 0,3 a 0,5 cênt. por foto e precisa de uma chave da API da Anthropic. Ficou combinado decidir mais tarde.
25. **Registo de carregamentos elétricos** para híbridos e elétricos (kWh, €/kWh, posto, km), com consumo em kWh/100 km e custo por 100 km, como os abastecimentos.
26. **Saldo acumulado por cartão.** Somar o saldo que os abastecimentos registados deram em cada programa (My Repsol, Gow, Cartão Continente, Pingo Doce…) e lembrar de o usar.
32. **Mapa próprio (Protomaps) — falta montar no Cloudflare.** O código já está no site (`mapa.js`), com o Worker em `cloudflare/mapas.js` e a tarefa `.github/workflows/mapa.yml`, que recorta Portugal continental, uns 650 MB, de 6 em 6 meses. Passos do dono do site em `cloudflare/LEIA-ME-mapas.md`: ativar o R2, criar o bucket `postos-mapas`, criar a chave e os três segredos `R2_…` no GitHub, correr a tarefa e criar o Worker `postos-mapas` com a ligação `MAPAS`. No fim, pôr `ATIVO=true` em `mapa.js`. Até lá, o site usa o OpenStreetMap, como antes.
38. **Carregadores elétricos (em construção desde 04/12/2026).** A página `carregadores.html` passou a explicar o novo regime da mobilidade elétrica (DL 93/2025; transição prolongada até 31/12/2027 pelo DL 155/2026): sem CEME nem contrato, pagamento na hora com cartão bancário nos postos de 50 kW ou mais, possibilidade de sair da MOBI.E. Retomar quando o novo modelo estiver em funcionamento (fontes de dados, preço por kWh do operador). A versão anterior (mapa MOBI.E, estado das tomadas, preços CEME) está no commit 4dcda6d.

## Regra

- Sempre que uma funcionalidade muda ou é acrescentada, atualizar também a página de ajuda (`ajuda.html`).
