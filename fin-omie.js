// Posição financeira direto da Omie (SÓ consultas), para o Resumo do Financeiro:
// - saldo de cada conta corrente no último dia de cada mês do ano e hoje (extrato com "só saldo", campo nSaldoAtual);
// - contas a pagar e a receber em aberto e em atraso, como no painel de Finanças da Omie (ObterResumoFinancas);
// - o que vence nos próximos 30 dias (títulos a pagar e a receber, pelo valor ainda em aberto) e as contas a pagar atrasadas.
// Usa as mesmas chaves das vendas (OMIE_<LOJA>_KEY / _SECRET e _S2_ do Sistema 2; OMIE_FABRICA_ da fábrica).
// Grava o documento "omie" na coleção "financeiro" (a rota /papi/financeiro entrega junto com a DRE e o fluxo de caixa).
// Só soma no saldo as contas que a Omie põe no resumo (cResumoExecutivo = S): é o mesmo total do painel dela, e fica de fora,
// por exemplo, a conta de outra empresa do grupo cadastrada só para controle. As outras aparecem à parte, com o saldo.
// Rodadas: 7h, 12h e 17h (horário de Belém) e quando alguém com acesso ao Financeiro pede "Atualizar agora".
// Meses já fechados ficam guardados; o mês anterior é relido até o dia 10 (conciliações atrasadas) e todos aos domingos.
// Uma chamada por vez, com intervalo (a Omie limita as requisições por minuto e as vendas usam as mesmas chaves):
// as empresas são lidas uma depois da outra e o documento é gravado a cada empresa lida.
const { LOJAS, FABRICA, nomeVar } = require('./omie-sync');
const NOMES = { santarem: 'Santarém', manaus1: 'Manaus 1', manaus2: 'Manaus 2', 'boa-vista': 'Boa Vista', parauapebas: 'Parauapebas', maraba: 'Marabá', macapa1: 'Macapá', darmand: 'Belém', fabrica: 'Fábrica' };
const HORAS = [7, 12, 17];
const INTERVALO = 500; // ms entre uma chamada e a próxima (no máximo ~120 por minuto, sobra folga para as vendas)
const espera = ms => new Promise(r => setTimeout(r, ms));
const br = d => d.slice(8) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
const iso = s => { const m = /^(\d\d)\/(\d\d)\/(\d{4})/.exec(String(s || '')); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const add = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const fimMes = (a, m) => new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
const num = x => Math.round((+x || 0) * 100) / 100;

module.exports = function criaFinOmie({ pool, grava, le, hojeSP }) {
  const URL = (process.env.OMIE_URL || 'https://app.omie.com.br/api/v1').replace(/\/$/, '');
  const EMPRESAS = [...LOJAS, FABRICA].flatMap(L => L.apps.map((app, i) => ({ L, i, app, loja: L.id, nome: NOMES[L.id] || L.id, s2: !!i })));
  const cred = E => ({ key: (process.env[nomeVar(E.L, E.i, 'KEY')] || '').trim(), secret: (process.env[nomeVar(E.L, E.i, 'SECRET')] || '').trim() });
  const horaSP = () => +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  let rodando = null, ultimoPedido = 0, fila = Promise.resolve(), ultima = 0;
  // fila única: uma chamada por vez, com intervalo
  const vez = fn => { const p = fila.then(async () => { const w = ultima + INTERVALO - Date.now(); if (w > 0) await espera(w); try { return await fn(); } finally { ultima = Date.now(); } }); fila = p.catch(() => {}); return p; };

  async function omie(E, caminho, call, param, tent = 0) {
    const c = cred(E); let r, t = '', j = null;
    try {
      [r, t] = await vez(async () => { const x = await fetch(`${URL}/${caminho}/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ call, app_key: c.key, app_secret: c.secret, param: [param] }), signal: AbortSignal.timeout(120000) }); return [x, await x.text()]; });
      try { j = JSON.parse(t); } catch (e) { j = null; }
    } catch (e) { if (tent < 3) { await espera(4000 * (tent + 1)); return omie(E, caminho, call, param, tent + 1); } throw new Error(`${call}: sem resposta da Omie (${e.message})`); }
    if (r.ok && j && !j.faultstring) return j;
    const msg = [c.key, c.secret].reduce((s, x) => x ? s.split(x).join('***') : s, String((j && j.faultstring) || t || 'HTTP ' + r.status)).slice(0, 240); // a chave nunca aparece
    if (/n[ãa]o existem registros|nenhum registro/i.test(msg)) return null;
    if (/bloquead/i.test(msg)) throw new Error(`${call}: ${msg}`);
    if (tent < 4 && (r.status === 429 || /too many requests|429/i.test(msg))) { await espera(65000); return omie(E, caminho, call, param, tent + 1); } // passou do limite por minuto: espera e tenta de novo
    const m = /aguarde\s+(\d+)\s*segundo/i.exec(msg);
    if (tent < 3 && (m || (!j && r.status >= 500))) { await espera(m ? Math.min(+m[1] + 2, 75) * 1000 : 4000 * (tent + 1)); return omie(E, caminho, call, param, tent + 1); }
    throw new Error(`${call}: ${msg}`);
  }
  async function todas(E, caminho, call, param, n) { // n = { pag, tot, lista }
    const out = []; let p = 1, tp = 1;
    do { const r = await omie(E, caminho, call, { ...param, [n.pag]: p }); if (!r) break; tp = +r[n.tot] || 1; out.push(...[].concat(r[n.lista] || [])); p++; } while (p <= tp && p <= 400);
    return out;
  }
  const titulos = (E, filtro) => todas(E, 'financas/pesquisartitulos', 'PesquisarLancamentos', { nRegPorPagina: 50, ...filtro }, { pag: 'nPagina', tot: 'nTotPaginas', lista: 'titulosEncontrados' });
  // título ainda em aberto: valor em aberto > 0 e não cancelado
  const aberto = t => { const c = t.cabecTitulo || {}, r = t.resumo || {}; return !/CANCEL/i.test(String(c.cStatus || '')) && String(r.cLiquidado || '') !== 'S' && num(r.nValAberto) > 0; };

  // uma empresa (um aplicativo da Omie): contas, saldos, resumo e títulos
  async function leEmpresa(E, ant, hoje, completo) {
    const o = { app: E.app, loja: E.loja, nome: E.nome, s2: E.s2, contas: [], cats: (ant && ant.cats) || {}, fornec: (ant && ant.fornec) || {} };
    const ano = +hoje.slice(0, 4), mesHoje = +hoje.slice(5, 7), dia = +hoje.slice(8, 10);
    const meses = Array.from({ length: mesHoje - 1 }, (_, k) => ({ mes: `${ano}-${String(k + 1).padStart(2, '0')}`, d: fimMes(ano, k + 1) }));
    const ultimo = meses.length ? meses[meses.length - 1].mes : null, relê = mes => completo || (dia <= 10 && mes === ultimo);
    // contas correntes
    let cs; try { cs = await todas(E, 'geral/contacorrente', 'ListarResumoContasCorrentes', { registros_por_pagina: 100, apenas_importado_api: 'N' }, { pag: 'pagina', tot: 'total_de_paginas', lista: 'conta_corrente_lista' }); }
    catch (e) { if (ant && ant.contas && ant.contas.length) { cs = null; o.contas = ant.contas; o.erro = String(e.message || e).slice(0, 240); } else throw e; }
    const antC = new Map(((ant && ant.contas) || []).map(c => [c.cc, c]));
    for (const c of cs || []) {
      const cc = String(c.nCodCC), a = antC.get(cc), x = { cc, nome: String(c.descricao || '').trim() || 'Conta ' + cc, tipo: String(c.tipo || ''), banco: String(c.codigo_banco || ''), saldos: {} };
      if (a && a.saldos) for (const [k, v] of Object.entries(a.saldos)) if (k !== 'hoje' && k.startsWith(ano + '-')) x.saldos[k] = v;
      const lista = [...meses.filter(m => x.saldos[m.mes] == null || relê(m.mes)), { mes: 'hoje', d: hoje }];
      for (const m of lista) {
        try {
          const r = await omie(E, 'financas/extrato', 'ListarExtrato', { nCodCC: +cc, dPeriodoInicial: br(m.d), dPeriodoFinal: br(m.d), cExibirApenasSaldo: 'S' });
          if (!r) continue; x.saldos[m.mes] = num(r.nSaldoAtual); x.resumo = String(r.cResumoExecutivo || '') === 'S'; x.fluxo = String(r.cFluxoCaixa || '') === 'S';
        } catch (e) { x.erro = String(e.message || e).slice(0, 200); break; }
      }
      if (x.resumo == null && a) { x.resumo = a.resumo; x.fluxo = a.fluxo; }
      o.contas.push(x);
    }
    const ce = o.contas.filter(c => c.erro); if (ce.length) o.erro = ce.length + (ce.length === 1 ? ' conta ficou' : ' contas ficaram') + ' sem leitura: ' + ce[0].erro;
    try { await leResto(E, o, ant, hoje, completo); } catch (e) { o.erro = String(e.message || e).slice(0, 240); for (const k of ['painel', 'vence', 'pagarLista', 'atrasoLista']) if (o[k] == null && ant && ant[k] != null) o[k] = ant[k]; }
    o.lidoEm = new Date().toISOString();
    return o;
  }
  async function leResto(E, o, ant, hoje, completo) {
    // painel de Finanças da Omie: saldo, a pagar e a receber (em aberto e em atraso)
    const rs = await omie(E, 'financas/resumo', 'ObterResumoFinancas', { dDia: br(hoje), lApenasResumo: true, lExibirCategoria: false });
    const pr = k => { const x = (rs && rs[k]) || {}; return { n: +x.nTotal || 0, total: num(x.vTotal), atraso: num(x.vAtraso) }; };
    o.painel = { saldo: num(rs && rs.contaCorrente && rs.contaCorrente.vTotal), pagar: pr('contaPagar'), receber: pr('contaReceber') };
    // vencimentos dos próximos 30 dias (valor em aberto), por dia e conta: [dia, conta, valor, quantos]
    const ate = add(hoje, 30), vence = {};
    for (const nat of ['P', 'R']) {
      const m = new Map();
      for (const t of await titulos(E, { cNatureza: nat, dDtVencDe: br(hoje), dDtVencAte: br(ate) })) {
        if (!aberto(t)) continue; const c = t.cabecTitulo, d = iso(c.dDtVenc); if (!d || d < hoje || d > ate) continue;
        const k = d + '|' + String(c.nCodCC || ''), y = m.get(k) || [d, String(c.nCodCC || ''), 0, 0]; y[2] = num(y[2] + num(t.resumo.nValAberto)); y[3]++; m.set(k, y);
        if (nat === 'P') (o.pagarLista ||= []).push(itemP(t, d));
      }
      vence[nat] = [...m.values()].sort((a, b) => a[0] < b[0] ? -1 : 1);
    }
    o.vence = vence;
    // contas a pagar já vencidas e não pagas
    o.atrasoLista = (await titulos(E, { cNatureza: 'P', cStatus: 'ATRASADO' })).filter(aberto).map(t => itemP(t, iso(t.cabecTitulo.dDtVenc))).filter(x => x.d && x.d < hoje);
    o.pagarLista = (o.pagarLista || []).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : b.v - a.v);
    // nomes das categorias e dos fornecedores que aparecem nas listas (os já conhecidos ficam guardados)
    const cods = new Set([...o.pagarLista, ...o.atrasoLista].map(x => x.cat).filter(Boolean));
    if ([...cods].some(c => !o.cats[c]) || completo) {
      for (const c of await todas(E, 'geral/categorias', 'ListarCategorias', { registros_por_pagina: 50 }, { pag: 'pagina', tot: 'total_de_paginas', lista: 'categoria_cadastro' })) if (c.codigo) o.cats[c.codigo] = String(c.descricao || '').trim();
    }
    const fs = [...new Set([...o.pagarLista, ...o.atrasoLista].map(x => x.f).filter(f => f && !o.fornec[f]))].slice(0, 80);
    for (const f of fs) {
      try { const r = await omie(E, 'geral/clientes', 'ConsultarCliente', { codigo_cliente_omie: +f }); o.fornec[f] = String((r && (r.nome_fantasia || r.razao_social)) || '').trim().slice(0, 60) || '—'; }
      catch (e) { o.fornec[f] = '—'; }
    }
    // só guarda os nomes que estão em uso
    const usados = new Set([...o.pagarLista, ...o.atrasoLista].map(x => x.f));
    o.fornec = Object.fromEntries(Object.entries(o.fornec).filter(([k]) => usados.has(k)));
  }
  // título a pagar, só com o que a tela usa (sem documento de pessoa)
  const itemP = (t, d) => { const c = t.cabecTitulo || {}; return { d, v: num(t.resumo.nValAberto), cat: String(c.cCodCateg || ''), doc: String(c.cNumDocFiscal || c.cNumTitulo || '').trim(), parc: String(c.cNumParcela || ''), f: String(c.nCodCliente || ''), cc: String(c.nCodCC || '') }; };

  async function roda({ completo } = {}) {
    if (rodando) return rodando;
    rodando = (async () => {
      const hoje = hojeSP(), ant = (await le('financeiro', 'omie')) || {};
      const dom = new Date(hoje + 'T12:00:00Z').getUTCDay() === 0, cheio = completo || (dom && ant.completoEm !== hoje);
      const antE = new Map((ant.empresas || []).map(e => [e.app, e]));
      const com = EMPRESAS.filter(E => { const c = cred(E); return c.key && c.secret; });
      const lidas = new Map(), res = [];
      const monta = fim => ({ fonte: 'Omie', hoje, ano: +hoje.slice(0, 4), atualizadoEm: fim ? new Date().toISOString() : ant.atualizadoEm || new Date().toISOString(), completoEm: fim && cheio ? hoje : ant.completoEm || null, lendo: !fim, prontas: lidas.size, total: com.length,
        semChave: EMPRESAS.filter(E => !com.includes(E)).map(E => E.app), empresas: com.map(E => lidas.get(E.app) || antE.get(E.app)).filter(Boolean) });
      for (const E of com) {
        let o; try { o = await leEmpresa(E, antE.get(E.app), hoje, cheio); }
        catch (e) { const a = antE.get(E.app); o = { ...(a || { app: E.app, loja: E.loja, nome: E.nome, s2: E.s2, contas: [] }), erro: String(e.message || e).slice(0, 240), erroEm: new Date().toISOString() }; }
        lidas.set(E.app, o); res.push(o);
        await grava('financeiro', 'omie', monta(false)); // a tela já mostra o que foi lido
      }
      await grava('financeiro', 'omie', monta(true));
      return { ok: true, empresas: res.length, erros: res.filter(e => e.erro).map(e => `${e.app}: ${e.erro}`) };
    })().finally(() => { rodando = null; });
    return rodando;
  }
  // pedido da tela: no máximo um a cada 3 minutos
  function pede() {
    if (rodando) return { rodando: true };
    if (Date.now() - ultimoPedido < 180000) return { rodando: false, espera: true };
    ultimoPedido = Date.now(); roda().catch(e => console.error('fin-omie:', e.message)); return { rodando: true };
  }
  const feitos = new Set();
  async function tick() {
    try {
      const h = horaSP(), k = hojeSP() + '|' + h;
      if (!HORAS.includes(h) || feitos.has(k)) return;
      feitos.add(k); const r = await roda(); if (r.erros.length) console.error('fin-omie: erros na rodada:', r.erros.join(' · '));
    } catch (e) { console.error('fin-omie: rodada agendada falhou:', e.message); }
  }
  async function primeira() { try { const d = await le('financeiro', 'omie'); if (!d || d.lendo || (d.empresas || []).every(e => !(e.contas || []).length)) await roda(); } catch (e) { console.error('fin-omie: primeira leitura falhou:', e.message); } }
  const agenda = () => { setInterval(tick, 60000).unref(); setTimeout(primeira, 90000).unref(); };
  return { roda, pede, agenda, rodando: () => !!rodando };
};
