// Atualização das vendas direto no servidor, sem depender do computador (substitui a parte "vendas" da tarefa diária do kit).
// - Busca na Omie, com a chave de cada aplicativo (variáveis OMIE_<LOJA>_KEY / _SECRET e, no Sistema 2, OMIE_<LOJA>_S2_KEY / _S2_SECRET):
//   cupons NFC-e (por data de emissão e os alterados desde ontem), NF-e de venda do mês e o cadastro de vendedores. SÓ consultas.
// - Monta os documentos "analise", "vendas" e "ecommerce" com o MESMO critério do kit (montar.ps1), validado no centavo:
//     venda da loja = cupons NFC-e não cancelados (app principal + Sistema 2) + NF-e de venda válidas
//     NF válida: não cancelada/denegada, finalidade <> 4, sem CFOP 5.929/6.929, não repetida em outra série, não autorizada para CNPJ do grupo
//     Belém (ecommerce): NF sem frete (modFrete 9) para CNPJ = venda da loja; as demais NF = e-commerce (documento separado)
// - Guarda os cupons por aplicativo e dia na tabela omie_cache (cada dia buscado substitui o guardado), para cada rodada só buscar os últimos dias.
// - A Omie é a única fonte da venda. A planilha META só CONFERE (quando chega): a diferença aparece na situação, o valor não muda.
// - Base e metas (planilhas META), estoque e movimentação continuam vindo da rodada da manhã do computador.
// - Fábrica (OMIE_FABRICA_KEY / _SECRET): documento "fabrica" com as NF-e de venda para fora do grupo; a lista de CNPJs internos vem da configuração.
// - Modo conferência (agenda "conferir"): roda nos mesmos horários, monta tudo e compara com o painel, sem gravar nem avisar no celular.
// Rodadas completas, com aviso no celular: 8h (até ontem, refaz o mês), 14h, 20h e 23h. Entre elas, rodada rápida a cada 2 minutos (só o dia de hoje e o que
// mudou na Omie), sem aviso, das 8h à meia-noite. Horário de Belém/São Paulo; só com a agenda ligada (POST /api/sync/omie {agenda:true}).
const LOJAS = [
  { id: 'santarem', env: 'SANTAREM', apps: ['santarem-82bve3he'], cnpjs: ['05457658000574'] },
  { id: 'manaus1', env: 'MANAUS1', fuso: 1, apps: ['manaus1-5z57p6w'], cnpjs: ['04794812000107'] },
  { id: 'manaus2', env: 'MANAUS2', fuso: 1, apps: ['manaus2-5z5a7dh'], cnpjs: ['04794812000298'] },
  { id: 'boa-vista', env: 'BOAVISTA', fuso: 1, apps: ['boa-5z2yrxt'], cnpjs: ['05298126000108'] },
  { id: 'parauapebas', env: 'PARAUAPEBAS', apps: ['parauapebas-82btcqq8', 'parauapebas-22kwaxo5'], cnpjs: ['05457658000221', '50510857000120'] },
  { id: 'maraba', env: 'MARABA', apps: ['maraba-82buc1u8', 'maraba-25doxbae'], cnpjs: ['05457658000302', '50581160000140'] },
  { id: 'macapa1', env: 'MACAPA', apps: ['macapa1-5z3rov0', 'macapa2-20szqrc5'], cnpjs: ['02668914000150', '50398386000100'] },
  { id: 'darmand', env: 'BELEM', apps: ['darmand-82bwfcma', 'belem2-238ednsa'], cnpjs: ['05457658000493', '50444636000109'], ecommerce: true },
];
const RAPIDA_MIN = 2; // minutos entre as rodadas rápidas
// compara dois documentos sem olhar a hora (o banco devolve as chaves em outra ordem)
const igual = (a, b) => { if (a && b && typeof a === 'object' && typeof b === 'object') { const k = new Set([...Object.keys(a), ...Object.keys(b)]); k.delete('atualizadoEm'); for (const x of k) if (!igual(a[x], b[x])) return false; return true; } return a === b; };
const FABRICA = { id: 'fabrica', env: 'FABRICA', apps: ['d-2z0vxow'], cnpjs: ['05457658000140'] };
const SLOTS = [8, 14, 20, 23];
const pad = n => String(n).padStart(2, '0');
const add = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const br = d => d.slice(8) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
const iso = s => { const m = /^(\d\d)\/(\d\d)\/(\d{4})/.exec(String(s || '')); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const dim = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
const mesAnt = m => { const x = new Date(m + '-01T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() - 1); return x.toISOString().slice(0, 7); };
const rint = x => { const f = Math.floor(x), d = x - f; return d > .5 ? f + 1 : d < .5 ? f : (f % 2 ? f + 1 : f); }; // arredonda como o [int] do PowerShell
const num = x => +x || 0;
const arred = x => rint((+x || 0) * 100) / 100; // como o [math]::Round(x, 2) do kit (empate vai para o par)
const espera = ms => new Promise(r => setTimeout(r, ms));
const nomeVar = (L, i, t) => `OMIE_${L.env}${i ? '_S2' : ''}_${t}`;

module.exports = function criaSync({ pool, grava, le, hojeSP, avisa, aoLer }) {
  const URL = (process.env.OMIE_URL || 'https://app.omie.com.br/api/v1').replace(/\/$/, '');
  const cred = (L, i) => ({ key: (process.env[nomeVar(L, i, 'KEY')] || '').trim(), secret: (process.env[nomeVar(L, i, 'SECRET')] || '').trim() });
  const temChaves = L => L.apps.every((a, i) => { const c = cred(L, i); return c.key && c.secret; });
  const horaSP = () => +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  let rodando = null;

  // ---------- guarda (cupons por dia, vendedores, configuração e situação) ----------
  const init = () => pool.query(`CREATE TABLE IF NOT EXISTS omie_cache (chave text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
  const cle = async k => { const r = await pool.query('SELECT data FROM omie_cache WHERE chave=$1', [k]); return r.rows[0] ? r.rows[0].data : null; };
  const cgrava = (k, v) => pool.query('INSERT INTO omie_cache(chave,data) VALUES($1,$2) ON CONFLICT (chave) DO UPDATE SET data=EXCLUDED.data, updated_at=now()', [k, JSON.stringify(v)]);
  const cmes = async (app, mes) => (await pool.query('SELECT chave, data FROM omie_cache WHERE chave LIKE $1', [`cup|${app}|${mes}-%`])).rows.map(r => ({ dia: r.chave.slice(-10), cupons: r.data })).sort((a, b) => a.dia < b.dia ? -1 : 1);
  // busca completa de um dia: substitui o que estava guardado. O Sistema 2 às vezes recria o cupom com outro número; juntar deixaria os dois e contaria em dobro
  // se os dois vierem juntos da Omie, a chave de acesso (f) é a mesma: fica o mais novo
  const ordem = (a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const trocaDia = (app, dia, lista) => cgrava(`cup|${app}|${dia}`, [...new Map([...lista].sort(ordem).map(o => [o.f || o.id, o])).values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // ---------- Omie ----------
  async function omie(L, i, caminho, call, param, tent = 0) {
    const c = cred(L, i); let r, t = '', j = null;
    try {
      r = await fetch(`${URL}/${caminho}/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ call, app_key: c.key, app_secret: c.secret, param: [param] }), signal: AbortSignal.timeout(120000) });
      t = await r.text(); try { j = JSON.parse(t); } catch (e) { j = null; }
    } catch (e) { if (tent < 3) { await espera(4000 * (tent + 1)); return omie(L, i, caminho, call, param, tent + 1); } throw new Error(`${L.apps[i]} ${call}: sem resposta da Omie (${e.message})`); }
    if (r.ok && j && !j.faultstring) return j;
    const msg = [c.key, c.secret].reduce((s, x) => x ? s.split(x).join('***') : s, String((j && j.faultstring) || t || 'HTTP ' + r.status)).slice(0, 240); // a chave nunca aparece em mensagem
    if (/n[ãa]o existem registros|nenhum registro/i.test(msg)) return null;                       // consulta vazia
    if (/bloquead/i.test(msg)) throw new Error(`${L.apps[i]} ${call}: ${msg}`);                    // chave bloqueada: não insiste
    const m = /aguarde\s+(\d+)\s*segundo/i.exec(msg);                                              // consumo redundante: espera o que a Omie pede
    if (tent < 3 && (m || (!j && r.status >= 500))) { await espera(m ? Math.min(+m[1] + 2, 75) * 1000 : 4000 * (tent + 1)); return omie(L, i, caminho, call, param, tent + 1); }
    throw new Error(`${L.apps[i]} ${call}: ${msg}`);
  }
  async function paginas(L, i, caminho, call, param, n) { // n = { pag, tot, lista, reg }
    const out = []; let p = 1, tp = 1, total = 0;
    do { const r = await omie(L, i, caminho, call, { ...param, [n.pag]: p }); if (!r) break; tp = +r[n.tot] || 1; if (p === 1) total = +r[n.reg] || 0; out.push(...[].concat(r[n.lista] || [])); p++; } while (p <= tp);
    return { itens: out, total };
  }
  // de qual empresa é a chave (conferido uma vez por chave): chave trocada entre empresas é recusada, para o número de uma loja nunca entrar em outra
  const donos = new Map();
  async function dono(L, i) {
    const c = cred(L, i), k = c.key + '|' + c.secret; if (donos.has(k)) return donos.get(k);
    const r = await omie(L, i, 'geral/empresas', 'ListarEmpresas', { pagina: 1, registros_por_pagina: 20, apenas_importado_api: 'N' });
    const d = [].concat((r && r.empresas_cadastro) || []).map(e => ({ cnpj: String(e.cnpj || '').replace(/\D/g, ''), nome: `${e.razao_social || ''} - ${e.cidade || ''}`.trim() }));
    donos.set(k, d); return d;
  }
  async function confereChave(L, i) {
    const d = await dono(L, i); if (d.some(e => e.cnpj === L.cnpjs[i])) return;
    throw new Error(`a chave em ${nomeVar(L, i, 'KEY')} é de outra empresa (${d.map(e => `${e.nome}, CNPJ ${e.cnpj}`).join('; ') || 'sem cadastro'}); o esperado é o CNPJ ${L.cnpjs[i]}`);
  }
  async function verifica() { const out = []; for (const L of [...LOJAS, FABRICA]) for (let i = 0; i < L.apps.length; i++) { const o = { loja: L.id, variavel: nomeVar(L, i, 'KEY') }, c = cred(L, i);
    if (!c.key || !c.secret) o.erro = 'sem chave'; else try { await confereChave(L, i); o.ok = true; } catch (e) { o.erro = String(e.message || e).slice(0, 300); } out.push(o); } return out; }
  const compacto = c => { const h = c.cabecalhoCupom || {}; return { id: String(h.nIdCupom), f: String(h.cChaveCupom || ''), d: iso(h.dDtEmissaoCupom), h: String(h.cHrEmissaoCupom || ''), v: num(h.nValorCupom), vend: String(h.idVendedor ?? ''), u: h.info ? `${h.info.dDtAlteracao} ${h.info.cHrAlteracao}` : '', k: String((h.info && h.info.cCupomCancelado) || ''),
    it: [].concat(c.itensCupom || []).map(x => ({ c: x.cCodigo, x: x.xProd, q: num(x.nQuant), v: num(x.vItem), d: num(x.vDesc), k: String(x.cCupomCancelado || '') })),
    pg: [].concat(c.pagamentosCupom || []).map(x => ({ t: x.cTipoDoc, v: num(x.nValorDocumento) })) }; };
  async function cupons(L, i, filtro, f = compacto) { // todas as páginas; se a contagem não fechar (venda entrando durante a busca), busca de novo uma vez
    const N = { pag: 'nPagina', tot: 'nTotPaginas', lista: 'cupons', reg: 'nTotRegistros' };
    for (let t = 0; ; t++) {
      const r = await paginas(L, i, 'produtos/cupomfiscalconsultar', 'CuponsFiscais', { nRegPorPagina: 100, ...filtro }, N);
      const m = new Map(r.itens.map(f).filter(c => c.id && c.d).map(c => [c.id, c]));
      if (m.size >= r.total) return [...m.values()];
      if (t) throw new Error(`${L.apps[i]}: vieram ${m.size} cupons de ${r.total}`);
      await espera(65000);
    }
  }
  const nfCompacta = n => { const ide = n.ide || {}, co = n.compl || {}, de = n.nfDestInt || {}, det = [].concat(n.det || []);
    return { id: String(co.nIdNF), teste: String(ide.tpAmb) === '2', dest: String(de.cRazao || '').trim(), data: iso(ide.dEmi), hora: String(ide.hEmi || ''), serie: String(ide.serie ?? ''), fin: String(ide.finNFe ?? ''), chave: !!co.cChaveNFe, f: String(co.cChaveNFe || ''), can: !!ide.dCan, den: ide.cDeneg === 'S',
      doc: String(de.cnpj_cpf || '').replace(/\D/g, ''), vNF: num(n.total && n.total.ICMSTot && n.total.ICMSTot.vNF), frete: String(co.cModFrete ?? ''),
      ref: det.some(d => /^[56]\.929/.test(String((d.prod && d.prod.CFOP) || ''))), itens: det.map(d => `${d.prod && d.prod.cProd}x${d.prod && d.prod.qCom}`).sort().join('|') }; };

  // NF-e de venda do período, sem as de homologação (nota de teste) e sem repetição
  async function notas(L, i, de, ate) {
    const r = await paginas(L, i, 'produtos/nfconsultar', 'ListarNF', { registros_por_pagina: 100, tpNF: '1', cApenasResumo: 'N', dEmiInicial: br(de), dEmiFinal: br(ate) }, { pag: 'pagina', tot: 'total_de_paginas', lista: 'nfCadastro', reg: 'total_de_registros' });
    return [...new Map(r.itens.map(nfCompacta).filter(n => !n.teste).map(n => [n.id, n])).values()].sort((a, b) => (a.data + a.hora) < (b.data + b.hora) ? -1 : (a.data + a.hora) > (b.data + b.hora) ? 1 : 0);
  }
  // conferência com o que já está no painel (mesmos dias) e gravação
  async function confereGrava(docs, r, ate, simula) {
    for (const d of docs) {
      const ant = await le(d.col, d.id);
      if (ant && ant.dias) for (const dd of Object.keys(d.data.dias)) { const a = ant.dias[dd], b = d.data.dias[dd]; if (!a) continue;
        for (const f of d.col === 'analise' ? ['v', 'n', 'p'] : ['v', 'n']) if (Math.abs(num(a[f]) - num(b[f])) > 0.009) { r.nDifs = (r.nDifs || 0) + 1; if (r.difs.length < 60) r.difs.push(`${d.col} ${d.id} dia ${dd} ${f}: painel ${a[f]} x servidor ${b[f]}`); } }
      if (ant && ant.dias) for (const dd of Object.keys(ant.dias)) if (!d.data.dias[dd] && num(ant.dias[dd].v) && (d.id.slice(-7) < ate.slice(0, 7) || +dd <= +ate.slice(8))) { r.nDifs = (r.nDifs || 0) + 1; if (r.difs.length < 60) r.difs.push(`${d.col} ${d.id} dia ${dd}: painel ${ant.dias[dd].v} x servidor sem venda`); }
      if (d.resumo) r.meses[d.resumo.mes] = d.resumo;
      // "vendas" é pequeno e leva a hora da atualização: grava sempre; os outros só quando mudam, para as telas abertas não baixarem tudo a cada rodada
      if (!simula && (d.col === 'vendas' || !ant || !igual(ant, d.data))) { await grava(d.col, d.id, d.data); r.gravados = (r.gravados || 0) + 1; }
    }
    r.gravados = r.gravados || 0;
    return r;
  }

  // ---------- fábrica: NF-e válidas para clientes de fora do grupo (só a diretoria vê) ----------
  async function aFabrica(ate, cfg, simula) {
    await confereChave(FABRICA, 0); const interno = (cfg.fabrica && cfg.fabrica.interno) || []; if (!interno.length) throw new Error('falta a lista de CNPJs do grupo na configuração');
    const mesAte = ate.slice(0, 7), meses = +ate.slice(8) <= 3 ? [mesAnt(mesAte), mesAte] : [mesAte];
    const nf = (await notas(FABRICA, 0, meses[0] + '-01', ate)).filter(n => !n.can && !n.den && n.fin !== '4' && !n.ref && !interno.includes(n.doc.slice(0, 8)));
    const docs = meses.map(mes => {
      const ultimo = mes === mesAte ? +ate.slice(8) : dim(mes), dias = {}; let tot = 0, qtd = 0;
      for (let d = 1; d <= ultimo; d++) { const g = nf.filter(n => n.data === `${mes}-${pad(d)}`); if (!g.length) continue;
        const cli = {}; for (const n of g) { const nm = n.dest || 'Sem nome'; cli[nm] = (cli[nm] || 0) + n.vNF; } for (const k of Object.keys(cli)) cli[k] = arred(cli[k]);
        dias[pad(d)] = { v: arred(g.reduce((t, n) => t + n.vNF, 0)), n: g.length, cli }; tot += dias[pad(d)].v; qtd += g.length; }
      return { col: 'fabrica', id: mes, data: { mes, fonte: 'Omie - NF-e de venda da fabrica (D LIMA NEIVA) para clientes de fora do grupo', ate: `${mes}-${pad(ultimo)}`, atualizadoEm: Date.now(), dias }, resumo: { mes, venda: arred(tot), notas: qtd } };
    });
    return confereGrava(docs, { meses: {}, avisos: [], difs: [] }, ate, simula);
  }

  // ---------- conferência com a planilha META da loja (vem em base/<loja>_<mes>, campo v26, quando o computador manda) ----------
  // Só compara: a venda do painel é sempre a da Omie. "atend" = atendimentos da Omie menos os da planilha: +1 com diferença igual ao valor de um cupom
  // é o sinal de venda lançada duas vezes (nas duas empresas da loja, ou em cupom e nota). Confirmada, a chave fiscal dela entra em cfg "ignora" e deixa de contar.
  // Não dá para tirar sozinho: vendas iguais no mesmo horário são comuns (out a dez/2026: 13 dos 15 pares com os mesmos produtos em até 15 min eram vendas de verdade).
  function conferePlanilha(vd, base, mes, hoje) {
    const out = [];
    for (const dd of Object.keys(vd)) { const b = base && base.dias && base.dias[dd], m = b ? arred(num(b.v26)) : 0, o = vd[dd].v; if (!(m > 0) || `${mes}-${dd}` >= hoje || Math.abs(o - m) <= 0.009) continue;
      out.push({ dia: `${dd}/${mes.slice(5)}`, omie: o, planilha: m, dif: arred(o - m), atend: vd[dd].n - num(b.c26) }); }
    return out;
  }

  // ---------- uma loja: busca, guarda e monta os documentos dos meses ----------
  // Corrida do dia: como foi o mesmo dia de 2025, minuto a minuto (uma busca por dia e por loja). Grava em hora25/<loja>:
  //   { dia, ref, v, n, m: [[minuto do dia em Brasília, vendido até ali, cupons até ali], ...] }  (blocos de 5 minutos)
  // Dia de 2025 = mesmo dia da semana (364 dias antes), como na planilha; na véspera do Natal (22 a 24/12), a mesma data. Sem venda nesse dia, tenta o vizinho.
  // O minuto é o da entrada na Omie (horário de Brasília), para comparar com a mesma espera de hoje; se entrou muito depois, vale a hora do cupom.
  const minuto = h => { const m = /^(\d\d):(\d\d)/.exec(String(h || '')); return m ? +m[1] * 60 + +m[2] : null; };
  const comEntrada = c => { const x = compacto(c), g = (c.cabecalhoCupom || {}).info || {}; return { ...x, di: iso(g.dDtInclusao), hi: String(g.cHrInclusao || '') }; };
  async function ritmo25(L, hoje) {
    const k = 'h25|' + L.id, ja = await cle(k); if (ja && ja.dia === hoje && (ja.ok || ja.falhas >= 5)) return;
    try {
      const md = hoje.slice(5), mesma = md === '02-29' ? null : `${+hoje.slice(0, 4) - 1}-${md}`, semana = add(hoje, -364);
      const cand = (['12-22', '12-23', '12-24'].includes(md) ? [mesma, semana] : [semana, mesma]).concat(add(hoje, -371)).filter(Boolean);
      let ref = cand[0], l = [];
      for (const d of cand) { l = []; const vistos = new Set();
        for (let i = 0; i < L.apps.length; i++) for (const c of await cupons(L, i, { dDtEmissaoDe: br(d), dDtEmissaoAte: br(d) }, comEntrada)) { if (String(c.k).toUpperCase() === 'S' || !(c.v > 0) || (c.f && vistos.has(c.f))) continue; if (c.f) vistos.add(c.f); l.push(c); }
        if (l.length) { ref = d; break; } }
      const por = {}, cup = {}; let v = 0, nc = 0;
      for (const c of l) { const e = minuto(c.h), g = c.di === c.d ? minuto(c.hi) : null, t = g != null && (e == null || (g >= e && g - e <= 150)) ? g : (e == null ? 18 * 60 : e + 60 * (L.fuso || 0) + 10), b = Math.min(1435, Math.ceil(t / 5) * 5); por[b] = (por[b] || 0) + c.v; cup[b] = (cup[b] || 0) + 1; }
      const m = Object.keys(por).map(Number).sort((a, b) => a - b).map(b => [b, arred(v += por[b]), nc += cup[b]]);
      await grava('hora25', L.id, { loja: L.id, dia: hoje, ref, v: arred(v), n: l.length, m });
      await cgrava(k, { dia: hoje, ok: true });
    } catch (e) { await cgrava(k, { dia: hoje, falhas: ((ja && ja.dia === hoje && ja.falhas) || 0) + 1 }); return `corrida do dia: 2025 não carregou (${String(e.message || e).slice(0, 160)})`; }
  }

  async function umaLoja(L, ate, hoje, cfg, simula, rapida) {
    const mesAte = ate.slice(0, 7), meses = new Set([mesAte]); if (+ate.slice(8) <= 3) meses.add(mesAnt(mesAte));
    const avisos = [], vendCad = [];
    for (let i = 0; i < L.apps.length; i++) await confereChave(L, i);
    if (!simula && ate === hoje) { const a = await ritmo25(L, hoje); if (a) avisos.push(a); }
    for (let i = 0; i < L.apps.length; i++) {
      const app = L.apps[i], ult = await cle('ult|' + app);
      // início da busca: do último dia já buscado menos 1 (recupera dias perdidos); mês ainda não carregado entra desde o dia 1
      let ini = add(ate, -1); if (ult && ult.ate && add(ult.ate, -1) < ini) ini = add(ult.ate, -1); if (rapida && ult && ult.ate === ate) ini = ate; if (!ult || ate < hoje) ini = [...meses].sort()[0] + '-01'; // rodada da manhã (até ontem): refaz o mês inteiro, e pega cupom apagado ou recriado
      for (const m of meses) if (!(await cle(`mes|${app}|${m}`)) && m + '-01' < ini) ini = m + '-01';
      for (let m = ini.slice(0, 7); m <= mesAte; m = add(m + '-28', 5).slice(0, 7)) meses.add(m);
      const porDia = {}; for (let d = ini; d <= ate; d = add(d, 1)) porDia[d] = [];
      for (const c of await cupons(L, i, { dDtEmissaoDe: br(ini), dDtEmissaoAte: br(ate) })) (porDia[c.d] || (porDia[c.d] = [])).push(c);
      // incluídos ou alterados desde ontem: cupom de dia anterior lançado com atraso e cancelamento tardio
      const alt = await cupons(L, i, { dDtAlteracaoDe: br(add(hoje, -1) < ate ? add(hoje, -1) : ate), dDtAlteracaoAte: br(ate) });
      const vk = 'visto|' + app, v0 = (await cle(vk)) || {}, vistos = v0.hoje === hoje ? v0.l : {}; // mudança já tratada hoje não busca o dia de novo a cada rodada
      for (const c of alt) { if (c.d in porDia || c.d > ate || (vistos[c.id] === c.u && c.u)) continue; const m = c.d.slice(0, 7); if (!meses.has(m)) { if (await cle(`mes|${app}|${m}`)) meses.add(m); else avisos.push(`cupom ${c.id} de ${br(c.d)} alterado agora: mês fora da guarda do servidor, não refeito`); }
        if (meses.has(m)) porDia[c.d] = await cupons(L, i, { dDtEmissaoDe: br(c.d), dDtEmissaoAte: br(c.d) }); } // dia anterior com mudança: busca o dia inteiro
      for (const [dia, lista] of Object.entries(porDia)) await trocaDia(app, dia, lista);
      for (let m = ini.slice(0, 7); m <= mesAte; m = add(m + '-28', 5).slice(0, 7)) if (m + '-01' >= ini) await cgrava(`mes|${app}|${m}`, { desde: ini });
      await cgrava('ult|' + app, { ate }); await cgrava(vk, { hoje, l: Object.fromEntries(alt.filter(c => c.d < ini).map(c => [c.id, c.u])) });
      // vendedores (junta com os já conhecidos: quem saiu do cadastro continua com nome)
      const vg = await cle('vend|' + app); if (rapida && vg) { vendCad.push(vg); continue; } // cadastro de vendedores: só nas rodadas completas
      const cad = (await omie(L, i, 'geral/vendedores', 'ListarVendedores', { pagina: 1, registros_por_pagina: 500 })) || {}, vm = (await cle('vend|' + app)) || {};
      for (const v of [].concat(cad.cadastro || [])) vm[String(v.codigo)] = v.nome;
      await cgrava('vend|' + app, vm); vendCad.push(vm);
    }
    const lista = [...meses].filter(m => m <= mesAte).sort();
    // NF-e de venda dos meses que serão montados
    const nfLoja = [], nfEcom = [];
    for (let i = 0; i < L.apps.length; i++) {
      const rows = await notas(L, i, lista[0] + '-01', ate), vistos = {};
      for (const n of rows) {
        let dup = false;
        if (!n.can && !n.den && n.itens) { const k = `${n.data}|${n.doc}|${n.vNF}|${n.itens}`, se = parseInt('0' + n.serie.replace(/\D/g, ''), 10); if (k in vistos && vistos[k] !== se) dup = true; else if (!(k in vistos)) vistos[k] = se; }
        const grupo = n.doc.startsWith('05457658') || n.doc.startsWith('04794812');
        if (n.can || n.den || n.fin === '4' || n.ref || dup || (grupo && n.chave) || cfg.ignora.has(n.f)) continue;
        (L.ecommerce && !(n.frete === '9' && n.doc.length === 14) ? nfEcom : nfLoja).push(n);
      }
    }
    // nomes: conferidos (configuração) > cadastro da Omie; Sistema 2 -> código do app principal
    const nomes = {}; for (const vm of vendCad) for (const [k, v] of Object.entries(vm)) if (!(k in nomes)) nomes[k] = v;
    Object.assign(nomes, (cfg.vend && cfg.vend[L.id]) || {});
    const vmap = { ...((cfg.vmap && cfg.vmap[L.id]) || {}) };
    if (L.apps.length > 1) { const porNome = {}; for (const [k, v] of Object.entries(vendCad[0])) porNome[String(v).trim().toUpperCase()] = k; for (const [k, v] of Object.entries(vendCad[1])) if (!(k in vmap)) { const n = String(v).trim().toUpperCase(); if (porNome[n]) vmap[k] = porNome[n]; } }
    const docs = [], now = Date.now();
    for (const mes of lista) {
      const ultimo = mes === mesAte ? +ate.slice(8) : dim(mes), dias = {}, vendProd = {}, usados = {}, vendUsados = {}, calCods = {}; let canc = 0, nCup = 0;
      for (let i = 0; i < L.apps.length; i++) for (const f of await cmes(L.apps[i], mes)) {
        if (+f.dia.slice(8) > ultimo) continue;
        for (const c of f.cupons) {
          if (c.f && cfg.ignora.has(c.f)) continue;
          nCup++; if (String(c.k).toUpperCase() === 'S') { canc++; continue; }
          let vid = String(c.vend); if (i > 0 && vmap[vid]) vid = String(vmap[vid]);
          const dd = c.d.slice(8), D = dias[dd] || (dias[dd] = { v: 0, n: 0, p: 0, desc: 0, pg: {}, h: {}, vend: {}, faixa: [0, 0, 0, 0, 0, 0, 0], prod: {} }), val = num(c.v); let pecas = 0, desc = 0;
          for (const it of c.it || []) {
            if (String(it.k).toUpperCase() === 'S') continue;
            const q = num(it.q), vi = num(it.v); desc += num(it.d);
            const naoPeca = ['PRD00606', 'PRD01107', 'PRD01108'].includes(String(it.c).toUpperCase()) || /^EMBALAGEM|^CAL BARRA/i.test(String(it.x || ''));
            const cal = String(it.c).toUpperCase() === 'PRD00606' || /^CAL BARRA/i.test(String(it.x || '')); // CAL BARRA: serviço, fora das peças (P.A.), mas aparece nos produtos
            if (!naoPeca) pecas += q; usados[it.c] = it.x; if (cal) calCods[it.c] = 1; if (naoPeca && !cal) continue;
            const pr = D.prod[it.c] || (D.prod[it.c] = [0, 0, 0]); pr[0] += q; pr[1] += vi; pr[2] += 1;
            const vp = vendProd[vid] || (vendProd[vid] = {}), x = vp[it.c] || (vp[it.c] = [0, 0]); x[0] += q; x[1] += vi;
          }
          D.v += val; D.n += 1; D.p += pecas; D.desc += desc;
          for (const pg of c.pg || []) D.pg[pg.t] = (D.pg[pg.t] || 0) + num(pg.v);
          const hr = String(c.h).slice(0, 2), H = D.h[hr] || (D.h[hr] = [0, 0]); H[0] += val; H[1] += 1;
          vendUsados[vid] = 1; const V = D.vend[vid] || (D.vend[vid] = [0, 0, 0, 0]); V[0] += val; V[1] += 1; V[2] += pecas; V[3] += desc;
          D.faixa[pecas <= 5 ? rint(Math.max(1, pecas)) - 1 : pecas <= 10 ? 5 : 6] += 1;
        }
      }
      const antes = (await le('analise', `${L.id}_${mes}`)) || {}, semNome = [];
      const an = { loja: L.id, mes, fonte: 'Omie - cupons NFC-e', atualizadoEm: now, vendedores: {}, produtos: {}, dias: {}, vendProd: {} };
      for (const k of Object.keys(vendUsados)) { an.vendedores[k] = nomes[k] || (antes.vendedores && !/^Vendedor \d/.test(antes.vendedores[k] || '') && antes.vendedores[k]) || `Vendedor ${k}`; if (!nomes[k]) semNome.push(k); }
      for (const k of Object.keys(usados).sort()) { const a = antes.produtos && antes.produtos[k]; an.produtos[k] = calCods[k] ? ['CAL BARRA', 'BARRA (SERVIÇO)', 'SERVIÇO'] : cfg.cat[k] || (a && a[1] !== 'SEM FAMILIA' ? a : [usados[k], 'SEM FAMILIA', '']); }
      for (const dd of Object.keys(dias).sort()) { const D = dias[dd], o = (m, f) => Object.fromEntries(Object.keys(m).map(k => [k, f(m[k])]));
        an.dias[dd] = { v: arred(D.v), n: D.n, p: D.p, desc: arred(D.desc), pg: o(D.pg, arred), h: Object.fromEntries(Object.keys(D.h).sort().map(k => [k, [arred(D.h[k][0]), D.h[k][1]]])), vend: o(D.vend, a => [arred(a[0]), a[1], a[2], arred(a[3])]), faixa: D.faixa, prod: o(D.prod, a => [a[0], arred(a[1]), a[2]]) }; }
      for (const [vid, m] of Object.entries(vendProd)) an.vendProd[vid] = Object.fromEntries(Object.entries(m).map(([k, a]) => [k, [a[0], arred(a[1])]]));
      docs.push({ col: 'analise', id: `${L.id}_${mes}`, data: an });
      // vendas = cupons + NF válidas da loja
      const vd = {}; let tot = 0;
      for (let d = 1; d <= ultimo; d++) {
        const dd = pad(d), x = an.dias[dd], dn = nfLoja.filter(n => n.data === `${mes}-${dd}`), v1 = dn.reduce((t, n) => t + n.vNF, 0); let ca = 0, di = 0, ou = 0;
        if (x) for (const [k, v] of Object.entries(x.pg)) { const K = String(k).toUpperCase(); if (K === 'CRC' || K === 'CRD') ca += v; else if (K === 'DIN') di += v; else ou += v; }
        const vx = x ? x.v : 0;
        vd[dd] = { v: arred(vx + v1), n: (x ? x.n : 0) + dn.length, ca: arred(ca), di: arred(di), ou: arred(ou + v1), cn: 0, nf: arred(v1) }; tot += vx + v1;
      }
      const vdoc = { loja: L.id, mes, fonte: 'Omie (NFC-e + NF-e + pedidos sem NF)', atualizadoEm: now, dias: vd }, base = await le('base', `${L.id}_${mes}`);
      if (base && base.meta) vdoc.meta = base.meta;
      const pl = conferePlanilha(vd, base, mes, hoje);
      docs.push({ col: 'vendas', id: `${L.id}_${mes}`, data: vdoc, resumo: { mes, venda: arred(tot), cupons: nCup - canc, cancelados: canc, semNome, planilha: pl } });
      if (L.ecommerce) { const ed = {}; for (const n of nfEcom) { if (!n.data.startsWith(mes) || +n.data.slice(8) > ultimo) continue; const e = ed[n.data.slice(8)] || (ed[n.data.slice(8)] = { v: 0, n: 0 }); e.v += n.vNF; if (n.vNF > 0) e.n++; }
        docs.push({ col: 'ecommerce', id: mes, data: { mes, fonte: 'Omie - NF-e de e-commerce do app DARMAND (Belem): com frete, ou sem frete para CPF', ate: `${mes}-${pad(ultimo)}`, atualizadoEm: now, dias: Object.fromEntries(Object.keys(ed).sort().map(k => [k, { v: arred(ed[k].v), n: ed[k].n }])) } }); }
    }
    return confereGrava(docs, { meses: {}, avisos, difs: [] }, ate, simula);
  }

  // ---------- rodada ----------
  async function roda(opt = {}) {
    if (rodando) return { erro: 'já existe uma rodada em andamento', desde: rodando };
    rodando = new Date().toISOString();
    const hoje = hojeSP(), hora = horaSP(), ate = /^\d{4}-\d\d-\d\d$/.test(opt.ate || '') ? opt.ate : hora < 11 ? add(hoje, -1) : hoje;
    const rel = { inicio: rodando, ate, simula: !!opt.simula, rapida: !!opt.rapida, lojas: {}, erros: [], semChave: [...LOJAS, FABRICA].filter(L => !temChaves(L)).map(L => L.id), gravados: 0 };
    try {
      const cfg = { vend: (await cle('cfg|vendedores')) || {}, vmap: (await cle('cfg|vendmap')) || {}, cat: (await cle('cfg|catalogo')) || {}, fabrica: await cle('cfg|fabrica'), ignora: new Set((await cle('cfg|ignora')) || []) };
      const fila = [...LOJAS, FABRICA].filter(L => temChaves(L) && (!opt.lojas || opt.lojas.includes(L.id)));
      const um = async () => { for (let L; (L = fila.shift());) { try { const r = L === FABRICA ? await aFabrica(ate, cfg, !!opt.simula) : await umaLoja(L, ate, hoje, cfg, !!opt.simula, !!opt.rapida); rel.lojas[L.id] = r; rel.gravados += r.gravados; } catch (e) { rel.erros.push(`${L.id}: ${String(e.message || e).slice(0, 320)}`); console.error('omie-sync:', L.id, e); } } };
      await Promise.all([um(), um(), um(), um()]);
      rel.fim = new Date().toISOString(); rel.segundos = Math.round((Date.now() - Date.parse(rel.inicio)) / 1000);
      await cgrava('estado', { ...((await cle('estado')) || {}), [opt.rapida ? 'rapida' : 'ultima']: rel });
      if (!opt.simula && !opt.rapida && opt.aviso !== false && avisa && (rel.gravados || rel.erros.length)) { try { rel.aviso = await avisa({ nota: rel.erros.length ? `Rodada com erro: ${rel.erros.map(e => e.split(':')[0]).join(', ')}.` : '' }); } catch (e) { rel.aviso = { erro: String(e.message || e) }; } }
      if (aoLer && !opt.simula && ate === hoje) { try { rel.corrida = await aoLer(); } catch (e) { console.error('corrida do dia:', e.message); } } // liderança da corrida do dia
      return rel;
    } finally { rodando = null; }
  }
  const situacao = async () => { const e = (await cle('estado')) || {}; return { agenda: e.agenda || false, slot: e.slot || null, rodando, lojas: [...LOJAS, FABRICA].map(L => ({ id: L.id, chaves: temChaves(L), variaveis: L.apps.flatMap((a, i) => [nomeVar(L, i, 'KEY'), nomeVar(L, i, 'SECRET')]).filter(v => !(process.env[v] || '').trim()) })), config: { vendedores: !!(await cle('cfg|vendedores')), vendmap: !!(await cle('cfg|vendmap')), catalogo: !!(await cle('cfg|catalogo')), fabrica: !!(await cle('cfg|fabrica')) }, ultima: e.ultima || null, rapida: e.rapida || null }; };
  const defineAgenda = async on => cgrava('estado', { ...((await cle('estado')) || {}), agenda: on === 'conferir' ? 'conferir' : !!on }); // false, true (grava) ou 'conferir' (só compara)
  const defineConfig = async b => { const o = {}; for (const k of ['vendedores', 'vendmap', 'catalogo', 'fabrica', 'ignora']) if (b && b[k] && typeof b[k] === 'object') { await cgrava('cfg|' + k, b[k]); o[k] = Object.keys(b[k]).length; } return o; };
  // rodada mais recente que já deveria ter acontecido: hoje às 8h, 14h, 20h ou 23h (antes das 8h, a das 23h de ontem)
  const slotAtual = () => { const h = horaSP(), s = SLOTS.filter(x => x <= h).pop(); return s ? `${hojeSP()}-${s}` : `${add(hojeSP(), -1)}-23`; };
  async function tick() {
    try {
      if (rodando || !LOJAS.some(temChaves)) return;
      const e = (await cle('estado')) || {}; if (!e.agenda) return;
      const slot = slotAtual(); if (e.slot === slot) { // entre as completas: rodada rápida, das 8h à meia-noite
        if (e.agenda !== true || horaSP() < 8 || Date.now() - Date.parse((e.rapida && e.rapida.inicio) || 0) < RAPIDA_MIN * 60000 - 5000) return;
        const r = await roda({ rapida: true, ate: hojeSP() }); if ((r.erros || []).length) console.log('omie-sync: rodada rápida · erros', r.erros.length); return; }
      await cgrava('estado', { ...e, slot }); // marca antes: se a rodada falhar, não fica tentando a cada minuto
      const r = await roda({ simula: e.agenda === 'conferir' }); console.log('omie-sync: rodada', slot, '· gravados', r.gravados, '· erros', (r.erros || []).length);
    } catch (e) { console.error('omie-sync: rodada agendada falhou:', e.message); }
  }
  const agenda = () => { setInterval(tick, 60000).unref(); setTimeout(tick, 20000).unref(); };
  return { init, verifica, roda, situacao, defineAgenda, defineConfig, agenda, LOJAS };
};
// para a leitura financeira (fin-omie.js), que usa as mesmas empresas e chaves
module.exports.LOJAS = LOJAS;
module.exports.FABRICA = FABRICA;
module.exports.nomeVar = nomeVar;
