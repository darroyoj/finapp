/* Copia cifrada en la carpeta privada de la app dentro del Google Drive de cada usuario */
const Crypt=(()=>{
  const enc=new TextEncoder(),dec=new TextDecoder();
  const b64=b=>{const u=new Uint8Array(b);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s)};
  const un=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  async function key(pass,salt){
    const k=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt:un(salt),iterations:600000,hash:'SHA-256'},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  return{
    key,newSalt:()=>b64(crypto.getRandomValues(new Uint8Array(16))),
    async seal(k,salt,obj){const iv=crypto.getRandomValues(new Uint8Array(12));return{v:1,salt,iv:b64(iv),data:b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},k,enc.encode(JSON.stringify(obj))))}},
    async open(k,f){return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un(f.iv)},k,un(f.data))))}
  };
})();
const Sync=(()=>{
  const NAME='finapp.enc.json',API='https://www.googleapis.com/drive/v3/files';
  let token='',exp=0,cfg=null,client=null,timer=0,busy=false,again=false,status='';
  const idb=(mode,fn)=>new Promise((ok,no)=>{const r=indexedDB.open('finapp',1);r.onupgradeneeded=()=>r.result.createObjectStore('k');r.onerror=no;r.onsuccess=()=>{const t=r.result.transaction('k',mode),q=fn(t.objectStore('k'));t.oncomplete=()=>{r.result.close();ok(q.result)};t.onerror=no}});
  const clientId=()=>GOOGLE_CLIENT_ID||localStorage.getItem('finapp-v1-cid')||'';
  const ready=()=>token&&Date.now()<exp;
  const say=m=>{status=m;if(view==='settings'&&!document.getElementById('sheet').classList.contains('on'))render()};
  const loadGoogle=()=>window.google?.accounts?Promise.resolve():script('https://accounts.google.com/gsi/client');
  async function auth(){
    await loadGoogle();
    return new Promise((ok,no)=>{
      client=google.accounts.oauth2.initTokenClient({client_id:clientId(),scope:'https://www.googleapis.com/auth/drive.appdata',
        callback:r=>{if(r.access_token){token=r.access_token;exp=Date.now()+(r.expires_in-60)*1000;ok()}else no(new Error('auth'))},error_callback:()=>no(new Error('auth'))});
      client.requestAccessToken();
    });
  }
  async function call(url,opt={}){
    const r=await fetch(url,{...opt,headers:{Authorization:'Bearer '+token,...opt.headers}});
    if(r.status===401){token='';throw new Error('auth')}
    if(!r.ok)throw new Error('drive '+r.status);
    return r;
  }
  const list=async()=>(await(await call(API+'?spaces=appDataFolder&orderBy=createdTime&fields=files(id,name)&q='+encodeURIComponent("name='"+NAME+"'"))).json()).files;
  const read=async id=>(await call(API+'/'+id+'?alt=media')).json();
  async function write(id,body){
    if(!id)id=(await(await call(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:NAME,parents:['appDataFolder']})})).json()).id;
    await call('https://www.googleapis.com/upload/drive/v3/files/'+id+'?uploadType=media',{method:'PATCH',headers:{'Content-Type':'application/json'},body});
  }
  async function run(){
    if(!cfg||!ready()||!navigator.onLine)return;
    const open=()=>document.getElementById('sheet').classList.contains('on')&&!document.getElementById('pw');
    if(open()){Sync.soon();return}
    if(busy){again=true;return}
    busy=true;say('Sincronizando…');
    try{
      const files=await list();let remote=null;
      for(const f of files){
        const env=await read(f.id).catch(e=>{if(e instanceof SyntaxError)return null;throw e});if(!env)continue;
        let data;try{data=await Crypt.open(cfg.key,env)}catch(e){throw new Error('pass')}
        remote=remote?merge(remote,data):data;
      }
      if(open()){busy=false;Sync.soon();return}
      if(remote){
        const m=merge(S,remote);
        if(JSON.stringify([...flatten(m)].sort())!==JSON.stringify([...flatten(S)].sort())){S=m;persist();if(!document.getElementById('sheet').classList.contains('on'))render()}
        else S.stamps=m.stamps,persist();
      }
      await write(files[0]?.id,JSON.stringify(await Crypt.seal(cfg.key,cfg.salt,S)));
      for(const f of files.slice(1))await call(API+'/'+f.id,{method:'DELETE'});
      say('Sincronizado a las '+new Date().toLocaleTimeString('es-MX',{hour:'2-digit',minute:'2-digit'}));
    }catch(e){
      say(e.message==='pass'?'La contraseña no coincide con la copia en Drive. Desconecta y vuelve a conectar.':e.message==='auth'?'Toca "Sincronizar ahora" para volver a entrar.':'No se pudo sincronizar. Tus datos siguen en este dispositivo.');
    }
    busy=false;if(again){again=false;run()}
  }
  async function connect(pass){
    await auth();
    const files=await list();let salt,key;
    if(files.length){const env=await read(files[0].id);salt=env.salt;key=await Crypt.key(pass,salt);await Crypt.open(key,env).catch(()=>{throw new Error('pass')})}
    else{salt=Crypt.newSalt();key=await Crypt.key(pass,salt)}
    cfg={key,salt};await idb('readwrite',s=>s.put(cfg,'sync'));
    await run();render();
  }
  const form=()=>{
    if(!clientId())return toast('Falta el ID de cliente de Google (ver guía de instalación)');
    loadGoogle().catch(()=>{});
    sheet('Conectar Google Drive','<p class="note">Elige una contraseña de al menos 12 caracteres y guárdala bien: sin ella no se puede abrir la copia en Drive. En tu segundo dispositivo usa la misma.</p>'+fld('pw','Contraseña de cifrado','','type="password" autocomplete="off"')+fld('pw2','Repítela','','type="password" autocomplete="off"'),async()=>{
      const p=$('#pw').value;if(p.length<12)return toast('Usa al menos 12 caracteres');if(p!==$('#pw2').value)return toast('No coinciden');
      try{await connect(p);close();toast('Drive conectado')}catch(e){toast(e.message==='pass'?'Esa contraseña no abre la copia que ya existe en tu Drive':'No se pudo conectar con Google')}
    });
  };
  return{
    on:()=>!!cfg,
    async init(){try{cfg=await idb('readonly',s=>s.get('sync'))||null}catch(e){}if(cfg){loadGoogle().catch(()=>{});render()}
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)run()})},
    soon(){if(!cfg)return;clearTimeout(timer);timer=setTimeout(run,2500)},
    async disconnect(){cfg=null;token='';status='';try{await idb('readwrite',s=>s.delete('sync'))}catch(e){}},
    settings(){
      if(cfg)return`<p class="sub">${esc(status||'Conectado. Toca "Sincronizar ahora" al abrir la app.')}</p><div class="btns"><button class="btn" data-a="syncnow">Sincronizar ahora</button><button class="btn s" data-a="syncoff">Desconectar</button></div>`;
      return`<p class="sub">Opcional. Para ver la misma información en celular y laptop. Se sube cifrada.</p>${GOOGLE_CLIENT_ID?'':fld('cid','ID de cliente de Google (solo una vez)',localStorage.getItem('finapp-v1-cid')||'')}<div class="btns"><button class="btn" data-a="syncon">Conectar</button></div>`;
    },
    actions:{syncon:()=>form(),syncnow:async()=>{try{if(!ready())await auth();await run()}catch(e){toast('No se pudo conectar con Google')}},
      syncoff:(id,b)=>confirmDel(b,async()=>{await Sync.disconnect();render()})}
  };
})();
Object.assign(actions,Lock.actions,Sync.actions);
document.addEventListener('change',e=>{if(e.target.id==='cid')localStorage.setItem('finapp-v1-cid',e.target.value.trim())});
boot();
