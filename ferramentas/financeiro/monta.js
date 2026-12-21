// Monta os documentos da coleção "financeiro" a partir da DRE (xlsx exportado) e da DFC (leituras da planilha guardadas em JSON)
// uso: node monta.js <dre.xlsx> <dfc.json> <saida.json>
const fs=require('fs'),ler=require('./xlsx.js');const [,,XL,DFCJ,OUT]=process.argv;
const a=ler(XL);
const UN=[['consolidado','CONSOLIDADO','Consolidado'],['belem','BELÉM','Belém'],['macapa','MACAPÁ','Macapá'],['manaus1','MANAUS 1','Manaus 1'],['manaus2','MANAUS 2','Manaus 2'],['boavista','BOA VISTA','Boa Vista'],['maraba','MARABÁ','Marabá'],['parauapebas','PARAUAPEBAS','Parauapebas'],['santarem','SANTARÉM','Santarém'],['ecommerce','ECOMMERCE','E-commerce'],['fabrica','CUSTO FÁBRICA','Fábrica e matriz']];
const r2=v=>typeof v==='number'?Math.round(v*1e4)/1e4:0;
const tipo=(cod,conta)=>/%\s*$/.test(conta)?'margem':!cod?'resultado':/^\d+$/.test(cod)?'bloco':/^\d+\.\d+$/.test(cod)?'grupo':'item';
let linhas=null;const valores={},extra={},fim={};
for(const[id,aba]of UN){const L=a[aba]();const ls=[];const vs=[];
  for(let i=2;i<L.length;i++){const r=L[i];if(!r||!r[2]||typeof r[2]!=='string')continue;const cod=r[0]==null?'':String(r[0]).trim(),conta=r[2].trim();
    if(/^CONTA$/i.test(conta))continue;if(/CUSTO FÁBRICA FINAL/.test(conta)){extra[id]=Array.from({length:12},(_,m)=>r2(r[4+2*m]));continue}if(fim[id])continue;const t=tipo(cod,conta);if(conta==='(=) LUCRO LÍQUIDO')fim[id]=1;if(t==='margem')continue; // margens são recalculadas na tela
    ls.push({cod,conta,t});vs.push(Array.from({length:12},(_,m)=>r2(r[4+2*m])))}
  if(!linhas)linhas=ls;else{if(ls.length!==linhas.length||ls.some((x,k)=>x.conta!==linhas[k].conta||x.cod!==linhas[k].cod))throw new Error('linhas diferentes em '+aba+': '+ls.length+' x '+linhas.length)}
  valores[id]=vs}
// meses fechados: os que têm faturamento no consolidado
const fat=valores.consolidado[0];const fechados=fat.map((v,m)=>v>0?m+1:0).filter(Boolean);
// confere: total da planilha = soma dos meses (coluna TOTAL)
const conf=[];{const L=a['CONSOLIDADO']();let k=0;for(let i=2;i<L.length;i++){const r=L[i];if(!r||!r[2]||typeof r[2]!=='string'||/%\s*$/.test(r[2])||/^CONTA$/i.test(r[2].trim()))continue;if(k>=linhas.length)break;const s=valores.consolidado[k].reduce((x,y)=>x+y,0);if(Math.abs(s-(r[28]||0))>0.05)conf.push(r[2]+': '+s.toFixed(2)+' x '+(r[28]||0));k++}}
// DFC
const D=JSON.parse(fs.readFileSync(DFCJ,'utf8'));
const num=s=>{if(s==null)return 0;s=String(s).trim();if(!s||s==='-')return 0;const neg=/^-/.test(s);s=s.replace(/^-/,'').replace(/\./g,'').replace(',','.');const v=+s;return isNaN(v)?0:(neg?-v:v)};
const MES={'jan.':1,'fev.':2,'mar.':3,'abr.':4,'mai.':5,'jun.':6,'jul.':7,'ago.':8,'set.':9,'out.':10,'nov.':11,'dez.':12};
const mesId=s=>{const m=/^(\w+\.)\/(\d{4})$/.exec(String(s).trim());return m?m[2]+'-'+String(MES[m[1]]).padStart(2,'0'):null};
const M=D.mensal,hdr=M[3],meses=hdr.slice(1).map(mesId).filter(Boolean);
const dfcL=[];for(let i=4;i<M.length;i++){const r=M[i];if(!r||!r[0])continue;if(/^Conferência|^Diferença|^INDICADORES/.test(r[0]))break;dfcL.push({conta:r[0].replace(/^►\s*/,''),t:/^►/.test(r[0])?'resultado':'grupo',v:meses.map((_,k)=>r2(num(r[k+1])))})}
const contas=D.apoio.filter(r=>r&&r[1]&&r[1]!=='TOTAL').map(r=>({cod:r[0],conta:r[1],classe:r[2],v:meses.map((_,k)=>r2(num(r[3+k])))})).filter(c=>c.v.some(x=>x));
const P=D.porLoja,ph=P[3],mesLoja=mesId(P[2][1]);const lojasCols=ph.slice(1).map((n,k)=>({n,k:k+1})).filter(x=>x.n&&x.n!=='TOTAL');
const plL=[];for(let i=4;i<P.length;i++){const r=P[i];if(!r||!r[0])continue;if(/^Conferência|^Diferença|^INDICADORES/.test(r[0]))break;plL.push({conta:r[0].replace(/^►\s*/,''),t:/^►/.test(r[0])?'resultado':'grupo',v:lojasCols.map(c=>r2(num(r[c.k])))})}
const usadas=lojasCols.map((c,k)=>plL.some(l=>l.v[k])?k:-1).filter(k=>k>=0);
const porLoja={mes:mesLoja,lojas:usadas.map(k=>lojasCols[k].n.replace(/^LOJA /,'').replace(/(^|\s)(\S)(\S*)/g,(_,s,a,b)=>s+a+b.toLowerCase()).replace('FÁBRICA','Fábrica')),linhas:plL.map(l=>({...l,v:usadas.map(k=>l.v[k])}))};
// confere DFC: soma das classes = geração de caixa líquido
const liq=dfcL.find(l=>/LÍQUIDO/.test(l.conta)),soma=meses.map((_,k)=>dfcL.filter(l=>l.t==='grupo').reduce((x,l)=>x+l.v[k],0));
meses.forEach((m,k)=>{if(Math.abs(soma[k]-liq.v[k])>1)conf.push('DFC '+m+': '+soma[k].toFixed(2)+' x '+liq.v[k])});
const somaC=meses.map((_,k)=>contas.reduce((x,c)=>x+c.v[k],0));meses.forEach((m,k)=>{if(Math.abs(somaC[k]-liq.v[k])>1)conf.push('Contas '+m+': '+somaC[k].toFixed(2)+' x '+liq.v[k])});
const agora=new Date().toISOString();
const docs={dre_2026:{ano:2026,unidades:UN.map(([id,,nome])=>({id,nome})),linhas,valores,fechados,fabricaFinal:extra.fabrica||null,fonte:'DRE 2026 NOVO MÉTODO V3',lidoEm:agora},
 dfc:{meses,linhas:dfcL,contas,porLoja,fonte:'BASE DARMAND DFC - 2025 - 2026',lidoEm:agora}};
fs.writeFileSync(OUT,JSON.stringify(docs));
console.log('DRE linhas',linhas.length,'meses fechados',fechados.join(','),'| DFC meses',meses[0],'a',meses.at(-1),'linhas',dfcL.length,'contas',contas.length,'| por loja',mesLoja,porLoja.lojas.join(', '));
console.log('fat 2026 consolidado',fat.reduce((x,y)=>x+y,0).toFixed(2),'lucro liq',valores.consolidado[linhas.findIndex(l=>l.conta==='(=) LUCRO LÍQUIDO')].reduce((x,y)=>x+y,0).toFixed(2));
console.log(conf.length?'DIVERGÊNCIAS:\n'+conf.join('\n'):'conferência ok: totais batem');
console.log('tamanho',(fs.statSync(OUT).size/1024).toFixed(0),'KB');
