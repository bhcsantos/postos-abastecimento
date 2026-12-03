# Coisas a tratar

Lista do que ficou combinado para mais tarde.

- Cada ponto tem um número fixo, para se poder dizer "ponto 7 resolvido".
- Quando um ponto fica feito, sai da lista e o número não volta a ser usado. O histórico fica nos commits.
- Pontos novos recebem o número seguinte ao maior já usado (último usado: 35).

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

13. **Outras marcas,** quando houver ligações: Prio, Intermarché, Shell, Auchan (carregamentos), Pingo Doce (postos próprios), etc. Já feitas: Moeve, Petroprix e Shell (V-Power Weekend). Prio: sem descontos por litro para particulares (só cartão de frota para empresas e o "Amigo Chama Amigo" de 3 € na app).

## Para o dono do site testar ou confirmar

21. **Abastecimentos com faturas reais.** Testar:
    - a foto de um talão verdadeiro e do conta-quilómetros;
    - o PDF de uma fatura recebida por email;
    - reencaminhar uma fatura para o endereço +postos com a matrícula e os km no texto.

    Se algum não for bem lido, enviar o ficheiro (pela própria app ou aqui, com os dados pessoais tapados).
22. **Alerta de preço de ponta a ponta.** Criar um alerta num posto com um valor acima do preço atual e confirmar que chegam o email e a notificação (até cerca de 1 hora).

35. **Ativar a cópia de segurança semanal** (feita a 03/12/2026; falta o segredo):
    - criar uma palavra-passe longa e aleatória (pelo menos 16 caracteres; ex.: gerada no gestor de palavras-passe) e guardá-la lá, porque sem ela as cópias não se conseguem abrir;
    - no GitHub (Settings → Secrets and variables → **Actions**) criar o segredo `BACKUP_PASSWORD` com essa palavra-passe;
    - em Actions → "Cópia de segurança" → **Run workflow**, para confirmar que corre (depois corre sozinha aos domingos);
    - publicar as regras novas do Firestore (campo `avisoCampanhas` dos avisos de campanhas).

    Para restaurar: instruções em `scripts/restaura_copia.py`.

## Sugestões (por decidir)

24. **Ler talões com IA (Claude).** Mais fiável do que a leitura no telemóvel, sobretudo no conta-quilómetros e em talões amarrotados. Custa cerca de 0,3 a 0,5 cênt. por foto e precisa de uma chave da API da Anthropic. Ficou combinado decidir mais tarde.
25. **Registo de carregamentos elétricos** para híbridos e elétricos (kWh, €/kWh, posto, km), com consumo em kWh/100 km e custo por 100 km, como os abastecimentos.
26. **Saldo acumulado por cartão.** Somar o saldo que os abastecimentos registados deram em cada programa (My Repsol, Gow, Cartão Continente, Pingo Doce…) e lembrar de o usar.
27. **Exportar os abastecimentos** (Excel/CSV) e um gráfico do consumo e do preço ao longo do tempo.
28. **Avisos mais rápidos.** O GitHub corre a tarefa dos avisos mais ou menos de hora a hora, apesar de estar marcada para cada 30 minutos. Um agendamento no Cloudflare (gratuito) podia dispará-la a cada 15 minutos; precisa de um token do GitHub guardado no Cloudflare.
29. **Código pessoal no email das faturas.** Um código curto por utilizador no assunto (por exemplo, "#K7Q2"), para que um email com remetente falsificado não crie abastecimentos na conta de outra pessoa.
32. **Mapas com conta própria.** Os mosaicos do OpenStreetMap só são permitidos para pouco tráfego. Se o site crescer, mudar para um fornecedor com conta gratuita até um limite (ex.: MapTiler ou Stadia Maps).

## Regra

- Sempre que uma funcionalidade muda ou é acrescentada, atualizar também a página de ajuda (`ajuda.html`).
