// Corrida do dia: avisa no celular quando uma loja assume a liderança.
// Mesma conta da tela (cdDados em portal/painel-lojas.html): venda de hoje contra 2025 até a mesma hora (hora25/<loja>), ajustado ao total do dia da planilha.
// Chamado pelo omie-sync.js no fim de cada leitura da Omie. Para o aviso não virar barulho:
// - só vale depois que o grupo passou de 5% do dia de 2025 (nos primeiros cupons, qualquer venda muda o líder);
// - a loja precisa estar na frente em duas leituras seguidas (uns 2 minutos);
// - no máximo um aviso a cada 15 minutos; se a liderança mudar nesse meio tempo, vale quem estiver na frente no fim do prazo;
// - das 9h às 22h (horário de Brasília).
const MINIMO = 0.05, INTERVALO = 15 * 60000, DAS = 9, ATE = 22, CHAVE = 'corrida';

const minSP = t => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t).split(':'); return +h * 60 + +m; };
const diaSP = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(t);
const hm = min => `${String(Math.floor(min / 60)).padStart(2, '0')}h${String(min % 60).padStart(2, '0')}`;
const pc = x => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
// parte do dia de 2025 vendida até o minuto t (igual à tela)
function parte(h, t) {
  if (!h || !h.v || !h.m || !h.m.length) return null;
  let a = [Math.max(0, h.m[0][0] - 5), 0];
  for (const b of h.m) { if (b[0] >= t) { const f = b[0] > a[0] ? Math.max(0, (t - a[0]) / (b[0] - a[0])) : 1; return (a[1] + (b[1] - a[1]) * f) / h.v; } a = b; }
  return 1;
}
// lojas: [{ id, nome, vendas, base, hora25 }] -> ordem da corrida do dia, ou null se ainda não vale
function classifica(lojas, hoje) {
  const dd = hoje.slice(8), L = [];
  for (const x of lojas) {
    const b = x.base && x.base.dias && x.base.dias[dd], dia25 = b ? +b.v25 || 0 : 0; if (!(dia25 > 0)) continue;
    const at = +(x.vendas && x.vendas.atualizadoEm) || 0, d = x.vendas && x.vendas.dias && x.vendas.dias[dd], v = d ? +d.v || 0 : 0;
    const p = at && diaSP(at) === hoje && x.hora25 && x.hora25.dia === hoje ? parte(x.hora25, minSP(at)) : null; if (p == null) return null; // falta uma loja: sem a comparação completa não dá para dizer quem lidera
    const v25 = dia25 * p; L.push({ id: x.id, nome: x.nome, v, v25, dia25, at, g: v25 > 0 ? v / v25 - 1 : null });
  }
  if (L.length < 2 || L.reduce((t, r) => t + r.v25, 0) < MINIMO * L.reduce((t, r) => t + r.dia25, 0)) return null;
  const k = r => r.v > 0 ? (r.g == null ? 99 : r.g) : r.v25 > 0 ? -3 : -2;
  return L.sort((a, b) => k(b) - k(a) || b.v / b.dia25 - a.v / a.dia25);
}

module.exports = function criaCorrida({ dpool, pool, leCol, avisos, acesso, hojeSP }) {
  const leEstado = async () => { const r = await dpool.query('SELECT data FROM omie_cache WHERE chave=$1', [CHAVE]); return (r.rows[0] && r.rows[0].data) || {}; };
  const gravaEstado = e => dpool.query('INSERT INTO omie_cache(chave,data) VALUES($1,$2) ON CONFLICT (chave) DO UPDATE SET data=EXCLUDED.data, updated_at=now()', [CHAVE, JSON.stringify(e)]);

  async function ordem(hoje) {
    const mes = hoje.slice(0, 7), de = async col => new Map((await leCol(col)).map(d => [d.id, d.data]));
    const [lojas, vendas, base, hora] = [await leCol('lojas'), await de('vendas'), await de('base'), await de('hora25')];
    return classifica(lojas.map(l => ({ id: l.id, nome: l.data.nome || l.id, vendas: vendas.get(`${l.id}_${mes}`), base: base.get(`${l.id}_${mes}`), hora25: hora.get(l.id) })), hoje);
  }
  // texto do aviso: quem lidera, quem foi passado; para o gerente, fala da loja dele
  function texto(l, antes, vice, minhas) {
    const meu = id => Array.isArray(minhas) && minhas.includes(id), ate = `${pc(l.g)} sobre 2025 até as ${hm(minSP(l.at))}`;
    const titulo = !antes ? (meu(l.id) ? '🦈 Sua loja está na frente!' : `🦈 ${l.nome} está na frente!`)
      : meu(l.id) ? '🦈 Sua loja assumiu a liderança!' : meu(antes.id) ? `🦈 ${l.nome} passou a sua loja!` : `🦈 ${l.nome} assumiu a liderança!`;
    const outra = antes || vice;
    return { titulo, corpo: `Corrida de hoje: ${Array.isArray(minhas) ? l.nome + ' com ' : ''}${ate}.${outra && outra.g != null ? ` ${antes ? 'Passou' : 'Logo atrás:'} ${outra.nome} (${pc(outra.g)}).` : ''}`, url: '/?v=corrida', tag: 'lideranca', ttl: 1800 };
  }
  // quem recebe: quem vê a corrida (Visão geral) e não desligou o aviso
  async function manda(l, antes, vice) {
    const r = { pessoas: 0, aparelhos: 0, enviados: 0 };
    for (const p of (await pool.query('SELECT * FROM pessoas WHERE ativo = true')).rows) {
      const a = await acesso(p); if (!a.vistas.includes('visao')) continue;
      const x = await avisos.avisa(p.email, 'lideranca', texto(l, antes, vice, a.lojas === 'todas' ? null : a.lojas)); r.pessoas++; r.aparelhos += x.aparelhos; r.enviados += x.ok;
    }
    return r;
  }
  async function confere(agora = Date.now()) {
    const hoje = hojeSP(), h = minSP(agora) / 60; if (!avisos || h < DAS || h >= ATE) return null;
    const L = await ordem(hoje); if (!L) return null;
    const l = L[0], e0 = await leEstado(), e = e0.dia === hoje ? e0 : { dia: hoje }; if (l.g == null) return null;
    if (e.lider === l.id) { if (e.cand) await gravaEstado({ ...e, cand: null }); return { lider: l.id }; }
    if (e.cand !== l.id) { await gravaEstado({ ...e, cand: l.id }); return { lider: l.id, confirmando: true }; } // espera a próxima leitura
    if (e.em && agora - e.em < INTERVALO) return { lider: l.id, esperando: true };
    await gravaEstado({ dia: hoje, lider: l.id, cand: null, em: agora }); // marca antes de mandar: se o servidor cair no meio, não repete
    const r = await manda(l, e.lider ? L.find(x => x.id === e.lider) || null : null, L[1]);
    console.log('corrida do dia: liderança', l.id, '· avisos', r.enviados); return { lider: l.id, avisou: true, ...r };
  }
  return { confere, ordem };
};
module.exports.classifica = classifica;
Object.assign(module.exports, { parte, minSP, diaSP });
