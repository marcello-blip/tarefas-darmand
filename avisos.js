// Avisos no celular e no computador (Web Push): resumo da manhã, o que vence hoje (à tarde), reunião chegando e tarefa nova.
// - Cada aparelho se inscreve uma vez (a pessoa toca em "Ativar notificações"); a inscrição fica em push_inscricoes.
// - As chaves do servidor (VAPID) são criadas sozinhas na primeira subida e guardadas na tabela config: nada para configurar no Railway.
// - Um relógio roda a cada minuto e decide o que mandar; avisos_enviados garante que cada aviso sai uma vez só, mesmo se o servidor reiniciar.
const webpush = require('web-push');

const TIPOS = {
  manha: ['Resumo da manhã', 'Às 7h30: reuniões do dia, tarefas de hoje, atrasadas e o que espera sua aprovação.'],
  reuniao: ['Reunião chegando', 'Uns 15 minutos antes de cada reunião da sua agenda (precisa do Google Agenda ligado).'],
  nova: ['Tarefa nova para mim', 'Na hora em que alguém passa uma tarefa para você ou coloca você como participante.'],
  tarde: ['O que vence hoje', 'Às 15h: o que vence hoje e ainda está aberto.'],
  lideranca: ['Liderança da corrida do dia', 'Na hora em que uma loja assume o 1º lugar em crescimento sobre 2025. Para quem vê as vendas.'],
  pedidos: ['Pedidos de acesso', 'Quando alguém pede para ver o e-commerce. Só para administradores.'],
  vendas: ['Vendas atualizadas', 'A cada atualização das vendas da Omie no painel (8h, 14h, 20h e 23h). Só para administradores.'],
};
// só os serviços de notificação dos navegadores (o endereço vem do aparelho; sem esta lista o servidor poderia ser usado para chamar qualquer endereço)
const SERVICOS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];
const HORA_MANHA = '07:30', FIM_MANHA = '11:00', HORA_TARDE = '15:00', FIM_TARDE = '18:00';

module.exports = function criaAvisos({ app, express, pool, auth, agenda, appUrl, dev }) {
  const FALSO = dev && process.env.PUSH_FALSO === '1'; // teste no computador: guarda os avisos numa lista em vez de enviar
  const falsos = [];
  let chavePublica = null;

  async function init() {
    await pool.query('CREATE TABLE IF NOT EXISTS config (chave text PRIMARY KEY, valor text NOT NULL)');
    await pool.query(`CREATE TABLE IF NOT EXISTS push_inscricoes (
      endpoint text PRIMARY KEY, email text NOT NULL, p256dh text NOT NULL, auth text NOT NULL, aparelho text,
      criado_em timestamptz NOT NULL DEFAULT now(), ultimo_ok timestamptz)`);
    await pool.query('CREATE TABLE IF NOT EXISTS avisos_enviados (chave text PRIMARY KEY, em timestamptz NOT NULL DEFAULT now())');
    let r = await pool.query("SELECT valor FROM config WHERE chave='vapid'");
    if (!r.rows[0]) {
      const k = webpush.generateVAPIDKeys();
      try { await pool.query("INSERT INTO config (chave, valor) VALUES ('vapid', $1)", [JSON.stringify(k)]); } catch { /* outra instância criou ao mesmo tempo */ }
      r = await pool.query("SELECT valor FROM config WHERE chave='vapid'");
    }
    const k = JSON.parse(r.rows[0].valor); chavePublica = k.publicKey;
    // "assunto" que os serviços de notificação exigem: o endereço do próprio sistema (nenhum e-mail de pessoa vai para fora)
    webpush.setVapidDetails(/^https:\/\//.test(appUrl || '') ? appUrl : 'https://tarefas-darmand-production.up.railway.app', k.publicKey, k.privateKey);
  }

  // ---------- preferências (dentro de pessoas.prefs, chave "avisos") ----------
  const lePrefs = p => { let o = {}; try { o = JSON.parse((p && p.prefs) || '{}') || {}; } catch {} const a = o.avisos || {}; return Object.fromEntries(Object.keys(TIPOS).map(k => [k, a[k] !== false])); };
  async function prefsDe(email) { const r = await pool.query('SELECT prefs FROM pessoas WHERE email=$1 AND ativo = true', [email]); return r.rows[0] ? lePrefs(r.rows[0]) : null; }

  // ---------- envio ----------
  const umaVez = async chave => { try { await pool.query('INSERT INTO avisos_enviados (chave) VALUES ($1)', [chave]); return true; } catch { return false; } }; // falha = já foi enviado
  async function manda(email, aviso) {
    const subs = (await pool.query('SELECT * FROM push_inscricoes WHERE email=$1', [email])).rows; let ok = 0; const erros = [];
    for (const s of subs) {
      try {
        if (FALSO) falsos.push({ email, em: new Date().toISOString(), ...aviso });
        else await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(aviso), { TTL: aviso.ttl || 6 * 3600, urgency: aviso.urgente ? 'high' : 'normal' });
        ok++; await pool.query('UPDATE push_inscricoes SET ultimo_ok=now() WHERE endpoint=$1', [s.endpoint]);
      } catch (e) {
        // 404/410: o aparelho cancelou a inscrição (desinstalou, limpou os dados): sai da lista
        if (e && (e.statusCode === 404 || e.statusCode === 410)) await pool.query('DELETE FROM push_inscricoes WHERE endpoint=$1', [s.endpoint]);
        else { erros.push(e && (e.statusCode || e.message)); console.error('Avisos: falha ao enviar para', email, e && (e.statusCode || e.message)); }
      }
    }
    return { ok, aparelhos: subs.length, erros };
  }
  // manda um aviso de um tipo, respeitando o que a pessoa escolheu receber
  async function avisa(email, tipo, aviso) { const p = await prefsDe(email); if (!p || !p[tipo]) return { ok: 0, aparelhos: 0, erros: [] }; return manda(email, aviso); }

  // ---------- conteúdo ----------
  const br = d => d ? `${d.slice(8)}/${d.slice(5, 7)}` : '';
  const lista = (ts, n = 3) => ts.slice(0, n).map(t => t.titulo || t.texto).join(', ') + (ts.length > n ? ` e mais ${ts.length - n}` : '');
  const fmtData = v => v == null ? null : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
  const hhmm = iso => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  async function minhasTarefas(email) {
    const [t, pa] = await Promise.all([pool.query("SELECT id, titulo, responsavel, criado_por, status, prazo, inicio, prioridade FROM tarefas WHERE status <> 'concluida'"), pool.query('SELECT tarefa_id FROM tarefa_participantes WHERE email=$1', [email])]);
    const participo = new Set(pa.rows.map(x => x.tarefa_id));
    return { todas: t.rows.map(x => ({ ...x, prazo: fmtData(x.prazo), inicio: fmtData(x.inicio) })), minhas: t.rows.filter(x => x.responsavel === email || participo.has(x.id)).map(x => ({ ...x, prazo: fmtData(x.prazo), inicio: fmtData(x.inicio) })) };
  }
  // eventos de hoje na agenda da pessoa (guardados por 10 minutos, para não consultar o Google a cada minuto)
  const cacheAg = new Map();
  async function eventosDeHoje(email, data) {
    const c = cacheAg.get(email); if (c && c.data === data && Date.now() - c.t < 600e3) return c.ev;
    const diaSP = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
    let ev = null; try { ev = await agenda.eventos(email, data, data); } catch { ev = null; }
    if (ev) ev = ev.filter(e => e.diaInteiro || diaSP(e.inicio) === data); // só o que começa neste dia
    cacheAg.set(email, { data, t: Date.now(), ev }); return ev;
  }
  async function resumoManha(email, nome, data) {
    const { todas, minhas } = await minhasTarefas(email);
    const hoje = minhas.filter(t => t.status !== 'aguardando' && (t.prazo === data || (t.inicio === data && (!t.prazo || t.prazo > data)))).sort((a, b) => b.prioridade - a.prioridade);
    const atrasadas = minhas.filter(t => t.status !== 'aguardando' && t.prazo && t.prazo < data);
    const aprovar = todas.filter(t => t.status === 'aguardando' && t.criado_por === email && t.responsavel !== email);
    const lem = (await pool.query('SELECT texto, data FROM lembretes WHERE dono=$1 AND feito_em IS NULL', [email])).rows.filter(l => l.data && fmtData(l.data) <= data);
    const ev = ((await eventosDeHoje(email, data)) || []).filter(e => !e.diaInteiro).sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
    const linhas = [];
    if (ev.length) linhas.push('📅 ' + ev.slice(0, 3).map(e => `${hhmm(e.inicio)} ${e.titulo}`).join(' · ') + (ev.length > 3 ? ` e mais ${ev.length - 3}` : ''));
    if (hoje.length) linhas.push(`✅ Para hoje: ${lista(hoje)}`);
    if (lem.length) linhas.push(`📌 ${lista(lem, 2)}`);
    if (atrasadas.length) linhas.push(`⚠️ ${atrasadas.length === 1 ? '1 tarefa atrasada' : atrasadas.length + ' tarefas atrasadas'}: ${lista(atrasadas, 2)}`);
    if (aprovar.length) linhas.push(`⏳ ${aprovar.length === 1 ? '1 tarefa espera' : aprovar.length + ' tarefas esperam'} sua aprovação`);
    if (!linhas.length) return null;
    return { titulo: `Bom dia, ${String(nome || '').split(' ')[0] || 'pessoal'}! ☀️`, corpo: linhas.join('\n'), url: '/', tag: 'manha' };
  }
  async function resumoTarde(email, data) {
    const { minhas } = await minhasTarefas(email), vencem = minhas.filter(t => t.status !== 'aguardando' && t.prazo === data);
    if (!vencem.length) return null;
    return { titulo: vencem.length === 1 ? 'Vence hoje: 1 tarefa' : `Vencem hoje: ${vencem.length} tarefas`, corpo: lista(vencem, 4), url: vencem.length === 1 ? '/?t=' + vencem[0].id : '/', tag: 'tarde' };
  }

  // ---------- relógio: roda a cada minuto ----------
  const agoraSP = d => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value])); return { data: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` }; };
  let rodando = false;
  async function tique(agora = new Date()) {
    if (rodando) return { pulou: true }; rodando = true; const feito = { manha: 0, tarde: 0, reuniao: 0 };
    try {
      const { data, hm } = agoraSP(agora);
      const pessoas = (await pool.query('SELECT DISTINCT email FROM push_inscricoes')).rows.map(x => x.email); if (!pessoas.length) return feito;
      const nomes = new Map((await pool.query('SELECT email, nome FROM pessoas WHERE ativo = true')).rows.map(p => [p.email, p.nome]));
      for (const email of pessoas) {
        if (!nomes.has(email)) continue; // pessoa desativada não recebe
        const pf = await prefsDe(email); if (!pf) continue;
        if (pf.manha && hm >= HORA_MANHA && hm < FIM_MANHA && await umaVez(`manha:${data}:${email}`)) { const a = await resumoManha(email, nomes.get(email), data); if (a && (await manda(email, a)).ok) feito.manha++; }
        if (pf.tarde && hm >= HORA_TARDE && hm < FIM_TARDE && await umaVez(`tarde:${data}:${email}`)) { const a = await resumoTarde(email, data); if (a && (await manda(email, a)).ok) feito.tarde++; }
        if (pf.reuniao) {
          for (const e of ((await eventosDeHoje(email, data)) || []).filter(x => !x.diaInteiro)) {
            const falta = (new Date(e.inicio).getTime() - agora.getTime()) / 60000;
            if (falta > 0 && falta <= 16 && await umaVez(`reu:${e.id}:${e.inicio}:${email}`)) {
              const r = await manda(email, { titulo: `Em ${Math.max(1, Math.round(falta))} min: ${e.titulo}`, corpo: `${hhmm(e.inicio)}${e.local ? ' · ' + e.local : ''}${e.meet ? ' · toque para entrar na reunião' : ''}`, url: e.meet || '/', tag: 'reu-' + e.id, urgente: true, ttl: 1200 });
              if (r.ok) feito.reuniao++;
            }
          }
        }
      }
      if (hm === '03:00') await pool.query("DELETE FROM avisos_enviados WHERE em < now() - interval '10 days'").catch(() => {}); // limpeza
      return feito;
    } catch (e) { console.error('Avisos: erro no relógio', e); return { erro: String(e.message || e) }; } finally { rodando = false; }
  }
  function inicia() { const t = setInterval(() => { tique(); }, 60000); if (t.unref) t.unref(); }

  // ---------- tarefa nova: junta o que chega em sequência (importação) num aviso só ----------
  const fila = new Map(); // email -> { itens, autor, timer }
  function tarefaNova(t, paraEmails, autor) {
    for (const email of new Set((paraEmails || []).filter(e => e && e !== autor))) {
      const f = fila.get(email) || { itens: [], autor };
      f.itens.push({ id: t.id, titulo: t.titulo, prazo: fmtData(t.prazo) }); clearTimeout(f.timer);
      f.timer = setTimeout(() => despacha(email).catch(e => console.error('Avisos: tarefa nova', e)), FALSO ? 50 : 20000); if (f.timer.unref) f.timer.unref();
      fila.set(email, f);
    }
  }
  async function despacha(email) {
    const f = fila.get(email); if (!f) return; fila.delete(email);
    const quem = ((await pool.query('SELECT nome FROM pessoas WHERE email=$1', [f.autor])).rows[0] || {}).nome || 'Alguém', q = String(quem).split(' ')[0];
    const um = f.itens[0];
    const aviso = f.itens.length === 1
      ? { titulo: 'Nova tarefa para você', corpo: `${q} passou: ${um.titulo}${um.prazo ? ` · prazo ${br(um.prazo)}` : ''}`, url: '/?t=' + um.id, tag: 'tarefa-' + um.id }
      : { titulo: `${f.itens.length} tarefas novas para você`, corpo: `${q} passou: ${lista(f.itens, 3)}`, url: '/', tag: 'tarefas-novas' };
    await avisa(email, 'nova', aviso);
  }

  // ---------- rotas ----------
  const meusAparelhos = async email => (await pool.query('SELECT endpoint FROM push_inscricoes WHERE email=$1', [email])).rows.length;
  app.get('/api/push/estado', auth, async (req, res) => res.json({ chave: chavePublica, prefs: lePrefs(req.pessoa), aparelhos: await meusAparelhos(req.email),
    tipos: Object.entries(TIPOS).map(([k, [nome, desc]]) => ({ k, nome, desc })), agenda: (await agenda.status(req.email)).conectado }));
  app.post('/api/push/inscrever', auth, express.json({ limit: '10kb' }), async (req, res) => {
    const b = req.body || {}, k = b.keys || {}; let u;
    try { u = new URL(String(b.endpoint || '')); } catch { return res.status(400).json({ erro: 'Inscrição inválida.' }); }
    if (u.protocol !== 'https:' || !SERVICOS.some(r => r.test(u.hostname))) return res.status(400).json({ erro: 'Este navegador usa um serviço de notificações que o sistema não conhece.' });
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(k.p256dh || '') || !/^[A-Za-z0-9_-]{10,100}$/.test(k.auth || '')) return res.status(400).json({ erro: 'Inscrição inválida.' });
    if (await meusAparelhos(req.email) >= 10) await pool.query('DELETE FROM push_inscricoes WHERE email=$1 AND endpoint <> $2', [req.email, u.href]); // limite de aparelhos por pessoa
    await pool.query('DELETE FROM push_inscricoes WHERE endpoint=$1', [u.href]); // o mesmo aparelho pode trocar de pessoa
    await pool.query('INSERT INTO push_inscricoes (endpoint, email, p256dh, auth, aparelho) VALUES ($1,$2,$3,$4,$5)', [u.href, req.email, k.p256dh, k.auth, String(b.aparelho || '').slice(0, 60) || null]);
    res.json({ ok: true, aparelhos: await meusAparelhos(req.email) });
  });
  app.post('/api/push/sair', auth, express.json({ limit: '10kb' }), async (req, res) => {
    await pool.query('DELETE FROM push_inscricoes WHERE endpoint=$1 AND email=$2', [String((req.body || {}).endpoint || ''), req.email]);
    res.json({ ok: true, aparelhos: await meusAparelhos(req.email) });
  });
  app.put('/api/push/prefs', auth, express.json({ limit: '5kb' }), async (req, res) => {
    let o = {}; try { o = JSON.parse(req.pessoa.prefs || '{}') || {}; } catch {}
    const a = { ...(o.avisos || {}) }; for (const k of Object.keys(TIPOS)) if (typeof (req.body || {})[k] === 'boolean') a[k] = req.body[k];
    o.avisos = a; await pool.query('UPDATE pessoas SET prefs=$2 WHERE email=$1', [req.email, JSON.stringify(o)]);
    res.json({ prefs: lePrefs({ prefs: JSON.stringify(o) }) });
  });
  app.post('/api/push/teste', auth, async (req, res) => {
    const r = await manda(req.email, { titulo: 'Funcionou! 🔔', corpo: 'É assim que os avisos da Gestão DARMAND vão chegar neste aparelho.', url: '/', tag: 'teste' });
    if (!r.aparelhos) return res.status(400).json({ erro: 'Nenhum aparelho seu está com as notificações ativadas.' });
    if (!r.ok) return res.status(502).json({ erro: 'O aviso não saiu. Desative e ative de novo as notificações neste aparelho.' });
    res.json(r);
  });
  if (dev) { // só no computador de teste: ver o que "saiu" e adiantar o relógio
    app.use('/dev/push', (req, res, next) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') ? next() : res.status(403).end());
    app.get('/dev/push/log', (req, res) => res.json(falsos));
    app.post('/dev/push/tique', express.json(), async (req, res) => { cacheAg.clear(); res.json(await tique(req.query.agora ? new Date(String(req.query.agora)) : new Date())); });
    app.post('/dev/push/inscrever-falso', express.json(), async (req, res) => { const e = String(req.query.email || '').toLowerCase(); await pool.query('DELETE FROM push_inscricoes WHERE endpoint=$1', ['https://fcm.googleapis.com/falso/' + e]); await pool.query('INSERT INTO push_inscricoes (endpoint, email, p256dh, auth, aparelho) VALUES ($1,$2,$3,$4,$5)', ['https://fcm.googleapis.com/falso/' + e, e, 'x'.repeat(40), 'y'.repeat(20), 'teste']); falsos.length = 0; res.json({ ok: true }); });
  }

  return { init, inicia, tique, tarefaNova, avisa, TIPOS };
};
