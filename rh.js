// Pessoas (RH e DP; feito a partir do protótipo "Registro de equipes"): cadastro global por times (fábrica por setor; nas lojas, a loja é o setor), ocorrências do setor e de RH,
// treinamentos com prazo, movimentações entre times, avisos rápidos, PDI (plano de desenvolvimento individual) e PDL (de liderança).
// Quem vê:
//  - administradores: sempre o RH completo;
//  - quem o RH vincular em rh_acessos: papel 'rh' (vê tudo; só um administrador dá esse papel) ou 'lider' (só os times dele).
// A liderança nunca recebe as ocorrências de RH: só o "sinal" (advertência, suspensão ou período afastado, sem o motivo nem os detalhes).
// Os dados ficam na tabela docs, em coleções rh_*, fora da lista do portal (a rota genérica /papi/col não as entrega).
module.exports = function criaRH({ app, express, pool, auth, portal, dominio }) {
  const COLS = { funcionarios: 'rh_funcionarios', times: 'rh_times', conversas: 'rh_conversas', ocorrenciasrh: 'rh_ocorrencias', treinamentos: 'rh_treinamentos', movimentacoes: 'rh_movimentacoes', avisos: 'rh_avisos', lideres: 'rh_acessos', planos: 'rh_planos' };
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
    const [funcs, times, conv, oc, trein, movs, avis, ac, planos] = await Promise.all(Object.values(COLS).map(leCol));
    const rh = req.ehRH, meus = new Set(req.rh.timeIds);
    const fv = rh ? funcs : funcs.filter(f => meus.has(String(f.timeId || '')));
    const ids = new Set(fv.map(f => f.id));
    const out = {
      me: { id: req.email, papel: req.rh.papel, timeIds: req.rh.timeIds, admin: req.rh.admin },
      funcs: fv, times,
      conv: rh ? conv : conv.filter(c => ids.has(c.funcId)),
      trein: rh ? trein : trein.filter(t => ids.has(t.funcId)),
      movs: rh ? movs : movs.filter(m => ids.has(m.funcId) || meus.has(m.deTime) || meus.has(m.paraTime)),
      avis: rh ? avis : avis.filter(a => a.timeId === 'todos' || meus.has(a.timeId)),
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
    const meus = new Set(req.rh.timeIds);
    const doMeuTime = async fid => { const f = fid && await le('rh_funcionarios', String(fid)); return !!(f && meus.has(String(f.timeId || ''))); };
    const so = (...ks) => Object.keys(data).every(k => ks.includes(k));
    switch (col) {
      case 'conversas': case 'treinamentos': case 'movimentacoes': return op === 'set' && !atual && await doMeuTime(data.funcId);
      case 'funcionarios': return op === 'update' && !!atual && meus.has(String(atual.timeId || '')) && so('timeId', 'funcao');
      case 'avisos': return op === 'set' ? !atual && meus.has(String(data.timeId || '')) : !!atual && (atual.timeId === 'todos' || meus.has(atual.timeId)) && so('status');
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
  return { papel };
};
