// Pessoas (RH e DP; feito a partir do protótipo "Registro de equipes"): cadastro global por times (fábrica por setor; nas lojas, a loja é o setor), ocorrências do setor e de RH,
// treinamentos com prazo, movimentações entre times, avisos rápidos, PDI (plano de desenvolvimento individual) e PDL (de liderança).
// Quem vê:
//  - administradores: sempre o RH completo;
//  - quem o RH vincular em rh_acessos: papel 'rh' (vê tudo; só um administrador dá esse papel) ou 'lider' (só os times dele).
// A liderança nunca recebe as ocorrências de RH: só o "sinal" (advertência, suspensão ou período afastado, sem o motivo nem os detalhes).
// Os dados ficam na tabela docs, em coleções rh_*, fora da lista do portal (a rota genérica /papi/col não as entrega).
module.exports = function criaRH({ app, express, pool, auth, portal, dominio }) {
  const COLS = { funcionarios: 'rh_funcionarios', times: 'rh_times', conversas: 'rh_conversas', ocorrenciasrh: 'rh_ocorrencias', treinamentos: 'rh_treinamentos', movimentacoes: 'rh_movimentacoes', avisos: 'rh_avisos', lideres: 'rh_acessos', planos: 'rh_planos', setores: 'rh_setores' };
  const UPSERT = `INSERT INTO docs(col,id,data) VALUES($1,$2,$3) ON CONFLICT (col,id) DO UPDATE SET data=EXCLUDED.data, version=docs.version+1, updated_at=now()`;
  const J = v => JSON.stringify(v);
  const leCol = async c => (await pool.query('SELECT id, data FROM docs WHERE col=$1', [c])).rows.map(r => ({ ...(r.data || {}), id: r.id }));
  const le = async (c, id) => { const r = await pool.query('SELECT data FROM docs WHERE col=$1 AND id=$2', [c, id]); return r.rows[0] ? r.rows[0].data : null; };
  const grava = (c, id, d) => pool.query(UPSERT, [c, id, J(d)]);
  const apaga = (c, id) => pool.query('DELETE FROM docs WHERE col=$1 AND id=$2', [c, id]);
  const SINAL = ['Advertência verbal', 'Advertência escrita', 'Suspensão'];
  const COM_AUTOR = new Set(['conversas', 'ocorrenciasrh', 'treinamentos', 'movimentacoes', 'avisos', 'planos']);
  const idOk = id => /^[\w.@-]{1,120}$/.test(String(id || ''));

  // papel da pessoa no RH (null = não vê o módulo)
  async function papel(p) {
    if (!p || !p.email) return null;
    const a = await portal.acesso(p);
    if (a.admin) return { papel: 'rh', timeIds: [], admin: true };
    const v = await le('rh_acessos', p.email);
    if (!v) return null;
    return { papel: v.papel === 'rh' ? 'rh' : 'lider', timeIds: Array.isArray(v.timeIds) ? v.timeIds.map(String) : [], admin: false };
  }
  const rauth = [auth, async (req, res, next) => {
    try { req.rh = await papel(req.pessoa); } catch (e) { console.error('rh: falha ao ler o acesso:', e.message); return res.status(500).json({ erro: 'Não consegui conferir o seu acesso.' }); }
    if (!req.rh) return res.status(403).json({ erro: 'Você não tem acesso ao RH.' });
    req.ehRH = req.rh.papel === 'rh'; next();
  }];

  // tudo o que a pessoa pode ver, de uma vez (a página recarrega a cada minuto e depois de cada gravação)
  app.get('/rapi/dados', rauth, async (req, res) => {
    const [funcs, times, conv, oc, trein, movs, avis, ac, planos, setores] = await Promise.all(Object.values(COLS).map(leCol));
    // a liderança vê os setores e os times liberados para ela (quem tem o setor vê também os times de dentro dele)
    const rh = req.ehRH, meus = new Set(req.rh.timeIds), tSet = Object.fromEntries(times.map(x => [x.id, String(x.setorId || '')]));
    const noMeu = f => meus.has(String(f.timeId || '')) || meus.has(String(f.setorId || tSet[f.timeId] || ''));
    const fv = rh ? funcs : funcs.filter(noMeu);
    const ids = new Set(fv.map(f => f.id));
    const out = {
      me: { id: req.email, papel: req.rh.papel, timeIds: req.rh.timeIds, admin: req.rh.admin },
      funcs: fv, times, setores,
      conv: rh ? conv : conv.filter(c => ids.has(c.funcId)),
      trein: rh ? trein : trein.filter(t => ids.has(t.funcId)),
      movs: rh ? movs : movs.filter(m => ids.has(m.funcId) || meus.has(m.deTime) || meus.has(m.paraTime) || meus.has(m.deSetor) || meus.has(m.paraSetor)),
      avis: rh ? avis : avis.filter(a => a.timeId === 'todos' || meus.has(a.timeId) || meus.has(tSet[a.timeId] || '')),
      planos: rh ? planos : planos.filter(p => p.tipo !== 'pdl' && ids.has(p.funcId)),
      lideres: Object.fromEntries((rh ? ac : ac.filter(x => x.id === req.email)).map(x => [x.id, { papel: x.papel === 'rh' ? 'rh' : 'lider', timeIds: x.timeIds || [] }]))
    };
    // lojas (para os times de loja: a loja é o setor)
    out.lojas = (await pool.query("SELECT id, data FROM docs WHERE col='lojas'")).rows.map(r => ({ id: r.id, nome: (r.data && r.data.nome) || r.id, ordem: (r.data && r.data.ordem) || 99 })).sort((a, b) => a.ordem - b.ordem).map(({ id, nome }) => ({ id, nome }));
    if (rh) out.rh = oc;
    else out.sinais = oc.filter(c => ids.has(c.funcId) && (SINAL.includes(c.tipo) || c.afastFim))
      .map(c => ({ id: c.id, funcId: c.funcId, tipo: c.tipo, rotulo: c.tipo === 'Atestado médico' ? 'Afastado' : c.tipo, data: c.data, dias: c.afastDias || 0, inicio: c.afastInicio || '', fim: c.afastFim || '', criadoEm: c.criadoEm }));
    // nomes de quem registrou e das lideranças
    const emails = new Set([...Object.keys(out.lideres), req.email]);
    for (const k of ['conv', 'rh', 'trein', 'movs', 'avis', 'planos']) for (const x of out[k] || []) { if (x.autorId) emails.add(x.autorId); for (const c of x.checkins || []) if (c.autorId) emails.add(c.autorId); }
    const r = await pool.query('SELECT email, nome FROM pessoas');
    out.nomes = Object.fromEntries(r.rows.filter(x => emails.has(x.email)).map(x => [x.email, x.nome || x.email]));
    res.set('Cache-Control', 'no-store').json(out);
  });

  // o que a liderança pode gravar (o RH grava tudo; dar o papel de RH só o administrador)
  async function pode(req, col, op, data, atual) {
    if (col === 'lideres') return req.ehRH && (data.papel !== 'rh' || req.rh.admin) && (!atual || atual.papel !== 'rh' || req.rh.admin);
    if (req.ehRH) return true;
    const meus = new Set(req.rh.timeIds), tSet = Object.fromEntries((await leCol(COLS.times)).map(x => [x.id, String(x.setorId || '')]));
    const noMeu = f => !!f && (meus.has(String(f.timeId || '')) || meus.has(String(f.setorId || tSet[f.timeId] || '')));
    const doMeuTime = async fid => noMeu(fid && await le('rh_funcionarios', String(fid)));
    const so = (...ks) => Object.keys(data).every(k => ks.includes(k));
    switch (col) {
      case 'conversas': case 'treinamentos': case 'movimentacoes': return op === 'set' && !atual && await doMeuTime(data.funcId);
      case 'funcionarios': return op === 'update' && !!atual && noMeu(atual) && so('timeId', 'setorId', 'funcao');
      case 'avisos': { const doGrupo = id => meus.has(String(id || '')) || meus.has(tSet[id] || '');
      return op === 'set' ? !atual && doGrupo(data.timeId) : !!atual && (atual.timeId === 'todos' || doGrupo(atual.timeId)) && so('status'); }
      case 'planos':
        if (op === 'set') return data.tipo === 'pdi' && await doMeuTime(data.funcId) && (!atual || (atual.tipo === 'pdi' && await doMeuTime(atual.funcId)));
        return !!atual && atual.tipo === 'pdi' && await doMeuTime(atual.funcId) && !('tipo' in data) && !('funcId' in data);
      default: return false;
    }
  }
  async function aplica(req, { op, col, id, data }) {
    if (!COLS[col] || !idOk(id) || !['set', 'update'].includes(op) || !data || typeof data !== 'object' || Array.isArray(data)) return { erro: 'Pedido inválido.', st: 400 };
    const c = COLS[col], atual = await le(c, id);
    if (op === 'update' && !atual) return { erro: 'Registro não encontrado.', st: 404 };
    if (!(await pode(req, col, op, data, atual))) return { erro: 'Sem permissão para isso.', st: 403 };
    let novo = op === 'update' ? { ...atual, ...data } : { ...data };
    // quem registrou é sempre quem está logado (no registro novo) ou o autor original
    if (COM_AUTOR.has(col)) { novo.autorId = atual && atual.autorId ? atual.autorId : req.email; novo.criadoEm = (atual && atual.criadoEm) || +novo.criadoEm || Date.now(); }
    if (col === 'planos' && Array.isArray(novo.checkins)) novo.checkins = novo.checkins.map(x => ({ ...x, autorId: x.autorId || req.email }));
    if (col === 'lideres') { novo = { papel: data.papel === 'rh' ? 'rh' : 'lider', timeIds: (Array.isArray(data.timeIds) ? data.timeIds : []).map(String).slice(0, 100), por: req.email, criadoEm: (atual && atual.criadoEm) || Date.now() }; }
    if (J(novo).length > 200000) return { erro: 'Registro grande demais.', st: 400 };
    await grava(c, id, novo);
    return { ok: true };
  }
  // anexos (atestado, foto, PDF): o arquivo fica guardado à parte (rh_anexos) e o registro leva só nome, tipo e número.
  // Quem abre: o RH; a liderança abre os dos funcionários dela (menos os das ocorrências de RH, que são sigilosos) e os que ela mesma enviou.
  const ANEXO_TIPOS = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf)$/;
  async function veFunc(req, fid) {
    if (req.ehRH) return true;
    const f = fid && await le(COLS.funcionarios, String(fid)); if (!f) return false;
    const meus = new Set(req.rh.timeIds), t = f.timeId && await le(COLS.times, String(f.timeId));
    return meus.has(String(f.timeId || '')) || meus.has(String(f.setorId || (t && t.setorId) || ''));
  }
  app.post('/rapi/anexo', rauth, express.json({ limit: '12mb' }), async (req, res) => {
    const b = req.body || {}, funcId = String(b.funcId || ''), tipo = String(b.tipo || ''), dados = String(b.dados || '');
    if (!ANEXO_TIPOS.test(tipo) || !dados) return res.status(400).json({ erro: 'Envie uma foto ou um PDF.' });
    const tam = Buffer.byteLength(dados, 'base64');
    if (!tam || tam > 8 * 1024 * 1024) return res.status(400).json({ erro: 'Arquivo grande demais (até 8 MB).' });
    if (b.rh && !req.ehRH) return res.status(403).json({ erro: 'Sem permissão para isso.' });
    if (funcId && !(await veFunc(req, funcId))) return res.status(403).json({ erro: 'Esse funcionário não é da sua equipe.' });
    const id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), nome = String(b.nome || 'arquivo').slice(0, 120);
    await grava('rh_anexos', id, { funcId, nome, tipo, tam, dados, sigilo: !!b.rh, autorId: req.email, criadoEm: Date.now() });
    res.json({ id, nome, tipo, tam });
  });
  app.get('/rapi/anexo/:id', rauth, async (req, res) => {
    if (!idOk(req.params.id)) return res.status(400).end();
    const a = await le('rh_anexos', req.params.id); if (!a) return res.status(404).send('Anexo não encontrado.');
    if (!req.ehRH && a.autorId !== req.email && (a.sigilo || !a.funcId || !(await veFunc(req, a.funcId)))) return res.status(403).send('Sem acesso a este anexo.');
    res.set({ 'Content-Type': a.tipo, 'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(a.nome || 'arquivo'), 'Cache-Control': 'private, max-age=3600' });
    res.send(Buffer.from(a.dados || '', 'base64'));
  });
  app.post('/rapi/doc/:col/:id', rauth, express.json({ limit: '250kb' }), async (req, res) => {
    const b = req.body || {}, r = await aplica(req, { op: b.op, col: req.params.col, id: req.params.id, data: b.data });
    res.status(r.st || 200).json(r.ok ? { ok: true } : { erro: r.erro });
  });
  // importação da planilha (só o RH): vários registros num pedido só
  app.post('/rapi/lote', rauth, express.json({ limit: '5mb' }), async (req, res) => {
    if (!req.ehRH) return res.status(403).json({ erro: 'Só o RH importa planilhas.' });
    const ops = Array.isArray(req.body && req.body.ops) ? req.body.ops.slice(0, 3000) : [];
    let feitos = 0, falhas = 0;
    for (const o of ops) { try { const r = await aplica(req, o || {}); if (r.ok) feitos++; else falhas++; } catch (e) { falhas++; } }
    res.json({ feitos, falhas });
  });
  app.delete('/rapi/doc/:col/:id', rauth, async (req, res) => {
    const { col, id } = req.params; if (!COLS[col] || !idOk(id)) return res.status(400).json({ erro: 'Pedido inválido.' });
    if (!req.ehRH) return res.status(403).json({ erro: 'Só o RH exclui registros.' });
    if (col === 'lideres') { const a = await le(COLS.lideres, id); if (a && a.papel === 'rh' && !req.rh.admin) return res.status(403).json({ erro: 'Só o administrador tira o acesso de RH.' }); }
    await apaga(COLS[col], id);
    res.json({ ok: true });
  });
  // busca de pessoas para vincular como liderança ou RH (um e-mail completo da empresa vale antes do primeiro acesso)
  app.get('/rapi/pessoas', rauth, async (req, res) => {
    if (!req.ehRH) return res.json([]);
    const q = String(req.query.q || '').trim().toLowerCase();
    const r = await pool.query('SELECT email, nome FROM pessoas WHERE ativo = true');
    const out = r.rows.filter(x => !q || x.email.toLowerCase().includes(q) || String(x.nome || '').toLowerCase().includes(q)).slice(0, 10).map(x => ({ id: x.email, name: `${x.nome || x.email} (${x.email})` }));
    if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(q) && q.endsWith('@' + dominio) && !out.some(x => x.id === q)) out.unshift({ id: q, name: q + ' (ainda não entrou)' });
    res.json(out);
  });

  // Pontua (sistema de ponto): o token fica numa variável do Railway com PONTUA no nome; aqui só se CONSULTA (GET), nunca se altera nada lá.
  // Só o administrador chama. O token nunca aparece nas respostas.
  const PONTUA = 'https://api.pontua.com.br';
  const pontuaTok = () => { const k = Object.keys(process.env).filter(x => /pontua/i.test(x) && String(process.env[x] || '').trim()).sort(); return { nomes: k, tok: k.length ? String(process.env[k[0]]).trim() : '' }; };
  const MODOS = { bearer: t => ({ Authorization: 'Bearer ' + t }), puro: t => ({ Authorization: t }), xapikey: t => ({ 'x-api-key': t }), token: t => ({ token: t }), xaccess: t => ({ 'x-access-token': t }) };
  let pontuaModo = null;
  const tira = (txt, tok) => tok ? String(txt).split(tok).join('***') : String(txt);
  async function pontuaGet(p, modo) {
    const { tok } = pontuaTok(); const u = new URL(p, PONTUA); if (u.origin !== PONTUA) throw new Error('endereço fora do Pontua');
    const r = await fetch(u, { headers: { Accept: 'application/json, text/html;q=0.9, */*;q=0.5', ...MODOS[modo](tok) }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    return { st: r.status, tipo: r.headers.get('content-type') || '', corpo: tira(await r.text(), tok) };
  }
  const soAdmin = (req, res, next) => req.rh && req.rh.admin ? next() : res.status(403).json({ erro: 'Só administradores.' });
  app.get('/rapi/pontua/teste', rauth, soAdmin, async (req, res) => {
    const { nomes, tok } = pontuaTok();
    if (!tok) return res.json({ ok: false, variaveis: nomes, erro: 'Nenhuma variável com PONTUA no nome (com valor) no servidor.' });
    const tentativas = {};
    for (const m of Object.keys(MODOS)) { try { const r = await pontuaGet('/reference', m); tentativas[m] = { st: r.st, tipo: r.tipo, inicio: r.corpo.slice(0, 200) }; if (!pontuaModo && r.st >= 200 && r.st < 300) pontuaModo = m; } catch (e) { tentativas[m] = { erro: e.message }; } }
    res.json({ ok: !!pontuaModo, variaveis: nomes, usada: nomes[0], tamanho: tok.length, modo: pontuaModo, tentativas });
  });
  // leitura livre de um caminho da API (só GET), para conhecer a documentação e os dados antes de montar a sincronização
  app.get('/rapi/pontua/get', rauth, soAdmin, async (req, res) => {
    const p = String(req.query.p || '/reference'); if (!p.startsWith('/')) return res.status(400).json({ erro: 'Caminho inválido.' });
    try { const r = await pontuaGet(p, String(req.query.modo || pontuaModo || 'bearer') in MODOS ? String(req.query.modo || pontuaModo || 'bearer') : 'bearer'); res.status(200).set('Cache-Control', 'no-store').json({ st: r.st, tipo: r.tipo, tamanho: r.corpo.length, corpo: r.corpo.slice(0, 1500000) }); }
    catch (e) { res.status(502).json({ erro: e.message }); }
  });
  return { papel };
};
