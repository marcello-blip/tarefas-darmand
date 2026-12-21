// Pessoas (RH e DP; feito a partir do protótipo "Registro de equipes"): cadastro global por times (fábrica por setor; nas lojas, a loja é o setor), ocorrências do setor e de RH,
// treinamentos com prazo, movimentações entre times, avisos rápidos, PDI (plano de desenvolvimento individual) e PDL (de liderança).
// Quem vê (desde 21/12/2026): só quem o administrador liberou em Admin → Pessoas e acessos (pessoas.acesso_rh), nem o administrador é automático:
//  - 'rh': vê tudo;
//  - 'lider': só os setores e times escolhidos em Pessoas → Cadastro → Lideranças (rh_acessos.timeIds).
// A liderança nunca recebe as ocorrências de RH: só o "sinal" (advertência, suspensão ou período afastado, sem o motivo nem os detalhes).
// Os dados ficam na tabela docs, em coleções rh_*, fora da lista do portal (a rota genérica /papi/col não as entrega).
module.exports = function criaRH({ app, express, pool, auth, portal, dominio }) {
  const COLS = { funcionarios: 'rh_funcionarios', times: 'rh_times', conversas: 'rh_conversas', ocorrenciasrh: 'rh_ocorrencias', treinamentos: 'rh_treinamentos', movimentacoes: 'rh_movimentacoes', avisos: 'rh_avisos', lideres: 'rh_acessos', planos: 'rh_planos', setores: 'rh_setores', banco: 'rh_banco' };
  const UPSERT = `INSERT INTO docs(col,id,data) VALUES($1,$2,$3) ON CONFLICT (col,id) DO UPDATE SET data=EXCLUDED.data, version=docs.version+1, updated_at=now()`;
  const J = v => JSON.stringify(v);
  const leCol = async c => (await pool.query('SELECT id, data FROM docs WHERE col=$1', [c])).rows.map(r => ({ ...(r.data || {}), id: r.id }));
  const le = async (c, id) => { const r = await pool.query('SELECT data FROM docs WHERE col=$1 AND id=$2', [c, id]); return r.rows[0] ? r.rows[0].data : null; };
  const grava = (c, id, d) => pool.query(UPSERT, [c, id, J(d)]);
  const apaga = (c, id) => pool.query('DELETE FROM docs WHERE col=$1 AND id=$2', [c, id]);
  const SINAL = ['Advertência verbal', 'Advertência escrita', 'Suspensão'];
  const COM_AUTOR = new Set(['conversas', 'ocorrenciasrh', 'treinamentos', 'movimentacoes', 'avisos', 'planos', 'banco']);
  const idOk = id => /^[\w.@-]{1,120}$/.test(String(id || ''));

  // papel da pessoa no RH (null = não vê o módulo)
  async function papel(p) {
    if (!p || !p.email) return null;
    const a = await portal.acesso(p);
    if (!a.rh) return null;
    if (a.rh === 'rh') return { papel: 'rh', timeIds: [], admin: !!a.admin };
    const v = await le('rh_acessos', p.email);
    return { papel: 'lider', timeIds: v && Array.isArray(v.timeIds) ? v.timeIds.map(String) : [], admin: false };
  }
  const rauth = [auth, async (req, res, next) => {
    try { req.rh = await papel(req.pessoa); } catch (e) { console.error('rh: falha ao ler o acesso:', e.message); return res.status(500).json({ erro: 'Não consegui conferir o seu acesso.' }); }
    if (!req.rh) return res.status(403).json({ erro: 'Você não tem acesso ao RH.' });
    req.ehRH = req.rh.papel === 'rh'; next();
  }];

  // tudo o que a pessoa pode ver, de uma vez (a página recarrega a cada minuto e depois de cada gravação)
  app.get('/rapi/dados', rauth, async (req, res) => {
    const [funcs, times, conv, oc, trein, movs, avis, ac, planos, setores, banco] = await Promise.all(Object.values(COLS).map(leCol));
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
      // banco de horas do benefício de assiduidade (não é o banco de horas do ponto): a liderança só vê o da equipe dela
      banco: rh ? banco : banco.filter(b => ids.has(b.funcId)),
      lideres: {}
    };
    // lideranças: os setores vêm de rh_acessos; o papel e a liberação, do Admin (pessoas.acesso_rh)
    let lib = new Map(); try { lib = new Map((await pool.query('SELECT email, acesso_rh FROM pessoas WHERE acesso_rh IS NOT NULL')).rows.map(r => [r.email, r.acesso_rh])); } catch (e) { /* coluna ainda não criada */ }
    const lid = {};
    for (const x of ac) lid[x.id] = { papel: lib.get(x.id) === 'rh' ? 'rh' : 'lider', timeIds: x.timeIds || [], liberado: lib.has(x.id) };
    for (const [e, p] of lib) if (!lid[e]) lid[e] = { papel: p === 'rh' ? 'rh' : 'lider', timeIds: [], liberado: true };
    out.lideres = rh ? lid : lid[req.email] ? { [req.email]: lid[req.email] } : {};
    // lojas (para os times de loja: a loja é o setor)
    out.lojas = (await pool.query("SELECT id, data FROM docs WHERE col='lojas'")).rows.map(r => ({ id: r.id, nome: (r.data && r.data.nome) || r.id, ordem: (r.data && r.data.ordem) || 99 })).sort((a, b) => a.ordem - b.ordem).map(({ id, nome }) => ({ id, nome }));
    if (rh) out.rh = oc;
    else out.sinais = oc.filter(c => ids.has(c.funcId) && (SINAL.includes(c.tipo) || c.afastFim))
      .map(c => ({ id: c.id, funcId: c.funcId, tipo: c.tipo, rotulo: c.tipo === 'Atestado médico' ? 'Afastado' : c.tipo, data: c.data, dias: c.afastDias || 0, inicio: c.afastInicio || '', fim: c.afastFim || '', criadoEm: c.criadoEm }));
    // nomes de quem registrou e das lideranças
    const emails = new Set([...Object.keys(out.lideres), req.email]);
    for (const k of ['conv', 'rh', 'trein', 'movs', 'avis', 'planos', 'banco']) for (const x of out[k] || []) { if (x.autorId) emails.add(x.autorId); for (const c of [...(x.checkins || []), ...(x.atualizacoes || [])]) if (c.autorId) emails.add(c.autorId); }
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
      case 'conversas':
        if (op === 'update') return !!atual && noMeu(await le('rh_funcionarios', String(atual.funcId || ''))) && so('atualizacoes', 'situacao', 'revisarEm', 'resolvidoEm');
        return !atual && await doMeuTime(data.funcId);
      case 'treinamentos': case 'movimentacoes': return op === 'set' && !atual && await doMeuTime(data.funcId);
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
    // atualizações do acompanhamento: quem escreveu é quem está logado (as antigas ficam como estavam)
    if (col === 'conversas' && Array.isArray(novo.atualizacoes)) { const velhas = new Map(((atual && atual.atualizacoes) || []).map(x => [x.id, x])); novo.atualizacoes = novo.atualizacoes.slice(0, 200).map(x => velhas.get(x.id) || { ...x, autorId: req.email }); }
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
  const PONTUA = process.env.PONTUA_URL_TESTE || 'https://api.pontua.com.br'; // a variável de teste só existe no computador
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

  // ---------- sincronização do cadastro com o Pontua (21/12/2026) ----------
  // Traz só o básico de cada pessoa: nome, matrícula, função, setor/loja, time, admissão e situação.
  // CPF, PIS, celular e e-mail NÃO entram. Quem está em RASCUNHO no Pontua fica de fora.
  // Uma mudança de setor feita no Pessoas vale até o Pontua mudar o setor daquela pessoa.
  const nrm = x => String(x == null ? '' : x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const slg = x => nrm(x).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'x';
  const MIN = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'a', 'o']);
  const bonito = x => { x = String(x || '').trim().replace(/\s+/g, ' '); if (!x || x !== x.toUpperCase() || x.replace(/[^A-Za-zÀ-ú]/g, '').length <= 4) return x; return x.toLowerCase().split(' ').map((w, i) => i && MIN.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' '); };
  // filiais da DARMAND pelo CNPJ (tabela do usuário): 0001 é a matriz, que é a fábrica
  const FILIAL = { '05457658000140': 'fabrica', '05457658000221': 'parauapebas', '05457658000302': 'maraba', '05457658000493': 'belem', '05457658000574': 'santarem' };
  const DEP_LOJA = /^(venda|vendas|gerencia de vendas|estoque|estoquista|caixa)$/;
  const diaBelem = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  async function lojasMapa() {
    const m = {};
    for (const r of (await pool.query("SELECT id, data FROM docs WHERE col='lojas'")).rows) { const k = nrm((r.data && r.data.nome) || r.id).replace(/\s*\d+$/, ''); (m[k] = m[k] || []).push(r.id); }
    const out = {}; for (const k in m) if (m[k].length === 1) out[k] = m[k][0]; return out; // Manaus 1 e 2 ficam de fora (ambíguo)
  }
  const depNome = c => String((c.departamento && c.departamento.nome) || '').replace(/^departamento\s+/i, '').trim();
  function ondeFica(c, lojas) {
    const tax = String((c.unidadeNegocio && c.unidadeNegocio.tax) || '').replace(/\D/g, '');
    const emp = nrm(c.unidadeNegocio && c.unidadeNegocio.nome), dep = nrm(depNome(c)), turno = nrm(c.shift && c.shift.name), eq = nrm(c.equipe && c.equipe.nome);
    const cidade = t => Object.keys(lojas).find(k => (' ' + t.replace(/[^a-z0-9 ]/g, ' ') + ' ').includes(' ' + k + ' '));
    if (FILIAL[tax] === 'fabrica') return dep ? { area: 'fabrica' } : { area: 'sem' };
    const deLoja = DEP_LOJA.test(dep);
    let k = FILIAL[tax] || cidade(dep) || cidade(emp) || (deLoja ? cidade(turno) || cidade(eq) : '');
    // só Belém e Macapá têm o ponto ativo (21/12/2026): a DARMAND LTDA e a A. C. de Paula são de Macapá
    if (!k && (emp === 'darmand ltda' || /^a\.? ?c\.? de paula/.test(emp) || /a\.? ?c\.? ?de paula/.test(turno))) k = 'macapa';
    if (k && lojas[k]) return { area: 'loja', loja: lojas[k] };
    if (deLoja || !dep) return { area: 'sem' };
    return { area: 'fabrica' };
  }
  let sincronizando = false;
  async function sincronizaPontua(gravar, quem) {
    const { tok } = pontuaTok(); if (!tok) throw new Error('O token do Pontua não está configurado no servidor.');
    const r = await fetch(PONTUA + '/colaborador', { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error('O Pontua respondeu ' + r.status + '.');
    const lista = (await r.json()).colaboradores || [];
    const [funcs, setores, times, lojas] = await Promise.all([leCol(COLS.funcionarios), leCol(COLS.setores), leCol(COLS.times), lojasMapa()]);
    const lojaNome = {}; for (const x of (await pool.query("SELECT id, data FROM docs WHERE col='lojas'")).rows) lojaNome[x.id] = (x.data && x.data.nome) || x.id;
    // nome de cada setor: a grafia com acento ganha (ADMINISTRACAO e Administração viram Administração)
    const grafia = {}; for (const c of lista) { const d = bonito(depNome(c)); if (!d) continue; const k = nrm(d), ac = (d.match(/[^\x00-\x7f]/g) || []).length; if (!grafia[k] || ac > grafia[k].ac) grafia[k] = { d, ac }; }
    const res = { total: lista.length, rascunho: 0, considerados: 0, novos: 0, atualizados: 0, iguais: 0, desligados: 0, mudancasSetor: 0, semSetor: [], setoresNovos: [], timesNovos: [], porLoja: {}, porSetor: {} };
    const sPor = {}; setores.forEach(x => { sPor[nrm(x.nome)] = x.id; });
    const tPor = {}; times.forEach(t => { tPor[t.setorId + '|' + nrm(t.nome)] = t.id; });
    const porPontua = {}, porMat = {}, porNome = {}; funcs.forEach(x => { if (x.pontuaId) porPontua[x.pontuaId] = x; if (x.matricula) porMat[nrm(x.matricula)] = x; porNome[nrm(x.nome)] = x; });
    const ops = [], hoje = diaBelem(); let ordem = setores.length;
    for (const c of lista) {
      if (c.situacao === 'RASCUNHO') { res.rascunho++; continue; }
      if (c.tipoColaborador === 'API' || c.tipoColaborador === 'EXTERNO') { res.contasSistema = (res.contasSistema || 0) + 1; continue; } // contas do próprio Pontua (integração, acesso externo), não são funcionários
      res.considerados++;
      const o = ondeFica(c, lojas); let setorId = '', timeId = '';
      if (o.area === 'loja') { setorId = 'loja-' + o.loja; const n = lojaNome[o.loja] || o.loja; res.porLoja[n] = (res.porLoja[n] || 0) + 1; }
      else if (o.area === 'fabrica') {
        const nome = grafia[nrm(bonito(depNome(c)))].d, k = nrm(nome);
        setorId = sPor[k];
        if (!setorId) { setorId = 's-' + slg(nome); sPor[k] = setorId; ops.push(['setores', setorId, { nome, ordem: ++ordem, origem: 'pontua', criadoEm: Date.now() }]); res.setoresNovos.push(nome); }
        res.porSetor[nome] = (res.porSetor[nome] || 0) + 1;
        const eq = c.equipe && c.equipe.nome && !/loja/i.test(c.equipe.nome) && nrm(c.equipe.nome) !== k ? bonito(c.equipe.nome) : '';
        if (eq) { const tk = setorId + '|' + nrm(eq); timeId = tPor[tk]; if (!timeId) { timeId = 't-' + slg(setorId + '-' + eq); tPor[tk] = timeId; ops.push(['times', timeId, { nome: eq, setorId, origem: 'pontua', criadoEm: Date.now() }]); res.timesNovos.push(eq + ' (' + nome + ')'); } }
      } else res.semSetor.push([bonito(c.unidadeNegocio && c.unidadeNegocio.nome), bonito(depNome(c))].filter(Boolean).join(' · ') || 'sem empresa e departamento');
      const mat = String(c.internalRegistration || '').trim(), ativo = c.situacao === 'ATIVO' && !c.dataDemissao;
      const atual = porPontua[c.colaboradorId] || (mat && porMat[nrm(mat)]) || porNome[nrm(bonito(c.nome))];
      const novo = { nome: bonito(c.nome), matricula: mat, funcao: bonito(c.cargo && c.cargo.nome), admissao: String(c.dataAdmissao || '').slice(0, 10), status: ativo ? 'ativo' : 'inativo',
        desligadoEm: ativo ? '' : (String(c.dataDemissao || '').slice(0, 10) || (atual && atual.desligadoEm) || hoje), pontuaId: String(c.colaboradorId), pontuaSetor: setorId, pontuaTime: timeId, origem: 'pontua' };
      if (!atual) { ops.push(['funcionarios', 'p-' + slg(c.colaboradorId), { ...novo, setorId, timeId, criadoEm: Date.now() }]); res.novos++; if (!ativo) res.desligados++; continue; }
      const muda = (atual.pontuaSetor || '') !== setorId || (atual.pontuaTime || '') !== timeId || !atual.pontuaId;
      const dados = { ...atual, ...novo }; delete dados.id;
      if (muda) { dados.setorId = setorId; dados.timeId = timeId; }
      const K = ['nome', 'matricula', 'funcao', 'admissao', 'status', 'desligadoEm', 'pontuaId', 'pontuaSetor', 'pontuaTime', 'setorId', 'timeId', 'origem'];
      if (K.every(k => String(atual[k] || '') === String(dados[k] || ''))) { res.iguais++; continue; }
      if (muda && atual.setorId && setorId && (atual.setorId !== setorId || (atual.timeId || '') !== timeId)) {
        res.mudancasSetor++;
        ops.push(['movimentacoes', 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), { funcId: atual.id, funcNome: dados.nome, deSetor: atual.setorId || '', deTime: atual.timeId || '', paraSetor: setorId, paraTime: timeId, deFuncao: atual.funcao || '', paraFuncao: dados.funcao, data: hoje, regraId: 'nenhuma', regraNome: 'Sem regra de meta (sem mudança)', meta: '', fimAdaptacao: '', motivo: 'Atualizado pelo Pontua', autorizadoPor: '', autorId: quem, criadoEm: Date.now() }]);
      }
      if (atual.status !== 'inativo' && dados.status === 'inativo') res.desligados++;
      ops.push(['funcionarios', atual.id, dados]); res.atualizados++;
    }
    const sem = {}; res.semSetor.forEach(x => { sem[x] = (sem[x] || 0) + 1; }); res.semSetor = Object.entries(sem).map(([l, n]) => ({ l, n })).sort((a, b) => b.n - a.n);
    if (gravar) {
      for (const [col, id, d] of ops) await grava(COLS[col], id, d);
      await grava('rh_config', 'pontua', { em: Date.now(), dia: hoje, por: quem, res });
    }
    return res;
  }
  app.get('/rapi/pontua/status', rauth, async (req, res) => {
    if (!req.ehRH) return res.status(403).json({ erro: 'Só o RH.' });
    res.json({ configurado: !!pontuaTok().tok, ultima: await le('rh_config', 'pontua') });
  });
  app.get('/rapi/pontua/previa', rauth, async (req, res) => {
    if (!req.ehRH) return res.status(403).json({ erro: 'Só o RH.' });
    try { res.json(await sincronizaPontua(false, req.email)); } catch (e) { res.status(502).json({ erro: e.message }); }
  });
  app.post('/rapi/pontua/sincronizar', rauth, async (req, res) => {
    if (!req.ehRH) return res.status(403).json({ erro: 'Só o RH.' });
    if (sincronizando) return res.status(409).json({ erro: 'Já está atualizando. Tente de novo em um minuto.' });
    sincronizando = true;
    try { res.json(await sincronizaPontua(true, req.email)); } catch (e) { res.status(502).json({ erro: e.message }); } finally { sincronizando = false; }
  });
  // ---------- frequência (Indicadores): faltas, atrasos, horas e pontualidade, lidas do Pontua (só GET) ----------
  // Um registro por pessoa e mês em rh_frequencia (id "AAAA-MM.<funcionário>"), só com números e as datas de falta e de atraso.
  // O mês corrente vai até ontem (o dia de hoje ainda não fechou). Atualiza sozinho todo dia depois das 8h, junto com o cadastro.
  const minPontua = t => { const m = /^([+-])?(\d+):(\d{2})$/.exec(String(t || '').trim()); if (!m) return 0; const v = (+m[2]) * 60 + (+m[3]); return m[1] === '-' ? -v : v; };
  const brData = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
  const mesOk = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
  const diaAntes = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
  const fimDoMes = m => { const [a, b] = m.split('-').map(Number); return new Date(Date.UTC(a, b, 0)).toISOString().slice(0, 10); };
  let freqRodando = false;
  async function sincronizaFrequencia(mes, quem) {
    const ini = mes + '-01', ontem = diaAntes(diaBelem()), fim = fimDoMes(mes) < ontem ? fimDoMes(mes) : ontem;
    if (fim < ini) return { mes, pessoas: 0, erros: 0, aviso: 'O mês ainda não tem nenhum dia fechado.' };
    const funcs = (await leCol(COLS.funcionarios)).filter(f => f.pontuaId && (f.status !== 'inativo' || String(f.desligadoEm || '9') >= ini));
    let pessoas = 0, erros = 0, i = 0;
    const um = async f => {
      try {
        const r = await pontuaGet('/frequency/daily?collaboratorId=' + encodeURIComponent(f.pontuaId) + '&initialDate=' + brData(ini) + '&finalDate=' + brData(fim), pontuaModo || 'bearer');
        if (r.st !== 200) { erros++; return; }
        const o = JSON.parse(r.corpo), dias = Array.isArray(o.frequenciasDiarias) ? o.frequenciasDiarias : [];
        const faltas = [], atrasos = []; let faltaMin = 0, atrasoMin = 0, jornadas = 0;
        for (const d of dias) {
          const data = String(d.data || '').slice(0, 10), carga = minPontua(d.cargaHoraria), at = minPontua(d.atrasos);
          if (carga > 0) jornadas++;
          if ((d.ocorrencias || []).includes('FALTA')) { faltas.push(data); faltaMin += carga; }
          else if (at > 0) { atrasos.push([data, at]); atrasoMin += at; }
        }
        const doc = { funcId: f.id, funcNome: f.nome, mes, ini, fim, jornadas, cargaMin: minPontua(o.cargaHorariaTotal), trabMin: minPontua(o.horasTrabalhadasTotal),
          faltaDias: faltas.length, faltaMin, atrasoDias: atrasos.length, atrasoMin, extraMin: minPontua(o.horasExtrasTotal && o.horasExtrasTotal.total), saldoMin: minPontua(o.saldoTotal),
          pontualidade: parseInt(o.pontualidadeTotal, 10) || 0, faltas: faltas.sort(), atrasos: atrasos.sort((a, b) => a[0].localeCompare(b[0])), em: Date.now() };
        await grava('rh_frequencia', mes + '.' + f.id, doc); pessoas++;
      } catch (e) { erros++; }
    };
    const fila = funcs.slice();
    await Promise.all([0, 1, 2, 3].map(async () => { while (fila.length) await um(fila.shift()); }));
    const st = { mes, ini, fim, pessoas, erros, por: quem, em: Date.now(), dia: diaBelem() };
    const cfg = (await le('rh_config', 'frequencia')) || {}; cfg.meses = { ...(cfg.meses || {}), [mes]: st }; cfg.ultima = st; if (quem === 'automatico') cfg.dia = diaBelem();
    await grava('rh_config', 'frequencia', cfg);
    console.log('pontua: frequência', mes, 'lida', JSON.stringify({ pessoas, erros, de: ini, ate: fim }));
    return st;
  }
  // o que a pessoa pode ver: o RH, todos; a liderança, os do grupo dela. Junto vem a série mês a mês (para o gráfico).
  app.get('/rapi/frequencia', rauth, async (req, res) => {
    const mes = mesOk(req.query.mes) ? String(req.query.mes) : diaBelem().slice(0, 7);
    const [funcs, times, tudo, cfg] = await Promise.all([leCol(COLS.funcionarios), leCol(COLS.times), leCol('rh_frequencia'), le('rh_config', 'frequencia')]);
    const meus = new Set(req.rh.timeIds), tSet = Object.fromEntries(times.map(x => [x.id, String(x.setorId || '')]));
    const ve = new Set(funcs.filter(f => req.ehRH || meus.has(String(f.timeId || '')) || meus.has(String(f.setorId || tSet[f.timeId] || ''))).map(f => f.id));
    const meusDocs = tudo.filter(d => ve.has(d.funcId)), semPonto = new Set(funcs.filter(f => f.semPonto).map(f => f.id));
    const serie = {};
    for (const d of meusDocs.filter(x => !semPonto.has(x.funcId))) { const s = serie[d.mes] = serie[d.mes] || { mes: d.mes, cargaMin: 0, faltaMin: 0, faltaDias: 0, atrasoMin: 0, atrasoDias: 0, pessoas: 0, ids: [] }; s.cargaMin += d.cargaMin || 0; s.faltaMin += d.faltaMin || 0; s.faltaDias += d.faltaDias || 0; s.atrasoMin += d.atrasoMin || 0; s.atrasoDias += d.atrasoDias || 0; s.pessoas++; }
    res.set('Cache-Control', 'no-store').json({ mes, docs: meusDocs.filter(d => d.mes === mes), serie: Object.values(serie).map(({ ids, ...s }) => s).sort((a, b) => a.mes.localeCompare(b.mes)),
      status: cfg ? { ultima: cfg.ultima || null, mes: (cfg.meses || {})[mes] || null } : null, configurado: !!pontuaTok().tok, rodando: freqRodando });
  });
  app.post('/rapi/frequencia/atualizar', rauth, express.json(), async (req, res) => {
    if (!req.ehRH) return res.status(403).json({ erro: 'Só o RH atualiza.' });
    const mes = String((req.body && req.body.mes) || ''); if (!mesOk(mes)) return res.status(400).json({ erro: 'Mês inválido.' });
    if (!pontuaTok().tok) return res.status(503).json({ erro: 'O Pontua não está ligado (falta o token no Railway).' });
    if (freqRodando) return res.status(409).json({ erro: 'Já está lendo o Pontua. Tente de novo em um minuto.' });
    freqRodando = true;
    try { res.json(await sincronizaFrequencia(mes, req.email)); } catch (e) { res.status(502).json({ erro: e.message }); } finally { freqRodando = false; }
  });
  // todo dia, a partir das 8h de Belém, uma vez por dia (só quando o token existe)
  setInterval(async () => {
    try {
      if (sincronizando || !pontuaTok().tok || new Date(Date.now() - 3 * 3600e3).getUTCHours() < 8) return;
      const u = await le('rh_config', 'pontua'); if (u && u.dia === diaBelem()) return;
      sincronizando = true; const r = await sincronizaPontua(true, 'automatico');
      console.log('pontua: cadastro atualizado', JSON.stringify({ novos: r.novos, atualizados: r.atualizados, desligados: r.desligados }));
    } catch (e) { console.error('pontua: falha na atualização automática:', e.message); } finally { sincronizando = false; }
  }, 20 * 60 * 1000).unref();
  // frequência do mês (e a do mês anterior nos 5 primeiros dias, para fechar): depois que o cadastro do dia foi lido
  setInterval(async () => {
    try {
      if (freqRodando || sincronizando || !pontuaTok().tok || new Date(Date.now() - 3 * 3600e3).getUTCHours() < 8) return;
      const c = await le('rh_config', 'frequencia'); if (c && c.dia === diaBelem()) return;
      const u = await le('rh_config', 'pontua'); if (!u || u.dia !== diaBelem()) return;
      freqRodando = true;
      const hoje = diaBelem(), mes = hoje.slice(0, 7), [a, b] = mes.split('-').map(Number);
      if (+hoje.slice(8) <= 5) await sincronizaFrequencia(b === 1 ? (a - 1) + '-12' : a + '-' + String(b - 1).padStart(2, '0'), 'automatico');
      await sincronizaFrequencia(mes, 'automatico');
      const c2 = (await le('rh_config', 'frequencia')) || {}; c2.dia = diaBelem(); await grava('rh_config', 'frequencia', c2);
    } catch (e) { console.error('pontua: falha na leitura da frequência:', e.message); } finally { freqRodando = false; }
  }, 20 * 60 * 1000).unref();
  return { papel };
};
