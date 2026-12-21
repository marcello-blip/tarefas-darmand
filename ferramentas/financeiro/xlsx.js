// leitor mínimo de .xlsx (zip + xml), só valores
const fs=require('fs'),zlib=require('zlib');
function unzip(buf){const out={};let e=buf.length-22;while(e>=0&&buf.readUInt32LE(e)!==0x06054b50)e--;const n=buf.readUInt16LE(e+10);let p=buf.readUInt32LE(e+16);
 for(let i=0;i<n;i++){const m=buf.readUInt16LE(p+10),cs=buf.readUInt32LE(p+20),fl=buf.readUInt16LE(p+28),xl=buf.readUInt16LE(p+30),cl=buf.readUInt16LE(p+32),off=buf.readUInt32LE(p+42);const name=buf.toString('utf8',p+46,p+46+fl);
  const lf=buf.readUInt16LE(off+26),lx=buf.readUInt16LE(off+28),d=buf.subarray(off+30+lf+lx,off+30+lf+lx+cs);out[name]=m===8?zlib.inflateRawSync(d):d;p+=46+fl+xl+cl}return out}
const ent=s=>s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(_,c)=>String.fromCharCode(+c)).replace(/&amp;/g,'&');
const col=s=>{let n=0;for(const c of s)n=n*26+c.charCodeAt(0)-64;return n-1};
module.exports=function(file){const z=unzip(fs.readFileSync(file));const ss=[];const sx=z['xl/sharedStrings.xml'];
 if(sx)for(const m of sx.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g))ss.push(ent([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x=>x[1]).join('')));
 const wb=z['xl/workbook.xml'].toString('utf8'),rel=z['xl/_rels/workbook.xml.rels'].toString('utf8');const rid={};for(const m of rel.matchAll(/<Relationship [^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g))rid[m[1]]=m[2];
 for(const m of rel.matchAll(/<Relationship [^>]*?Target="([^"]+)"[^>]*?Id="([^"]+)"/g))rid[m[2]]=m[1];
 const abas={};for(const m of wb.matchAll(/<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"/g)){const nome=ent(m[1]);const t=rid[m[2]].replace(/^\/?(xl\/)?/,'xl/');
  abas[nome]=()=>{const x=z[t].toString('utf8');const L=[];for(const r of x.matchAll(/<row [^>]*?r="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)){const lin=[];if(r[2])for(const c of r[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){const tt=/t="(\w+)"/.exec(c[2]);const v=c[3]&&/<v>([\s\S]*?)<\/v>/.exec(c[3]);const is=c[3]&&/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(c[3]);
   let val=null;if(tt&&tt[1]==='s')val=v?ss[+v[1]]:null;else if(tt&&(tt[1]==='str'||tt[1]==='inlineStr'))val=is?ent(is[1]):v?ent(v[1]):null;else if(tt&&tt[1]==='b')val=v?v[1]==='1':null;else if(tt&&tt[1]==='e')val=null;else val=v?+v[1]:null;lin[col(c[1])]=val}L[+r[1]-1]=lin}return L}}
 return abas}
