// Atualiza o Financeiro do DARMAND OS (coleção "financeiro": dre_2026 e dfc) a partir das planilhas.
// Uso (a tarefa diária chama):  node.exe atualiza.js "<caminho do .xlsx da DRE>" [--enviar]
//  - DRE: o .xlsx exportado pelo conector do Drive (download_file_content da "DRE 2026 NOVO MÉTODO V3").
//  - DFC: as três leituras feitas na MESMA rodada pelo conector do Sheets (get_values), achadas no registro da
//    sessão ou nos arquivos tool-results das últimas 3 horas — os números saem exatamente como o conector devolveu.
//  - Confere: soma dos meses da DRE = coluna TOTAL; DFC: soma das classes e das contas = geração de caixa líquido.
//    Se não bater, NÃO envia. Sem --enviar, só confere e mostra o resumo.
//  - Envia por POST /api/ingest com o token de ~/.darmand-portal/railway.json (nunca impresso).
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const XL = process.argv[2], ENVIAR = process.argv.includes('--enviar'), D = __dirname;
if (!XL || !fs.existsSync(XL)) { console.log('ERRO: informe o caminho do .xlsx da DRE (não achei: ' + XL + ')'); process.exit(1); }

// 1) DFC: procura as leituras mais recentes das três abas
// a aba vale pelo nome (o Sheets pode devolver o intervalo recortado ao tamanho da planilha); intervalos largos para caber os meses novos
const QUER = { "'DFC MENSAL'!A1:AZ60": 'mensal', "'APOIO DFC'!A5:AZ250": 'apoio', "'DFC POR LOJA'!A1:AA40": 'porLoja' };
const LIMITE = Date.now() - 3 * 3600e3, achou = {};
const aba = r => Object.entries(QUER).find(([q]) => String(r || '').startsWith(q.split('!')[0] + '!'));
const guarda = (s, quando) => { try { const j = JSON.parse(s); const e = aba(j.range), k = e && e[1]; if (k && Array.isArray(j.values) && (!achou[k] || achou[k].t <= quando)) achou[k] = { t: quando, v: j.values }; } catch { } };
const anda = (x, quando) => { if (typeof x === 'string') { if (x.startsWith('{"range"')) guarda(x, quando); else if (x.startsWith('[') || x.startsWith('{')) { try { anda(JSON.parse(x), quando); } catch { } } } else if (x && typeof x === 'object') for (const k in x) anda(x[k], quando); };
const raiz = path.join(os.homedir(), '.claude', 'projects');
const arquivos = [];
const varre = (dir, prof) => { let es = []; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (prof < 3) varre(p, prof + 1); } else { let st; try { st = fs.statSync(p); } catch { continue; } if (st.mtimeMs >= LIMITE && st.size < 200e6) arquivos.push({ p, t: st.mtimeMs }); } } };
varre(raiz, 0);
for (const { p, t } of arquivos) {
  let txt; try { txt = fs.readFileSync(p, 'utf8'); } catch { continue; }
  if (!txt.includes('DFC MENSAL') && !txt.includes('APOIO DFC') && !txt.includes('DFC POR LOJA')) continue;
  if (p.endsWith('.jsonl')) { for (const linha of txt.split('\n')) if (linha.includes('range')) { try { anda(JSON.parse(linha), t); } catch { } } }
  else { const s = txt.trim(); if (s.startsWith('{"range"')) guarda(s, t); else try { anda(JSON.parse(s), t); } catch { } }
}
const falta = Object.values(QUER).filter(k => !achou[k]);
if (falta.length) { console.log('ERRO: não achei a leitura da DFC das últimas 3 horas: ' + falta.join(', ') + ' (faça os get_values desta rodada antes de rodar).'); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fin-'));
const dfcJ = path.join(tmp, 'dfc.json'), saida = path.join(tmp, 'financeiro.json');
fs.writeFileSync(dfcJ, JSON.stringify(Object.fromEntries(Object.entries(achou).map(([k, x]) => [k, x.v]))));

// 2) monta e confere
const r = cp.spawnSync(process.execPath, [path.join(D, 'monta.js'), XL, dfcJ, saida], { encoding: 'utf8' });
const out = (r.stdout || '') + (r.stderr || '');
console.log(out.trim());
if (r.status !== 0 || !/conferência ok/.test(out)) { console.log('ERRO: a conferência não bateu ou a montagem falhou: nada foi enviado.'); process.exit(2); }
if (!ENVIAR) { console.log('Conferido (sem --enviar: nada foi enviado).'); process.exit(0); }

// 3) envia
const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.darmand-portal', 'railway.json'), 'utf8'));
const docs = JSON.parse(fs.readFileSync(saida, 'utf8'));
fetch(cfg.url.replace(/\/$/, '') + '/api/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.token }, body: JSON.stringify({ writes: Object.entries(docs).map(([id, data]) => ({ collection: 'financeiro', doc_id: id, op: 'set', data })) }) })
  .then(async x => { const t = await x.text(); if (!x.ok) { console.log('ERRO no envio: ' + x.status + ' ' + t.slice(0, 200)); process.exit(3); } console.log('FINANCEIRO ENVIADO: ' + t.slice(0, 120)); fs.rmSync(tmp, { recursive: true, force: true }); })
  .catch(e => { console.log('ERRO no envio: ' + e.message); process.exit(3); });
