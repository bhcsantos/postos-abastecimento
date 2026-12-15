# Coisas a tratar

Lista do que ficou combinado para mais tarde.

- Cada ponto tem um número fixo, para se poder dizer "ponto 7 resolvido".
- Quando um ponto fica feito, sai da lista e o número não volta a ser usado. O histórico fica nos commits.
- Pontos novos recebem o número seguinte ao maior já usado (último usado: 41).

## Funcionalidades

34. **Planos (gratuito, Premium, Família) — decidido a 05/12/2026, por implementar depois de testar.** Ordem: 1) lembretes (feito a 05/12/2026, em todos os planos); 2) partilha em família (feito a 05/12/2026: convites por email, membros, carros atribuídos, abastecimentos partilhados, cartões comuns, sair/retirar, matrícula única; a 05/12/2026 também a transferência de um carro com o histórico por email e a saída de um membro levando carros, com autorização do Master — feitas pelo servidor até 30 minutos depois de aceites); 3) pagamentos. Etiquetas "⭐ Premium" e "👪 Família" já aparecem nas funcionalidades pagas (só informativas). **Sem paywall por agora**: primeiro testar e dar a testar.
   - **Proposta de preços (por confirmar):** Gratuito 1 conta/1 carro; Premium 12 €/ano, 1 conta, até 3 carros; Família 24 €/ano, 1 Master + 2 Slaves, 5 carros; +2 €/ano por carro extra; +3 €/ano por utilizador extra (inclui 1 carro). Só anual, para pagar menos comissões.
   - **O que fica grátis e o que é pago (proposta, por decidir):** grátis — mapa, preços, cartões de desconto e "melhor possível", previsão, ERSE, favoritos, percurso, 1 carro, registo de abastecimentos com leitura do talão, resumo básico, lembretes, até 2 alertas de preço. Premium — até 3 carros, alertas ilimitados, calendário dos lembretes por subscrição (feito a 09/12/2026, com a etiqueta ⭐ Premium; cada membro da família tem o seu), faturas por email, histórico completo com gráficos, exportar para Excel, comparar carros, leitura de talões com IA (ponto 24). Família — tudo do Premium mais partilha, Slaves, cartões comuns e transferências.
   - **Regras da Família:** Master (conta principal) e Slaves (contas associadas). Cada matrícula só pode estar numa conta Master (gratuita, Premium ou Família); os Slaves recebem os carros pela conta do Master e veem todos os carros que o Master lhes atribui. Partilha só no plano Família. O Master pode dar cartões de desconto comuns aos Slaves; cada Slave pode tirá-los ou juntar outros.
   - **Transferências:** um carro pode passar para outra conta por email. Um Slave pode sair e pedir para levar os carros que lhe foram atribuídos; o Master é avisado e tem de autorizar a saída do Slave e dos carros.
   - **Conta sem carros (ex.: vendeu o único e ainda não tem outro):** é permitido transferir o único carro; nos planos pagos a subscrição fica **suspensa** enquanto a conta não tiver carros: o tempo **não corre**. Ex.: faltam 8 meses, tira o último carro, fica 2 meses sem carros, junta um carro → continuam a faltar 8 meses (a data de fim passa 2 meses para a frente). Técnico: ao ficar sem carros, o servidor guarda o tempo que falta (`restante = fim − agora`) e marca a conta como suspensa; ao juntar um carro, `fim = agora + restante`. A renovação automática não pode cobrar enquanto estiver suspensa.
   - **Reclamação de propriedade (feito a 05/12/2026):** quem comprou um carro cuja matrícula está noutra conta reclama-a com a foto do DUA; o administrador decide em admin.html; o servidor muda a matrícula e tira-a do carro do antigo dono (que fica com o carro e o histórico, sem matrícula). **O histórico não passa para o novo dono** na transferência forçada; só a transferência feita pelo dono leva o histórico.
   - **Fim da subscrição:** todos os carros ficam só de leitura, menos o carro do Master que estiver escolhido nesse momento; os Slaves continuam a entrar, mas só de leitura.
   - **Sugerir seguros mais baratos:** fica para depois.
   - **Pagamentos:** serviço por decidir (Stripe, ou um "merchant of record" como Paddle/Lemon Squeezy, que trata do IVA e das faturas); é preciso abrir atividade nas Finanças; termos de utilização e alteração da política de privacidade.

   Técnico: os limites têm de ser garantidos nas regras do Firestore (não só na página), com o estado da subscrição gravado por um serviço do lado do servidor (Worker da Cloudflare ou GitHub Actions) a partir dos avisos do serviço de pagamentos.

## Descontos por confirmar ou acrescentar

42. **ACP na bp a partir de 01/01/2027: a bp e o ACP dizem coisas diferentes (14/12/2026).** A página do ACP (secção "Depois da campanha") diz 6 cênt. também no bp Ultimate nos dias úteis e 15 cênt. no dia 15 também nos simples; a página "Parcerias e Descontos" da bp diz 9 cênt. no Ultimate e o dia 15 só no Ultimate. O site segue a bp. Rever as duas páginas no início de janeiro e, se continuarem diferentes, perguntar ao ACP (215 915 915) ou num posto.
13. **Outras marcas,** quando houver ligações: Prio, Intermarché, Shell, Auchan (carregamentos), Pingo Doce (postos próprios), etc. Já feitas: Moeve, Petroprix e Shell (V-Power Weekend). Prio: sem descontos por litro para particulares (só cartão de frota para empresas e o "Amigo Chama Amigo" de 3 € na app). Intermarché: o site bloqueia a leitura automática; as campanhas conhecidas são pontuais (10 € no Cartão Poupança por 50 € abastecidos, com poucos dias de aviso). Para acrescentar, o dono do site envia capturas da página.

## Para o dono do site testar ou confirmar


36. **Agendador no Cloudflare: renovar o token do GitHub até 15/11/2027** (expira a **04/12/2027**). Montado a 04/12/2026 e a funcionar. Quando expirar, os avisos voltam a depender dos agendamentos do GitHub (atrasos de até 1 hora); criar um token igual e substituir o segredo `GITHUB_TOKEN` no Worker (ver `cloudflare/LEIA-ME.md`).
37. **Nome do site: EncheMais (escolhido pelo dono a 15/12/2026; aplicado no site com `marca.json`, v174).** Feito: nome nas páginas, na app, nos emails do servidor e no calendário ("EncheMais · Carros"); Gmail `enchemais.pt@gmail.com`, Instagram e Facebook `enchemais.pt` criados. Falta: comprar `enchemais.pt` (e `.com`), ver o INPI, mudar o email das faturas e o `GMAIL_USER` (hoje ainda `tanquecerto`), o endereço do site e o logótipo, se o dono quiser. Histórico: O Gmail `tanquecerto@gmail.com` foi criado só para tirar os emails do site da conta pessoal do dono (05/12/2026); **o nome não está escolhido**. TanqueCerto é um dos candidatos (`tanquecerto.pt` e `.com` livres a 05/12/2026; sem marca ou app com este nome). Logótipo: gota índigo (#6366f1 → #4338ca) com raio amarelo (#facc15); evitar laranja, verde e vermelho, que lembram as marcas.
    - Lista curta (.pt e .com livres a 04/12/2026): PoupaKm, CadaKm, BomDesvio, RodaBarata; DescontoCerto (.pt livre, .com estacionado).
    - Proposta do dono a 12/12/2026: **BombaMais** (.pt e .com livres a 12/12/2026). A ter em conta: já existe a app "Bomba" (preços de combustível em Portugal e Espanha, com dados da DGEG), que é um concorrente direto, e o "Poupa Mais" da bp/Pingo Doce; "bomba" fala só de combustível (ponto 38).
    - Outras com .pt e .com livres a 05/12/2026: PoupasAqui, AquiSePoupa, AquiPoupas (existe a loja "Aqui Poupa", aquipoupa.pt), EuPoupoKm, EuPoupoMais, PoupoEu, EuAbasteço, EuPoupoLitros, TanqueCheio, TanqueBarato.
    - Outras com .pt livre a 04/12/2026: KmLeve, KmFácil, MaisKm, CadaCêntimo, PoupaVia, ParagemCerta, CadaGota, GotaCerta, GotaConta, PoupaVolt, ContaGota.
    - Mais sugestões (14/12/2026; só se viu se o domínio tem servidor, falta procurar marcas e apps):
      - Preferidos, servem também para elétricos (.pt e .com livres): ValeODesvio, QueCompensa, CompensaAqui, AtalhoCerto, DesvioCerto, OAtalho, PéLeveBom (já há quem use PéLeve).
      - Poupar por km (.pt e .com livres): KmBarato, CustoKm, PoupaPorKm, PoupaQuilómetro, PoupaNaEstrada, RodaPoupa, BoaRodagem, RotaBarata, RotaPoupa, ViaBarata, MapaPoupa, PoupaMapa.
      - Onde parar (.pt e .com livres): OndeAbasteço, OndeParo, CadaParagem, ParagemBarata, BaratoEPerto.
      - Só combustível: LitroCerto, AtestaBarato, OndeEncher (.pt e .com livres); AtestaCerto, CadaLitro (só .pt).
      - Só .pt livre: KmCerto, Rodagem, GastaMenos, MenosGasto, Descontómetro, PoupaTrocos, PertoEBarato, ParaAqui, VaiAli.
      - Proposta do dono a 14/12/2026: **EncheMais** (.pt e .com livres; sem app ou marca com este nome). A ter em conta: "encher" fala só de combustível (ponto 38); já existe o site "Mais Gasolina" (concorrente) e o "Poupa Mais" da bp/Pingo Doce. Visto pelo dono a 15/12/2026: o Gmail `enchemais` e o Instagram `enchemais` estão ocupados; o dono criou a 15/12/2026 (reservados, o nome ainda não está escolhido): Gmail `enchemais.pt@gmail.com` (até haver email do domínio, com Email Routing), Instagram `instagram.com/enchemais.pt` e Facebook `facebook.com/enchemais.pt`. Falta: comprar `enchemais.pt` (e `.com`) e ver o registo de marcas (INPI).
      - Proposta do dono a 14/12/2026: **MaisCheio** (.pt e .com livres; sem app ou marca com este nome). Serve também para elétricos ("bateria cheia"). A ter em conta: o "Mais" é muito usado no setor ("Mais Gasolina", "Poupa Mais", "Cartão Mais"); falta ver o registo de marcas (INPI).
      - Ocupados (.pt e .com): Compensa, Poupómetro, Ponteiro, PreçoCerto, Pisca, Trocos, OndeCompensa, PéLeve.
    - Nota: "tanque" fala só de combustível; ter em conta quando os carregadores elétricos voltarem (ponto 38).
    - Postos de parte (ocupados ou em uso): PoupaGota (equipa da Shell Eco-Marathon), PostoCerto (comparador de outra pessoa), EuPoupo (supermercado online), PoupaMais (cartão do Pingo Doce), Poupaqui (lojas e comparador de tarifas), EuPoupei (.pt ocupado).
    - Passos, quando o nome estiver escolhido:
      - comprar o domínio (.com no Cloudflare ou Namecheap; .pt no OVHcloud ou PTServidor) e apontar o DNS (Cloudflare) para o GitHub Pages;
      - Email Routing para o Gmail do site (ou criar um Gmail com o nome escolhido);
      - **o nome está num só sítio: `marca.json`** (nome, nome curto da app, email das faturas, endereço do site). Mudar lá e correr `python scripts/marca.py`: troca o nome nos títulos de todas as páginas, no manifesto da app, nos textos da ajuda e no `.ics`; os emails do servidor (remetente, rodapés, assuntos "Postos: …") leem `marca.json` sozinhos. Os testes falham se `marca.json` mudar sem ser aplicado;
      - mudar o logótipo e os ícones no site (`icons/`) e o cabeçalho dos emails em `scripts/email_html.py`;
      - com domínio novo: acrescentá-lo a `PERMITIDOS` em `worker/mobie-proxy.js` e `cloudflare/mapas.js` (e voltar a publicar os workers);
      - mudar o nome do calendário dos lembretes ("O meu calendário"): `CAL_NOME` em `lembretes.js` (hoje "Lembretes dos carros"; ex.: "<Nome> · Carros") e o `PRODID` do `.ics`. O Google Calendar guarda o nome que tinha quando o calendário foi adicionado: quem já o tiver fica com o antigo (pode mudá-lo nas definições do calendário ou voltar a adicioná-lo);
      - acrescentar o domínio aos *Authorized domains* do Firebase.

    Ao mudar de endereço, os utilizadores têm de voltar a entrar e voltar a ligar as notificações.

## Sugestões (por decidir)

41. **Plano para os primeiros 1 000 utilizadores (combinado a 09/12/2026; começar depois de escolher o nome, ponto 37).** Primeiro ter utilizadores, depois cobrar. Por ordem:
    1. **Medir** (código): contar visitas e contas novas por semana, com uma ferramenta sem cookies e que respeite a privacidade (ex.: Cloudflare Web Analytics, grátis); registar o site na Google Search Console para ver as pesquisas que lá levam.
    2. **Aparecer no Google** (código): páginas por concelho ("Gasóleo mais barato em Matosinhos hoje"), com os dados que o site já tem; fichas dos postos com o nome do posto e da localidade no título e na descrição; mapa do site (sitemap) para o Google.
    3. **Partilhar** (código): botão para partilhar "o posto mais barato perto de mim" e "abasteci aqui e poupei X €"; o convite para a família mais visível.
    4. **Ir onde as pessoas estão** (dono): publicações úteis em grupos de Facebook e fóruns de condutores, motards e donos de elétricos, e no Reddit r/portugal (ex.: como juntar os descontos Repsol + Fnac); sem publicidade paga.
    5. **Imprensa** (dono): contactar sites e jornalistas de automóveis e tecnologia (Razão Automóvel, Pplware, 4gnews…), de preferência numa semana de subida de preços.
    6. **Quem convida ganha** (código, quando houver planos — ponto 34): ex.: um mês de Premium por cada amigo que crie conta.
    7. **Ouvir os primeiros utilizadores:** usar o "Pedir uma funcionalidade" e rever o que se mede no passo 1 todas as semanas.

    Contexto (estimativa especulativa de 09/12/2026): com 1 000 contas e 2 % a pagar, cerca de 250 €/ano; com 10 000 e 3 %, cerca de 4 000 €/ano. As comissões de seguros (data de renovação que o site já conhece) e de cartões de desconto podem valer mais do que as subscrições.

24. **Ler talões com IA (Claude).** Mais fiável do que a leitura no telemóvel, sobretudo no conta-quilómetros e em talões amarrotados. Custa cerca de 0,3 a 0,5 cênt. por foto e precisa de uma chave da API da Anthropic. Ficou combinado decidir mais tarde.
25. **Registo de carregamentos elétricos** para híbridos e elétricos (kWh, €/kWh, posto, km), com consumo em kWh/100 km e custo por 100 km, como os abastecimentos. **Em espera (09/12/2026):** hoje quase todos têm cartão ou app do operador, que já mostra o que consumiram; reavaliar quando o pagamento avulso sem contrato (ponto 38) se generalizar, ou se houver pedidos de quem carrega em casa. Registar carga a carga não serve (são muitas e pequenas, ao contrário de um depósito); se voltar, fazer por resumo: um valor por mês (kWh da wallbox, da app do carro ou da fatura) ou uma estimativa pelos km elétricos × consumo × tarifa da casa.
38. **Carregadores elétricos (em construção desde 04/12/2026).** A página `carregadores.html` passou a explicar o novo regime da mobilidade elétrica (DL 93/2025; transição prolongada até 31/12/2027 pelo DL 155/2026): sem CEME nem contrato, pagamento na hora com cartão bancário nos postos de 50 kW ou mais, possibilidade de sair da MOBI.E. Retomar quando o novo modelo estiver em funcionamento (fontes de dados, preço por kWh do operador). A versão anterior (mapa MOBI.E, estado das tomadas, preços CEME) está no commit 4dcda6d; ao recuperá-la, usar `fundoMapa(map)` de `mapa.js` em vez do `L.tileLayer` do OpenStreetMap.
40. **Novas regras europeias para inspeções, quilómetros e matrícula (a acompanhar).** Acordo provisório entre o Parlamento Europeu e o Conselho (notícia de 06/12/2026, [4gnews](https://4gnews.pt/europa-prepara-novas-regras-que-vao-afetar-os-portugueses-que-compram-carros-usados/)); falta a aprovação final e as datas. O que pode mexer com o site: (a) **registo obrigatório de km** em bases de dados nacionais e direito do comprador a consultar o histórico — o histórico de km dos abastecimentos e o registo de manutenções podem servir de prova complementar (exportar em PDF?), e a análise da importação já deteta km que descem; (b) **certificados de inspeção digitais** e inspeção feita noutro país válida 6 meses — rever o lembrete da inspeção; (c) **matrícula digital europeia** (Carteira Europeia de Identidade Digital) — novo formato a ler em "Juntar a partir do DUA"; (d) recolhas (recalls) verificadas na inspeção — possível lembrete. Voltar a ver quando o texto final for publicado no Jornal Oficial da UE. Já feito (06/12/2026): relatório PDF do carro; aviso uma vez por viagem fora de Portugal (account.js, `A.localizacao`) a dizer que hoje a inspeção só se faz em Portugal — **atualizar esse texto quando a regra dos 6 meses entrar em vigor**; lembrete da inspeção com a plataforma RECALL (recall.motordata.pt, ACAP/IMT; desde 01/03/2026 um recall pendente reprova na inspeção).

## Regra

- Sempre que uma funcionalidade muda ou é acrescentada, atualizar também a página de ajuda (`ajuda.html`).
