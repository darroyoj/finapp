/* Bloqueo: huella/rostro (passkey del dispositivo) y PIN de 6 dígitos. Se configura en cada dispositivo. */
const Lock=(()=>{
  const K='finapp-v1-lock',IDLE=3*60e3;
  const get=()=>{try{return JSON.parse(localStorage.getItem(K))}catch(e){return null}};
  const put=v=>localStorage.setItem(K,JSON.stringify(v));
  const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))),un=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
  let locked=false,last=Date.now(),hiddenAt=0;
  async function hash(pin,salt){
    const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
    return b64(await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'},k,256));
  }
  const box=()=>document.getElementById('lock');
  function show(){
    if(!get())return;locked=true;close();document.body.classList.add('locked');
    box().innerHTML=`<div><h1>Finapp</h1><p class="sub">Escribe tu PIN de 6 dígitos</p><input class="f" id="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" aria-label="PIN"><p class="sub" id="pinmsg"></p>${get().cred?'<button class="btn" id="bio">Usar huella o rostro</button>':''}<p><button class="sub" id="forgot">Olvidé mi PIN</button></p></div>`;
    document.getElementById('pin').oninput=e=>{if(e.target.value.length===6)tryPin(e.target.value)};
    const bio=document.getElementById('bio');if(bio)bio.onclick=tryBio;
    document.getElementById('forgot').onclick=e=>{const b=e.target;if(!b.dataset.sure){b.dataset.sure=1;b.textContent='Se borrarán los datos de ESTE dispositivo. Toca otra vez para confirmar';return}
      Sync.disconnect().then(()=>idb('readwrite',o=>o.delete('data'))).then(()=>{['finapp-v1',K,'finapp-v1-rt','finapp-v1-rd'].forEach(k=>localStorage.removeItem(k));location.reload()})};
  }
  function open_(){locked=false;last=Date.now();document.body.classList.remove('locked');box().innerHTML=''}
  async function tryPin(pin){
    const c=get(),msg=document.getElementById('pinmsg'),inp=document.getElementById('pin');
    if(c.until>Date.now()){msg.textContent='Espera '+Math.ceil((c.until-Date.now())/1000)+' segundos';inp.value='';return}
    if(await hash(pin,un(c.salt))===c.hash){c.fails=0;c.until=0;put(c);open_()}
    else{c.fails=(c.fails||0)+1;if(c.fails>=5)c.until=Date.now()+30e3*2**Math.min(c.fails-5,6);put(c);msg.textContent='PIN incorrecto';inp.value=''}
  }
  async function tryBio(){
    try{
      const r=await navigator.credentials.get({publicKey:{challenge:rnd(32),allowCredentials:[{type:'public-key',id:un(get().cred)}],userVerification:'required',timeout:60000}});
      if(new Uint8Array(r.response.authenticatorData)[32]&4)open_();
    }catch(e){const m=document.getElementById('pinmsg');if(m)m.textContent='No se verificó. Usa tu PIN.'}
  }
  async function addBio(){
    try{
      const c=await navigator.credentials.create({publicKey:{challenge:rnd(32),rp:{name:'Finapp'},user:{id:rnd(16),name:'finapp',displayName:'Finapp'},pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],authenticatorSelection:{authenticatorAttachment:'platform',userVerification:'required',residentKey:'discouraged'},timeout:60000}});
      put({...get(),cred:b64(c.rawId)});render();toast('Huella o rostro activado');
    }catch(e){toast('No se pudo activar. Este dispositivo sigue usando el PIN.')}
  }
  function pinForm(){
    sheet('PIN de 6 dígitos',fld('p1','Nuevo PIN','','type="password" inputmode="numeric" maxlength="6"')+fld('p2','Repite el PIN','','type="password" inputmode="numeric" maxlength="6"'),async()=>{
      if(!/^\d{6}$/.test(V('p1')))return toast('El PIN debe tener 6 dígitos');
      if(V('p1')!==V('p2'))return toast('Los PIN no coinciden');
      const salt=rnd(16);put({...(get()||{}),salt:b64(salt),hash:await hash(V('p1'),salt),fails:0,until:0});close();render();toast('PIN guardado');
    });
  }
  return{
    start(){
      if(get())show();
      for(const e of['pointerdown','keydown','scroll'])addEventListener(e,()=>{if(!locked)last=Date.now()},true);
      setInterval(()=>{if(!locked&&get()&&Date.now()-last>IDLE)show()},10e3);
      document.addEventListener('visibilitychange',()=>{if(document.hidden)hiddenAt=Date.now();else if(!locked&&get()&&hiddenAt&&Date.now()-hiddenAt>60e3)show()});
    },
    settings(){
      const c=get();
      return c?`<div class="btns"><button class="btn s" data-a="pin">Cambiar PIN</button><button class="btn s" data-a="bio">${c.cred?'Volver a registrar':'Activar'} huella o rostro</button><button class="btn s" data-a="locknow">Bloquear ahora</button><button class="btn d" data-a="nolock">Quitar bloqueo</button></div>`
        :`<p class="sub">Primero crea un PIN; después puedes activar huella o rostro.</p><div class="btns"><button class="btn" data-a="pin">Crear PIN</button></div>`;
    },
    actions:{pin:()=>pinForm(),bio:()=>addBio(),locknow:()=>show(),nolock:(id,b)=>confirmDel(b,()=>{localStorage.removeItem(K);render()})}
  };
})();
