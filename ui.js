const $=q=>document.querySelector(q);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>{const d=new Date();return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
let S=defaultState(),month=today().slice(0,7),view='budget',accSel=null,mode='loading',search='';
const KEY='finapp-v1';
const FREQ={weekly:'Cada semana',biweekly:'Cada 2 semanas',monthly:'Cada mes',yearly:'Cada año'};
const fmt=(c,cur='CAD')=>(c<0?'−':'')+({CAD:'$',USD:'US$',MXN:'MX$'})[cur]+(Math.abs(c)/100).toLocaleString('en-CA',{minimumFractionDigits:2,maximumFractionDigits:2});
/* totales en la moneda de vista */
const D=c=>fmt(Math.round(c*(S.settings.display==='CAD'?1:S.settings.rates[S.settings.display])),S.settings.display);
const acct=id=>S.accounts.find(a=>a.id===id);
const toast=m=>{const t=$('#toast');t.textContent=m;t.style.display='block';clearTimeout(t.h);t.h=setTimeout(()=>t.style.display='none',3200)};
const money=v=>evalAmount(v);
const dec=c=>c?(c/100).toFixed(2):'';

/* ---- guardado (solo en este dispositivo) ---- */
let prevJSON='',loaded=false,conn=null,warned=false;
const clone=o=>JSON.parse(JSON.stringify(o));
/* base de datos local (IndexedDB), compartida con sync.js */
function idb(rw,fn){
  if(!conn)conn=new Promise((ok,no)=>{const r=indexedDB.open('finapp',1);r.onupgradeneeded=()=>r.result.createObjectStore('k');r.onsuccess=()=>{r.result.onclose=()=>conn=null;ok(r.result)};r.onerror=()=>{conn=null;no(r.error)}});
  return conn.then(db=>new Promise((ok,no)=>{const t=db.transaction('k',rw),q=fn(t.objectStore('k'));t.oncomplete=()=>ok(q.result);t.onabort=t.onerror=()=>no(t.error)}));
}
const channel=window.BroadcastChannel?new BroadcastChannel('finapp'):null;
async function load(){
  try{
    let x=await idb('readonly',o=>o.get('data'));
    const old=localStorage.getItem(KEY);
    if(x===undefined&&old){
      JSON.parse(old);
      await idb('readwrite',o=>o.put(old,'data'));
      x=await idb('readonly',o=>o.get('data'));
      if(x!==old)throw new Error('migración');
    }
    if(x!==undefined){S=Object.assign(defaultState(),JSON.parse(x));localStorage.removeItem(KEY)}
  }catch(e){mode='error';$('#app').innerHTML='<div class="empty">No pude leer los datos guardados en este dispositivo. No se modificó nada. Cierra la app y vuelve a abrirla.</div>';return false}
  prevJSON=JSON.stringify(S);loaded=true;return true;
}
function persist(){
  if(!loaded)return Promise.resolve();
  const json=prevJSON=JSON.stringify(S);
  return idb('readwrite',o=>o.put(json,'data')).then(()=>{if(channel)channel.postMessage('cambio')},()=>toast('No se pudo guardar. Exporta un respaldo ahora.'));
}
function save(){stamp(JSON.parse(prevJSON),S,Date.now());persist();render();Sync.soon()}
async function boot(){
  Lock.start();
  if(!await load())return;
  mode='local';render();
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();
  if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js');
  if(channel)channel.onmessage=async()=>{if($('#sheet').classList.contains('on'))close();if(await load())render()};
  updateRates();Sync.init();
}
async function updateRates(force){
  if(!loaded)return;
  if(!force&&(S.settings.manualRates||Date.now()-(+localStorage.getItem(KEY+'-rt')||0)<6*36e5))return;
  try{
    const res=await fetch('https://api.frankfurter.dev/v2/rates?base=CAD&quotes=MXN,USD',{credentials:'omit',referrerPolicy:'no-referrer'});
    const r=res.ok&&parseRates(await res.json());if(!r)throw 0;
    localStorage.setItem(KEY+'-rt',Date.now());localStorage.setItem(KEY+'-rd',today());
    if(force&&S.settings.manualRates){S.settings.manualRates=false;S.settings.rates=r;save()}else{S.settings.rates=r;persist();render();Sync.soon()}if(force)toast('Tipos de cambio actualizados');
  }catch(e){if(force)toast('No se pudo consultar el tipo de cambio. Se usa el último guardado.')}
}
async function download(filename,data){
  const type=filename.endsWith('.json')?'application/json':'text/csv';
  const file=new File([data],filename,{type});
  if(navigator.maxTouchPoints>1&&navigator.canShare&&navigator.canShare({files:[file]})){
    try{await navigator.share({files:[file]});return}catch(e){if(e.name==='AbortError')return}
  }
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}

/* ---- vistas ---- */
const pill=(v,extra)=>`<span class="pill ${v<0?'b':v>0?(extra?'w':'g'):''}">${D(v)}</span>`;
const monthName=m=>new Date(m+'-15T12:00').toLocaleDateString('es-MX',{month:'long',year:'numeric'}).replace(/^./,c=>c.toUpperCase());
function vBudget(){
  const r=compute(S,month,today().slice(0,7));
  let h=`<header><div class="row"><button class="btn s" data-a="prev" aria-label="Mes anterior">‹</button><h1 class="grow" style="text-align:center">${monthName(month)}</h1><button class="btn s" data-a="next" aria-label="Mes siguiente">›</button></div>
  <div class="rta ${r.rta<0?'b':r.rta===0?'z':''}"><span>${r.rta<0?'Asignaste de más':'Por asignar'}</span><b>${D(r.rta)}</b></div></header>`;
  if(!S.accounts.length)h+=`<div class="card empty">Empieza agregando tu primera cuenta con su saldo de hoy. Después reparte ese dinero en tus categorías.<div class="btns" style="justify-content:center"><button class="btn" data-a="acc">Agregar cuenta</button></div></div>`;
  const due=(S.recurring||[]).filter(x=>x.next<=today()&&acct(x.acc)).sort((a,b)=>a.next.localeCompare(b.next));
  if(due.length)h+=`<h2>Pagos pendientes de confirmar</h2><div class="card">${due.map(x=>`<div class="item"><span class="grow">${esc(x.payee)}<div class="sub">${x.next} · ${fmt(x.amount,acct(x.acc).cur)}</div></span><button class="btn" data-a="post" data-id="${x.id}">Registrar</button><button class="btn s" data-a="skip" data-id="${x.id}">Omitir</button></div>`).join('')}</div>`;
  if(r.uncat)h+=`<button class="note" data-a="uncat">${r.uncat} movimiento(s) sin categoría. Toca para revisarlos.</button>`;
  const need=S.cats.reduce((x,c)=>x+needed(c,month,r.assigned[c.id]||0,r.avail[c.id]||0),0);
  h+=`<div class="btns"><button class="btn s" data-a="copy">Copiar mes anterior</button>${need?`<button class="btn s" data-a="fund">Cubrir metas (${D(need)})</button>`:''}</div>`;
  const cards=S.accounts.filter(a=>a.type==='card'&&(!a.closed||balance(S,a.id)));
  if(cards.length)h+=`<h2>Pago de tarjetas</h2><div class="card">${cards.map(a=>{const owe=Math.round(-balance(S,a.id)/(S.settings.rates[a.cur]||1));return`<button class="item" data-a="cat" data-id="pay:${a.id}"><span class="grow">${esc(a.name)}<div class="sub">Debes ${D(Math.max(0,owe))} · apartado para pagar:</div></span>${pill(r.reserve[a.id]||0,(r.reserve[a.id]||0)<owe)}</button>`}).join('')}</div>`;
  for(const g of S.groups){
    const cs=S.cats.filter(c=>c.group===g.id);
    h+=`<div class="row"><h2 class="grow">${esc(g.name)}</h2><button class="sub" data-a="newcat" data-id="${g.id}" style="margin-top:12px">+ categoría</button></div><div class="card">`+cs.map(c=>{
      const as=r.assigned[c.id]||0,av=r.avail[c.id]||0,n=needed(c,month,as,av);
      const pct=c.goal?Math.max(0,Math.min(100,100*(c.goal.type==='monthly'?as:av)/c.goal.amount)):null;
      return`<button class="item" data-a="cat" data-id="${c.id}"><span class="grow">${esc(c.name)}<div class="sub">Asignado ${D(as)} · Actividad ${D(r.activity[c.id]||0)}${n?` · faltan ${D(n)}`:''}</div>${pct===null?'':`<div class="bar"><span style="width:${pct}%"></span></div>`}</span>${pill(av,n>0)}</button>`}).join('')+`</div>`;
  }
  const rec=(S.recurring||[]).slice().sort((a,b)=>a.next.localeCompare(b.next));
  h+=`<div class="row"><h2 class="grow">Próximos pagos recurrentes</h2><button class="sub" data-a="rec" style="margin-top:12px">+ recurrente</button></div><div class="card">${rec.map(x=>`<button class="item" data-a="rec" data-id="${x.id}"><span class="grow">${esc(x.payee)}<div class="sub">${FREQ[x.freq]} · próximo ${x.next}</div></span><span class="num">${fmt(x.amount,acct(x.acc)?.cur)}</span></button>`).join('')||'<div class="empty">Renta, internet, nómina…</div>'}</div>`;
  return h+`<div class="btns"><button class="btn s" data-a="newgroup">+ Grupo</button></div>`;
}
const catName=t=>t.transfer&&!t.cat?'Transferencia':t.start?'Saldo inicial':t.cat==='rta'?'Ingreso: por asignar':(S.cats.find(c=>c.id===t.cat)||{}).name||'⚠ Sin categoría';
const txRow=t=>{const a=acct(t.acc);return`<button class="item" data-a="tx" data-id="${t.id}"><span class="grow">${esc(t.transfer?(t.amount<0?'A ':'De ')+(acct(t.other)?.name||'?'):t.payee||'Sin nombre')}<div class="sub">${t.date} · ${esc(catName(t))}${accSel?'':' · '+esc(a?.name)}${t.memo?' · '+esc(t.memo):''}</div></span><span class="num" style="${t.amount>0?'color:var(--acc);font-weight:600':''}">${fmt(t.amount,a?.cur)}</span></button>`};
function vAccounts(){
  if(accSel){
    const a=acct(accSel)||null;
    if(a||accSel==='uncat'){
      const list=S.tx.filter(t=>a?t.acc===a.id:isUncat(S,t)).filter(t=>!search||(t.payee+' '+catName(t)+' '+(t.memo||'')).toLowerCase().includes(search.toLowerCase())).sort((x,y)=>y.date.localeCompare(x.date));
      return`<header><div class="row"><button class="btn s" data-a="back">‹</button><h1 class="grow">${a?esc(a.name):'Sin categoría'}</h1>${a?`<button class="btn s" data-a="acc" data-id="${a.id}">Editar</button>`:''}</div>${a?`<div class="rta z"><span>Saldo</span><b>${fmt(balance(S,a.id),a.cur)}</b></div>`:''}</header>
      ${a?`<div class="btns"><button class="btn s" data-a="import">Importar CSV / PDF</button><button class="btn s" data-a="reconcile">Conciliar</button></div>`:''}
      <label for="search">Buscar</label><input class="f" id="search" value="${esc(search)}"><div class="card" id="list" style="margin-top:10px">${list.slice(0,300).map(txRow).join('')||'<div class="empty">Sin movimientos.</div>'}</div>`;
    }
    accSel=null;
  }
  let total=0;
  const rows=S.accounts.filter(a=>!a.closed||balance(S,a.id)).map(a=>{const b=balance(S,a.id),c=Math.round(b/(a.cur==='CAD'?1:S.settings.rates[a.cur]));total+=c;return`<button class="item" data-a="open" data-id="${a.id}"><span class="grow">${esc(a.name)}<div class="sub">${TYPES[a.type]} · ${a.cur}</div></span><span class="num">${fmt(b,a.cur)}${a.cur!==S.settings.display?`<div class="sub">${D(c)}</div>`:''}</span></button>`}).join('');
  return`<header><h1>Cuentas</h1><div class="rta z"><span>Patrimonio neto</span><b>${D(total)}</b></div></header><div class="card">${rows||'<div class="empty">Aún no tienes cuentas.</div>'}</div><div class="btns"><button class="btn" data-a="acc">+ Cuenta</button></div>`;
}
function vReports(){
  const r=compute(S,month,today().slice(0,7));
  const sp=S.cats.map(c=>[c.name,-(r.activity[c.id]||0)]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]);
  const tot=sp.reduce((x,y)=>x+y[1],0),max=sp[0]?.[1]||1;
  const ms=[-5,-4,-3,-2,-1,0].map(n=>addMonth(month,n)).map(m=>{let i=0,e=0;for(const t of S.tx){const a=acct(t.acc);if(!a||t.date.slice(0,7)!==m||t.start||a.type==='tracking')continue;const v=toCAD(S,t,a);if(t.cat==='rta'){if(a.type!=='card')i+=v}else if(S.cats.some(c=>c.id===t.cat))e-=v}return[m,i,e]});
  return`<header><div class="row"><button class="btn s" data-a="prev">‹</button><h1 class="grow" style="text-align:center">${monthName(month)}</h1><button class="btn s" data-a="next">›</button></div></header>
  <h2>Gasto por categoría · ${D(tot)}</h2><div class="card">${sp.map(([n,v])=>`<div class="item"><span class="grow">${esc(n)}<div class="bar"><span style="width:${100*v/max}%"></span></div></span><span class="num">${D(v)}<div class="sub">${Math.round(100*v/tot)}%</div></span></div>`).join('')||'<div class="empty">Sin gastos este mes.</div>'}</div>
  <h2>Ingresos y gastos · 6 meses</h2><div class="card">${ms.map(([m,i,e])=>`<div class="item"><span class="grow">${monthName(m)}<div class="sub">Ingresos ${D(i)} · Gastos ${D(e)}</div></span>${pill(i-e)}</div>`).join('')}</div>`;
}
function vSettings(){
  const s=S.settings,rd=localStorage.getItem(KEY+'-rd');
  return`<header><h1>Ajustes</h1></header>
  <h2>Monedas</h2><label for="disp">Ver totales en</label><select class="f" id="disp">${CUR.map(c=>`<option ${s.display===c?'selected':''}>${c}</option>`).join('')}</select>
  <div class="row"><div class="grow"><label for="mxn">1 CAD = MXN</label><input class="f" id="mxn" inputmode="decimal" value="${s.rates.MXN}"></div><div class="grow"><label for="usd">1 CAD = USD</label><input class="f" id="usd" inputmode="decimal" value="${s.rates.USD}"></div></div>
  <div class="sub">${s.manualRates?'Tipo de cambio fijado a mano.':rd?'Actualizado automáticamente el '+rd+' (Frankfurter).':'Valores aproximados de diciembre 2026, hasta que haya conexión.'}</div><div class="btns"><button class="btn s" data-a="rates">Actualizar ahora</button></div>
  <h2>Convertidor</h2><div class="row"><input class="f grow" id="cv" inputmode="decimal" placeholder="Monto"><select class="f" id="cvc" style="width:96px">${CUR.map(c=>`<option>${c}</option>`).join('')}</select></div><div class="card item num" id="cvo" style="margin-top:6px">—</div>
  <h2>Bloqueo de la app</h2>${Lock.settings()}
  <h2>Sincronizar con Google Drive</h2>${Sync.settings()}
  <h2>Respaldo</h2><div class="btns"><button class="btn" data-a="export">Exportar respaldo</button><button class="btn s" data-a="exportcsv">Exportar CSV</button><button class="btn s" data-a="restore">Restaurar respaldo</button><button class="btn d" data-a="wipe">Borrar datos de este dispositivo</button></div>
  <p class="sub">Tus datos se guardan en la base de datos de este dispositivo (IndexedDB)${Sync.on()?' y, cifrados, en tu Google Drive':''}. Exporta un respaldo de vez en cuando.</p>`;
}
function render(){
  if(mode==='loading'||mode==='error')return;
  $('#app').innerHTML={budget:vBudget,accounts:vAccounts,reports:vReports,settings:vSettings}[view]();
  $('#nav').innerHTML=[['budget','▤','Presupuesto'],['accounts','▣','Cuentas'],['add','+','Agregar'],['reports','◔','Reportes'],['settings','⚙','Ajustes']].map(([v,i,l])=>`<button data-a="${v==='add'?'tx':'nav'}" data-id="${v==='add'?'':v}" class="${v==='add'?'add':view===v?'on':''}"><i>${i}</i>${l}</button>`).join('');
}

/* ---- formularios ---- */
let onOk=null,onDel=null;
const fld=(id,label,val='',extra='')=>`<label for="${id}">${label}</label><input class="f" id="${id}" value="${esc(val)}" ${extra}>`;
const sel=(id,label,opts,val)=>`<label for="${id}">${label}</label><select class="f" id="${id}">${opts.map(([v,t])=>`<option value="${esc(v)}" ${v===val?'selected':''}>${esc(t)}</option>`).join('')}</select>`;
function sheet(title,body,ok,del){
  onOk=ok;onDel=del;
  $('#panel').innerHTML=`<div class="row"><h1 class="grow">${esc(title)}</h1><button class="btn s" data-a="close" aria-label="Cerrar">✕</button></div>${body}<div class="btns">${ok?'<button class="btn" data-a="ok" style="flex:1">Guardar</button>':''}${del?'<button class="btn d" data-a="del">Eliminar</button>':''}</div>`;
  $('#sheet').classList.add('on');
}
const close=()=>$('#sheet').classList.remove('on');
const V=id=>$('#'+id).value.trim();
function confirmDel(btn,fn){if(btn.dataset.sure){fn()}else{btn.dataset.sure=1;btn.textContent='Toca otra vez para eliminar'}}
const catOpts=()=>[['','— Sin categoría —'],['rta','Ingreso: por asignar'],...S.cats.map(c=>[c.id,c.name])];
function txForm(id){
  if(!S.accounts.length)return accForm();
  const t=S.tx.find(x=>x.id===id);
  let kind=t?(t.transfer?'tr':t.amount>0?'in':'out'):'out';
  const a0=t?t.acc:(acct(accSel)&&!acct(accSel).closed?accSel:(S.accounts.find(a=>!a.closed)||S.accounts[0]).id);
  const isFrom=!t||!t.transfer||t.amount<0;
  const pair=t&&t.transfer?S.tx.find(x=>x.id===t.pair):null;
  const from=isFrom?t:pair,to=isFrom?pair:t;
  if(t?.start)return sheet('Saldo inicial',fld('amt','Saldo',(t.amount/100).toFixed(2),'inputmode="text"')+fld('date','Fecha',t.date,'type="date"'),()=>{t.amount=money(V('amt'))||0;t.date=V('date')||t.date;close();save()});
  const opts=S.accounts.filter(a=>!a.closed||a.id===t?.acc||a.id===t?.other).map(a=>[a.id,a.name+' ('+a.cur+')']);
  const payees=[...new Set(S.tx.map(x=>x.payee).filter(Boolean))].slice(-200);
  sheet(t?'Editar movimiento':'Nuevo movimiento',
   `<div class="seg" style="margin-top:8px">${[['out','Gasto'],['in','Ingreso'],['tr','Transferencia']].map(([k,l])=>`<button data-k="${k}">${l}</button>`).join('')}</div>`+
   fld('amt','Monto',t?dec(Math.abs((from||t).amount)):'','inputmode="decimal" placeholder="0.00"')+
   sel('acc','Cuenta',opts,from?.acc||a0)+
   `<div id="trbox">${sel('to','Hacia la cuenta',opts,to?.acc||opts.find(o=>o[0]!==a0)?.[0])}${fld('amt2','Monto recibido (solo si cambia la moneda; vacío = automático)',to&&from&&acct(to.acc)?.cur!==acct(from.acc)?.cur?dec(to.amount):'','inputmode="decimal"')}</div>`+
   `<div id="paybox">${fld('payee','Comercio / pagador',t&&!t.transfer?t.payee:'','list="payees"')}<datalist id="payees">${payees.map(p=>`<option value="${esc(p)}">`).join('')}</datalist></div>`+
   `<div id="catbox">${sel('cat','Categoría',catOpts(),(t?.transfer?from?.cat:t?.cat)||'')}</div>`+
   fld('date','Fecha',t?.date||today(),'type="date"')+fld('memo','Nota',t?.memo||''),
  ()=>{
    const amt=Math.abs(money(V('amt'))||0);if(!amt)return toast('Escribe un monto');
    const a=acct(V('acc')),date=V('date')||today(),memo=V('memo');
    const keep=(o,acc)=>o&&o.acc===acc.id?o.rate:rateOf(S,acc.cur);
    const drop=()=>{if(t)S.tx=S.tx.filter(x=>x.id!==t.id&&x.id!==t.pair)};
    if(kind==='tr'){
      const b=acct(V('to'));if(!b||b.id===a.id)return toast('Elige dos cuentas distintas');
      const crosses=(a.type==='tracking')!==(b.type==='tracking');
      if(crosses&&!V('cat'))return toast('Elige una categoría para mover dinero a/desde seguimiento');
      let r1=keep(from,a),r2=keep(to,b);
      const got=a.cur===b.cur?amt:Math.abs(money(V('amt2'))||Math.round(amt/r1*r2));
      const i=from?.id||uid(),j=to?.id||uid(),cat=crosses?V('cat'):'';
      if(a.cur===b.cur)r2=r1;else if(b.cur==='CAD'){r2=1;r1=amt/got}else r2=got*r1/amt;
      drop();
      S.tx.push({id:i,pair:j,transfer:true,acc:a.id,other:b.id,amount:-amt,date,memo,cat:a.type!=='tracking'?cat:'',rate:r1},{id:j,pair:i,transfer:true,acc:b.id,other:a.id,amount:got,date,memo,cat:a.type==='tracking'?cat:'',rate:r2});
    }else{
      if(a.type==='card'&&V('cat')==='rta')return toast('En tarjeta elige la categoría del reembolso, o registra un pago como Transferencia');
      const n={id:t&&!t.transfer?t.id:uid(),acc:a.id,amount:kind==='in'?amt:-amt,date,memo,payee:V('payee'),cat:a.type==='tracking'?'':V('cat'),rate:keep(t,a)};
      drop();S.tx.push(n);
    }
    close();save();
  },t?()=>{S.tx=S.tx.filter(x=>x.id!==t.id&&x.id!==t.pair);close();save()}:null);
  for(const id of['amt','acc','to'])$('#'+id).addEventListener('input',()=>{$('#amt2').value=''});
  const set=k=>{kind=k;document.querySelectorAll('[data-k]').forEach(b=>b.classList.toggle('on',b.dataset.k===k));$('#trbox').style.display=k==='tr'?'':'none';$('#paybox').style.display=k==='tr'?'none':'';if(k==='in'&&!V('cat'))$('#cat').value='rta';if(k!=='in'&&V('cat')==='rta')$('#cat').value=''};
  document.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>set(b.dataset.k));set(kind);
  $('#payee').onchange=()=>{const p=[...S.tx].reverse().find(x=>x.payee===V('payee')&&x.cat);if(p&&!V('cat'))$('#cat').value=p.cat};
}
function accForm(id){
  const a=acct(id);
  sheet(a?'Editar cuenta':'Nueva cuenta',fld('name','Nombre',a?.name||'','placeholder="p. ej. Débito principal"')+
   sel('type','Tipo',Object.entries(TYPES),a?.type||'chequing')+
   (a?`<div class="sub">Moneda: ${a.cur}</div>`:sel('cur','Moneda',CUR.map(c=>[c,c]),'CAD')+fld('bal','Saldo actual (en tarjeta, lo que debes)','','inputmode="decimal" placeholder="0.00"')),
  ()=>{
    if(!V('name'))return toast('Ponle un nombre');
    if(a){
      if(V('type')!==a.type&&S.tx.some(t=>t.acc===a.id&&!t.start))return toast('No se puede cambiar el tipo de una cuenta con movimientos. Crea otra cuenta.');
      a.name=V('name');a.type=V('type')}else{
      const n={id:uid(),name:V('name'),type:V('type'),cur:V('cur')};S.accounts.push(n);
      let b=money(V('bal'))||0;if(n.type==='card')b=-Math.abs(b);
      if(b)S.tx.push({id:uid(),acc:n.id,amount:b,date:today(),payee:'Saldo inicial',cat:'',start:true,rate:rateOf(S,n.cur)});
    }
    close();save();
  },a?()=>{
    if(S.recurring.some(r=>r.acc===a.id))return toast('Primero borra o cambia sus pagos recurrentes');
    if(S.tx.some(t=>t.acc===a.id&&!t.start)){
      if(balance(S,a.id))return toast('Para cerrarla, el saldo debe quedar en cero (transfiere el resto)');
      a.closed=true;toast('Cuenta cerrada; se conserva su historial');
    }else{S.tx=S.tx.filter(t=>t.acc!==a.id);S.accounts=S.accounts.filter(x=>x!==a)}
    accSel=null;close();save();
  }:null);
}
function catForm(id){
  const r=compute(S,month,today().slice(0,7)),pay=id.startsWith('pay:'),c=pay?{name:'Pago: '+acct(id.slice(4)).name}:S.cats.find(x=>x.id===id);
  const as=r.assigned[id]||0,av=pay?r.reserve[id.slice(4)]||0:r.avail[id]||0;
  sheet(c.name,`<div class="rta ${av<0?'b':'z'}"><span>Disponible</span><b>${D(av)}</b></div>`+
   fld('as','Asignado este mes (CAD). Puedes sumar: 100+25',dec(as),'inputmode="text" placeholder="0.00"')+
   (pay?'':sel('mv','Mover disponible de esta categoría a…',[['','No mover'],...S.cats.filter(x=>x.id!==id).map(x=>[x.id,x.name])],'')+fld('mva','Monto a mover (CAD)','','inputmode="decimal"')+
   sel('gt','Meta',[['','Sin meta'],['monthly','Asignar cada mes'],['date','Juntar un total para una fecha']],c.goal?.type||'')+fld('ga','Monto de la meta (CAD)',dec(c.goal?.amount),'inputmode="decimal"')+fld('gd','Mes límite (solo meta con fecha)',c.goal?.date||'','type="month"')+
   fld('nm','Nombre',c.name)+sel('gr','Grupo',S.groups.map(g=>[g.id,g.name]),c.group)),
  ()=>{
    const v=money(V('as'));if(v===null)return toast('Monto no válido');
    let x=0,t='',g=0;
    if(!pay){
      x=money(V('mva'));if(x===null||x<0)return toast('Monto a mover no válido');
      if(x&&!V('mv'))return toast('Elige a qué categoría mover');
      if(x>Math.max(0,av+v-as))return toast('No puedes mover más de lo disponible');
      t=V('gt');g=money(V('ga'));
      if(t&&!(g>0))return toast('Escribe el monto de la meta');
      if(t==='date'&&!V('gd'))return toast('Elige el mes límite');
    }
    const m=S.assigned[month]||(S.assigned[month]={});
    m[id]=v;
    if(!pay){
      if(x){m[id]-=x;m[V('mv')]=(m[V('mv')]||0)+x}
      if(t)c.goal={type:t,amount:g,date:V('gd')};else delete c.goal;
      c.name=V('nm')||c.name;c.group=V('gr');
    }
    close();save();
  },pay?null:()=>{
    if(S.tx.some(t=>t.cat===id)||S.recurring.some(r=>r.cat===id))return toast('Tiene movimientos o recurrentes. Cambia primero su categoría.');
    S.cats=S.cats.filter(x=>x!==c);for(const m in S.assigned)delete S.assigned[m][id];close();save()});
}

function recForm(id){
  if(!S.accounts.length)return accForm();
  const x=S.recurring.find(r=>r.id===id);
  sheet(x?'Editar recurrente':'Nuevo pago recurrente',
    fld('payee','Nombre',x?.payee||'','placeholder="p. ej. Internet"')+sel('io','Tipo',[['out','Gasto'],['in','Ingreso']],x&&x.amount>0?'in':'out')+
    fld('amt','Monto',x?dec(Math.abs(x.amount)):'','inputmode="decimal"')+sel('acc','Cuenta',S.accounts.map(a=>[a.id,a.name+' ('+a.cur+')']),x?.acc||S.accounts[0].id)+
    sel('cat','Categoría',catOpts(),x?.cat||'')+sel('freq','Frecuencia',Object.entries(FREQ),x?.freq||'monthly')+fld('date','Próxima fecha',x?.next||today(),'type="date"'),
  ()=>{
    const v=Math.abs(money(V('amt'))||0),payee=V('payee'),a=acct(V('acc')),date=V('date'),inc=V('io')==='in';
    if(!v||!payee||!date)return toast('Falta nombre, monto o fecha');
    let cat=V('cat');if(inc&&!cat&&a.type!=='card')cat='rta';
    if(cat==='rta'&&(!inc||a.type==='card'))return toast('Elige una categoría de gasto o reembolso');
    const n={id:x?.id||uid(),payee,acc:a.id,cat,amount:inc?v:-v,freq:V('freq'),next:date,day:x&&x.next===date?x.day:+date.slice(8)};
    S.recurring=S.recurring.filter(r=>r.id!==n.id).concat(n);close();save();
  },x?()=>{S.recurring=S.recurring.filter(r=>r!==x);close();save()}:null);
}

/* ---- importar ---- */
const script=src=>new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.head.appendChild(s)});
async function pdfLines(file){
  const b='vendor/';
  if(!window.pdfjsLib){await script(b+'pdf.min.js');await script(b+'pdf.worker.min.js')}
  const pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise,out=[];
  for(let p=1;p<=pdf.numPages;p++){
    const items=(await(await pdf.getPage(p)).getTextContent()).items.filter(i=>i.str.trim()),rows=[];
    for(const i of items){const y=i.transform[5];let r=rows.find(r=>Math.abs(r.y-y)<3);if(!r)rows.push(r={y,c:[]});r.c.push(i)}
    rows.sort((a,b)=>b.y-a.y).forEach(r=>out.push(r.c.sort((a,b)=>a.transform[4]-b.transform[4]).map(i=>i.str).join(' ')));
  }
  return out;
}
function importForm(){
  const a=acct(accSel);
  sheet('Importar a '+a.name,`<p class="sub">Elige un CSV o PDF de tu banco. Revisarás todo antes de guardar. El CSV es más confiable que el PDF.</p><input class="f" type="file" id="file" accept=".csv,.txt,.pdf,text/csv,application/pdf">${sel('ord','Si las fechas son como 03/04/2026',[['mdy','Mes/día/año'],['dmy','Día/mes/año']],'mdy')}${fld('yr','Año (si el PDF no lo muestra)',today().slice(0,4),'inputmode="numeric"')}<div id="map"></div>`,null);
  $('#file').onchange=async e=>{
    const f=e.target.files[0];if(!f)return;
    try{
      if(/\.pdf$/i.test(f.name)||f.type==='application/pdf'){
        $('#map').innerHTML='<div class="empty">Leyendo PDF…</div>';
        const rows=parsePDFLines(await pdfLines(f),V('ord'),V('yr'));
        if(!rows.length)$('#map').innerHTML='<div class="note">No encontré movimientos en este PDF (si es escaneado, no tiene texto). Prueba con el CSV.</div>';
        else review(a,rows,true);
      }else mapCSV(a,parseCSV(await f.text()));
    }catch(err){$('#map').innerHTML='<div class="note">No pude leer el archivo. Prueba con el CSV de tu banco.</div>'}
  };
}
function mapCSV(a,rows){
  if(!rows.length)return toast('El archivo está vacío');
  const hasHead=!rows[0].some(x=>parseDate(x,'mdy')||parseDate(x,'dmy')),head=hasHead?rows[0].map(x=>x.toLowerCase()):[],body=hasHead?rows.slice(1):rows;
  if(!body.length)return toast('No hay movimientos');
  const n=Math.max(...rows.map(r=>r.length)),find=re=>head.findIndex(h=>re.test(h));
  let{date,desc,amt,out,inn}=guessColumns(body);
  if(hasHead){
    const d=find(/date|fecha/),p=find(/desc|payee|merchant|concept|detalle|name/),m=find(/amount|monto|importe|^cad\$/),o=find(/debit|withdraw|cargo|retiro/),i=find(/credit(?!.*card)|deposit|abono/);
    if(d>=0)date=d;if(p>=0)desc=p;
    if(o>=0&&i>=0){out=o;inn=i;amt=-1}else if(m>=0){amt=m;out=inn=-1}
  }
  if(date>=0)$('#ord').value=dateOrder(body.map(r=>r[date]),V('ord'));
  const cols=[['-1','—'],...Array.from({length:n},(_,i)=>[String(i),(hasHead?rows[0][i]:'Columna '+(i+1))+' · '+(body[0][i]||'').slice(0,18)])];
  $('#map').innerHTML=sel('cd','Fecha',cols,String(date))+sel('cp','Descripción',cols,String(desc))+sel('ca','Monto (una sola columna)',cols,String(amt))+sel('co','…o columna de cargos',cols,String(out))+sel('ci','…y columna de abonos',cols,String(inn))+'<div class="btns"><button class="btn" id="go">Revisar</button></div>';
  $('#go').onclick=()=>{
    const g=id=>+V(id);
    const res=body.map(r=>{const d=parseDate(r[g('cd')],V('ord'),V('yr'));let v=null;
      if(g('ca')>=0)v=parseAmount(r[g('ca')]);else{const o=parseAmount(r[g('co')]),i=parseAmount(r[g('ci')]);if(o)v=-Math.abs(o);else if(i)v=Math.abs(i)}
      return d&&v?{date:d,payee:(r[g('cp')]||'').trim(),amount:v}:null}).filter(Boolean);
    if(!res.length)return toast('No se reconoció ninguna fila. Revisa las columnas y el formato de fecha.');
    review(a,res,false);if(res.length<body.length)toast((body.length-res.length)+' fila(s) no se reconocieron y se omitirán');
  };
}
function review(a,rows,isPdf){
  const seen={};for(const t of S.tx)if(t.acc===a.id){const k=t.date+'|'+t.amount;seen[k]=(seen[k]||0)+1}
  rows.forEach(r=>{const k=r.date+'|'+r.amount;r.dup=seen[k]>0;if(r.dup)seen[k]--;r.on=!r.dup;const p=[...S.tx].reverse().find(t=>t.payee&&t.payee.toLowerCase()===r.payee.toLowerCase()&&t.cat);r.cat=p?p.cat:''});const inc=r=>r.cat||(r.amount>0&&a.type!=='card'?'rta':'');
  const draw=()=>{$('#map').innerHTML=`${isPdf?'<div class="note">En PDF el signo no siempre se detecta. Todo se toma como gasto salvo lo marcado “CR”; toca un monto para cambiarlo.</div>':''}<div class="btns"><button class="btn s" id="flip">Invertir signos</button><button class="btn" id="do">Importar ${rows.filter(r=>r.on).length}</button></div><div class="card" style="margin-top:8px">${rows.map((r,i)=>`<div class="item"><input type="checkbox" data-i="${i}" ${r.on?'checked':''} aria-label="Incluir"><span class="grow">${esc(r.payee)}<div class="sub">${r.date}${r.dup?' · posible duplicado':''}</div></span><button class="num pill ${r.amount>0?'g':''}" data-s="${i}">${fmt(r.amount,a.cur)}</button></div>`).join('')}</div>`;
    $('#flip').onclick=()=>{rows.forEach(r=>r.amount=-r.amount);draw()};
    document.querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>{rows[b.dataset.s].amount*=-1;draw()});
    document.querySelectorAll('[data-i]').forEach(b=>b.onchange=()=>{rows[b.dataset.i].on=b.checked;draw()});
    $('#do').onclick=()=>{const add=rows.filter(r=>r.on);add.forEach(r=>S.tx.push({id:uid(),acc:a.id,date:r.date,payee:r.payee,amount:r.amount,cat:a.type==='tracking'?'':inc(r),memo:'',rate:rateOf(S,a.cur)}));close();save();toast(add.length+' movimientos importados')};
  };draw();
}

/* ---- eventos ---- */
const actions={
  nav:id=>{view=id;accSel=null;search='';render();scrollTo(0,0)},
  prev:()=>{month=addMonth(month,-1);render()},next:()=>{month=addMonth(month,1);render()},
  tx:id=>txForm(id),acc:id=>accForm(id),cat:id=>catForm(id),
  open:id=>{accSel=id;search='';render()},back:()=>{accSel=null;render()},
  uncat:()=>{view='accounts';accSel='uncat';render()},
  close,ok:()=>onOk(),del:(id,b)=>confirmDel(b,onDel),reload:()=>location.reload(),
  rec:id=>recForm(id),
  post:id=>{const x=S.recurring.find(r=>r.id===id),a=x&&acct(x.acc);if(!a)return;sheet('Registrar '+x.payee,fld('amt','Monto',dec(Math.abs(x.amount)),'inputmode="decimal"')+fld('date','Fecha',x.next,'type="date"'),()=>{const v=Math.abs(money(V('amt'))||0);if(!v)return toast('Escribe un monto');const rid='rec-'+x.id+'-'+x.next;if(!S.tx.some(t=>t.id===rid))S.tx.push({id:rid,acc:a.id,amount:x.amount<0?-v:v,date:V('date')||x.next,payee:x.payee,cat:a.type==='tracking'?'':x.cat,memo:'',rate:rateOf(S,a.cur)});x.next=nextDate(x.next,x.freq,x.day);close();save()})},
  skip:id=>{const x=S.recurring.find(r=>r.id===id);x.next=nextDate(x.next,x.freq,x.day);save()},
  rates:()=>updateRates(true),
  import:importForm,
  reconcile:()=>{const a=acct(accSel);sheet('Conciliar',`<p class="sub">Escribe el saldo que muestra tu banco. Si no coincide, se crea un ajuste.${a.type==='card'?' En tarjeta, la deuda va en negativo.':''}</p>`+fld('real','Saldo real',(S.tx.reduce((x,t)=>t.acc===a.id&&t.date<=today()?x+t.amount:x,0)/100).toFixed(2),'inputmode="text"'),()=>{const v=V('real')?money(V('real')):null;if(v===null)return toast('Monto no válido');const d=v-S.tx.reduce((x,t)=>t.acc===a.id&&t.date<=today()?x+t.amount:x,0);if(d)S.tx.push({id:uid(),acc:a.id,amount:d,date:today(),payee:'Ajuste de conciliación',cat:a.type==='tracking'||a.type==='card'?'':'rta',rate:rateOf(S,a.cur)});close();save();toast(d?'Ajuste creado':'El saldo ya coincide')})},
  copy:()=>{const p=S.assigned[addMonth(month,-1)];if(!p)return toast('El mes anterior no tiene asignaciones');const m=S.assigned[month]||(S.assigned[month]={});let n=0;for(const k in p)if(!m[k]&&p[k]){m[k]=p[k];n++}save();toast(n?'Copiado':'No había nada nuevo que copiar')},
  fund:()=>{const r=compute(S,month,today().slice(0,7)),m=S.assigned[month]||(S.assigned[month]={});let left=r.rta;for(const c of S.cats){const x=Math.min(left,needed(c,month,r.assigned[c.id]||0,r.avail[c.id]||0));if(x>0){m[c.id]=(m[c.id]||0)+x;left-=x}}if(left===r.rta)return toast('No hay dinero por asignar');save()},
  newcat:g=>sheet('Nueva categoría',fld('nm','Nombre'),()=>{if(!V('nm'))return;S.cats.push({id:uid(),group:g,name:V('nm')});close();save()}),
  newgroup:()=>sheet('Nuevo grupo',fld('nm','Nombre'),()=>{if(!V('nm'))return;const g={id:uid(),name:V('nm')};S.groups.push(g);S.cats.push({id:uid(),group:g.id,name:'Nueva categoría'});close();save()}),
  export:()=>download('finapp-respaldo-'+today()+'.json',JSON.stringify(S)),
  exportcsv:()=>{const q=v=>'"'+String(v??'').replace(/^(?=[=+@\t\r]|-(?!\d))/,"'").replace(/"/g,'""')+'"';const csv=['Fecha,Cuenta,Moneda,Comercio,Categoria,Nota,Monto',...S.tx.map(t=>{const a=acct(t.acc);return[t.date,a?.name,a?.cur,t.payee,catName(t),t.memo,(t.amount/100).toFixed(2)].map(q).join(',')})].join('\n');download('finapp-'+today()+'.csv',csv)},
  restore:()=>{sheet('Restaurar respaldo','<p class="note">Reemplaza todos los datos actuales.</p><input class="f" type="file" id="bk" accept=".json,application/json">',null);$('#bk').onchange=async e=>{try{const d=JSON.parse(await e.target.files[0].text());if(!Array.isArray(d.tx)||!Array.isArray(d.accounts)||!Array.isArray(d.cats))throw 0;S=Object.assign(defaultState(),d,{stamps:S.stamps});close();save();toast('Respaldo restaurado')}catch(x){toast('Ese archivo no es un respaldo válido')}}},
  wipe:(id,b)=>confirmDel(b,async()=>{await Sync.disconnect();S=defaultState();persist();render();toast('Datos borrados de este dispositivo')})
};
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b)actions[b.dataset.a](b.dataset.id,b);else if(e.target.id==='sheet')close()});
document.addEventListener('input',e=>{
  if(e.target.id==='search'){search=e.target.value;const p=e.target.selectionStart;render();const s=$('#search');s.focus();s.setSelectionRange(p,p)}
  if(e.target.id==='cv'||e.target.id==='cvc'){const v=parseAmount(V('cv')),c=V('cvc');$('#cvo').textContent=v===null?'—':CUR.filter(x=>x!==c).map(x=>fmt(Math.round(v/(S.settings.rates[c]||1)*(S.settings.rates[x]||1)),x)).join('  ·  ')}
});
document.addEventListener('change',e=>{
  const i=e.target.id;
  if(i==='disp'){S.settings.display=e.target.value;save()}
  if(i==='mxn'||i==='usd'){const v=parseFloat(e.target.value.replace(',','.'));if(v>0){S.settings.rates={...S.settings.rates,[i.toUpperCase()]:v};S.settings.manualRates=true;save()}else toast('Tipo de cambio no válido')}
});
addEventListener('online',()=>{updateRates();Sync.soon()});
