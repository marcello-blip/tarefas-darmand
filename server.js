// DARMAND OS (tarefas, prazos e o portal das lojas) — servidor para o Railway
// - Login com Google (Google Identity Services): só contas do Google Workspace do domínio permitido.
//   Gestores fixos vêm de ADMIN_EMAILS; outros podem ser promovidos na tela Equipe.
// - Banco: Postgres, com tabelas próprias (pessoas, projetos, tarefas, comentarios). Não usa o banco do Portal do Gerente.
// - A página (public/app.html) conversa com a API /api/* deste servidor.
const express = require('express');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pg = require('pg');
const { OAuth2Client } = require('google-auth-library');
const ia = require('./ia');

const PORT = process.env.PORT || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const ALLOWED_DOMAIN = (process.env.ALLOWED_DOMAIN || 'darmand.com.br').toLowerCase();
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SESSION_DAYS = 90; // quem usa não sai: a cada dia de uso a validade volta para 90 dias
const NO_RAILWAY = !!(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
// modo de teste no computador: banco em memória e entrada sem Google. Nunca liga dentro do Railway.
const DEV = process.env.DEV_LOGIN === '1' && !NO_RAILWAY;
if (!SESSION_SECRET || SESSION_SECRET.length < 32) { console.error('Defina SESSION_SECRET (32+ caracteres).'); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error('Defina DATABASE_URL (Postgres do Railway).'); process.exit(1); }
if (process.env.DEV_LOGIN === '1' && NO_RAILWAY) console.error('DEV_LOGIN ignorado: não vale no Railway.');

// datas (prazo) chegam como texto AAAA-MM-DD, sem fuso
pg.types.setTypeParser(1082, v => v);

function criaPool() {
  if (process.env.DATABASE_URL === 'memoria') {
    if (NO_RAILWAY) { console.error('Banco em memória não é permitido no Railway.'); process.exit(1); }
    const { newDb } = require('pg-mem');
    const db = newDb();
    const { Pool } = db.adapters.createPg();
    return new Pool();
  }
  const url = process.env.DATABASE_URL;
  return new pg.Pool({ connectionString: url, ssl: process.env.PGSSL === 'disable' || url.includes('railway.internal') ? false : { rejectUnauthorized: false } });
}
const pool = criaPool();
const google = new OAuth2Client(GOOGLE_CLIENT_ID);
// endereço público (link nos eventos da agenda e retorno do Google): APP_URL, ou o domínio que o Railway gera
const APP_URL = (process.env.APP_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '')).replace(/\/$/, '');
const agenda = require('./agenda')({ pool, clientId: GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET || '', segredo: SESSION_SECRET,
  dominio: ALLOWED_DOMAIN, appUrl: APP_URL, fakeBase: DEV ? process.env.GOOGLE_FAKE_BASE || null : null });

const STATUS = ['afazer', 'andamento', 'aguardando', 'concluida'];
const STATUS_NOME = { afazer: 'A fazer', andamento: 'Fazendo', aguardando: 'Aguardando aprovação', concluida: 'Concluída' };
const PRIORIDADE_NOME = { 1: 'Baixa', 2: 'Normal', 3: 'Alta', 4: 'Urgente' };
// recorrência de tarefas e lembretes: ao concluir, a próxima ocorrência é criada (tarefa) ou a data avança (lembrete)
const RECORRENCIAS = { diaria: 'Todo dia', dias_uteis: 'Dias úteis', semanal: 'Toda semana', quinzenal: 'A cada 15 dias', mensal: 'Todo mês', anual: 'Todo ano' };
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
function somaRegra(s, regra) {
  const [a, m, d] = s.split('-').map(Number), dt = new Date(Date.UTC(a, m - 1, d));
  if (regra === 'diaria') dt.setUTCDate(dt.getUTCDate() + 1);
  else if (regra === 'dias_uteis') { do dt.setUTCDate(dt.getUTCDate() + 1); while ([0, 6].includes(dt.getUTCDay())); }
  else if (regra === 'semanal') dt.setUTCDate(dt.getUTCDate() + 7);
  else if (regra === 'quinzenal') dt.setUTCDate(dt.getUTCDate() + 14);
  return dt.toISOString().slice(0, 10);
}
// soma meses mantendo o dia original; dia 31 vira o último dia do mês quando ele não existe
function somaMeses(s, n) {
  const [a, m, d] = s.split('-').map(Number), alvo = new Date(Date.UTC(a, m - 1 + n, 1)), ult = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return `${alvo.getUTCFullYear()}-${String(alvo.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, ult)).padStart(2, '0')}`;
}
// próxima data a partir de "base": avança pela regra até chegar a hoje ou depois (não acumula ocorrências atrasadas)
function proximaData(base, regra) {
  const h = hojeSP(); base = base || h;
  if (regra === 'mensal' || regra === 'anual') { const passo = regra === 'mensal' ? 1 : 12; for (let k = 1; k < 2000; k++) { const s = somaMeses(base, k * passo); if (s >= h) return s; } }
  let s = somaRegra(base, regra), n = 0; while (s < h && n++ < 5000) s = somaRegra(s, regra); return s;
}
const difDias = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const somaDias = (s, n) => { const x = new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5); return x.toISOString().slice(0, 10); };

async function initDb() {
  await pool.query(`CREATE TABLE IF NOT EXISTS pessoas (
    email text PRIMARY KEY, nome text NOT NULL, foto text, cargo text, area text,
    papel text NOT NULL DEFAULT 'membro', ativo boolean NOT NULL DEFAULT true,
    criado_em timestamptz NOT NULL DEFAULT now(), ultimo_acesso timestamptz, prefs text, nivel text, acesso_modulos text, acesso_lojas text)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS projetos (
    id serial PRIMARY KEY, nome text NOT NULL, cor text NOT NULL DEFAULT '#9d162e', ativo boolean NOT NULL DEFAULT true,
    descricao text, responsavel text, inicio date, fim date, status text NOT NULL DEFAULT 'andamento',
    criado_em timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS tarefas (
    id serial PRIMARY KEY, titulo text NOT NULL, descricao text, responsavel text, criado_por text NOT NULL,
    projeto_id integer, prioridade integer NOT NULL DEFAULT 2, status text NOT NULL DEFAULT 'afazer', inicio date, prazo date,
    criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now(), concluida_em timestamptz,
    recorrencia text, recorrencia_de integer, origem text, etapa_id integer)`);
  // lembretes pessoais: só o dono vê (checklist, lembretes com ou sem data, que podem se repetir)
  await pool.query(`CREATE TABLE IF NOT EXISTS lembretes (
    id serial PRIMARY KEY, dono text NOT NULL, texto text NOT NULL, data date, recorrencia text,
    feito_em timestamptz, ultima_vez timestamptz, criado_em timestamptz NOT NULL DEFAULT now())`);
  // colunas que vieram depois da primeira versão (bancos já criados recebem aqui)
  for (const sql of [
    'ALTER TABLE projetos ADD COLUMN IF NOT EXISTS descricao text', 'ALTER TABLE projetos ADD COLUMN IF NOT EXISTS responsavel text',
    'ALTER TABLE projetos ADD COLUMN IF NOT EXISTS inicio date', 'ALTER TABLE projetos ADD COLUMN IF NOT EXISTS fim date',
    "ALTER TABLE projetos ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'andamento'", 'ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS inicio date',
    'ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS recorrencia text', 'ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS recorrencia_de integer',
    'ALTER TABLE pessoas ADD COLUMN IF NOT EXISTS prefs text', 'ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS etapa_id integer',
  ]) { try { await pool.query(sql); } catch (e) { if (process.env.DATABASE_URL !== 'memoria') throw e; } }
  await pool.query(`CREATE TABLE IF NOT EXISTS comentarios (
    id serial PRIMARY KEY, tarefa_id integer NOT NULL, autor text NOT NULL, tipo text NOT NULL DEFAULT 'nota',
    texto text NOT NULL, criado_em timestamptz NOT NULL DEFAULT now())`);
  await pool.query('CREATE INDEX IF NOT EXISTS comentarios_tarefa ON comentarios (tarefa_id)');
  // privacidade: só membros veem um projeto e as tarefas dele (ninguém vê por cargo)
  await pool.query(`CREATE TABLE IF NOT EXISTS projeto_membros (
    projeto_id integer NOT NULL, email text NOT NULL, papel text NOT NULL DEFAULT 'membro',
    adicionado_por text, adicionado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (projeto_id, email))`);
  try { await pool.query('ALTER TABLE projetos ADD COLUMN IF NOT EXISTS criado_por text'); } catch (e) { if (process.env.DATABASE_URL !== 'memoria') throw e; }
  // projetos que ainda não têm membros (criados antes da privacidade): entram o responsável (dono) e quem já tem tarefas nele,
  // para nada sumir de repente; se não houver ninguém, os gestores fixos ficam como donos
  const [todosP, comMembros] = await Promise.all([pool.query('SELECT id, responsavel, criado_por FROM projetos'), pool.query('SELECT DISTINCT projeto_id FROM projeto_membros')]);
  const jaTem = new Set(comMembros.rows.map(r => r.projeto_id));
  for (const p of todosP.rows.filter(x => !jaTem.has(x.id))) {
    const donos = [p.responsavel, p.criado_por].filter(Boolean);
    const ts = await pool.query('SELECT criado_por, responsavel FROM tarefas WHERE projeto_id=$1', [p.id]);
    const membros = new Set(ts.rows.flatMap(t => [t.criado_por, t.responsavel]).filter(Boolean));
    if (!donos.length && !membros.size) donos.push(...ADMIN_EMAILS);
    for (const e of new Set(donos)) await pool.query('INSERT INTO projeto_membros (projeto_id, email, papel, adicionado_por) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [p.id, e, 'dono', 'migração']);
    for (const e of membros) if (!donos.includes(e)) await pool.query('INSERT INTO projeto_membros (projeto_id, email, papel, adicionado_por) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [p.id, e, 'membro', 'migração']);
  }
  await pool.query('CREATE TABLE IF NOT EXISTS tarefa_participantes (tarefa_id integer NOT NULL, email text NOT NULL, PRIMARY KEY (tarefa_id, email))');
  // checklist da tarefa: cada item guarda quem marcou e quando (o respaldo do que foi feito)
  await pool.query(`CREATE TABLE IF NOT EXISTS tarefa_itens (
    id serial PRIMARY KEY, tarefa_id integer NOT NULL, texto text NOT NULL, ordem integer NOT NULL DEFAULT 0, feito_em timestamptz, feito_por text,
    criado_em timestamptz NOT NULL DEFAULT now())`);
  // etapas de um projeto (subprojetos): Etapa 1, Etapa 2… cada tarefa do projeto pode ficar numa etapa
  await pool.query(`CREATE TABLE IF NOT EXISTS projeto_etapas (
    id serial PRIMARY KEY, projeto_id integer NOT NULL, nome text NOT NULL, ordem integer NOT NULL DEFAULT 0, inicio date, fim date,
    criado_em timestamptz NOT NULL DEFAULT now())`);
  await agenda.init();
  await portal.init();
  await avisos.init();
  // teste no computador: carrega os dados das lojas de uma pasta (a exportação da tarefa diária) e vincula gerentes de teste
  if (DEV && process.env.PORTAL_SEMENTE) {
    const n = await portal.semeia(process.env.PORTAL_SEMENTE.split(';').filter(Boolean));
    for (const par of (process.env.PORTAL_VINCULOS || '').split(',').filter(Boolean)) { const [e, loja] = par.split(':'); await portal.grava('gerentes', e.trim().toLowerCase(), { loja: loja.trim(), papel: 'gerente', vinculadoEm: Date.now() }); }
    console.log(`Portal: ${n} documentos de teste carregados.`);
  }
}

// ---------- quem enxerga o quê ----------
// projetos: só membros. Tarefa de projeto: só membros do projeto. Tarefa sem projeto: quem criou, o responsável e os participantes.
async function meusProjetos(email) { const r = await pool.query('SELECT projeto_id, papel FROM projeto_membros WHERE email=$1', [email]); return new Map(r.rows.map(x => [x.projeto_id, x.papel])); }
const veTarefa = (t, email, ac, parts = []) => t.projeto_id ? ac.has(t.projeto_id) : (t.criado_por === email || t.responsavel === email || parts.includes(email));
async function papelNo(projetoId, email) { if (!projetoId || !email) return null; const r = await pool.query('SELECT papel FROM projeto_membros WHERE projeto_id=$1 AND email=$2', [projetoId, email]); return r.rows[0] ? r.rows[0].papel : null; }
// tarefa cooperativa: participantes além do responsável (aparece no painel e na agenda de todos)
async function participantesDe(id) { const r = await pool.query('SELECT email FROM tarefa_participantes WHERE tarefa_id=$1 ORDER BY email', [id]); return r.rows.map(x => x.email); }
async function mapaParticipantes() { const r = await pool.query('SELECT tarefa_id, email FROM tarefa_participantes ORDER BY email'); const m = new Map(); for (const x of r.rows) { if (!m.has(x.tarefa_id)) m.set(x.tarefa_id, []); m.get(x.tarefa_id).push(x.email); } return m; }
// ---------- checklist da tarefa ----------
const itemOut = x => ({ id: x.id, texto: x.texto, feito: !!x.feito_em, feitoEm: ms(x.feito_em), feitoPor: x.feito_por || null });
async function itensDe(id) { return (await pool.query('SELECT * FROM tarefa_itens WHERE tarefa_id=$1 ORDER BY ordem, id', [id])).rows; }
async function mapaItens() { const r = await pool.query('SELECT * FROM tarefa_itens ORDER BY ordem, id'); const m = new Map(); for (const x of r.rows) { if (!m.has(x.tarefa_id)) m.set(x.tarefa_id, []); m.get(x.tarefa_id).push(x); } return m; }
const limpaItens = v => (Array.isArray(v) ? v : []).map(x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 50);
async function gravaItens(id, textos) { const ini = (await pool.query('SELECT count(*) AS n FROM tarefa_itens WHERE tarefa_id=$1', [id])).rows[0].n; for (const [i, t] of textos.entries()) await pool.query('INSERT INTO tarefa_itens (tarefa_id, texto, ordem) VALUES ($1,$2,$3)', [id, t, +ini + i + 1]); }
async function gravaParticipantes(id, lista) {
  await pool.query('DELETE FROM tarefa_participantes WHERE tarefa_id=$1', [id]);
  for (const e of lista) await pool.query('INSERT INTO tarefa_participantes (tarefa_id, email) VALUES ($1,$2)', [id, e]);
}
async function tarefaVisivel(id, req) { const r = await pool.query('SELECT * FROM tarefas WHERE id=$1', [id]); const t = r.rows[0]; if (!t) return null; t._parts = await participantesDe(id); return veTarefa(t, req.email, await meusProjetos(req.email), t._parts) ? t : null; }
const nomeDe = async e => { if (!e) return 'ninguém'; const r = await pool.query('SELECT nome FROM pessoas WHERE email=$1', [e]); return (r.rows[0] && r.rows[0].nome) || e; };
// tarefa de projeto: quem mexe tem de ser membro, e o responsável também
async function confereProjeto(projetoId, responsavel, email) {
  if (!projetoId) return null;
  if (!(await papelNo(projetoId, email))) return 'Você não faz parte deste projeto.';
  if (responsavel && !(await papelNo(projetoId, responsavel))) return `${await nomeDe(responsavel)} não faz parte deste projeto. Convide a pessoa para o projeto antes de passar a tarefa para ela.`;
  return null;
}

// compara dois textos em tempo constante (tamanho medido em bytes) sem lançar erro
function iguais(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }

// ---------- sessão: cookie assinado (HMAC) com e-mail e validade ----------
function assina(obj) { const b = Buffer.from(JSON.stringify(obj)).toString('base64url'); const h = crypto.createHmac('sha256', SESSION_SECRET).update(b).digest('base64url'); return b + '.' + h; }
function confere(tok) {
  try {
    if (!tok || typeof tok !== 'string' || !tok.includes('.')) return null;
    const [b, h] = tok.split('.'); const h2 = crypto.createHmac('sha256', SESSION_SECRET).update(b).digest('base64url');
    if (!iguais(h, h2)) return null;
    const o = JSON.parse(Buffer.from(b, 'base64url').toString());
    return o && typeof o.email === 'string' && o.exp > Date.now() ? o : null;
  } catch { return null; }
}
const isAdminFixo = email => ADMIN_EMAILS.includes(String(email || '').toLowerCase());

// ---------- utilidades ----------
const txt = (v, max) => { const s = v == null ? '' : String(v).trim(); return s ? s.slice(0, max) : null; };
const ms = v => (v == null ? null : new Date(v).getTime());
const dataOk = v => v == null || v === '' ? null : (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !isNaN(Date.parse(v)) ? String(v) : undefined);
const fmtData = v => { if (v == null) return null; if (v instanceof Date) return v.toISOString().slice(0, 10); return String(v).slice(0, 10); };
const brData = v => v ? v.split('-').reverse().join('/') : 'sem prazo';
const emailOk = e => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(String(e || ''));

function tarefaOut(t, nComent, parts, itens) {
  return {
    id: t.id, titulo: t.titulo, descricao: t.descricao || '', responsavel: t.responsavel || null, criadoPor: t.criado_por,
    projetoId: t.projeto_id || null, prioridade: t.prioridade, status: t.status, inicio: fmtData(t.inicio), prazo: fmtData(t.prazo),
    recorrencia: t.recorrencia || null, participantes: parts || [], origem: t.origem || null, etapaId: t.etapa_id || null,
    criadoEm: ms(t.criado_em), atualizadoEm: ms(t.atualizado_em), concluidaEm: ms(t.concluida_em), comentarios: nComent || 0,
    itens: (itens || []).map(itemOut),
  };
}
const pessoaOut = p => ({ email: p.email, nome: p.nome, foto: p.foto || '', cargo: p.cargo || '', area: p.area || '', papel: p.papel, ativo: p.ativo, fixo: isAdminFixo(p.email), ultimoAcesso: ms(p.ultimo_acesso) });

async function registraEvento(tarefaId, autor, texto) {
  await pool.query('INSERT INTO comentarios (tarefa_id, autor, tipo, texto) VALUES ($1,$2,$3,$4)', [tarefaId, autor, 'evento', texto]);
}

const app = express();
// rotas async: qualquer erro vai para o tratador no fim do arquivo (o Express 4 não trata promessa rejeitada)
const envolve = h => typeof h !== 'function' || h.length === 4 ? h : (req, res, next) => { try { const r = h(req, res, next); if (r && typeof r.catch === 'function') r.catch(next); } catch (e) { next(e); } };
for (const m of ['get', 'post', 'put', 'delete']) { const orig = app[m].bind(app); app[m] = (rota, ...hs) => hs.length ? orig(rota, ...hs.map(envolve)) : orig(rota); }
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(compression());
app.use(cookieParser());
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Referrer-Policy', 'same-origin'); res.set('X-Frame-Options', 'SAMEORIGIN'); next(); });

app.get('/healthz', async (req, res) => res.set('Cache-Control', 'no-store').json({ ok: true, versao: String(process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || null, portal: await portal.situacao().catch(() => null) }));

// ---------- logo e ícones (públicos: o login também usa) ----------
app.get('/marca/:arq', (req, res) => {
  if (!/^[a-z0-9-]+\.(?:png|jpg)$/.test(req.params.arq)) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=86400').sendFile(path.join(__dirname, 'public', 'marca', req.params.arq), e => { if (e) res.status(404).end(); });
});
app.get('/favicon.ico', (req, res) => res.redirect(301, '/marca/icone-64.png'));
// aplicativo instalável: descrição do app e o receptor das notificações (precisa ficar na raiz para valer para o site todo)
app.get('/manifest.webmanifest', (req, res) => res.set('Cache-Control', 'public, max-age=3600').type('application/manifest+json').sendFile(path.join(__dirname, 'public', 'manifest.webmanifest')));
app.get('/sw.js', (req, res) => res.set('Cache-Control', 'no-cache').set('Service-Worker-Allowed', '/').type('application/javascript').sendFile(path.join(__dirname, 'public', 'sw.js')));

// ---------- login ----------
async function abreSessao(req, res, email, nome, foto) {
  const r = await pool.query('SELECT ativo FROM pessoas WHERE email=$1', [email]);
  if (r.rows[0] && !r.rows[0].ativo && !isAdminFixo(email)) return false;
  if (r.rows[0]) await pool.query('UPDATE pessoas SET nome=$2, foto=$3, ultimo_acesso=now() WHERE email=$1', [email, nome || email, foto || '']);
  else await pool.query('INSERT INTO pessoas (email, nome, foto, papel, ultimo_acesso) VALUES ($1,$2,$3,$4,now())', [email, nome || email, foto || '', isAdminFixo(email) ? 'gestor' : 'membro']);
  poeSessao(req, res, email);
  return true;
}
function poeSessao(req, res, email) { res.cookie('sessao', assina({ email, exp: Date.now() + SESSION_DAYS * 864e5 }), { httpOnly: true, secure: req.secure, sameSite: 'lax', maxAge: SESSION_DAYS * 864e5 }); }
app.get('/login', (req, res) => {
  const html = fs.readFileSync(path.join(__dirname, 'public', 'login.html'), 'utf8')
    .replace('__GOOGLE_CLIENT_ID__', GOOGLE_CLIENT_ID).replaceAll('__DOMINIO__', ALLOWED_DOMAIN).replace('__DEV__', DEV ? '1' : '');
  res.set('Cache-Control', 'no-store').type('html').send(html);
});
app.post('/api/login', express.json({ limit: '10kb' }), async (req, res) => {
  let p;
  try { p = (await google.verifyIdToken({ idToken: String(req.body.credential || ''), audience: GOOGLE_CLIENT_ID })).getPayload(); }
  catch { return res.status(401).json({ erro: 'Não foi possível confirmar o login com o Google.' }); }
  const email = String(p.email || '').toLowerCase();
  if (!p.email_verified) return res.status(403).json({ erro: 'E-mail do Google não verificado.' });
  // fora dos gestores fixos, a conta tem de ser do Google Workspace da empresa (claim hd), não só ter o domínio no e-mail
  if (!isAdminFixo(email) && (!email.endsWith('@' + ALLOWED_DOMAIN) || String(p.hd || '').toLowerCase() !== ALLOWED_DOMAIN)) return res.status(403).json({ erro: `Use sua conta do Google Workspace @${ALLOWED_DOMAIN}.` });
  if (!(await abreSessao(req, res, email, p.name, p.picture))) return res.status(403).json({ erro: 'Seu acesso foi desativado. Fale com o gestor.' });
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { res.clearCookie('sessao'); res.json({ ok: true }); });

// entrada de teste (só no computador, com DEV_LOGIN=1, e só de quem está na própria máquina)
if (DEV) {
  app.get('/dev/entrar', async (req, res) => {
    const ip = req.socket.remoteAddress || '';
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) return res.status(403).end();
    const email = String(req.query.email || '').toLowerCase();
    if (!emailOk(email)) return res.status(400).send('e-mail inválido');
    if (!(await abreSessao(req, res, email, txt(req.query.nome, 80) || email.split('@')[0], ''))) return res.status(403).send('acesso desativado');
    res.redirect('/');
  });
}

// ---------- autenticação ----------
async function auth(req, res, next) {
  const s = confere(req.cookies.sessao);
  const nega = () => req.path.startsWith('/api/') || req.path.startsWith('/papi/') ? res.status(401).json({ erro: 'login' }) : res.redirect('/login');
  if (!s) return nega();
  const r = await pool.query('SELECT * FROM pessoas WHERE email=$1', [s.email]);
  const p = r.rows[0];
  if (!p || (!p.ativo && !isAdminFixo(p.email))) { res.clearCookie('sessao'); return nega(); }
  req.email = p.email; req.pessoa = p; req.gestor = isAdminFixo(p.email) || p.papel === 'gestor';
  // renova a validade (no máximo uma vez por dia): quem usa o sistema continua conectado, também no celular
  if (s.exp - Date.now() < (SESSION_DAYS - 1) * 864e5) poeSessao(req, res, s.email);
  next();
}
const soGestor = (req, res, next) => req.gestor ? next() : res.status(403).json({ erro: 'Só gestores podem fazer isso.' });

// ---------- avisos no celular (notificações) ----------
const avisos = require('./avisos')({ app, express, pool, auth, agenda, appUrl: APP_URL, dev: DEV });

// ---------- módulos do portal (vendas, produto, pessoas) ----------
// Mudança do portal antigo: a cópia única busca os dados pelo próprio portal (HTTPS), com o mesmo token da tarefa diária.
// PORTAL_ORIGEM_URL troca o endereço de origem; vazio ("") desliga a cópia.
const ORIGEM_URL = (process.env.PORTAL_ORIGEM_URL ?? 'https://portal-darmand-production.up.railway.app').replace(/\/$/, '');
const origemPortal = ORIGEM_URL && process.env.INGEST_TOKEN && (process.env.DATABASE_URL !== 'memoria' || process.env.PORTAL_ORIGEM_URL) ? (() => {
  const pega = async caminho => {
    const r = await fetch(ORIGEM_URL + caminho, { headers: { Authorization: 'Bearer ' + process.env.INGEST_TOKEN }, signal: AbortSignal.timeout(120000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`o portal antigo respondeu ${r.status} em ${caminho.split('/').slice(0, 4).join('/')}`);
    return r.json();
  };
  return {
    ids: async col => ((await pega('/api/ingest/lista/' + encodeURIComponent(col))) || []).map(x => x.id),
    doc: (col, id) => pega(`/api/ingest/doc/${encodeURIComponent(col)}/${encodeURIComponent(id)}`),
    usuarios: () => pega('/api/ingest/usuarios'), // null enquanto o portal antigo não tiver as rotas de cópia
  };
})() : null;
const portal = require('./portal')({ app, express, pool, origem: origemPortal, auth, isAdmin: isAdminFixo, dominio: ALLOWED_DOMAIN, iguais, agenda, hojeSP, avisos });
// RH e DP (fábrica): cadastro, ocorrências, treinamentos, movimentações, avisos, PDI e PDL
const rh = require('./rh')({ app, express, pool, auth, portal, dominio: ALLOWED_DOMAIN });
app.get('/rh', auth, (req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'public', 'rh.html')));

// ---------- página ----------
app.get('/', auth, (req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'public', 'app.html')));

// ---------- eu ----------
const lePrefs = p => { try { return JSON.parse(p.prefs || '{}') || {}; } catch { return {}; } };
app.get('/api/me', auth, async (req, res) => res.json({ ...pessoaOut(req.pessoa), gestor: req.gestor, ia: ia.temChave() || DEV, agenda: await agenda.status(req.email), prefs: lePrefs(req.pessoa), portal: await portal.acesso(req.pessoa), rh: await rh.papel(req.pessoa).catch(() => null) }));
// preferências de cada pessoa (como quer ver as tarefas: lista ou quadro), valem em qualquer computador
const PREFS = { visao: ['lista', 'quadro'], visaoInicio: ['lista', 'quadro'], tema: ['auto', 'claro', 'escuro'] };
app.put('/api/me/prefs', auth, express.json({ limit: '5kb' }), async (req, res) => {
  const p = lePrefs(req.pessoa), b = req.body || {};
  for (const [k, ok] of Object.entries(PREFS)) if (b[k] !== undefined && ok.includes(b[k])) p[k] = b[k];
  await pool.query('UPDATE pessoas SET prefs=$2 WHERE email=$1', [req.email, JSON.stringify(p)]);
  res.json(p);
});

// ---------- lembretes pessoais (só o dono vê) ----------
const lembreteOut = l => ({ id: l.id, texto: l.texto, data: fmtData(l.data), recorrencia: l.recorrencia || null, feito: !!l.feito_em, feitoEm: ms(l.feito_em), ultimaVez: ms(l.ultima_vez), criadoEm: ms(l.criado_em) });
app.get('/api/lembretes', auth, async (req, res) => {
  // abertos + os feitos nos últimos 7 dias (para conseguir desmarcar)
  const r = await pool.query("SELECT * FROM lembretes WHERE dono=$1 AND (feito_em IS NULL OR feito_em > now() - interval '7 days') ORDER BY id", [req.email]);
  res.json(r.rows.map(lembreteOut));
});
function validaLembrete(b, ant) {
  const o = { texto: ant ? ant.texto : null, data: ant ? fmtData(ant.data) : null, recorrencia: ant ? ant.recorrencia : null };
  if (b.texto !== undefined) o.texto = txt(b.texto, 300);
  if (!o.texto) return { erro: 'Escreva o lembrete.' };
  if (b.data !== undefined) { o.data = dataOk(b.data); if (o.data === undefined) return { erro: 'Data inválida.' }; }
  if (b.recorrencia !== undefined) { o.recorrencia = b.recorrencia || null; if (o.recorrencia && !RECORRENCIAS[o.recorrencia]) return { erro: 'Repetição inválida.' }; }
  return { dados: o };
}
app.post('/api/lembretes', auth, express.json({ limit: '10kb' }), async (req, res) => {
  const n = await pool.query('SELECT count(*)::int AS n FROM lembretes WHERE dono=$1 AND feito_em IS NULL', [req.email]);
  if (n.rows[0].n >= 300) return res.status(400).json({ erro: 'Você já tem muitos lembretes abertos. Conclua ou apague alguns.' });
  const v = validaLembrete(req.body || {}); if (v.erro) return res.status(400).json(v);
  const r = await pool.query('INSERT INTO lembretes (dono, texto, data, recorrencia) VALUES ($1,$2,$3,$4) RETURNING *', [req.email, v.dados.texto, v.dados.data, v.dados.recorrencia]);
  res.json(lembreteOut(r.rows[0]));
});
app.put('/api/lembretes/:id', auth, express.json({ limit: '10kb' }), async (req, res) => {
  const r = await pool.query('SELECT * FROM lembretes WHERE id=$1 AND dono=$2', [parseInt(req.params.id, 10), req.email]); const l = r.rows[0];
  if (!l) return res.status(404).json({ erro: 'Lembrete não encontrado.' });
  const b = req.body || {};
  const v = validaLembrete(b, l); if (v.erro) return res.status(400).json(v);
  let { data } = v.dados, feito_em = l.feito_em, ultima_vez = l.ultima_vez, avancou = false;
  if (b.feito === true) {
    ultima_vez = new Date();
    // lembrete que se repete: não fica "feito", a data pula para a próxima vez
    if (v.dados.recorrencia) { data = proximaData(data || hojeSP(), v.dados.recorrencia); feito_em = null; avancou = true; }
    else feito_em = new Date();
  } else if (b.feito === false) feito_em = null;
  const r2 = await pool.query('UPDATE lembretes SET texto=$2, data=$3, recorrencia=$4, feito_em=$5, ultima_vez=$6 WHERE id=$1 RETURNING *', [l.id, v.dados.texto, data, v.dados.recorrencia, feito_em, ultima_vez]);
  res.json({ ...lembreteOut(r2.rows[0]), avancou });
});
app.delete('/api/lembretes/:id', auth, async (req, res) => {
  const r = await pool.query('DELETE FROM lembretes WHERE id=$1 AND dono=$2 RETURNING id', [parseInt(req.params.id, 10), req.email]);
  if (!r.rows[0]) return res.status(404).json({ erro: 'Lembrete não encontrado.' });
  res.json({ ok: true });
});

// ---------- Google Agenda ----------
const retornoGoogle = req => (APP_URL || `${req.protocol}://${req.get('host')}`) + '/api/google/retorno';
app.get('/api/google/conectar', auth, (req, res) => {
  if (!agenda.disponivel) return res.redirect('/?agenda=indisponivel');
  res.redirect(agenda.urlConectar(req.email, retornoGoogle(req)));
});
app.get('/api/google/retorno', auth, async (req, res) => {
  if (req.query.error) return res.redirect('/?agenda=cancelado');
  try { await agenda.retorno(req.email, String(req.query.code || ''), String(req.query.state || ''), retornoGoogle(req)); }
  catch (e) { console.error('agenda: falha ao conectar', req.email, e.message); return res.redirect('/?agenda=erro&msg=' + encodeURIComponent(e.message.slice(0, 200))); }
  agenda.sincronizarPessoa(req.email).catch(e => console.error('agenda: sincronização inicial', e.message));
  res.redirect('/?agenda=conectado');
});
app.get('/api/google/status', auth, async (req, res) => res.json(await agenda.status(req.email)));
app.post('/api/google/sincronizar', auth, async (req, res) => {
  const st = await agenda.status(req.email); if (!st.conectado) return res.status(400).json({ erro: 'Seu Google Agenda não está conectado.' });
  res.json({ ok: true, tarefas: await agenda.sincronizarPessoa(req.email) });
});
app.post('/api/google/desconectar', auth, async (req, res) => { await agenda.desconectar(req.email); cacheEventos.delete(req.email); res.json({ ok: true }); });
// nova reunião pela plataforma: vai para a agenda de quem criou, com convites (o Google envia) e link do Meet
const horaOk = h => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(h || ''));
const emailValido = e => /^[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}$/i.test(String(e || ''));
app.post('/api/agenda/reunioes', auth, express.json({ limit: '20kb' }), async (req, res) => {
  const b = req.body || {};
  const titulo = txt(b.titulo, 200); if (!titulo) return res.status(400).json({ erro: 'Dê um título à reunião.' });
  const data = dataOk(b.data); if (!data) return res.status(400).json({ erro: 'Escolha a data da reunião.' });
  if (!horaOk(b.inicio) || !horaOk(b.fim)) return res.status(400).json({ erro: 'Escolha o horário de início e de fim.' });
  const dataFim = b.fim > b.inicio ? data : somaDias(data, 1); // passou da meia-noite
  if (b.fim === b.inicio) return res.status(400).json({ erro: 'O fim precisa ser depois do início.' });
  const convidados = [...new Set((Array.isArray(b.convidados) ? b.convidados : []).map(e => String(e || '').trim().toLowerCase()).filter(e => e && e !== req.email))].slice(0, 50);
  const ruim = convidados.find(e => !emailValido(e)); if (ruim) return res.status(400).json({ erro: `E-mail inválido: ${ruim}` });
  try {
    const r = await agenda.criarReuniao(req.email, { titulo, data, dataFim, inicio: b.inicio, fim: b.fim, convidados, local: txt(b.local, 300), descricao: txt(b.descricao, 3000), meet: b.meet !== false });
    cacheEventos.delete(req.email);
    res.json({ ok: true, ...r, convidados: convidados.length });
  } catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
});
// compromissos do Google Agenda: ?dias=7 (de hoje em diante) ou ?de=AAAA-MM-DD&ate=AAAA-MM-DD (o mês que está no calendário do Início, até 45 dias).
// Guardados por 2 minutos para não pesar: e-mail → faixa de datas → eventos.
const cacheEventos = new Map();
app.get('/api/agenda/eventos', auth, async (req, res) => {
  const st = await agenda.status(req.email);
  if (!st.conectado) return res.json({ conectado: false, disponivel: st.disponivel, eventos: [] });
  let de = hojeSP(), ate = somaDias(de, Math.min(Math.max(parseInt(req.query.dias, 10) || 7, 1), 14));
  if (req.query.de || req.query.ate) {
    de = dataOk(req.query.de); ate = dataOk(req.query.ate);
    if (!de || !ate || ate < de || ate > somaDias(de, 45)) return res.status(400).json({ erro: 'Período inválido.' });
  }
  if (req.query.atualizar === '1') cacheEventos.delete(req.email);
  let meus = cacheEventos.get(req.email); if (!meus || meus.size > 12) cacheEventos.set(req.email, meus = new Map());
  const chave = de + '|' + ate, c = meus.get(chave);
  if (c && Date.now() - c.t < 120e3) return res.json({ conectado: true, eventos: c.eventos });
  try {
    const eventos = await agenda.eventos(req.email, de, ate);
    if (eventos === null) return res.json({ conectado: true, erro: 'Não foi possível ler sua agenda agora.', eventos: c ? c.eventos : [] });
    meus.set(chave, { t: Date.now(), eventos });
    res.json({ conectado: true, eventos });
  } catch (e) { console.error('agenda: falha ao ler eventos', req.email, e.message); res.json({ conectado: true, erro: 'Não foi possível ler sua agenda agora.', eventos: c ? c.eventos : [] }); }
});
if (DEV && process.env.GOOGLE_FAKE_BASE) {
  app.get('/dev/google-falso', async (req, res) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) return res.status(403).end();
    const email = String(req.query.email || '').toLowerCase(); await agenda.conectarFalso(email); await agenda.sincronizarPessoa(email); res.json({ ok: true });
  });
}

// ---------- equipe ----------
app.get('/api/pessoas', auth, async (req, res) => {
  const [r, con] = await Promise.all([pool.query('SELECT * FROM pessoas ORDER BY nome'), agenda.conectados()]);
  res.json(r.rows.filter(p => req.gestor || p.ativo).map(p => ({ ...pessoaOut(p), agenda: con.has(p.email) })));
});
// cadastra alguém antes do primeiro acesso (para já receber tarefas)
app.post('/api/pessoas', auth, soGestor, express.json({ limit: '10kb' }), async (req, res) => {
  const b = req.body || {}, email = String(b.email || '').trim().toLowerCase();
  if (!emailOk(email) || !email.endsWith('@' + ALLOWED_DOMAIN)) return res.status(400).json({ erro: `Informe um e-mail @${ALLOWED_DOMAIN}.` });
  const ex = await pool.query('SELECT email FROM pessoas WHERE email=$1', [email]);
  if (ex.rows[0]) return res.status(409).json({ erro: 'Essa pessoa já está na equipe.' });
  await pool.query('INSERT INTO pessoas (email, nome, cargo, area, papel) VALUES ($1,$2,$3,$4,$5)',
    [email, txt(b.nome, 80) || email.split('@')[0], txt(b.cargo, 60), txt(b.area, 60), b.papel === 'gestor' ? 'gestor' : 'membro']);
  res.json({ ok: true });
});
app.put('/api/pessoas/:email', auth, express.json({ limit: '10kb' }), async (req, res) => {
  const email = String(req.params.email).toLowerCase(), b = req.body || {};
  const r = await pool.query('SELECT * FROM pessoas WHERE email=$1', [email]); const p = r.rows[0];
  if (!p) return res.status(404).json({ erro: 'Pessoa não encontrada.' });
  const proprio = email === req.email;
  if (!req.gestor && !proprio) return res.status(403).json({ erro: 'Sem permissão.' });
  const novo = { nome: p.nome, cargo: p.cargo, area: p.area, papel: p.papel, ativo: p.ativo };
  if (b.nome !== undefined) novo.nome = txt(b.nome, 80) || p.nome;
  if (b.cargo !== undefined) novo.cargo = txt(b.cargo, 60);
  if (b.area !== undefined) novo.area = txt(b.area, 60);
  if (req.gestor && !proprio) {
    if (b.papel !== undefined) novo.papel = b.papel === 'gestor' ? 'gestor' : 'membro';
    if (b.ativo !== undefined) novo.ativo = !!b.ativo;
  }
  if (isAdminFixo(email)) { novo.papel = 'gestor'; novo.ativo = true; }
  await pool.query('UPDATE pessoas SET nome=$2, cargo=$3, area=$4, papel=$5, ativo=$6 WHERE email=$1', [email, novo.nome, novo.cargo, novo.area, novo.papel, novo.ativo]);
  res.json({ ok: true });
});

// ---------- projetos ----------
// Cadastro: nome, cor, descrição, responsável, início, fim previsto e situação.
// Privado: qualquer pessoa cria; quem cria é dono e convida os membros. Só membros veem; só donos editam e convidam.
const corOk = c => /^#[0-9a-f]{6}$/i.test(String(c || ''));
const PROJ_STATUS = ['planejamento', 'andamento', 'pausado', 'concluido', 'cancelado'];
const projetoOut = p => ({ id: p.id, nome: p.nome, cor: p.cor, descricao: p.descricao || '', responsavel: p.responsavel || null,
  inicio: fmtData(p.inicio), fim: fmtData(p.fim), status: p.status || 'andamento', ativo: !['concluido', 'cancelado'].includes(p.status), criadoEm: ms(p.criado_em) });
async function validaProjeto(b, ant) {
  const o = { nome: ant.nome, cor: ant.cor, descricao: ant.descricao, responsavel: ant.responsavel, inicio: fmtData(ant.inicio), fim: fmtData(ant.fim), status: ant.status || 'andamento' };
  if (b.nome !== undefined) o.nome = txt(b.nome, 80);
  if (!o.nome) return { erro: 'Dê um nome ao projeto.' };
  if (b.cor !== undefined && corOk(b.cor)) o.cor = b.cor;
  if (b.descricao !== undefined) o.descricao = txt(b.descricao, 3000);
  if (b.responsavel !== undefined) {
    o.responsavel = b.responsavel ? String(b.responsavel).toLowerCase() : null;
    if (o.responsavel) { const r = await pool.query('SELECT ativo FROM pessoas WHERE email=$1', [o.responsavel]); if (!r.rows[0] || !r.rows[0].ativo) return { erro: 'Responsável não está na equipe.' }; }
  }
  for (const k of ['inicio', 'fim']) if (b[k] !== undefined) { o[k] = dataOk(b[k]); if (o[k] === undefined) return { erro: 'Data inválida.' }; }
  if (o.inicio && o.fim && o.fim < o.inicio) return { erro: 'O fim previsto não pode ser antes do início.' };
  if (b.status !== undefined) { if (!PROJ_STATUS.includes(b.status)) return { erro: 'Situação inválida.' }; o.status = b.status; }
  return { dados: o };
}
app.get('/api/projetos', auth, async (req, res) => {
  const ac = await meusProjetos(req.email);
  const [r, m, e] = await Promise.all([pool.query('SELECT * FROM projetos ORDER BY nome'), pool.query('SELECT projeto_id, email, papel FROM projeto_membros'), pool.query('SELECT * FROM projeto_etapas ORDER BY ordem, id')]);
  res.json(r.rows.filter(p => ac.has(p.id)).map(p => ({ ...projetoOut(p), meuPapel: ac.get(p.id),
    membros: m.rows.filter(x => x.projeto_id === p.id).map(x => ({ email: x.email, papel: x.papel })),
    etapas: e.rows.filter(x => x.projeto_id === p.id).map(etapaOut) })));
});
const etapaOut = e => ({ id: e.id, nome: e.nome, ordem: e.ordem, inicio: fmtData(e.inicio), fim: fmtData(e.fim) });
const addMembro = (pid, email, papel, por) => pool.query(`INSERT INTO projeto_membros (projeto_id, email, papel, adicionado_por) VALUES ($1,$2,$3,$4)
  ON CONFLICT (projeto_id, email) DO UPDATE SET papel = CASE WHEN $3 = 'dono' THEN 'dono' ELSE projeto_membros.papel END`, [pid, email, papel, por]);
async function pessoaAtiva(e) { const r = await pool.query('SELECT ativo FROM pessoas WHERE email=$1', [String(e || '').toLowerCase()]); return !!(r.rows[0] && r.rows[0].ativo); }
app.post('/api/projetos', auth, express.json({ limit: '20kb' }), async (req, res) => {
  const v = await validaProjeto(req.body || {}, { cor: '#9d162e', status: 'andamento' }); if (v.erro) return res.status(400).json(v);
  const d = v.dados;
  const r = await pool.query('INSERT INTO projetos (nome, cor, descricao, responsavel, inicio, fim, status, criado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [d.nome, d.cor, d.descricao, d.responsavel, d.inicio, d.fim, d.status, req.email]);
  const id = r.rows[0].id;
  await addMembro(id, req.email, 'dono', req.email);
  if (d.responsavel && d.responsavel !== req.email) await addMembro(id, d.responsavel, 'dono', req.email);
  // pessoas convidadas já na criação
  for (const e of (Array.isArray(req.body.membros) ? req.body.membros : []).slice(0, 100)) {
    const em = String(e || '').toLowerCase(); if (em && em !== req.email && await pessoaAtiva(em)) await addMembro(id, em, 'membro', req.email);
  }
  res.json({ id });
});
app.put('/api/projetos/:id', auth, express.json({ limit: '20kb' }), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const r = await pool.query('SELECT * FROM projetos WHERE id=$1', [id]); const p = r.rows[0];
  const papel = p ? await papelNo(id, req.email) : null;
  if (!p || !papel) return res.status(404).json({ erro: 'Projeto não encontrado.' });
  if (papel !== 'dono') return res.status(403).json({ erro: 'Só os donos do projeto podem editá-lo.' });
  const v = await validaProjeto(req.body || {}, p); if (v.erro) return res.status(400).json(v);
  const d = v.dados;
  await pool.query('UPDATE projetos SET nome=$2, cor=$3, descricao=$4, responsavel=$5, inicio=$6, fim=$7, status=$8 WHERE id=$1',
    [id, d.nome, d.cor, d.descricao, d.responsavel, d.inicio, d.fim, d.status]);
  if (d.responsavel && d.responsavel !== p.responsavel) await addMembro(id, d.responsavel, 'dono', req.email); // responsável pelo projeto vira dono
  if (d.nome !== p.nome) for (const t of (await pool.query('SELECT id FROM tarefas WHERE projeto_id=$1', [id])).rows) agenda.tarefa(t.id); // nome do projeto aparece no evento
  res.json({ ok: true });
});
// excluir o projeto inteiro (etapas, membros e tarefas) ou só as tarefas dele (?so=tarefas). Só os donos. Não tem volta.
app.delete('/api/projetos/:id', auth, async (req, res) => {
  const id = parseInt(req.params.id, 10), papel = await papelNo(id, req.email);
  if (!papel) return res.status(404).json({ erro: 'Projeto não encontrado.' });
  if (papel !== 'dono') return res.status(403).json({ erro: 'Só os donos do projeto podem excluí-lo ou apagar as tarefas dele.' });
  const soTarefas = req.query.so === 'tarefas';
  const ts = (await pool.query('SELECT id FROM tarefas WHERE projeto_id=$1', [id])).rows.map(x => x.id);
  for (const tid of ts) { await pool.query('DELETE FROM comentarios WHERE tarefa_id=$1', [tid]); await pool.query('DELETE FROM tarefa_participantes WHERE tarefa_id=$1', [tid]); await pool.query('DELETE FROM tarefa_itens WHERE tarefa_id=$1', [tid]); }
  await pool.query('DELETE FROM tarefas WHERE projeto_id=$1', [id]);
  for (const tid of ts) agenda.tarefa(tid); // tira os eventos da agenda
  if (!soTarefas) {
    await pool.query('DELETE FROM projeto_etapas WHERE projeto_id=$1', [id]);
    await pool.query('DELETE FROM projeto_membros WHERE projeto_id=$1', [id]);
    await pool.query('DELETE FROM projetos WHERE id=$1', [id]);
  }
  console.log(soTarefas ? 'Projeto esvaziado' : 'Projeto excluído', id, 'por', req.email, `${ts.length} tarefas`);
  res.json({ ok: true, tarefas: ts.length });
});

// ---------- etapas do projeto ----------
function validaEtapa(b, ant) {
  const o = { nome: ant.nome, inicio: fmtData(ant.inicio), fim: fmtData(ant.fim) };
  if (b.nome !== undefined) o.nome = txt(b.nome, 80);
  if (!o.nome) return { erro: 'Dê um nome à etapa.' };
  for (const k of ['inicio', 'fim']) if (b[k] !== undefined) { o[k] = dataOk(b[k]); if (o[k] === undefined) return { erro: 'Data inválida.' }; }
  if (o.inicio && o.fim && o.fim < o.inicio) return { erro: 'O fim da etapa não pode ser antes do início.' };
  return { dados: o };
}
async function donoDoProjeto(projetoId, req, res) {
  const papel = projetoId ? await papelNo(projetoId, req.email) : null;
  if (!papel) { res.status(404).json({ erro: 'Projeto não encontrado.' }); return false; }
  if (papel !== 'dono') { res.status(403).json({ erro: 'Só os donos do projeto podem criar ou mudar as etapas.' }); return false; }
  return true;
}
app.post('/api/projetos/:id/etapas', auth, express.json({ limit: '5kb' }), async (req, res) => {
  const pid = parseInt(req.params.id, 10); if (!(await donoDoProjeto(pid, req, res))) return;
  const v = validaEtapa(req.body || {}, {}); if (v.erro) return res.status(400).json(v);
  const n = await pool.query('SELECT count(*) AS n, max(ordem) AS m FROM projeto_etapas WHERE projeto_id=$1', [pid]);
  if (+n.rows[0].n >= 30) return res.status(400).json({ erro: 'Um projeto pode ter até 30 etapas.' });
  const r = await pool.query('INSERT INTO projeto_etapas (projeto_id, nome, ordem, inicio, fim) VALUES ($1,$2,$3,$4,$5) RETURNING *', [pid, v.dados.nome, (+n.rows[0].m || 0) + 1, v.dados.inicio, v.dados.fim]);
  res.json(etapaOut(r.rows[0]));
});
// nova ordem das etapas: lista com os ids na ordem desejada
app.put('/api/projetos/:id/etapas/ordem', auth, express.json({ limit: '5kb' }), async (req, res) => {
  const pid = parseInt(req.params.id, 10); if (!(await donoDoProjeto(pid, req, res))) return;
  const ids = (Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(x => parseInt(x, 10));
  const tem = (await pool.query('SELECT id FROM projeto_etapas WHERE projeto_id=$1', [pid])).rows.map(x => x.id);
  if (ids.length !== tem.length || !tem.every(id => ids.includes(id))) return res.status(400).json({ erro: 'Lista de etapas incompleta.' });
  for (const [i, id] of ids.entries()) await pool.query('UPDATE projeto_etapas SET ordem=$2 WHERE id=$1', [id, i + 1]);
  res.json({ ok: true });
});
app.put('/api/etapas/:id', auth, express.json({ limit: '5kb' }), async (req, res) => {
  const e = (await pool.query('SELECT * FROM projeto_etapas WHERE id=$1', [parseInt(req.params.id, 10)])).rows[0];
  if (!(await donoDoProjeto(e && e.projeto_id, req, res))) return;
  const v = validaEtapa(req.body || {}, e); if (v.erro) return res.status(400).json(v);
  await pool.query('UPDATE projeto_etapas SET nome=$2, inicio=$3, fim=$4 WHERE id=$1', [e.id, v.dados.nome, v.dados.inicio, v.dados.fim]);
  res.json({ ok: true });
});
// apagar a etapa não apaga as tarefas: elas ficam no projeto, sem etapa
app.delete('/api/etapas/:id', auth, async (req, res) => {
  const e = (await pool.query('SELECT * FROM projeto_etapas WHERE id=$1', [parseInt(req.params.id, 10)])).rows[0];
  if (!(await donoDoProjeto(e && e.projeto_id, req, res))) return;
  const t = await pool.query('UPDATE tarefas SET etapa_id=NULL WHERE etapa_id=$1', [e.id]);
  await pool.query('DELETE FROM projeto_etapas WHERE id=$1', [e.id]);
  res.json({ ok: true, tarefasSemEtapa: t.rowCount || 0 });
});
// a etapa de uma tarefa tem de ser do mesmo projeto da tarefa
async function etapaDoProjeto(etapaId, projetoId) {
  if (!etapaId) return null;
  const r = await pool.query('SELECT projeto_id, nome FROM projeto_etapas WHERE id=$1', [etapaId]);
  return r.rows[0] && projetoId && r.rows[0].projeto_id === projetoId ? r.rows[0] : undefined;
}

// ---------- membros do projeto ----------
async function exigeDono(req, res) {
  const id = parseInt(req.params.id, 10), papel = await papelNo(id, req.email);
  if (!papel) { res.status(404).json({ erro: 'Projeto não encontrado.' }); return null; }
  if (papel !== 'dono') { res.status(403).json({ erro: 'Só os donos do projeto podem convidar ou remover pessoas.' }); return null; }
  return id;
}
app.post('/api/projetos/:id/membros', auth, express.json({ limit: '5kb' }), async (req, res) => {
  const id = await exigeDono(req, res); if (id == null) return;
  const email = String((req.body && req.body.email) || '').toLowerCase();
  if (!(await pessoaAtiva(email))) return res.status(400).json({ erro: 'Essa pessoa não está na equipe.' });
  await addMembro(id, email, req.body.papel === 'dono' ? 'dono' : 'membro', req.email);
  res.json({ ok: true });
});
app.put('/api/projetos/:id/membros/:email', auth, express.json({ limit: '5kb' }), async (req, res) => {
  const id = await exigeDono(req, res); if (id == null) return;
  const email = String(req.params.email).toLowerCase(), papel = req.body && req.body.papel === 'dono' ? 'dono' : 'membro';
  if (!(await papelNo(id, email))) return res.status(404).json({ erro: 'Essa pessoa não faz parte do projeto.' });
  if (papel === 'membro') { const donos = await pool.query("SELECT count(*)::int AS n FROM projeto_membros WHERE projeto_id=$1 AND papel='dono'", [id]); if (donos.rows[0].n <= 1 && (await papelNo(id, email)) === 'dono') return res.status(400).json({ erro: 'O projeto precisa ter pelo menos um dono.' }); }
  await pool.query('UPDATE projeto_membros SET papel=$3 WHERE projeto_id=$1 AND email=$2', [id, email, papel]);
  res.json({ ok: true });
});
// remove alguém (dono) ou sai do projeto (a própria pessoa). As tarefas abertas dela no projeto ficam sem responsável.
app.delete('/api/projetos/:id/membros/:email', auth, async (req, res) => {
  const id = parseInt(req.params.id, 10), email = String(req.params.email).toLowerCase();
  const meu = await papelNo(id, req.email); if (!meu) return res.status(404).json({ erro: 'Projeto não encontrado.' });
  if (email !== req.email && meu !== 'dono') return res.status(403).json({ erro: 'Só os donos do projeto podem remover pessoas.' });
  const papel = await papelNo(id, email); if (!papel) return res.status(404).json({ erro: 'Essa pessoa não faz parte do projeto.' });
  if (papel === 'dono') { const donos = await pool.query("SELECT count(*)::int AS n FROM projeto_membros WHERE projeto_id=$1 AND papel='dono'", [id]); if (donos.rows[0].n <= 1) return res.status(400).json({ erro: 'O projeto precisa ter pelo menos um dono. Passe a posse para outra pessoa antes.' }); }
  await pool.query('DELETE FROM projeto_membros WHERE projeto_id=$1 AND email=$2', [id, email]);
  // quem sai do projeto deixa de participar das tarefas cooperativas dele
  for (const x of (await pool.query('SELECT p.tarefa_id FROM tarefa_participantes p JOIN tarefas t ON t.id = p.tarefa_id WHERE t.projeto_id=$1 AND p.email=$2', [id, email])).rows) {
    await pool.query('DELETE FROM tarefa_participantes WHERE tarefa_id=$1 AND email=$2', [x.tarefa_id, email]); agenda.tarefa(x.tarefa_id);
  }
  const ts = await pool.query("SELECT id FROM tarefas WHERE projeto_id=$1 AND responsavel=$2 AND status <> 'concluida'", [id, email]);
  for (const t of ts.rows) {
    await pool.query('UPDATE tarefas SET responsavel=NULL, atualizado_em=now() WHERE id=$1', [t.id]);
    await registraEvento(t.id, req.email, `${await nomeDe(email)} saiu do projeto; a tarefa ficou sem responsável`);
    agenda.tarefa(t.id);
  }
  res.json({ ok: true, tarefasSemResponsavel: ts.rows.length });
});

// ---------- tarefas ----------
// Quem vê: tarefa de projeto, só os membros do projeto; tarefa sem projeto, só quem criou e o responsável.
// Quem pode o quê (entre quem vê):
//  - quem criou a tarefa, os donos do projeto e o gestor: editam tudo, aprovam e apagam;
//  - responsável: muda o andamento até "Aguardando aprovação" e comenta;
//  - os demais que veem: comentam.
app.get('/api/tarefas', auth, async (req, res) => {
  const [t, c, ac, pm, mi] = await Promise.all([
    pool.query('SELECT * FROM tarefas ORDER BY id DESC'),
    pool.query("SELECT tarefa_id, count(*) AS n FROM comentarios WHERE tipo='nota' GROUP BY tarefa_id"),
    meusProjetos(req.email), mapaParticipantes(), mapaItens(),
  ]);
  const n = {}; for (const x of c.rows) n[x.tarefa_id] = +x.n;
  res.json(t.rows.filter(x => veTarefa(x, req.email, ac, pm.get(x.id) || [])).map(x => tarefaOut(x, n[x.id], pm.get(x.id), mi.get(x.id))));
});

async function validaTarefa(b, parcial) {
  const out = {}, erro = m => ({ erro: m });
  if (!parcial || b.titulo !== undefined) { out.titulo = txt(b.titulo, 160); if (!out.titulo) return erro('Dê um título à tarefa.'); }
  if (b.descricao !== undefined) out.descricao = txt(b.descricao, 5000);
  if (b.responsavel !== undefined) {
    out.responsavel = b.responsavel ? String(b.responsavel).toLowerCase() : null;
    if (out.responsavel) { const r = await pool.query('SELECT ativo FROM pessoas WHERE email=$1', [out.responsavel]); if (!r.rows[0] || !r.rows[0].ativo) return erro('Responsável não está na equipe.'); }
  }
  if (b.projetoId !== undefined) {
    out.projeto_id = b.projetoId ? parseInt(b.projetoId, 10) : null;
    if (out.projeto_id) { const r = await pool.query('SELECT id FROM projetos WHERE id=$1', [out.projeto_id]); if (!r.rows[0]) return erro('Projeto não encontrado.'); }
  }
  if (b.prioridade !== undefined) { out.prioridade = parseInt(b.prioridade, 10); if (!PRIORIDADE_NOME[out.prioridade]) return erro('Prioridade inválida.'); }
  if (b.status !== undefined) { out.status = String(b.status); if (!STATUS.includes(out.status)) return erro('Situação inválida.'); }
  if (b.prazo !== undefined) { out.prazo = dataOk(b.prazo); if (out.prazo === undefined) return erro('Prazo inválido.'); }
  if (b.inicio !== undefined) { out.inicio = dataOk(b.inicio); if (out.inicio === undefined) return erro('Data de início inválida.'); }
  if (b.recorrencia !== undefined) { out.recorrencia = b.recorrencia || null; if (out.recorrencia && !RECORRENCIAS[out.recorrencia]) return erro('Recorrência inválida.'); }
  if (b.etapaId !== undefined) { out.etapa_id = b.etapaId ? parseInt(b.etapaId, 10) : null; if (b.etapaId && !Number.isInteger(out.etapa_id)) return erro('Etapa inválida.'); }
  if (b.participantes !== undefined) {
    if (!Array.isArray(b.participantes)) return erro('Participantes inválidos.');
    out.participantes = [...new Set(b.participantes.map(e => String(e || '').toLowerCase()).filter(Boolean))].slice(0, 30);
    for (const e of out.participantes) { const r = await pool.query('SELECT ativo FROM pessoas WHERE email=$1', [e]); if (!r.rows[0] || !r.rows[0].ativo) return erro(`${e} não está na equipe.`); }
  }
  return { dados: out };
}
// participantes de tarefa de projeto têm de ser membros do projeto
async function confereParticipantes(projetoId, lista, email) {
  for (const e of lista || []) { const err = await confereProjeto(projetoId, e, email); if (err) return err; }
  return null;
}

// tarefa recorrente concluída: cria a próxima ocorrência (mesmo responsável, projeto e duração), sem duplicar
async function proximaOcorrencia(t, autor) {
  if (!t.recorrencia) return null;
  const origem = t.recorrencia_de || t.id;
  const ja = await pool.query("SELECT id FROM tarefas WHERE recorrencia_de=$1 AND status <> 'concluida' AND id <> $2", [origem, t.id]);
  if (ja.rows[0]) return null;
  const ini = fmtData(t.inicio), fim = fmtData(t.prazo), base = fim || ini;
  const prazo = proximaData(base, t.recorrencia);
  const inicio = ini && fim ? somaDias(prazo, -difDias(ini, fim)) : (ini && !fim ? prazo : null);
  const novoPrazo = fim || !ini ? prazo : null;
  const r = await pool.query(`INSERT INTO tarefas (titulo, descricao, responsavel, criado_por, projeto_id, prioridade, status, inicio, prazo, recorrencia, recorrencia_de, etapa_id)
    VALUES ($1,$2,$3,$4,$5,$6,'afazer',$7,$8,$9,$10,$11) RETURNING id`, [t.titulo, t.descricao, t.responsavel, t.criado_por, t.projeto_id, t.prioridade, inicio, novoPrazo, t.recorrencia, origem, t.etapa_id || null]);
  const nid = r.rows[0].id;
  await gravaParticipantes(nid, await participantesDe(t.id)); // a próxima vez continua cooperativa
  await gravaItens(nid, (await itensDe(t.id)).map(x => x.texto)); // e com o mesmo checklist, desmarcado
  await registraEvento(nid, autor, `criou esta ocorrência da tarefa recorrente (${RECORRENCIAS[t.recorrencia].toLowerCase()}), prazo: ${brData(novoPrazo || inicio)}`);
  await registraEvento(t.id, autor, `próxima ocorrência criada para ${brData(novoPrazo || inicio)}`);
  agenda.tarefa(nid);
  return nid;
}

app.post('/api/tarefas', auth, express.json({ limit: '50kb' }), async (req, res) => {
  const v = await validaTarefa(req.body || {}, false); if (v.erro) return res.status(400).json(v);
  const d = { descricao: null, responsavel: null, projeto_id: null, prioridade: 2, status: 'afazer', inicio: null, prazo: null, recorrencia: null, etapa_id: null, ...v.dados };
  if ((await etapaDoProjeto(d.etapa_id, d.projeto_id)) === undefined) return res.status(400).json({ erro: 'Esta etapa não é do projeto escolhido.' });
  if (d.inicio && d.prazo && d.prazo < d.inicio) return res.status(400).json({ erro: 'O prazo não pode ser antes do início.' });
  const errP = await confereProjeto(d.projeto_id, d.responsavel, req.email); if (errP) return res.status(403).json({ erro: errP });
  const parts = (d.participantes || []).filter(e => e !== d.responsavel);
  const errPa = await confereParticipantes(d.projeto_id, parts, req.email); if (errPa) return res.status(403).json({ erro: errPa });
  const r = await pool.query(`INSERT INTO tarefas (titulo, descricao, responsavel, criado_por, projeto_id, prioridade, status, inicio, prazo, concluida_em, recorrencia, etapa_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [d.titulo, d.descricao, d.responsavel, req.email, d.projeto_id, d.prioridade, d.status, d.inicio, d.prazo, d.status === 'concluida' ? new Date() : null, d.recorrencia, d.etapa_id]);
  const t = r.rows[0];
  await gravaParticipantes(t.id, parts);
  const itensNovos = limpaItens(req.body && req.body.itens); if (itensNovos.length) await gravaItens(t.id, itensNovos);
  await registraEvento(t.id, req.email, `criou a tarefa (prazo: ${brData(d.prazo)}${d.recorrencia ? ', repete: ' + RECORRENCIAS[d.recorrencia].toLowerCase() : ''})`);
  if (parts.length) await registraEvento(t.id, req.email, `tarefa cooperativa com ${(await Promise.all(parts.map(nomeDe))).join(', ')}`);
  agenda.tarefa(t.id);
  if (t.status !== 'concluida') avisos.tarefaNova(t, [t.responsavel, ...parts], req.email);
  res.json(tarefaOut(t, 0, parts, await itensDe(t.id)));
});

app.put('/api/tarefas/:id', auth, express.json({ limit: '50kb' }), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const t = await tarefaVisivel(id, req);
  if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada.' });
  const v = await validaTarefa(req.body || {}, true); if (v.erro) return res.status(400).json(v);
  const d = v.dados;
  // quem aprova: quem criou a tarefa, os donos do projeto ou um gestor. Quem só é responsável leva a tarefa até "Aguardando aprovação".
  const total = req.gestor || t.criado_por === req.email || (await papelNo(t.projeto_id, req.email)) === 'dono';
  let enviadaParaAprovacao = false;
  if (!total) {
    const soStatus = Object.keys(d).every(k => k === 'status');
    const souParte = t.responsavel === req.email || (t._parts || []).includes(req.email); // responsável ou participante
    if (!(souParte && soStatus)) return res.status(403).json({ erro: 'Você só pode mudar a situação das tarefas de que participa. Prazo, responsável e participantes ficam com quem criou a tarefa ou com o gestor.' });
    if (d.status === 'concluida') { d.status = 'aguardando'; enviadaParaAprovacao = true; }
    if (t.status === 'concluida' && d.status && d.status !== 'concluida') return res.status(403).json({ erro: 'Esta tarefa já foi aprovada. Para reabrir, fale com quem criou a tarefa ou com o gestor.' });
  }
  const n = { titulo: t.titulo, descricao: t.descricao, responsavel: t.responsavel, projeto_id: t.projeto_id, prioridade: t.prioridade, status: t.status, inicio: fmtData(t.inicio), prazo: fmtData(t.prazo), recorrencia: t.recorrencia || null, etapa_id: t.etapa_id || null, ...d };
  // etapa: tem de ser do projeto; se a tarefa mudou de projeto sem escolher etapa, ela sai da etapa antiga
  let etapaNova = await etapaDoProjeto(n.etapa_id, n.projeto_id);
  if (etapaNova === undefined) { if (d.etapa_id) return res.status(400).json({ erro: 'Esta etapa não é do projeto escolhido.' }); n.etapa_id = null; etapaNova = null; }
  if (n.inicio && n.prazo && n.prazo < n.inicio) return res.status(400).json({ erro: 'O prazo não pode ser antes do início.' });
  if (d.projeto_id !== undefined || d.responsavel !== undefined) { const errP = await confereProjeto(n.projeto_id, n.responsavel, req.email); if (errP) return res.status(403).json({ erro: errP }); }
  const partsAntes = t._parts || [];
  const partsDepois = (d.participantes !== undefined ? d.participantes : partsAntes).filter(e => e !== n.responsavel).sort();
  if (d.participantes !== undefined || d.projeto_id !== undefined) { const errPa = await confereParticipantes(n.projeto_id, partsDepois, req.email); if (errPa) return res.status(403).json({ erro: errPa }); }
  const concluida_em = n.status === 'concluida' ? (t.status === 'concluida' ? t.concluida_em : new Date()) : null;
  await pool.query(`UPDATE tarefas SET titulo=$2, descricao=$3, responsavel=$4, projeto_id=$5, prioridade=$6, status=$7, inicio=$8, prazo=$9, concluida_em=$10, recorrencia=$11, etapa_id=$12, atualizado_em=now() WHERE id=$1`,
    [id, n.titulo, n.descricao, n.responsavel, n.projeto_id, n.prioridade, n.status, n.inicio, n.prazo, concluida_em, n.recorrencia, n.etapa_id]);
  if ((n.etapa_id || null) !== (t.etapa_id || null)) await registraEvento(id, req.email, etapaNova ? `moveu a tarefa para a etapa "${etapaNova.nome}"` : 'tirou a tarefa da etapa');
  // histórico do que importa para o controle
  if (n.status !== t.status) {
    if (t.origem && n.status !== 'afazer') await portal.cienteAutomatico(t.origem, req.email); // mexeu na tarefa do comunicado: leu o comunicado
    const outro = t.responsavel && t.responsavel !== req.email;
    const txtEv = t.status === 'aguardando' && n.status === 'concluida' && outro ? 'aprovou a tarefa ✅'
      : t.status === 'aguardando' && ['afazer', 'andamento'].includes(n.status) && outro ? `devolveu a tarefa para ajustes (${STATUS_NOME[n.status]})`
      : n.status === 'aguardando' ? 'terminou e enviou para aprovação'
      : `mudou a situação de "${STATUS_NOME[t.status]}" para "${STATUS_NOME[n.status]}"`;
    await registraEvento(id, req.email, txtEv);
  }
  if ((n.recorrencia || null) !== (t.recorrencia || null)) await registraEvento(id, req.email, n.recorrencia ? `passou a repetir: ${RECORRENCIAS[n.recorrencia].toLowerCase()}` : 'deixou de repetir');
  let proxima = null;
  if (n.status === 'concluida' && t.status !== 'concluida') proxima = await proximaOcorrencia({ ...t, ...n, id }, req.email);
  if (n.prazo !== fmtData(t.prazo)) await registraEvento(id, req.email, `mudou o prazo de ${brData(fmtData(t.prazo))} para ${brData(n.prazo)}`);
  if (n.responsavel !== t.responsavel) { await registraEvento(id, req.email, `passou a tarefa de ${await nomeDe(t.responsavel)} para ${await nomeDe(n.responsavel)}`); if (n.status !== 'concluida') avisos.tarefaNova({ id, titulo: n.titulo, prazo: n.prazo }, [n.responsavel], req.email); }
  if (n.prioridade !== t.prioridade) await registraEvento(id, req.email, `mudou a prioridade para ${PRIORIDADE_NOME[n.prioridade]}`);
  if (partsDepois.join(',') !== partsAntes.join(',')) {
    await gravaParticipantes(id, partsDepois);
    const entrou = partsDepois.filter(e => !partsAntes.includes(e)), saiu = partsAntes.filter(e => !partsDepois.includes(e));
    if (entrou.length) { await registraEvento(id, req.email, `adicionou como participante: ${(await Promise.all(entrou.map(nomeDe))).join(', ')}`); if (n.status !== 'concluida') avisos.tarefaNova({ id, titulo: n.titulo, prazo: n.prazo }, entrou, req.email); }
    if (saiu.length) await registraEvento(id, req.email, `tirou dos participantes: ${(await Promise.all(saiu.map(nomeDe))).join(', ')}`);
  }
  agenda.tarefa(id);
  const r2 = await pool.query('SELECT * FROM tarefas WHERE id=$1', [id]);
  res.json({ ...tarefaOut(r2.rows[0], 0, await participantesDe(id), await itensDe(id)), enviadaParaAprovacao, proximaOcorrencia: proxima });
});

app.delete('/api/tarefas/:id', auth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const t = await tarefaVisivel(id, req);
  if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada.' });
  if (!req.gestor && t.criado_por !== req.email && (await papelNo(t.projeto_id, req.email)) !== 'dono') return res.status(403).json({ erro: 'Só quem criou a tarefa, o dono do projeto ou um gestor pode apagá-la.' });
  await pool.query('DELETE FROM comentarios WHERE tarefa_id=$1', [id]);
  await pool.query('DELETE FROM tarefa_participantes WHERE tarefa_id=$1', [id]);
  await pool.query('DELETE FROM tarefa_itens WHERE tarefa_id=$1', [id]);
  await pool.query('DELETE FROM tarefas WHERE id=$1', [id]);
  agenda.tarefa(id); // apaga o evento da agenda
  res.json({ ok: true });
});

// ---------- checklist da tarefa ----------
// Marcar e desmarcar: quem faz a tarefa (responsável, participantes) e quem pode tudo nela. Criar, renomear e tirar itens: quem criou a tarefa, o dono do projeto ou um gestor.
// Ao marcar o primeiro item, a tarefa passa a "Fazendo"; quando quem faz marca o último, ela vai para "Aguardando aprovação" de quem pediu.
const podeTudoNa = async (t, req) => req.gestor || t.criado_por === req.email || (await papelNo(t.projeto_id, req.email)) === 'dono';
async function respostaItens(id) { const t = (await pool.query('SELECT status FROM tarefas WHERE id=$1', [id])).rows[0]; return { itens: (await itensDe(id)).map(itemOut), status: t ? t.status : null }; }
app.post('/api/tarefas/:id/itens', auth, express.json({ limit: '10kb' }), async (req, res) => {
  const id = parseInt(req.params.id, 10), t = await tarefaVisivel(id, req); if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada.' });
  if (!(await podeTudoNa(t, req))) return res.status(403).json({ erro: 'Só quem criou a tarefa, o dono do projeto ou um gestor monta o checklist.' });
  const novos = limpaItens(Array.isArray(req.body && req.body.itens) ? req.body.itens : [req.body && req.body.texto]); if (!novos.length) return res.status(400).json({ erro: 'Escreva o item.' });
  if ((await itensDe(id)).length + novos.length > 50) return res.status(400).json({ erro: 'Um checklist pode ter até 50 itens.' });
  await gravaItens(id, novos);
  await registraEvento(id, req.email, novos.length === 1 ? `incluiu no checklist: "${novos[0]}"` : `incluiu ${novos.length} itens no checklist`);
  if (t.status === 'aguardando') await pool.query("UPDATE tarefas SET status='andamento', atualizado_em=now() WHERE id=$1", [id]); // item novo reabre o que estava para aprovar
  res.json(await respostaItens(id));
});
app.put('/api/tarefas/:id/itens/:item', auth, express.json({ limit: '10kb' }), async (req, res) => {
  const id = parseInt(req.params.id, 10), t = await tarefaVisivel(id, req); if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada.' });
  const it = (await pool.query('SELECT * FROM tarefa_itens WHERE id=$1 AND tarefa_id=$2', [parseInt(req.params.item, 10), id])).rows[0]; if (!it) return res.status(404).json({ erro: 'Item não encontrado.' });
  const b = req.body || {}, total = await podeTudoNa(t, req), parte = t.responsavel === req.email || (t._parts || []).includes(req.email);
  if (b.texto !== undefined) {
    if (!total) return res.status(403).json({ erro: 'Só quem criou a tarefa muda o texto dos itens.' });
    const tx = limpaItens([b.texto])[0]; if (!tx) return res.status(400).json({ erro: 'Escreva o item.' });
    await pool.query('UPDATE tarefa_itens SET texto=$2 WHERE id=$1', [it.id, tx]);
  }
  if (b.feito !== undefined && !!b.feito !== !!it.feito_em) {
    if (!total && !parte) return res.status(403).json({ erro: 'Só quem faz a tarefa marca os itens do checklist.' });
    if (t.status === 'concluida' && !total) return res.status(403).json({ erro: 'Esta tarefa já foi aprovada. Para mudar o checklist, fale com quem criou a tarefa.' });
    await pool.query('UPDATE tarefa_itens SET feito_em=$2, feito_por=$3 WHERE id=$1', [it.id, b.feito ? new Date() : null, b.feito ? req.email : null]);
    await registraEvento(id, req.email, b.feito ? `✓ marcou como feito: "${it.texto}"` : `desmarcou: "${it.texto}"`);
    if (b.feito) await portal.cienteAutomatico(t.origem, req.email); // tarefa de comunicado: quem marca leu o comunicado
    const todos = await itensDe(id), feitos = todos.filter(x => x.feito_em).length;
    let novo = null;
    if (b.feito && feitos === todos.length && ['afazer', 'andamento'].includes(t.status) && !total) novo = 'aguardando';
    else if (b.feito && t.status === 'afazer') novo = 'andamento';
    else if (!b.feito && t.status === 'aguardando') novo = 'andamento';
    if (novo) {
      await pool.query('UPDATE tarefas SET status=$2, atualizado_em=now() WHERE id=$1', [id, novo]);
      if (novo === 'aguardando') await registraEvento(id, req.email, 'concluiu o checklist e enviou para aprovação');
      agenda.tarefa(id);
    } else await pool.query('UPDATE tarefas SET atualizado_em=now() WHERE id=$1', [id]);
  }
  res.json(await respostaItens(id));
});
app.delete('/api/tarefas/:id/itens/:item', auth, async (req, res) => {
  const id = parseInt(req.params.id, 10), t = await tarefaVisivel(id, req); if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada.' });
  if (!(await podeTudoNa(t, req))) return res.status(403).json({ erro: 'Só quem criou a tarefa, o dono do projeto ou um gestor tira itens do checklist.' });
  const it = (await pool.query('SELECT texto FROM tarefa_itens WHERE id=$1 AND tarefa_id=$2', [parseInt(req.params.item, 10), id])).rows[0]; if (!it) return res.status(404).json({ erro: 'Item não encontrado.' });
  await pool.query('DELETE FROM tarefa_itens WHERE id=$1', [parseInt(req.params.item, 10)]);
  await registraEvento(id, req.email, `tirou do checklist: "${it.texto}"`);
  res.json(await respostaItens(id));
});

// ---------- comentários e histórico ----------
app.get('/api/tarefas/:id/comentarios', auth, async (req, res) => {
  if (!(await tarefaVisivel(parseInt(req.params.id, 10), req))) return res.status(404).json({ erro: 'Tarefa não encontrada.' });
  const r = await pool.query('SELECT id, autor, tipo, texto, criado_em FROM comentarios WHERE tarefa_id=$1 ORDER BY id', [parseInt(req.params.id, 10)]);
  res.json(r.rows.map(c => ({ id: c.id, autor: c.autor, tipo: c.tipo, texto: c.texto, em: ms(c.criado_em) })));
});
app.post('/api/tarefas/:id/comentarios', auth, express.json({ limit: '20kb' }), async (req, res) => {
  const id = parseInt(req.params.id, 10), texto = txt(req.body && req.body.texto, 2000);
  if (!texto) return res.status(400).json({ erro: 'Escreva o comentário.' });
  if (!(await tarefaVisivel(id, req))) return res.status(404).json({ erro: 'Tarefa não encontrada.' });
  await pool.query('INSERT INTO comentarios (tarefa_id, autor, tipo, texto) VALUES ($1,$2,$3,$4)', [id, req.email, 'nota', texto]);
  await pool.query('UPDATE tarefas SET atualizado_em=now() WHERE id=$1', [id]);
  res.json({ ok: true });
});
app.delete('/api/comentarios/:id', auth, async (req, res) => {
  const r = await pool.query('SELECT autor, tipo, tarefa_id FROM comentarios WHERE id=$1', [parseInt(req.params.id, 10)]); const c = r.rows[0];
  if (!c || c.tipo !== 'nota' || !(await tarefaVisivel(c.tarefa_id, req))) return res.status(404).json({ erro: 'Comentário não encontrado.' });
  if (c.autor !== req.email && !req.gestor) return res.status(403).json({ erro: 'Sem permissão.' });
  await pool.query('DELETE FROM comentarios WHERE id=$1', [parseInt(req.params.id, 10)]);
  res.json({ ok: true });
});

// ---------- narrar (IA) ----------
// A IA devolve uma PROPOSTA; aqui ela é conferida (pessoas, projetos e datas têm de existir e ser válidos)
// e volta para a tela, onde a pessoa revisa e cria pelas rotas normais.
const usoNarrar = new Map(); // limite simples por pessoa: 30 narrações por hora
const EXEMPLO_DEV = h => ({ resumo: 'Exemplo de teste (sem chave da IA neste computador): 2 tarefas para um projeto novo.',
  projetos_novos: [{ ref: 'p1', nome: 'Projeto de exemplo', descricao: 'Criado no modo de teste', responsavel: null, inicio: h, fim: null }],
  tarefas: [
    { titulo: 'Primeira tarefa do exemplo', descricao: '', responsavel: null, projeto_id: null, projeto_novo_ref: 'p1', inicio: h, prazo: h, prioridade: 2 },
    { titulo: 'Segunda tarefa do exemplo', descricao: 'Detalhe de exemplo', responsavel: null, projeto_id: null, projeto_novo_ref: 'p1', inicio: null, prazo: null, prioridade: 3, recorrencia: 'semanal' },
  ], lembretes: [{ texto: 'Lembrete de exemplo: ligar para o fornecedor', data: h, recorrencia: null }],
  reunioes: [{ titulo: 'Reunião de exemplo', data: h, hora_inicio: '14:00', hora_fim: '15:00', convidados: [], local: null, meet: true, descricao: '' }], duvidas: ['Este é um exemplo fixo: configure ANTHROPIC_API_KEY para a IA entender a narração de verdade.'] });

app.post('/api/narrar', auth, express.json({ limit: '40kb' }), async (req, res) => {
  const texto = txt(req.body && req.body.texto, 8000);
  console.log('IA: pedido de narração', req.email, `${texto ? texto.length : 0} caracteres`); // toda tentativa fica no registro, para dar para diagnosticar
  if (!texto || texto.length < 5) return res.status(400).json({ erro: 'Narre ou escreva o que precisa ser feito.' });
  if (!ia.temChave() && !DEV) console.error('IA: narração recusada, ANTHROPIC_API_KEY não definida');
  if (!ia.temChave() && !DEV) return res.status(503).json({ erro: 'A IA ainda não foi configurada. Falta a variável ANTHROPIC_API_KEY no Railway.' });
  const agora = Date.now(), uso = (usoNarrar.get(req.email) || []).filter(t => agora - t < 3600e3);
  if (uso.length >= 30) { console.error('IA: limite de narrações por hora', req.email); return res.status(429).json({ erro: 'Muitas narrações na última hora. Espere um pouco.' }); }
  usoNarrar.set(req.email, uso.concat(agora));

  const [pp, pj, ac, mb] = await Promise.all([pool.query('SELECT * FROM pessoas WHERE ativo = true ORDER BY nome'), pool.query('SELECT * FROM projetos ORDER BY nome'), meusProjetos(req.email), pool.query('SELECT projeto_id, email FROM projeto_membros')]);
  // a IA só enxerga os projetos de quem está narrando
  const pessoas = pp.rows, projetos = pj.rows.filter(p => ac.has(p.id)).map(projetoOut).filter(p => p.ativo);
  const membrosDe = id => new Set(mb.rows.filter(x => x.projeto_id === id).map(x => x.email));
  const foco = req.body.projetoId ? projetos.find(p => p.id === parseInt(req.body.projetoId, 10)) : null;
  const hoje = hojeSP();
  const contexto = {
    hoje, dia_da_semana: new Date(hoje + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long' }),
    narrador: { email: req.email, nome: req.pessoa.nome },
    equipe: pessoas.map(p => ({ email: p.email, nome: p.nome, cargo: p.cargo || undefined, area: p.area || undefined })),
    projetos: projetos.map(p => ({ id: p.id, nome: p.nome, inicio: p.inicio || undefined, fim: p.fim || undefined, responsavel: p.responsavel || undefined, membros: [...membrosDe(p.id)] })),
    pode_criar_projetos: true, projeto_foco: foco ? { id: foco.id, nome: foco.nome } : null,
  };

  let r;
  if (!ia.temChave()) r = EXEMPLO_DEV(hoje);
  else {
    const t0 = Date.now();
    try { r = await ia.entender(texto, contexto); console.log('IA: narração entendida', req.email, `${Date.now() - t0} ms`, `${(r.tarefas || []).length} tarefas`); }
    catch (e) {
      console.error('IA: falha', req.email, `${Date.now() - t0} ms`, e.constructor && e.constructor.name, e.status || '', String(e.message || '').slice(0, 300));
      if (e.status === 422 || (e.status === 502 && !(e instanceof ia.Anthropic.APIError))) return res.status(e.status).json({ erro: e.message });
      if (e instanceof ia.Anthropic.RateLimitError) return res.status(429).json({ erro: 'A IA está ocupada agora. Tente de novo em um minuto.' });
      if (e instanceof ia.Anthropic.AuthenticationError || e instanceof ia.Anthropic.PermissionDeniedError) { console.error('IA: chave recusada', e.status); return res.status(503).json({ erro: 'A chave da IA foi recusada. Confira ANTHROPIC_API_KEY no Railway (tem de ser uma chave de API, que começa com sk-ant-api).' }); }
      if (e instanceof ia.Anthropic.BadRequestError && /credit|billing|balance/i.test(String(e.message))) return res.status(503).json({ erro: 'A conta da Anthropic está sem créditos. Adicione créditos em platform.claude.com → Billing.' });
      if (e instanceof ia.Anthropic.APIConnectionError) return res.status(504).json({ erro: 'Sem resposta da IA. Tente de novo.' });
      if (e instanceof ia.Anthropic.APIError) { console.error('IA: erro', e.status, e.message); return res.status(502).json({ erro: `A IA respondeu com erro (código ${e.status || '?'}). Tente de novo; se continuar, avise o suporte com este código.` }); }
      throw e;
    }
  }

  // confere tudo o que a IA propôs
  const emails = new Set(pessoas.map(p => p.email)), idsProj = new Set(projetos.map(p => p.id));
  const pessoaOk = e => { const x = e ? String(e).toLowerCase() : null; return x && emails.has(x) ? x : null; };
  const data = v => { const d = dataOk(v); return d === undefined ? null : d; };
  const ordena = (a, b) => (a && b && b < a ? [b, a] : [a, b]);
  const projetosNovos = (Array.isArray(r.projetos_novos) ? r.projetos_novos : []).slice(0, 5).map(p => {
    const [inicio, fim] = ordena(data(p.inicio), data(p.fim));
    return { ref: txt(p.ref, 20), nome: txt(p.nome, 80), descricao: txt(p.descricao, 3000) || '', responsavel: pessoaOk(p.responsavel), inicio, fim };
  }).filter(p => p.ref && p.nome);
  const refs = new Set(projetosNovos.map(p => p.ref));
  const tarefas = (Array.isArray(r.tarefas) ? r.tarefas : []).slice(0, 60).map(t => {
    const [inicio, prazo] = ordena(data(t.inicio), data(t.prazo));
    const pid = Number.isInteger(t.projeto_id) && idsProj.has(t.projeto_id) ? t.projeto_id : null;
    const ref = !pid && t.projeto_novo_ref && refs.has(t.projeto_novo_ref) ? t.projeto_novo_ref : null;
    return { titulo: txt(t.titulo, 160), descricao: txt(t.descricao, 5000) || '', responsavel: pessoaOk(t.responsavel), projetoId: pid, projetoNovoRef: ref,
      inicio, prazo, prioridade: [1, 2, 3, 4].includes(t.prioridade) ? t.prioridade : 2, recorrencia: RECORRENCIAS[t.recorrencia] ? t.recorrencia : null };
  }).filter(t => t.titulo);
  const duvidas = (Array.isArray(r.duvidas) ? r.duvidas : []).map(d => txt(d, 300)).filter(Boolean).slice(0, 10);
  // responsável de tarefa de projeto existente tem de ser membro dele (num projeto novo, quem for designado é convidado ao criar)
  for (const t of tarefas) if (t.projetoId && t.responsavel && !membrosDe(t.projetoId).has(t.responsavel)) {
    const p = projetos.find(x => x.id === t.projetoId), pe = pessoas.find(x => x.email === t.responsavel);
    duvidas.push(`${pe ? pe.nome : t.responsavel} não faz parte do projeto "${p ? p.nome : ''}", então "${t.titulo}" ficou sem responsável. Convide a pessoa para o projeto, se for o caso.`);
    t.responsavel = null;
  }
  const lembretes = (Array.isArray(r.lembretes) ? r.lembretes : []).slice(0, 30).map(l => ({ texto: txt(l.texto, 300), data: data(l.data), recorrencia: RECORRENCIAS[l.recorrencia] ? l.recorrencia : null })).filter(l => l.texto);
  const reunioes = (Array.isArray(r.reunioes) ? r.reunioes : []).slice(0, 10).map(x => ({
    titulo: txt(x.titulo, 200), data: data(x.data), inicio: horaOk(x.hora_inicio) ? x.hora_inicio : null, fim: horaOk(x.hora_fim) ? x.hora_fim : null,
    convidados: [...new Set((Array.isArray(x.convidados) ? x.convidados : []).map(e => String(e || '').toLowerCase()).filter(e => e && e !== req.email && (emails.has(e) || emailValido(e))))],
    local: txt(x.local, 300), meet: x.meet !== false, descricao: txt(x.descricao, 3000) || '',
  })).filter(x => x.titulo);
  res.json({ resumo: txt(r.resumo, 400) || '', projetosNovos, tarefas, lembretes, reunioes, duvidas });
});

// tratador de erro: responde em vez de derrubar o processo
app.use((err, req, res, next) => {
  const st = err && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (st === 500) console.error('erro na rota', req.method, req.path, err);
  if (res.headersSent) return next(err);
  res.status(st).json({ erro: st === 500 ? 'Erro interno. Tente de novo.' : 'Requisição inválida.' });
});
process.on('unhandledRejection', e => console.error('promessa rejeitada sem tratamento:', e));

initDb().then(() => app.listen(PORT, () => { avisos.inicia(); (function copia(n) { portal.importaDoPortal().catch(e => { portal.estado.importacao = 'falhou: ' + e.message; console.error('Portal: a cópia do portal antigo falhou:', e.message); if (n < 15) setTimeout(() => copia(n + 1), 120000).unref(); }); })(1); console.log(`Gestão de Tarefas no ar na porta ${PORT}${DEV ? ' (modo de teste: http://localhost:' + PORT + '/login)' : ''}`); })).catch(e => { console.error(e); process.exit(1); });
