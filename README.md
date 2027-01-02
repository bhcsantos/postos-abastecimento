# EncheMais

Site para encontrar e comparar postos de abastecimento em Portugal continental, com os preços publicados pela DGEG, e carregadores elétricos da rede MOBI.E com o estado em direto.

**Site:** https://enchemais.pt/ (o endereço antigo, bhcsantos.github.io/postos-abastecimento, reencaminha para aqui; o domínio está no ficheiro `CNAME`)

## O que faz

- **Preços em direto.** Os preços vêm da [DGEG — Preços dos Combustíveis](https://precoscombustiveis.dgeg.gov.pt/), através do Worker da Cloudflare, que guarda cada resposta durante 15 minutos (partilhada por todos os visitantes) e uma cópia de reserva de 7 dias para quando a DGEG não responde. Se o Worker falhar, o navegador pede diretamente à DGEG. O telemóvel guarda ainda as 4 últimas zonas e as 30 últimas fichas abertas: ao voltar, mostra-as logo e atualiza os preços por trás.
- **Zonas.** Portugal continental (a zona inicial), qualquer um dos 18 distritos e, dentro de cada distrito, filtros por concelho e por localidade (por exemplo: distrito do Porto → Gondomar → Rio Tinto). Os filtros são caixas de seleção onde se podem marcar várias opções (vários concelhos, várias marcas, várias fichas…).
- **Combustíveis.** Gasóleo simples e especial, gasolina 95 simples e especial, gasolina 98 especial e GPL Auto.
- **Mapa interativo** com os postos agrupados: cada bolinha mostra quantos postos tem e vai-se dividindo à medida que se aproxima o mapa.
- **Lista da zona visível**, ordenada do mais barato para o mais caro ou, com a localização ligada, do mais perto para o mais longe.
- **A minha localização** no mapa, com a distância a cada posto.
- **Ficha de cada posto** (botão "Entrar no posto"): todos os combustíveis e preços, média e posição no concelho, horário, serviços, meios de pagamento, mapa e ligação ao Street View.
- **Carregadores elétricos** (`carregadores.html`): os postos da rede MOBI.E, com filtros por tipo de ficha (Tipo 2, CCS, CHAdeMO), potência mínima, operador e "só com tomada livre agora". O estado de cada tomada (livre, ocupada, fora de serviço) atualiza-se sozinho a cada minuto. Em standby desde 04/12/2026; reaberta a 26/12/2026 só para pesquisa, sem preços nem descontos.
- **Cartões de desconto** ("Os meus cartões de desconto"): o utilizador marca os programas que tem (ex.: Vodafone) e a lista mostra o preço na bomba, o preço com desconto direto e o custo efetivo com o saldo em app. As regras estão em `data/descontos.json`, com fonte, validade e estado ("a confirmar" ou "confirmado").
- **Evolução do preço** na ficha de cada posto: gráfico do posto contra a mediana do distrito e a nacional.
- **Contas** (opcionais): login com Google ou email e palavra-passe; perfis por carro (combustível ou fichas, depósito ou bateria, consumo, cartões de desconto), favoritos, casa e trabalho como partida do percurso, alertas de preço e pedidos de funcionalidades.
- **Instalar como app** (PWA): o site pode ser adicionado ao ecrã inicial do telemóvel.
- **O meu percurso.** Junte postos de combustível num percurso, mude a ordem das paragens, veja a distância a partir da sua localização e abra o percurso no Google Maps (até 10 paragens) ou copie a lista.

## Ficheiros

**Regras para o Claude** (como publicar, testar e o que não mexer): `CLAUDE.md`.

**Nome do site:** está só em `marca.json`. Para o mudar, edite esse ficheiro e corra `python scripts/marca.py` (aplica nas páginas e no manifesto; os emails leem-no sozinhos).


| Ficheiro | Para que serve |
| --- | --- |
| `index.html` | Página principal: mapa, filtros, lista e seleção. Inclui uma cópia dos preços do concelho do Porto (25/11/2026), usada só quando a DGEG não responde. |
| `posto.html` | Ficha de um posto, aberta como `posto.html?id=<número do posto na DGEG>`. |
| `carregadores.html` | Pesquisa de carregadores elétricos da MOBI.E, com estado em direto (sem preços). |
| `dropdown.js` | Caixas de filtro (combustível, concelho, localidade, marca, ficha, potência, estado, operador), com escolha múltipla e pesquisa nas listas grandes. |
| `mobile.css`, `mobile.js` | Ajustes para telemóvel (topo mais compacto, mapa a meio ecrã, postos mais baixos) e o botão flutuante "Ver lista / Ver mapa". |
| `route.js` | O percurso partilhado pelas três páginas (guardado no navegador). |
| `partilha.js` | Botões de partilha (posto mais barato, ficha do posto, abastecimento, recomendar o site): janela de partilha do telemóvel ou caixa com WhatsApp, Facebook, Telegram, email e copiar. |
| `worker/mobie-proxy.js` | Código do intermediário (Cloudflare Worker) para a MOBI.E e cache da DGEG (`/dgeg/PesquisarPostos`, `/dgeg/GetDadosPosto`, 15 min) e dos calendários dos lembretes (`/cal/<link>.ics`, lê `calendarios/<link>` no Firestore) que corre em `https://mobie-proxy.bhcsantos.workers.dev`. Está no repositório para consulta; não corre no GitHub Pages. |
| `descontos.js`, `data/descontos.json` | Cartões de desconto: o utilizador acrescenta o que tem (pesquisa por nome), o site aplica a melhor combinação em cada posto e explica o que é preciso. Regras com fonte, validade e estado. Repsol: planos My Repsol e 35 cartões de parceiro, a partir de repsol.pt/particulares/beneficios e /parceiros. BP: campanha Litro a Litro, Poupa Mais, ACP, BP Bonus, Via Verde e EDP. Alves Bandeira: Pontos AB. Moeve: Poupe a Dobrar (saldo Gow) e preço único nos carregadores. Há descontos que só valem em certos dias (campos `diasSemana` e `diaMes`) ou só em alguns postos (campo `postos`, com os números da DGEG). |
| `talao.js` | Leitura de talões e faturas (litros, preço, total, descontos, saldo, vários abastecimentos no mesmo talão, código QR da AT). **Um só algoritmo**: usado pela página Abastecimentos e pelo servidor (`scripts/ler-talao.js`); melhorar aqui serve os dois. |
| `firestore.rules` (família) | `familias/{master}` (membros, carros atribuídos, fotografia dos carros, cartões comuns), `convites/{master}_{email}`, `matriculas/{AA00BB}` (cada matrícula numa só conta) `reclamacoes/{id}` (reclamação de propriedade de uma matrícula, com a foto do DUA até ser decidida em admin.html) e `transferencias/{id}` (carro proposto a outro email, ou pedido de um membro para sair com um carro; depois de aceite, `scripts/notificacoes.py` muda o carro, o histórico e a matrícula de conta e põe o carro em `users/{para}.recebidos`). Os abastecimentos dos carros partilhados ficam em `users/{master}/abastecimentos` com `por` = quem registou. |
| `dua.js` | Leitura do Documento Único Automóvel (PDF do Certificado de Matrícula da app gov.pt, ou fotografia do documento físico) para juntar ou preencher um carro: matrícula, data da 1.ª matrícula, marca, modelo, categoria e combustível. Ignora os dados pessoais. |
| `lembretes.js` | Lembretes dos carros (revisão por km/meses, inspeção pela data da matrícula, IUC com as regras de 2027, seguro) e ficheiro de calendário (.ics). **Um só algoritmo**: usado pela conta, pelo "!" no botão da conta e pelo servidor (`scripts/lembretes-cli.js`). |
| `scripts/historico.py`, `.github/workflows/historico.yml` | Recolha diária dos preços da DGEG (GitHub Actions, 09:17 UTC) para `data/historico/`. |
| `previsao.js`, `scripts/previsao.py`, `.github/workflows/previsao.yml`, `data/previsao.json` | Previsão de preços da semana seguinte (estimativa do setor das sextas-feiras, recolhida do Ativos.pt), mostrada num aviso no topo da página dos combustíveis. A tarefa corre à sexta à tarde e ao sábado de manhã. |
| `scripts/escondidos.py`, `data/escondidos.json` | Postos que a DGEG esconde da pesquisa por não atualizarem o preço há 10 dias. Corre todos os dias com o histórico; o site mostra-os com o aviso de preço desatualizado. |
| `manifest.webmanifest`, `sw.js`, `icons/` | Instalação como app (PWA). |
| `scripts/concelhos.py`, `concelho/` | Páginas por concelho para o Google ("Gasóleo mais barato em Matosinhos"): os 10 postos mais baratos de gasóleo, gasolina 95 e GPL, a média, e o botão que abre o mapa nesse concelho (`./?d=<distrito>&c=<concelho>&f=<combustível>`). Geradas todos os dias com o histórico; **não editar à mão**. Também escreve o `sitemap.xml`, com as páginas fixas, as dos concelhos e as fichas de todos os postos com preço. |
| `sitemap.xml`, `robots.txt` | Mapa do site para o Google (gerado por `scripts/concelhos.py`; páginas fixas na lista `FIXAS`) e regras para os robôs de pesquisa. |
| `precos/`, `llms.txt` | Gerados todos os dias por `scripts/concelhos.py`: `precos/index.html` (preço dos combustíveis hoje em Portugal, por distrito, previsão e ERSE, com perguntas e respostas), `precos/resumo.json` (os números em JSON) e `llms.txt` (apresentação do site para os assistentes de IA). **Não editar à mão.** |
| `scripts/indexnow.py`, `1315b122940db29e8aa27f812cf88ddf.txt` | Avisa o Bing (IndexNow) das páginas atualizadas, depois do histórico diário; as fichas dos postos só à segunda. O ficheiro `.txt` é a chave (pública) que prova que o site é nosso: **não apagar**. |
| `googleaa5919469000f5d5.html` | Verificação da Google Search Console (propriedade `https://enchemais.pt/`). **Não apagar**: sem ele a Search Console deixa de mostrar os dados. |
| `tests/` | Testes automáticos: `dados.py` (ficheiros de dados), `descontos.js` (contas dos descontos), `paginas.js` (abre as páginas) correm a cada alteração; `regras.js` (quem lê e escreve o quê na base de dados) corre-se no emulador quando `firestore.rules` muda. |
| `ajuda.html` | Manual de todas as funcionalidades, com índice e pesquisa. Atualizar sempre que uma funcionalidade muda. |
| `abastecimentos.html` | Os meus abastecimentos: foto do talão e do conta-quilómetros lidas no telemóvel (Tesseract.js; as fotos não são enviadas nem guardadas), verificação dos valores e do preço pago face aos cartões, consumos, gastos e médias por perfil. As médias ficam no perfil (`estatisticas`, `baseAtestar`) para a lista de postos calcular o custo de um abastecimento e o custo contando a viagem. |
| (coleção `amostras` no Firestore) | Talões ou faturas que o site não conseguiu ler, enviados pelo utilizador com autorização explícita (aviso de que os dados do ficheiro ficam visíveis), para afinar a leitura. Só os administradores os veem, em `admin.html`, onde se descarregam e apagam. |
| (coleções `resumoContas` e `bloqueios` no Firestore) | Tabela das contas em `admin.html` (nome, email até ao @, n.º de carros e de abastecimentos), preparada por `scripts/notificacoes.py` de 3 em 3 horas, e contas bloqueadas pela administração. As regras fecham logo os dados de uma conta bloqueada; o servidor fecha a entrada no Firebase e deixa de lhe enviar avisos. |
| `admin.html` | Administração em separadores (o endereço guarda o escolhido): `#pedidos`, `#contas`, `#planos`, `#convites`, `#matriculas`. O número no separador é o que está por tratar. |
| (subcoleção `users/{uid}/mensagens` no Firestore) | Mensagens: cópia de cada aviso, criada por `Push.enviar` em `scripts/notificacoes.py` (com `tipo`), mostrada em `conta.html#mensagens` e no 🔔 do topo (`account.js`). Apagadas ao fim de 90 dias. |
| `noticias/`, `data/aviso.json` | Notícias (páginas fixas) e a faixa de aviso no topo do mapa: texto, ligação e datas em que aparece (`de`, `ate`). Páginas novas entram também em `FIXAS`, em `scripts/concelhos.py`. |
| `scripts/visitas.py` | Visitas da semana (Cloudflare Web Analytics) para o resumo semanal dos administradores: visitas, páginas abertas, de onde vieram e páginas mais vistas. Segredos: `CLOUDFLARE_ANALYTICS_TOKEN` (chave só de leitura, Account Analytics → Read) e `R2_ACCOUNT_ID`. Sem a chave, o resumo segue sem as visitas. |
| `account.js`, `conta.html`, `admin.html`, `privacidade.html` | Contas (Firebase): login Google ou email, perfis, favoritos, casa/trabalho, alertas, pedidos de funcionalidades, exportar/apagar dados; administração dos pedidos; política de privacidade. |
| `data/carros.json`, `data/carros-manual.json`, `scripts/carros.py` | Catálogo de carros para preencher os perfis. Elétricos da [OpenEV Data](https://open-ev-data.github.io) (licença [CDLA-Permissive-2.0](https://cdla.dev/permissive-2-0/)); combustível e híbridos plug-in acrescentados à mão em `carros-manual.json`, cada um com fontes. Gerar com `python scripts/carros.py <pasta do open-ev-data-dataset>`. |
| `planos.js` | Planos (Grátis, Premium, Família) e extras: plano em vigor, fim, limites e receita (real e teórica). Lê `planos/{email}` no Firestore (itens de oferta ou pagamento, gravados em `admin.html`). Usado pela conta e pelo admin. |
| `firestore.rules` | Regras de acesso à base de dados. Publicar à mão em Firebase → Firestore Database → Regras. |
| `scripts/verifica_descontos.py`, `.github/workflows/verifica-descontos.yml`, `data/verificacao-descontos.json` | Verificação diária das campanhas de desconto: as que terminam hoje ou amanhã e as que terminaram há pouco; às segundas compara as páginas das campanhas com as da semana anterior. Abre um issue com a etiqueta `descontos` quando há algo a rever. A revisão semanal (tarefa agendada do Claude, à segunda) lê esse resultado e propõe as alterações num pull request. |
| `scripts/moeve_gow.py`, `.github/workflows/moeve-gow.yml` | Às segundas, compara a lista oficial da Moeve com os postos da DGEG e atualiza, em `data/descontos.json`, os postos sem clube Gow (regras com o campo `listaMoeve`). Se a lista não abrir ou vier estranha, não muda nada e abre um aviso. |
| `data/marcas-corrigidas.json`, `scripts/marcas_certas.py`, `marcaDoPosto` em `descontos.js` | Postos que a DGEG tem com a marca errada (confirmados em páginas oficiais da marca). As duas listas têm de ser iguais: `tests/dados.py` verifica. |
| `scripts/faturas_email.py` | Faturas reencaminhadas para `GMAIL_USER` com `+faturas` (ex.: faturas@enchemais.pt): lê o anexo (PDF ou imagem, com Tesseract) ou o corpo do email, os km escritos no email, adivinha o posto (marca + código postal + nome), grava um abastecimento pendente com avisos, responde ao remetente e manda o email para o lixo. Corre com os avisos, a cada 30 minutos. |
| `scripts/ler-talao.js` | Corre o `talao.js` no servidor (Node) para as faturas recebidas por email. Recebe várias leituras da mesma foto e fica com a mais coerente. |
| `scripts/lembretes-cli.js` | Corre o `lembretes.js` no servidor para os avisos de lembretes por email e push (uma vez por dia, de manhã). |
| `scripts/notificacoes.py`, `.github/workflows/notificacoes.yml`, `data/push.json` | Avisos por email (Gmail) e notificações push, a cada 30 minutos: alertas de preço, previsão da semana (às sextas, para quem a pediu) e pedidos de funcionalidades (aos administradores quando chega um novo; a quem pediu quando o estado muda); ofertas de planos a acabar (7 dias e 1 dia antes, uma vez por dia; já enviados em `planosAvisos/{email}`); convites de amigos (`processar_amigos`: valida as contas com `users/{uid}.convidadoPor`, guarda o estado em `amigos/{uid}` e dá 1 mês de Premium por cada 5). Precisa dos segredos do GitHub `FIREBASE_SERVICE_ACCOUNT`, `GMAIL_USER` e `GMAIL_APP_PASSWORD`. As chaves VAPID das notificações push são derivadas da conta de serviço; a pública fica em `data/push.json`. |
| `scripts/redes-previsao.cjs` | Publicação semanal da previsão nas redes sociais: lê `data/previsao.json` e prepara os textos (Facebook, Instagram, LinkedIn) e a imagem 1080×1350 numa pasta temporária. Não publica: uma tarefa agendada do Claude corre-o às sextas, de hora a hora (12h41 a 19h41), e agenda as publicações no Buffer para a hora certa seguinte, só quando a previsão está confirmada (estimativa do setor); se às 19h41 ainda for provisória, publica-a às 20h00 a dizer "estimativa provisória". |
| `scripts/redes-video.cjs` | Vídeo curto (reel) para as redes sociais, com os preços do dia no Porto: capta o site, monta as cenas e junta o som do ficheiro indicado. Não publica. A música não fica no repositório, por causa da licença: usar o som do vídeo anterior (no Buffer). |
| `scripts/envio.py` | Envio dos emails do site: pelo Brevo, de `avisos@`/`faturas@` do domínio (com resposta para `ola@`), quando há os segredos `BREVO_SMTP_USER` e `BREVO_SMTP_KEY`; senão, ou se o Brevo falhar, pelo Gmail. |
| `PENDENTES.md` | Lista do que ficou combinado para mais tarde (sai da lista quando fica feito). |
| `.nojekyll` | Faz o GitHub Pages publicar os ficheiros tal como estão. |

Não há passo de compilação: são páginas HTML com JavaScript, publicadas pelo GitHub Pages a partir do ramo `main`. Qualquer alteração enviada para `main` fica online em 1 a 2 minutos.

## Fontes e bibliotecas

- Preços, horários e serviços: API pública da DGEG (`precoscombustiveis.dgeg.gov.pt/api/PrecoComb`), que aceita pedidos feitos a partir do navegador.
- Carregadores: dados públicos do mapa da [MOBI.E](https://www.mobie.pt/mapa-de-postos) (`data.mobie.pt`). Esse servidor não permite pedidos de outros sites a partir do navegador, por isso passam pelo Worker em `worker/mobie-proxy.js`, que só responde a este site e guarda as respostas em cache (lista de postos e tarifários 1 hora, estado 60 segundos). Estes endereços não são uma API documentada e podem mudar sem aviso.
- Mapa: [Leaflet](https://leafletjs.com/) 1.9.4 e [Leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) 1.5.3, carregados do cdnjs.
- Mosaicos do mapa: © [colaboradores do OpenStreetMap](https://www.openstreetmap.org/copyright). Os servidores do OpenStreetMap aceitam sites com pouco tráfego; se o site crescer, convém mudar para um fornecedor de mapas com conta própria.

## Limitações

- A DGEG só cobre Portugal continental (sem Açores nem Madeira). A MOBI.E inclui também postos nas ilhas.
- A página dos carregadores não mostra preços nem descontos enquanto o novo regime da mobilidade elétrica não estiver em funcionamento.
- Os preços, moradas e localidades são os que os postos comunicam à DGEG e podem ter erros ou atrasos. Confirme sempre o preço no posto.
- A DGEG não publica fotografias dos postos.
- A seleção de postos e a última zona escolhida ficam guardadas só no navegador de quem usa o site.
