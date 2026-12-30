// Testes das regras do Firestore (firestore.rules) no emulador: quem pode ler e escrever o quê. Não toca na base de dados verdadeira.
// Correr sempre que firestore.rules mudar (precisa de Java):
// Numa pasta temporária com uma cópia de firestore.rules e um firebase.json com {"firestore":{"rules":"firestore.rules"}}
// (sem ele, o emulador aceita tudo e o teste falha), indicando o caminho completo deste ficheiro:
//   npx firebase-tools@13.29.1 emulators:exec --only firestore --project demo-t "node tests/regras.js"
const HOST = process.env.FIRESTORE_EMULATOR_HOST, P = "demo-t", BASE = `http://${HOST}/v1/projects/${P}/databases/(default)/documents`;
if (!HOST) { console.error("Correr dentro do emulador (ver o início deste ficheiro)."); process.exit(1) }
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const conta = (uid, email, conf = true) => "Bearer " + b64({ alg: "none", typ: "JWT" }) + "." + b64({ sub: uid, user_id: uid, email, email_verified: conf, aud: P, iss: "https://securetoken.google.com/" + P, iat: 1, exp: 4e9, firebase: { sign_in_provider: "password", identities: {} } }) + ".";
const v = x => x === null ? { nullValue: null } : typeof x === "boolean" ? { booleanValue: x } : typeof x === "number" ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x })
  : typeof x === "string" ? { stringValue: x } : Array.isArray(x) ? { arrayValue: { values: x.map(v) } } : { mapValue: { fields: campos(x) } };
const campos = o => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, v(x)]));
const h = q => ({ ...(q ? { Authorization: q } : {}), "Content-Type": "application/json" });
const pede = async (q, m, c, corpo) => (await fetch(`${BASE}/${c}`, { method: m, headers: h(q), body: corpo && JSON.stringify(corpo) })).status;
const ler = (q, c) => pede(q, "GET", c);
const criar = (q, c, o) => pede(q, "PATCH", c + "?currentDocument.exists=false", { fields: campos(o) });
const mudar = (q, c, o) => pede(q, "PATCH", c + "?currentDocument.exists=true&" + Object.keys(o).map(k => "updateMask.fieldPaths=" + k).join("&"), { fields: campos(o) });
const apagar = (q, c) => pede(q, "DELETE", c);
const DONO = "Bearer owner", ana = conta("ana", "ana@x.pt"), rui = conta("rui", "rui@x.pt"), mau = conta("mau", "mau@x.pt"), porConf = conta("novo", "novo@x.pt", false), adm = conta("adm", "adm@x.pt");
const fam = (m, x) => ({ master: m, nomeMaster: "Nome", membros: [], nomes: {}, carros: {}, perfis: {}, cartoes: [], ...x });
const conv = (m, e, x) => ({ master: m, nomeMaster: "Nome", email: e, ...x });
const transf = (de, e, x) => ({ de, nomeDe: "Nome", email: e, perfil: "p1", nomeCarro: "Clio", estado: "proposto", criadoPor: de, ...x });
let mal = 0, n = 0;
async function t(nome, esperado, pedido) {
  const s = await pedido, ok = s < 300; n++;
  if (ok !== esperado || ![200, 403].includes(s)) { mal++; console.log(`✗ ${nome}: ${ok ? "foi aceite" : "foi recusado"} (${s})`) }
}
const SIM = true, NAO = false;
(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${P}/databases/(default)/documents`, { method: "DELETE" });
  await criar(DONO, "admins/adm", { x: 1 });
  // contas e abastecimentos
  await t("criar a própria conta", SIM, criar(ana, "users/ana", { nome: "Ana", perfis: [] }));
  await t("ler a conta de outra pessoa", NAO, ler(mau, "users/ana"));
  await t("ler uma conta sem sessão", NAO, ler(null, "users/ana"));
  await t("listar todas as contas", NAO, ler(mau, "users"));
  await t("mudar quem convidou depois de criar a conta", NAO, mudar(ana, "users/ana", { convidadoPor: "rui" }));
  await t("registar um abastecimento", SIM, criar(ana, "users/ana/abastecimentos/a1", { perfil: "p1", data: "2026-12-01", litros: 30 }));
  await t("ler abastecimentos de outra pessoa", NAO, ler(mau, "users/ana/abastecimentos/a1"));
  await t("escrever abastecimentos na conta de outra pessoa", NAO, criar(mau, "users/ana/abastecimentos/a2", { perfil: "p1", por: "mau" }));
  // família
  await t("criar a família", SIM, criar(ana, "familias/ana", fam("ana")));
  await t("criar uma família já com outra pessoa lá dentro", NAO, criar(mau, "familias/mau", fam("mau", { membros: ["ana"] })));
  await criar(mau, "familias/mau", fam("mau"));
  await t("o Master juntar alguém à força", NAO, mudar(mau, "familias/mau", { membros: ["ana"] }));
  await t("entrar numa família sem convite", NAO, mudar(rui, "familias/ana", { membros: ["rui"], nomes: { rui: "Rui" } }));
  await t("convidar", SIM, criar(ana, "convites/ana_rui@x.pt", conv("ana", "rui@x.pt")));
  await t("convidar com o email por confirmar", NAO, criar(porConf, "convites/novo_rui@x.pt", conv("novo", "rui@x.pt")));
  await t("convidar com um texto enorme em vez do nome", NAO, criar(mau, "convites/mau_rui@x.pt", conv("mau", "rui@x.pt", { nomeMaster: "x".repeat(300) })));
  await t("convidar em nome de outra pessoa", NAO, criar(mau, "convites/ana_mau@x.pt", conv("ana", "mau@x.pt")));
  await t("ler o convite de outra pessoa", NAO, ler(mau, "convites/ana_rui@x.pt"));
  await t("aceitar o convite", SIM, mudar(rui, "familias/ana", { membros: ["rui"], nomes: { rui: "Rui" } }));
  await t("um membro mudar os carros da família", NAO, mudar(rui, "familias/ana", { carros: { p1: ["rui"] } }));
  await t("o Master partilhar um carro", SIM, mudar(ana, "familias/ana", { carros: { p1: ["rui"] }, perfis: { p1: { nome: "Clio" } } }));
  await t("o membro ver os abastecimentos desse carro", SIM, ler(rui, "users/ana/abastecimentos/a1"));
  await t("o membro registar nesse carro", SIM, criar(rui, "users/ana/abastecimentos/a3", { perfil: "p1", por: "rui" }));
  await t("o membro registar noutro carro", NAO, criar(rui, "users/ana/abastecimentos/a4", { perfil: "p2", por: "rui" }));
  await t("um estranho ler a família", NAO, ler(mau, "familias/ana"));
  // matrículas
  await t("reservar a matrícula", SIM, criar(ana, "matriculas/AA00BB", { uid: "ana" }));
  await t("perguntar por uma matrícula", SIM, ler(mau, "matriculas/AA00BB"));
  await t("pedir a lista de todas as matrículas", NAO, ler(mau, "matriculas"));
  await t("ficar com a matrícula de outra pessoa", NAO, mudar(mau, "matriculas/AA00BB", { uid: "mau" }));
  await t("libertar a matrícula de outra pessoa", NAO, apagar(mau, "matriculas/AA00BB"));
  await t("reservar uma matrícula em nome de outra pessoa", NAO, criar(mau, "matriculas/CC11DD", { uid: "ana" }));
  await t("reservar algo que não é matrícula", NAO, criar(mau, "matriculas/isto-nao-e-uma-matricula", { uid: "mau" }));
  // transferências
  await t("propor a transferência de um carro", SIM, criar(ana, "transferencias/t1", transf("ana", "rui@x.pt")));
  await t("propor com o email por confirmar", NAO, criar(porConf, "transferencias/t2", transf("novo", "rui@x.pt")));
  await t("propor com um texto enorme", NAO, criar(mau, "transferencias/t3", transf("mau", "rui@x.pt", { nomeCarro: "x".repeat(300) })));
  await t("propor o carro de outra pessoa", NAO, criar(mau, "transferencias/t4", transf("ana", "mau@x.pt")));
  await t("aceitar uma transferência que não é para si", NAO, mudar(mau, "transferencias/t1", { estado: "aceite", para: "mau" }));
  await t("aceitar a transferência", SIM, mudar(rui, "transferencias/t1", { estado: "aceite", para: "rui" }));
  await t("um membro pedir para sair com o carro", SIM, criar(rui, "transferencias/t5", transf("ana", "rui@x.pt", { estado: "pedido", saida: true, criadoPor: "rui", nomePor: "Rui" })));
  await t("um estranho pedir para sair com o carro", NAO, criar(mau, "transferencias/t6", transf("ana", "mau@x.pt", { estado: "pedido", saida: true, criadoPor: "mau" })));
  await t("sair da família", SIM, mudar(rui, "familias/ana", { membros: [], nomes: {} }));
  await criar(DONO, "familias/eva", fam("eva", { membros: ["rui", "ana"] }));
  await t("o Master retirar um membro", SIM, mudar(conta("eva", "eva@x.pt"), "familias/eva", { membros: ["rui"] }));
  await t("o Master trocar um membro por outro", NAO, mudar(conta("eva", "eva@x.pt"), "familias/eva", { membros: ["mau"] }));
  // planos, administração e servidor
  const plano = { email: "ana@x.pt", nome: "Ana", itens: [] };
  await t("dar um plano a si próprio", NAO, criar(ana, "planos/ana@x.pt", plano));
  await t("o administrador dar um plano", SIM, criar(adm, "planos/ana@x.pt", plano));
  await t("ver o próprio plano", SIM, ler(ana, "planos/ana@x.pt"));
  await t("ver o plano de outra pessoa", NAO, ler(mau, "planos/ana@x.pt"));
  await t("ver o plano com o email por confirmar", NAO, ler(conta("falso", "ana@x.pt", false), "planos/ana@x.pt"));
  await t("tornar-se administrador", NAO, criar(mau, "admins/mau", { x: 1 }));
  await criar(DONO, "resumoContas/atual", { contas: [], em: 1 });
  await t("o administrador ver a tabela das contas", SIM, ler(adm, "resumoContas/atual"));
  await t("um utilizador ver a tabela das contas", NAO, ler(ana, "resumoContas/atual"));
  await t("ver a tabela das contas sem sessão", NAO, ler(null, "resumoContas/atual"));
  await t("o administrador mudar a tabela das contas", NAO, mudar(adm, "resumoContas/atual", { em: 2 }));
  await t("o administrador ver a conta de outra pessoa", NAO, ler(adm, "users/ana"));
  // mensagens (avisos guardados na conta)
  const men = { titulo: "Aviso", corpo: "x", url: "https://enchemais.pt/", tipo: "campanhas", em: 1, lida: false };
  await criar(DONO, "users/ana/mensagens/m1", men);
  await t("ver as próprias mensagens", SIM, ler(ana, "users/ana/mensagens"));
  await t("ver as mensagens de outra pessoa", NAO, ler(mau, "users/ana/mensagens/m1"));
  await t("o administrador ver as mensagens de outra pessoa", NAO, ler(adm, "users/ana/mensagens/m1"));
  await t("criar uma mensagem para si", NAO, criar(ana, "users/ana/mensagens/m2", men));
  await t("criar uma mensagem para outra pessoa", NAO, criar(mau, "users/ana/mensagens/m3", men));
  await t("marcar a própria mensagem como lida", SIM, mudar(ana, "users/ana/mensagens/m1", { lida: true }));
  await t("mudar o texto de uma mensagem", NAO, mudar(ana, "users/ana/mensagens/m1", { corpo: "y" }));
  await t("apagar a mensagem de outra pessoa", NAO, apagar(mau, "users/ana/mensagens/m1"));
  await t("apagar a própria mensagem", SIM, apagar(ana, "users/ana/mensagens/m1"));
  // bloquear uma conta
  await criar(DONO, "users/bia", { nome: "Bia" }); const bia = conta("bia", "bia@x.pt"), bq = { em: 1, por: "adm" };
  await t("ver a própria conta antes do bloqueio", SIM, ler(bia, "users/bia"));
  await t("um utilizador bloquear outro", NAO, criar(mau, "bloqueios/bia", { em: 1, por: "mau" }));
  await t("o administrador bloquear a própria conta", NAO, criar(adm, "bloqueios/adm", bq));
  await criar(DONO, "admins/adm2", { x: 1 });
  await t("o administrador bloquear outro administrador", NAO, criar(adm, "bloqueios/adm2", bq));
  await t("o administrador bloquear uma conta", SIM, criar(adm, "bloqueios/bia", bq));
  await t("conta bloqueada ler os seus dados", NAO, ler(bia, "users/bia"));
  await t("conta bloqueada gravar", NAO, mudar(bia, "users/bia", { nome: "Outro" }));
  await t("conta bloqueada registar um abastecimento", NAO, criar(bia, "users/bia/abastecimentos/x1", { perfil: "p1", data: "2026-12-28", litros: 10 }));
  await t("conta bloqueada saber que está bloqueada", SIM, ler(bia, "bloqueios/bia"));
  await t("outra pessoa ver quem está bloqueado", NAO, ler(ana, "bloqueios/bia"));
  await t("conta bloqueada desbloquear-se", NAO, apagar(bia, "bloqueios/bia"));
  await t("o administrador desbloquear", SIM, apagar(adm, "bloqueios/bia"));
  await t("conta desbloqueada volta a ler os seus dados", SIM, ler(bia, "users/bia"));
  await t("validar o próprio convite de amigo", NAO, criar(mau, "amigos/rui", { por: "mau", estado: "valido" }));
  await criar(DONO, "codigos/ana", { codigo: "K7Q2" }); await criar(DONO, "limites/mau", { n: 10 });
  await t("ver o código de faturas de outra pessoa", NAO, ler(mau, "codigos/ana"));
  await t("apagar o próprio limite de emails", NAO, apagar(mau, "limites/mau"));
  await criar(DONO, "reclamacoes/r1", { uid: "ana", matricula: "AA00BB", foto: "x", estado: "novo" }); await criar(DONO, "amostras/m1", { uid: "ana", dados: "x" });
  await t("ver o documento enviado por outra pessoa", NAO, ler(mau, "reclamacoes/r1"));
  await t("aceitar a própria reclamação de matrícula", NAO, mudar(ana, "reclamacoes/r1", { estado: "aceite" }));
  await t("ver talões enviados por outra pessoa", NAO, ler(mau, "amostras/m1"));
  await t("o administrador ver os talões enviados", SIM, ler(adm, "amostras/m1"));
  if (mal) { console.log(`\n${mal} de ${n} verificações falharam.`); process.exit(1) }
  console.log(`Regras certas: ${n} verificações.`);
})();
