/* Lógica de presupuesto: funciones puras, montos en centavos enteros */
const CUR=['CAD','MXN','USD'];
const TYPES={chequing:'Débito / cheques',savings:'Ahorro',cash:'Efectivo',card:'Tarjeta de crédito',tracking:'Seguimiento (inversiones)'};
const uid=()=>Math.random().toString(36).slice(2,10);
function defaultState(){
  const g=[['Gastos fijos',['Renta','Servicios','Internet y celular','Seguros','Suscripciones']],['Día a día',['Supermercado','Restaurantes','Transporte','Salud','Ropa','Diversión']],['Metas',['Fondo de emergencia','Vacaciones','Regalos y fiestas']]];
  const s={settings:{rates:{MXN:13.8,USD:0.71},display:'CAD'},accounts:[],groups:[],cats:[],assigned:{},tx:[],recurring:[],stamps:{}};
  g.forEach(([n,cs],i)=>{s.groups.push({id:'g'+i,name:n});cs.forEach((c,j)=>s.cats.push({id:'c'+i+'_'+j,group:'g'+i,name:c}))});
  return s;
}
const addMonth=(m,n)=>{let[y,mo]=m.split('-').map(Number);mo+=n-1;y+=Math.floor(mo/12);mo=((mo%12)+12)%12;return y+'-'+String(mo+1).padStart(2,'0')};
/* rate = unidades de la moneda por 1 CAD */
const rateOf=(s,c)=>c==='CAD'?1:s.settings.rates[c];
const toCAD=(s,t,acc)=>Math.round(t.amount/(t.rate||rateOf(s,acc.cur)));
function compute(s,month,through){
  const last=through&&through>month?through:month;
  const acc=Object.fromEntries(s.accounts.map(a=>[a.id,a]));
  const catIds=new Set(s.cats.map(c=>c.id));
  const by={};let income=0,uncat=0;
  const M=m=>by[m]||(by[m]={act:{},card:{},pay:{},bt:[]});
  for(const t of s.tx){
    const a=acc[t.acc];if(!a||a.type==='tracking')continue;
    const m=t.date.slice(0,7),v=toCAD(s,t,a);
    if(t.transfer){
      const o=acc[t.other];
      if(a.type==='card'&&o&&o.type!=='tracking'&&o.type!=='card'){if(m<=month)M(m).pay[a.id]=(M(m).pay[a.id]||0)+v;continue}
      if(a.type==='card'&&o&&o.type==='card'&&v>0&&m<=month)M(m).bt.push([a.id,o.id,v]);
      if(!o||o.type!=='tracking')continue;
    }
    if(t.cat==='rta'||t.start){if(a.type!=='card'&&m<=last)income+=v;continue}
    if(!catIds.has(t.cat)){if(isUncat(s,t))uncat++;continue}
    if(m>month)continue;
    M(m).act[t.cat]=(M(m).act[t.cat]||0)+v;
    if(a.type==='card'){const c=M(m).card[t.cat]||(M(m).card[t.cat]={});c[a.id]=(c[a.id]||0)-v}
  }
  const months=[...new Set([...Object.keys(by),...Object.keys(s.assigned),month])].sort();
  const avail={},reserve={};let totalAssigned=0,cashOver=0,cur={};
  for(const m of months){
    const as=s.assigned[m]||{};
    for(const k in as)if(catIds.has(k)||(k.startsWith('pay:')&&acc[k.slice(4)]))totalAssigned+=as[k]; /* incluye meses futuros */
    if(m>month)continue;
    const d=by[m]||{act:{},card:{},pay:{},bt:[]};
    for(const c of s.cats){
      const carry=Math.max(0,avail[c.id]||0);
      const v=carry+(as[c.id]||0)+(d.act[c.id]||0);
      avail[c.id]=v;
      const cards=d.card[c.id]||{};
      let over=Math.max(0,-v),credit=0;
      for(const id in cards){
        const spent=cards[id],unfunded=Math.min(over,Math.max(0,spent));
        over-=unfunded;credit+=unfunded;
        reserve[id]=(reserve[id]||0)+spent-unfunded;
      }
      if(m<month)cashOver+=Math.max(0,-v-credit);
    }
    for(const a of s.accounts)if(a.type==='card')reserve[a.id]=(reserve[a.id]||0)+(as['pay:'+a.id]||0)-(d.pay[a.id]||0);
    for(const[to,from,v]of d.bt){const x=Math.min(v,Math.max(0,reserve[to]||0));reserve[to]=(reserve[to]||0)-x;reserve[from]=(reserve[from]||0)+x}
    if(m===month)cur={as,act:d.act};
  }
  return{rta:income-totalAssigned-cashOver,avail,reserve,assigned:cur.as||{},activity:cur.act||{},uncat};
}
const balance=(s,id)=>s.tx.reduce((x,t)=>t.acc===id?x+t.amount:x,0);
/* cuánto falta asignar este mes para cumplir la meta */
function needed(c,month,assigned,avail){
  if(!c.goal)return 0;
  if(c.goal.type==='monthly')return Math.max(0,c.goal.amount-assigned);
  const[y,m]=month.split('-').map(Number),[Y,N]=c.goal.date.split('-').map(Number);
  const left=Math.max(1,(Y-y)*12+N-m+1);
  const before=avail-assigned;
  return Math.max(0,Math.ceil((c.goal.amount-before)/left)-assigned);
}
/* campo de monto: admite sumas, restas y multiplicaciones; rechaza lo que no entiende */
function evalAmount(v){
  const t=String(v??'').replace(/\u2212/g,'-').replace(/[\s$]/g,'');if(!t)return 0;
  const n='\\d[\\d.,]*(?:\\*\\d+(?:\\.\\d+)?)?';
  if(!new RegExp('^[+-]?'+n+'(?:[+-]'+n+')*$').test(t))return null;
  return t.match(/[+-]?[^+-]+/g).reduce((sum,term)=>{const[x,...k]=term.split('*');return sum+Math.round(k.reduce((a,b)=>a*parseFloat(b),parseAmount(x)))},0);
}
/* sin categoría: afecta efectivo pero ningún sobre */
function isUncat(s,t){
  const a=s.accounts.find(x=>x.id===t.acc);if(!a||a.type==='tracking'||t.start||t.cat==='rta'||s.cats.some(c=>c.id===t.cat))return false;
  if(!t.transfer)return true;
  return s.accounts.find(x=>x.id===t.other)?.type==='tracking';
}
/* orden día/mes de un grupo de fechas, si alguna lo delata */
function dateOrder(list,fallback){
  for(const v of list){const m=String(v||'').trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/);if(m&&+m[1]>12)return'dmy';if(m&&+m[2]>12)return'mdy'}
  return fallback;
}
/* columnas probables de un CSV sin encabezado: fecha, descripción, monto | cargos + abonos */
function guessColumns(rows){
  const n=Math.max(...rows.map(r=>r.length)),idx=[...Array(n).keys()];
  const has=(r,i)=>String(r[i]??'').trim()!=='';
  const date=idx.find(i=>rows.every(r=>parseDate(r[i],'mdy')||parseDate(r[i],'dmy')))??-1;
  const desc=idx.find(i=>i!==date&&rows.some(r=>/[a-z]{3}/i.test(r[i]||'')))??-1;
  const nums=idx.filter(i=>i!==date&&i!==desc&&rows.some(r=>has(r,i))&&rows.every(r=>!has(r,i)||parseAmount(r[i])!==null));
  let amt=nums[0]??-1,out=-1,inn=-1;
  const[a,b]=nums;
  if(b!==undefined&&rows.every(r=>has(r,a)!==has(r,b))){out=a;inn=b;amt=-1}
  return{date,desc,amt,out,inn};
}
/* ---- recurrentes ---- */
function nextDate(d,freq,day){
  const[y,m,x]=d.split('-').map(Number);
  if(freq==='weekly'||freq==='biweekly')return new Date(Date.UTC(y,m-1,x+(freq==='weekly'?7:14))).toISOString().slice(0,10);
  const mm=addMonth(d.slice(0,7),freq==='yearly'?12:1),[Y,M]=mm.split('-').map(Number);
  return mm+'-'+String(Math.min(day||x,new Date(Date.UTC(Y,M,0)).getUTCDate())).padStart(2,'0');
}
/* ---- sincronización: cada dato tiene su fecha de último cambio; gana el más reciente ---- */
const LISTS={a:'accounts',g:'groups',c:'cats',t:'tx',r:'recurring'};
function flatten(s){
  const f=new Map();
  for(const p in LISTS)for(const x of s[LISTS[p]]||[])f.set(p+':'+x.id,x);
  for(const m in s.assigned)for(const k in s.assigned[m])f.set('as|'+m+'|'+k,s.assigned[m][k]);
  for(const k in s.settings)f.set('set|'+k,s.settings[k]);
  return f;
}
function stamp(prev,s,now){
  const before=flatten(prev),after=flatten(s);s.stamps=s.stamps||{};
  for(const k of new Set([...before.keys(),...after.keys()]))
    if(JSON.stringify(before.get(k))!==JSON.stringify(after.get(k))){
      s.stamps[k]=Math.max(now,(s.stamps[k]||0)+1);
      const x=after.get(k)||before.get(k);
      if(k.startsWith('t:')&&x.pair)s.stamps['t:'+x.pair]=Math.max(now,(s.stamps['t:'+x.pair]||0)+1);
    }
  return s;
}
function merge(a,b){
  const A=flatten(a),B=flatten(b),sa=a.stamps||{},sb=b.stamps||{};
  const out={settings:{},accounts:[],groups:[],cats:[],assigned:{},tx:[],recurring:[],stamps:{}};
  for(const k of new Set([...A.keys(),...B.keys(),...Object.keys(sa),...Object.keys(sb)])){
    const x=sa[k]||0,y=sb[k]||0,t=Math.max(x,y);if(t)out.stamps[k]=t;
    let v;
    if(x>y)v=A.get(k);else if(y>x)v=B.get(k);else v=A.has(k)?A.get(k):B.get(k);
    if(v===undefined)continue;
    v=JSON.parse(JSON.stringify(v));
    if(k.startsWith('as|')){const[,m,c]=k.split('|');(out.assigned[m]||(out.assigned[m]={}))[c]=v}
    else if(k.startsWith('set|'))out.settings[k.slice(4)]=v;
    else out[LISTS[k[0]]].push(v);
  }
  return out;
}
/* respuesta del servicio de tipos de cambio (base CAD) */
function parseRates(j){
  const r=Array.isArray(j)?Object.fromEntries(j.filter(x=>x.base==='CAD').map(x=>[x.quote,x.rate])):(j&&j.base==='CAD'&&j.rates)||{};
  return r.MXN>0&&r.USD>0?{MXN:r.MXN,USD:r.USD}:null;
}
/* ---- importación ---- */
function parseCSV(text){
  text=text.replace(/^\uFEFF/,'');
  const first=text.split(/\r?\n/)[0]||'';
  const d=[',',';','\t'].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
  const rows=[];let row=[],f='',q=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(q){if(c==='"'){if(text[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
    else if(c==='"')q=true;else if(c===d){row.push(f);f=''}
    else if(c==='\n'){row.push(f.replace(/\r$/,''));rows.push(row);row=[];f=''}
    else f+=c}
  if(f||row.length){row.push(f);rows.push(row)}
  return rows.filter(r=>r.some(x=>x.trim()));
}
function parseAmount(v){
  let t=String(v??'').replace(/\u2212/g,'-').trim();if(!t)return null;
  const neg=/^\(.*\)$/.test(t)||/-/.test(t)||/DR$/i.test(t);
  t=t.replace(/CR$|DR$/i,'').replace(/[^\d.,]/g,'');
  if(!t)return null;
  if(/,\d{1,2}$/.test(t))t=t.replace(/\./g,'').replace(',','.');else t=t.replace(/,/g,'');
  const n=Math.round(parseFloat(t)*100);
  return isNaN(n)?null:neg?-n:n;
}
const MON={jan:1,ene:1,feb:2,mar:3,apr:4,abr:4,may:5,jun:6,jul:7,aug:8,ago:8,sep:9,oct:10,nov:11,dec:12,dic:12};
const iso=(y,m,d)=>{y=+y;if(y<100)y+=2000;const x=new Date(Date.UTC(y,m-1,+d));return x.getUTCMonth()===m-1&&x.getUTCDate()===+d?x.toISOString().slice(0,10):null};
function parseDate(v,order,year){
  const t=String(v||'').trim().toLowerCase();let m;
  if(m=t.match(/^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/))return iso(m[1],+m[2],m[3]);
  if(m=t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/)){const dmy=order==='dmy'||(order!=='mdy'&&+m[1]>12);return dmy?iso(m[3],+m[2],m[1]):iso(m[3],+m[1],m[2])}
  if(m=t.match(/^([a-z]{3})[a-z]*\.?[\s-]+(\d{1,2})(?:[\s,-]+(\d{4}|\d{2}))?$/))return MON[m[1]]?iso(m[3]||year,MON[m[1]],m[2]):null;
  if(m=t.match(/^(\d{1,2})[\s-]+([a-z]{3})[a-z]*\.?(?:[\s,-]+(\d{4}|\d{2}))?$/))return MON[m[2]]?iso(m[3]||year,MON[m[2]],m[1]):null;
  return null;
}
/* líneas de texto de un PDF -> movimientos propuestos */
function parsePDFLines(lines,order,year,now){
  const limit=new Date((now?Date.parse(now):Date.now())+31*864e5).toISOString().slice(0,10);
  const D='(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|[A-Za-z]{3,4}\\.?[ -]\\d{1,2}(?:,? \\d{4})?|\\d{1,2}[ -][A-Za-z]{3,4}\\.?(?:[ -]\\d{2,4})?)';
  const amt=/-?\(?\$?\s?-?\d{1,3}(?:,?\d{3})*\.\d{2}\)?(?:\s?(?:CR|DR)\b|-)?/gi;
  const out=[];
  for(const l of lines){
    const m=l.trim().match(new RegExp('^'+D+'\\s+(.*)$'));if(!m)continue;
    const raw=m[1].replace(/\./g,m[1].match(/[a-z]/i)?'':'.');let date=parseDate(raw,order,year);if(!date)continue;
    if(date>limit&&!/\d{4}/.test(raw))date=(+date.slice(0,4)-1)+date.slice(4);
    let rest=m[2].replace(new RegExp('^'+D+'\\s+'),'');
    const a=rest.match(amt);if(!a)continue;
    const n=parseAmount(a[0]);if(!n)continue;
    const payee=rest.slice(0,rest.indexOf(a[0])).trim();
    if(!payee||/balance|saldo/i.test(payee))continue;
    out.push({date,payee,amount:/CR$/i.test(a[0])?Math.abs(n):-Math.abs(n)});
  }
  return out;
}
if(typeof module!=='undefined')module.exports={defaultState,compute,balance,needed,parseCSV,parseAmount,parseDate,parsePDFLines,addMonth,toCAD,nextDate,evalAmount,isUncat,dateOrder,guessColumns,flatten,stamp,merge,parseRates};
