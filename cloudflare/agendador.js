// Agendador do site "Postos de Abastecimento" (Cloudflare Worker, plano gratuito).
//
// Os agendamentos do GitHub Actions atrasam-se ou são saltados quando os servidores do GitHub
// estão carregados. Este Worker corre a cada 15 minutos (Cron Trigger "*/15 * * * *") e manda o
// GitHub correr as tarefas à hora certa (workflow_dispatch). Os agendamentos do GitHub ficam como
// reserva; correr a mais não faz mal (as tarefas só gravam o que mudou e não repetem avisos).
//
// Segredo do Worker (Settings → Variables and Secrets, tipo "Secret"):
//   GITHUB_TOKEN  token do GitHub de acesso fino, só a este repositório, com "Actions: Read and write"
// Instruções completas: cloudflare/LEIA-ME.md

const REPO = "bhcsantos/postos-abastecimento";

// Que tarefas correr num dado momento (hora UTC, como os agendamentos do GitHub).
export function tarefas(d) {
  const dia = d.getUTCDay(), h = d.getUTCHours(), m = d.getUTCMinutes();
  const lista = ["notificacoes.yml"];                       // avisos: sempre, a cada 15 minutos
  const previsao =
    (dia === 5 && h >= 7 && h <= 11) ||                     // sexta de manhã: a cada 15 minutos (a estimativa sai entre as 07:30 e as 10:30)
    (dia === 5 && h >= 12 && h <= 20 && m < 15) ||          // sexta à tarde: de hora a hora (pode ser revista)
    ((dia === 6 || dia === 0) && (h === 9 || h === 18) && m < 15) ||  // fim de semana: 2 vezes por dia
    (dia === 1 && h === 7 && m < 15);                       // segunda de manhã: previsão final
  if (previsao) lista.push("previsao.yml");
  return lista;
}

async function disparar(env, wf) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${wf}/dispatches`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${env.GITHUB_TOKEN}`,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "postos-abastecimento-agendador",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (r.status !== 204) throw new Error(`${wf}: GitHub respondeu ${r.status} ${(await r.text()).slice(0, 200)}`);
  return wf;
}

export default {
  async scheduled(evento, env, ctx) {
    if (!env.GITHUB_TOKEN) { console.log("Falta o segredo GITHUB_TOKEN"); return; }
    const res = await Promise.allSettled(tarefas(new Date(evento.scheduledTime)).map(wf => disparar(env, wf)));
    for (const x of res) console.log(x.status === "fulfilled" ? `ok: ${x.value}` : `erro: ${x.reason}`);
  },
  // O endereço público do Worker não dispara nada: só mostra o que faria agora.
  async fetch() {
    return new Response(`Agendador do site Postos de Abastecimento.\nAgora correria: ${tarefas(new Date()).join(", ")}\n`,
      { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};
