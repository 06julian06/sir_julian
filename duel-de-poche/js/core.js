/* Duel de Poche — noyau partagé : utilitaires, audio, musique, réseau P2P, QR, lobby, rendu 3D */
(function(){
"use strict";
const DP=window.DP={};
const $=DP.$=id=>document.getElementById(id);
DP.clamp=(v,a,b)=>v<a?a:v>b?b:v;
DP.lerp=(a,b,t)=>a+(b-a)*t;
DP.store={
  get(k,d){ try{ const v=localStorage.getItem('dp_'+k); return v===null?d:JSON.parse(v); }catch(e){ return d; } },
  set(k,v){ try{ localStorage.setItem('dp_'+k,JSON.stringify(v)); }catch(e){} }
};
DP.toast=function(msg,ms){
  let t=$('dp-toast'); if(!t){ t=document.createElement('div'); t.id='dp-toast'; t.setAttribute('role','status'); document.body.appendChild(t); }
  t.textContent=msg; t.classList.add('show');
  clearTimeout(DP.toast._h); DP.toast._h=setTimeout(()=>t.classList.remove('show'),ms||2200);
};
DP.vibrate=ms=>{ try{ navigator.vibrate&&navigator.vibrate(ms); }catch(e){} };
DP.el=function(tag,attrs,html){
  const e=document.createElement(tag);
  if(attrs) for(const k in attrs){
    if(k==='class') e.className=attrs[k];
    else if(k.slice(0,2)==='on') e.addEventListener(k.slice(2),attrs[k]);
    else e.setAttribute(k,attrs[k]);
  }
  if(html!=null) e.innerHTML=html;
  return e;
};
DP.fmtClock=s=>{ s=Math.max(0,Math.ceil(s)); return Math.floor(s/60)+':'+String(s%60).padStart(2,'0'); };
DP.registerSW=function(){
  if(!('serviceWorker' in navigator) || location.protocol!=='https:') return;
  try{ navigator.serviceWorker.register('sw.js').catch(()=>{}); }catch(e){}
};

/* ================= AUDIO ================= */
const A=DP.audio={sfxOn:DP.store.get('sfx',true), musicOn:DP.store.get('music',true)};
let ac=null, sfxBus=null, musBus=null, revIn=null, noiseBuf=null;
function impulse(c,sec){
  const len=Math.floor(c.sampleRate*sec), b=c.createBuffer(2,len,c.sampleRate);
  for(let ch=0;ch<2;ch++){ const d=b.getChannelData(ch); for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,3.2); }
  return b;
}
A.ctx=function(){
  if(ac) return ac;
  const C=window.AudioContext||window.webkitAudioContext; if(!C) return null;
  try{
    ac=new C();
    const comp=ac.createDynamicsCompressor(); comp.threshold.value=-16; comp.knee.value=10; comp.ratio.value=4; comp.connect(ac.destination);
    const master=ac.createGain(); master.gain.value=0.9; master.connect(comp);
    const rev=ac.createConvolver(); rev.buffer=impulse(ac,2.4);
    revIn=ac.createGain(); revIn.gain.value=1; revIn.connect(rev); rev.connect(master);
    sfxBus=ac.createGain(); sfxBus.gain.value=A.sfxOn?1:0; sfxBus.connect(master);
    const sfxSend=ac.createGain(); sfxSend.gain.value=0.12; sfxBus.connect(sfxSend); sfxSend.connect(revIn);
    musBus=ac.createGain(); musBus.gain.value=A.musicOn?0.5:0; musBus.connect(master);
    const musSend=ac.createGain(); musSend.gain.value=0.4; musBus.connect(musSend); musSend.connect(revIn);
    noiseBuf=ac.createBuffer(1,ac.sampleRate*2,ac.sampleRate);
    const d=noiseBuf.getChannelData(0); for(let i=0;i<d.length;i++) d[i]=Math.random()*2-1;
  }catch(e){ ac=null; }
  return ac;
};
A.unlock=function(){ const c=A.ctx(); if(c&&c.state==='suspended') c.resume(); };
document.addEventListener('pointerdown',A.unlock,{passive:true});
document.addEventListener('keydown',A.unlock);
A.setSfx=function(v){ A.sfxOn=v; DP.store.set('sfx',v); if(sfxBus) sfxBus.gain.value=v?1:0; };
A.setMusic=function(v){ A.musicOn=v; DP.store.set('music',v); if(musBus&&ac) musBus.gain.setTargetAtTime(v?0.5:0,ac.currentTime,0.08); };

function voice(bus,o){
  const c=A.ctx(); if(!c||!bus) return;
  const t=Math.max(c.currentTime, o.t!=null?o.t:c.currentTime)+(o.at||0);
  const osc=c.createOscillator(); osc.type=o.type||'sine';
  osc.frequency.setValueAtTime(o.f0,t);
  if(o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20,o.f1),t+(o.glide||o.dur));
  if(o.detune) osc.detune.value=o.detune;
  const atk=o.attack||0.004, sus=o.sustain||0, end=t+atk+sus+o.dur;
  const g=c.createGain();
  g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(o.vol,t+atk);
  if(sus) g.gain.setValueAtTime(o.vol,t+atk+sus);
  g.gain.exponentialRampToValueAtTime(0.0001,end);
  let n=osc;
  if(o.lp){
    const f=c.createBiquadFilter(); f.type='lowpass'; f.frequency.setValueAtTime(o.lp,t);
    if(o.lp1) f.frequency.exponentialRampToValueAtTime(o.lp1,end);
    f.Q.value=o.q||0.8; osc.connect(f); n=f;
  }
  if(o.pan && c.createStereoPanner){ const p=c.createStereoPanner(); p.pan.value=o.pan; n.connect(p); n=p; }
  n.connect(g); g.connect(bus);
  osc.start(t); osc.stop(end+0.05);
}
function noiseV(bus,o){
  const c=A.ctx(); if(!c||!bus) return;
  const t=Math.max(c.currentTime, o.t!=null?o.t:c.currentTime)+(o.at||0);
  const s=c.createBufferSource(); s.buffer=noiseBuf;
  const f=c.createBiquadFilter(); f.type=o.type||'bandpass'; f.frequency.setValueAtTime(o.freq||1000,t);
  if(o.freq1) f.frequency.exponentialRampToValueAtTime(o.freq1,t+o.dur);
  f.Q.value=o.q||1;
  const atk=o.attack||0.002, g=c.createGain();
  g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(o.vol,t+atk); g.gain.exponentialRampToValueAtTime(0.0001,t+atk+o.dur);
  s.connect(f); f.connect(g); g.connect(bus);
  s.start(t, Math.random()*1.4); s.stop(t+atk+o.dur+0.05);
}

const sfxDefs={}, sfxLast={};
DP.sfx=function(name,opt){
  if(!A.sfxOn) return;
  const f=sfxDefs[name]; if(!f) return;
  const now=performance.now(); if(now-(sfxLast[name]||0)<(f.gap||55)) return;
  sfxLast[name]=now;
  if(!A.ctx()) return;
  f(opt||{});
};
DP.sfx.define=defs=>Object.assign(sfxDefs,defs);
DP.sfx.tone=o=>{ if(A.ctx()) voice(sfxBus,o); };
DP.sfx.noise=o=>{ if(A.ctx()) noiseV(sfxBus,o); };

/* ================= MUSIQUE (séquenceur) ================= */
const M=DP.music={intensity:0};
const mtof=M.mtof=m=>440*Math.pow(2,(m-69)/12);
const inst=M.inst={
  pluck(m,t,d,v){ v=v||0.11; voice(musBus,{t,type:'triangle',f0:mtof(m),dur:d||0.6,vol:v,lp:3400,lp1:500}); voice(musBus,{t,type:'sine',f0:mtof(m+12),dur:(d||0.6)*0.4,vol:v*0.3}); },
  marimba(m,t,d,v){ v=v||0.13; voice(musBus,{t,type:'sine',f0:mtof(m),dur:d||0.7,vol:v}); voice(musBus,{t,type:'sine',f0:mtof(m)*3.98,dur:0.07,vol:v*0.35}); },
  bell(m,t,d,v){ v=v||0.06; voice(musBus,{t,type:'sine',f0:mtof(m),dur:d||1.6,vol:v}); voice(musBus,{t,type:'sine',f0:mtof(m)*2.76,dur:(d||1.6)*0.45,vol:v*0.45}); },
  pad(ch,t,d,v){ v=v||0.022; ch.forEach(m=>{ [-9,9].forEach(dt=>voice(musBus,{t,type:'sawtooth',f0:mtof(m),attack:0.6,sustain:Math.max(0.1,d-0.6),dur:0.9,vol:v,lp:850,detune:dt})); }); },
  bass(m,t,d,v){ voice(musBus,{t,type:'triangle',f0:mtof(m),dur:d||0.45,vol:v||0.2,lp:650}); },
  brass(m,t,d,v){ v=v||0.05; [-7,7].forEach(dt=>voice(musBus,{t,type:'sawtooth',f0:mtof(m),attack:0.05,sustain:(d||0.3)*0.55,dur:(d||0.3)*0.5,vol:v,lp:450,lp1:1500,detune:dt})); },
  kick(t,v){ voice(musBus,{t,type:'sine',f0:140,f1:42,glide:0.12,dur:0.32,vol:v||0.38}); },
  timp(m,t,v){ v=v||0.28; voice(musBus,{t,type:'sine',f0:mtof(m)*1.05,f1:mtof(m),glide:0.12,dur:0.9,vol:v}); noiseV(musBus,{t,dur:0.22,vol:v*0.25,freq:200,type:'lowpass'}); },
  snare(t,v){ v=v||0.15; noiseV(musBus,{t,dur:0.13,vol:v,freq:1900,q:0.7}); voice(musBus,{t,type:'triangle',f0:210,f1:140,dur:0.07,vol:v*0.45}); },
  hat(t,v){ noiseV(musBus,{t,dur:0.03,vol:v||0.05,freq:8200,type:'highpass'}); },
  shaker(t,v){ noiseV(musBus,{t,dur:0.06,vol:v||0.045,freq:6200,q:0.6,attack:0.018}); }
};
let mTimer=null, song=null, mStep=0, nextT=0;
M.play=function(s){
  M.stop(); song=s; if(!A.ctx()) return;
  mStep=0; nextT=ac.currentTime+0.2; mTimer=setInterval(mTick,30);
};
M.stop=function(){ if(mTimer) clearInterval(mTimer); mTimer=null; };
function mTick(){
  if(!song||!ac) return;
  if(ac.state!=='running'){ nextT=ac.currentTime+0.1; return; }
  const spb=60/song.bpm/song.div;
  if(nextT<ac.currentTime-0.5) nextT=ac.currentTime+0.05;
  while(nextT<ac.currentTime+0.16){
    if(A.musicOn) song.step(mStep,nextT,spb,M.intensity,inst);
    mStep++; nextT+=spb;
  }
}

/* ================= RÉSEAU P2P (WebRTC, codes compressés) ================= */
const N=DP.net={};
function b64u(bytes){ let s=''; for(let i=0;i<bytes.length;i++) s+=String.fromCharCode(bytes[i]); return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
function unb64u(s){ s=s.replace(/-/g,'+').replace(/_/g,'/'); while(s.length%4) s+='='; const b=atob(s), u=new Uint8Array(b.length); for(let i=0;i<b.length;i++) u[i]=b.charCodeAt(i); return u; }
async function pipe(bytes,stream){ const w=stream.writable.getWriter(); w.write(bytes); w.close(); return new Uint8Array(await new Response(stream.readable).arrayBuffer()); }
N.encode=async function(obj){
  let bytes=new TextEncoder().encode(JSON.stringify(obj)), tag='0';
  if(window.CompressionStream){ try{ bytes=await pipe(bytes,new CompressionStream('deflate-raw')); tag='1'; }catch(e){} }
  return 'DP'+tag+b64u(bytes);
};
N.decode=async function(str){
  str=(str||'').replace(/\s+/g,'');
  const i=str.indexOf('DP'); if(i<0) throw new Error('format');
  str=str.slice(i);
  let bytes=unb64u(str.slice(3));
  if(str[2]==='1'){ if(!window.DecompressionStream) throw new Error('compat'); bytes=await pipe(bytes,new DecompressionStream('deflate-raw')); }
  return JSON.parse(new TextDecoder().decode(bytes));
};
function slimSdp(sdp){
  return sdp.split('\r\n').filter(l=>l && !/^a=(extmap-allow-mixed|msid-semantic)/.test(l) && !(l.indexOf('a=candidate')===0 && /tcptype/.test(l))).join('\r\n')+'\r\n';
}
function pcNew(){ return new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]}); }
function gather(pc){
  return new Promise(res=>{
    if(pc.iceGatheringState==='complete') return res();
    const to=setTimeout(res,3500);
    pc.addEventListener('icegatheringstatechange',()=>{ if(pc.iceGatheringState==='complete'){ clearTimeout(to); res(); } });
  });
}
N.Session=class{
  constructor(h){ this.h=h||{}; this.pc=null; this.dc=null; this.open=false; }
  _wire(dc){
    this.dc=dc;
    dc.onopen=()=>{ this.open=true; this.h.onOpen&&this.h.onOpen(); };
    dc.onclose=()=>{ if(this.open){ this.open=false; this.h.onClose&&this.h.onClose(); } };
    dc.onmessage=e=>{ let m; try{ m=JSON.parse(e.data); }catch(err){ return; } this.h.onMessage&&this.h.onMessage(m); };
  }
  _watch(){ this.pc.addEventListener('connectionstatechange',()=>{ const s=this.pc.connectionState; if(s==='failed'&&this.h.onClose) this.h.onClose(); }); }
  async host(meta){
    this.pc=pcNew(); this._wire(this.pc.createDataChannel('dp',{ordered:true})); this._watch();
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await gather(this.pc);
    return N.encode({k:'o',sdp:slimSdp(this.pc.localDescription.sdp),m:meta});
  }
  async accept(code){
    const d=await N.decode(code); if(d.k!=='a') throw new Error('kind');
    await this.pc.setRemoteDescription({type:'answer',sdp:d.sdp});
  }
  async join(code){
    const d=await N.decode(code); if(d.k!=='o') throw new Error('kind');
    this.pc=pcNew(); this.pc.ondatachannel=e=>this._wire(e.channel); this._watch();
    await this.pc.setRemoteDescription({type:'offer',sdp:d.sdp});
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await gather(this.pc);
    return {code:await N.encode({k:'a',sdp:slimSdp(this.pc.localDescription.sdp)}), meta:d.m};
  }
  send(m){ if(this.dc&&this.dc.readyState==='open'){ try{ this.dc.send(JSON.stringify(m)); }catch(e){} } }
  close(){ try{ this.dc&&this.dc.close(); }catch(e){} try{ this.pc&&this.pc.close(); }catch(e){} }
};

/* ================= QR ================= */
DP.qr={
  draw(canvas,text){
    const q=qrcode(0,'L'); q.addData(text,'Byte'); q.make();
    const n=q.getModuleCount(), quiet=3, size=canvas.width, cell=Math.floor(size/(n+quiet*2)), off=Math.floor((size-cell*n)/2);
    const c=canvas.getContext('2d'); c.fillStyle='#fff'; c.fillRect(0,0,size,size); c.fillStyle='#000';
    for(let r=0;r<n;r++) for(let k=0;k<n;k++) if(q.isDark(r,k)) c.fillRect(off+k*cell,off+r*cell,cell,cell);
  },
  async scan(video,onCode){
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
    video.srcObject=stream; video.setAttribute('playsinline',''); video.muted=true; await video.play();
    const cv=document.createElement('canvas'), cx=cv.getContext('2d',{willReadFrequently:true});
    let alive=true;
    const stop=()=>{ if(!alive) return; alive=false; stream.getTracks().forEach(t=>t.stop()); video.srcObject=null; };
    const loop=()=>{
      if(!alive) return;
      if(video.readyState>=2 && video.videoWidth){
        const w=Math.min(640,video.videoWidth), h=Math.round(video.videoHeight*w/video.videoWidth);
        cv.width=w; cv.height=h; cx.drawImage(video,0,0,w,h);
        const r=jsQR(cx.getImageData(0,0,w,h).data,w,h,{inversionAttempts:'dontInvert'});
        if(r&&r.data&&r.data.indexOf('DP')===0){ stop(); onCode(r.data); return; }
      }
      requestAnimationFrame(loop);
    };
    loop();
    return stop;
  }
};

/* ================= BOUTONS SON ================= */
const ICON_MUSIC='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="currentColor"/><circle cx="17.5" cy="16" r="2.5" fill="currentColor"/><path class="x" d="M3 3 L21 21" stroke="currentColor" stroke-width="2"/></svg>';
const ICON_SFX='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h4l5-5v14l-5-5H4z" fill="currentColor"/><path class="w" d="M16 8.5q3 3.5 0 7M18.5 6q5 6 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path class="x" d="M16 8l6 8" stroke="currentColor" stroke-width="2"/></svg>';
DP.soundButtons=function(container){
  const bm=DP.el('button',{class:'dp-ico'+(A.musicOn?'':' off'),'aria-label':'Musique',title:'Musique'},ICON_MUSIC);
  const bs=DP.el('button',{class:'dp-ico'+(A.sfxOn?'':' off'),'aria-label':'Effets sonores',title:'Effets sonores'},ICON_SFX);
  bm.addEventListener('click',()=>{ A.unlock(); A.setMusic(!A.musicOn); bm.classList.toggle('off',!A.musicOn); });
  bs.addEventListener('click',()=>{ A.unlock(); A.setSfx(!A.sfxOn); bs.classList.toggle('off',!A.sfxOn); });
  container.appendChild(bm); container.appendChild(bs);
};

/* ================= LOBBY ================= */
DP.lobby=function(cfg){
  const root=cfg.root;
  let side=DP.store.get(cfg.key+'_side',cfg.sides[0].id);
  let map=DP.store.get(cfg.key+'_map',cfg.maps[0].id);
  if(!cfg.sides.some(s=>s.id===side)) side=cfg.sides[0].id;
  if(!cfg.maps.some(m=>m.id===map)) map=cfg.maps[0].id;
  let session=null, stopScan=null;
  const sideName=id=>cfg.sides.find(s=>s.id===id).name;
  const mapName=id=>cfg.maps.find(m=>m.id===id).name;
  const other=id=>cfg.sides.find(s=>s.id!==id).id;

  function screen(html){ if(stopScan){ stopScan(); stopScan=null; } root.innerHTML='<div class="lb-card">'+html+'</div>'; root.hidden=false; return root.firstChild; }
  function start(o){ root.hidden=true; root.innerHTML=''; cfg.onStart(o); }

  function home(){
    const c=screen(
      '<div class="lb-top"><a class="lb-back" href="index.html">← Tous les jeux</a><div class="lb-snd"></div></div>'+
      '<p class="lb-eyebrow">'+cfg.eyebrow+'</p><h1 class="lb-title">'+cfg.title+'</h1><p class="lb-tag">'+cfg.tagline+'</p>'+
      '<div class="lb-label">Décor</div><div class="lb-maps"></div>'+
      '<div class="lb-label">Ton camp <span class="lb-hint">(solo et Wi‑Fi)</span></div><div class="lb-sides"></div>'+
      '<div class="lb-modes">'+
        '<button class="lb-mode primary" data-m="wifi"><b>Duel Wi‑Fi</b><small>Deux téléphones sur le même réseau</small></button>'+
        '<button class="lb-mode" data-m="hotseat"><b>Duel sur un seul écran</b><small>Un appareil pour deux — aucune connexion</small></button>'+
        '<button class="lb-mode" data-m="solo"><b>Solo contre l\'IA</b><small>Aucune connexion</small></button>'+
      '</div>'+
      '<details class="lb-rules"><summary>Règles en 30 secondes</summary>'+cfg.rules+'</details>');
    DP.soundButtons(c.querySelector('.lb-snd'));
    const maps=c.querySelector('.lb-maps');
    cfg.maps.forEach(m=>{
      const b=DP.el('button',{class:'lb-map'+(m.id===map?' sel':''),'aria-pressed':m.id===map?'true':'false'},'<span class="sw" style="background:'+m.swatch+'"></span>'+m.name);
      b.addEventListener('click',()=>{ map=m.id; DP.store.set(cfg.key+'_map',map); maps.querySelectorAll('.lb-map').forEach(x=>{ const on=x===b; x.classList.toggle('sel',on); x.setAttribute('aria-pressed',on); }); });
      maps.appendChild(b);
    });
    const sides=c.querySelector('.lb-sides');
    cfg.sides.forEach(s=>{
      const b=DP.el('button',{class:'lb-side'+(s.id===side?' sel':''),style:'--sc:'+s.color,'aria-pressed':s.id===side?'true':'false'},'<b>'+s.name+'</b><small>'+s.desc+'</small>');
      b.addEventListener('click',()=>{ side=s.id; DP.store.set(cfg.key+'_side',side); sides.querySelectorAll('.lb-side').forEach(x=>{ const on=x===b; x.classList.toggle('sel',on); x.setAttribute('aria-pressed',on); }); });
      sides.appendChild(b);
    });
    c.querySelectorAll('.lb-mode').forEach(b=>b.addEventListener('click',()=>{
      A.unlock();
      const m=b.dataset.m;
      if(m==='wifi') wifi();
      else start({mode:m, side:side, map:map, isHost:true});
    }));
  }

  function wifi(){
    const c=screen(
      '<button class="lb-backbtn">← Retour</button><h2 class="lb-h2">Duel Wi‑Fi</h2>'+
      '<p class="lb-p">Les deux appareils doivent être sur le même réseau Wi‑Fi — ou l\'un connecté au point d\'accès de l\'autre. Aucun serveur : la partie passe directement d\'un téléphone à l\'autre.</p>'+
      '<div class="lb-modes"><button class="lb-mode primary" data-a="host"><b>Créer la partie</b><small>Tu joues : '+sideName(side)+' · '+mapName(map)+'</small></button>'+
      '<button class="lb-mode" data-a="join"><b>Rejoindre une partie</b><small>Ton adversaire a déjà créé la partie</small></button></div>');
    c.querySelector('.lb-backbtn').onclick=home;
    c.querySelector('[data-a=host]').onclick=hostFlow;
    c.querySelector('[data-a=join]').onclick=joinFlow;
  }

  function codeBlock(title){
    return '<div class="lb-step">'+title+'</div><div class="lb-qrwrap"><canvas class="lb-qr" width="720" height="720"></canvas></div>'+
      '<div class="lb-row"><button class="lb-btn" data-c="copy">Copier le code</button><button class="lb-btn" data-c="share">Envoyer…</button></div>';
  }
  function wireCode(c,code){
    try{ DP.qr.draw(c.querySelector('.lb-qr'),code); }catch(e){ c.querySelector('.lb-qrwrap').innerHTML='<p class="lb-p">Code trop long pour un QR — utilise « Copier ».</p>'; }
    c.querySelector('[data-c=copy]').onclick=async()=>{ try{ await navigator.clipboard.writeText(code); DP.toast('Code copié'); }catch(e){ prompt('Copie ce code :',code); } };
    const sh=c.querySelector('[data-c=share]');
    if(navigator.share) sh.onclick=()=>navigator.share({text:code}).catch(()=>{}); else sh.remove();
  }
  function scanBlock(label){
    return '<div class="lb-row"><button class="lb-btn primary" data-s="scan">'+label+'</button></div><video class="lb-video" hidden></video>'+
      '<details class="lb-paste"><summary>Ou coller le code</summary><textarea class="lb-ta" rows="3" placeholder="Colle le code ici (commence par DP)…"></textarea><button class="lb-btn" data-s="ok">Valider</button></details>';
  }
  function wireScan(c,onCode){
    const v=c.querySelector('.lb-video');
    c.querySelector('[data-s=scan]').onclick=async()=>{
      try{ v.hidden=false; stopScan=await DP.qr.scan(v,code=>{ v.hidden=true; stopScan=null; onCode(code); }); }
      catch(e){ v.hidden=true; DP.toast('Caméra indisponible — colle le code à la place'); c.querySelector('.lb-paste').open=true; }
    };
    c.querySelector('[data-s=ok]').onclick=()=>{ const t=c.querySelector('.lb-ta').value; if(t.trim()) onCode(t); };
  }
  function netHandlers(meta){
    return {
      onOpen(){ start({mode:'wifi', side:meta.side, map:meta.map, isHost:meta.isHost, session}); },
      onMessage(m){ cfg.onNet&&cfg.onNet(m); },
      onClose(){ cfg.onDisconnect&&cfg.onDisconnect(); }
    };
  }
  async function hostFlow(){
    const c=screen('<button class="lb-backbtn">← Retour</button><h2 class="lb-h2">Création de la partie…</h2><p class="lb-p lb-status">Préparation du code de connexion…</p>');
    c.querySelector('.lb-backbtn').onclick=()=>{ session&&session.close(); wifi(); };
    const meta={side, map, isHost:true};
    session=new N.Session(netHandlers(meta));
    let code;
    try{ code=await session.host({hs:side, map}); }catch(e){ DP.toast('Impossible de préparer la connexion sur cet appareil'); return wifi(); }
    const c2=screen('<button class="lb-backbtn">← Retour</button><h2 class="lb-h2">Tu héberges — '+sideName(side)+'</h2>'+
      codeBlock('Étape 1 — Ton adversaire scanne ce code (ou tu le lui envoies)')+
      '<div class="lb-step">Étape 2 — Récupère sa réponse</div>'+scanBlock('Scanner sa réponse')+
      '<p class="lb-p lb-status">En attente de la réponse…</p>');
    c2.querySelector('.lb-backbtn').onclick=()=>{ session.close(); wifi(); };
    wireCode(c2,code);
    wireScan(c2,async ans=>{
      try{ await session.accept(ans); c2.querySelector('.lb-status').textContent='Connexion en cours…'; }
      catch(e){ DP.toast(e.message==='kind'?'Ce code est un code d\'hôte : il faut la réponse de ton adversaire':'Code invalide — réessaie'); }
    });
  }
  function joinFlow(){
    const c=screen('<button class="lb-backbtn">← Retour</button><h2 class="lb-h2">Rejoindre</h2><div class="lb-step">Étape 1 — Scanne le code affiché par l\'hôte</div>'+scanBlock('Ouvrir la caméra')+'<p class="lb-p lb-status"></p>');
    c.querySelector('.lb-backbtn').onclick=wifi;
    wireScan(c,async code=>{
      c.querySelector('.lb-status').textContent='Préparation de la réponse…';
      const meta={isHost:false};
      session=new N.Session(netHandlers(meta));
      let r;
      try{ r=await session.join(code); }
      catch(e){ c.querySelector('.lb-status').textContent=''; DP.toast(e.message==='compat'?'Navigateur trop ancien pour ce code':(e.message==='kind'?'Ce code est une réponse : scanne le code de l\'hôte':'Code invalide — réessaie')); return; }
      meta.side=other(r.meta.hs); meta.map=r.meta.map;
      const c2=screen('<button class="lb-backbtn">← Retour</button><h2 class="lb-h2">Tu joues — '+sideName(meta.side)+'</h2><p class="lb-p">Décor : '+mapName(meta.map)+'</p>'+
        codeBlock('Étape 2 — L\'hôte scanne ta réponse')+'<p class="lb-p lb-status">La partie démarre dès que l\'hôte a scanné.</p>');
      c2.querySelector('.lb-backbtn').onclick=()=>{ session.close(); wifi(); };
      wireCode(c2,r.code);
    });
  }
  home();
  return {home, show(){ home(); }};
};

/* ================= RENDU 3D (Three.js) ================= */
const T=DP.three={};
T.supported=function(){ try{ const c=document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl')||c.getContext('experimental-webgl'))); }catch(e){ return false; } };

const GradeShader={
  uniforms:{tDiffuse:{value:null}, exposure:{value:1.25}, vignette:{value:0.32}, sat:{value:1.08}},
  vertexShader:'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader:'uniform sampler2D tDiffuse; uniform float exposure; uniform float vignette; uniform float sat; varying vec2 vUv;'+
    'void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb; c=1.0-exp(-c*exposure*1.35); float l=dot(c,vec3(0.299,0.587,0.114)); c=mix(vec3(l),c,sat);'+
    'vec2 d=vUv-0.5; c*=1.0-vignette*smoothstep(0.25,0.85,dot(d,d)*2.2); gl_FragColor=vec4(c,1.0); }'
};

T.Stage=class{
  constructor(canvas,opt){
    opt=opt||{};
    this.canvas=canvas;
    this.renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
    this.dpr=Math.min(window.devicePixelRatio||1,2);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.shadowMap.enabled=true;
    this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    this.scene=new THREE.Scene();
    this.camera=new THREE.PerspectiveCamera(opt.fov||34,1,0.1,400);
    this.composer=new THREE.EffectComposer(this.renderer);
    this.composer.addPass(new THREE.RenderPass(this.scene,this.camera));
    this.bloom=new THREE.UnrealBloomPass(new THREE.Vector2(256,256),opt.bloom!=null?opt.bloom:0.75,0.45,0.82);
    this.composer.addPass(this.bloom);
    this.grade=new THREE.ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.quality=2; this._ft=[]; this._qT=0;
    this.fit=opt.fit;
    this.resize();
    const ro=new ResizeObserver(()=>this.resize()); ro.observe(canvas.parentElement);
    window.addEventListener('orientationchange',()=>setTimeout(()=>this.resize(),300));
  }
  resize(){
    const p=this.canvas.parentElement, w=Math.max(1,p.clientWidth), h=Math.max(1,p.clientHeight);
    this.w=w; this.h=h;
    this.renderer.setSize(w,h,false); this.composer.setSize(w,h);
    this.camera.aspect=w/h; this.camera.updateProjectionMatrix();
    if(this.fit) this.fit(this.camera,w,h);
    if(this.onResize) this.onResize(w,h);
  }
  pointScale(){ return this.h*this.renderer.getPixelRatio()/(2*Math.tan(THREE.MathUtils.degToRad(this.camera.fov)/2)); }
  render(dt){
    this._ft.push(dt); if(this._ft.length>90) this._ft.shift();
    this._qT+=dt;
    if(this._qT>4 && this._ft.length>=60){
      const avg=this._ft.reduce((a,b)=>a+b,0)/this._ft.length;
      if(avg>1/34 && this.quality>0){ this.setQuality(this.quality-1); }
      this._qT=0; this._ft=[];
    }
    if(this.quality>0) this.composer.render(dt); else this.renderer.render(this.scene,this.camera);
  }
  setQuality(q){
    this.quality=q;
    if(q<=1){ this.renderer.setPixelRatio(1); this.resize(); }
    if(q<=0){ this.renderer.shadowMap.enabled=false; this.scene.traverse(o=>{ if(o.material) o.material.needsUpdate=true; }); }
  }
  ndc(clientX,clientY){ const r=this.canvas.getBoundingClientRect(); return new THREE.Vector2(((clientX-r.left)/r.width)*2-1, -((clientY-r.top)/r.height)*2+1); }
  rayGround(clientX,clientY,y){
    const rc=new THREE.Raycaster(); rc.setFromCamera(this.ndc(clientX,clientY),this.camera);
    const t=(y-rc.ray.origin.y)/rc.ray.direction.y; if(!(t>0)) return null;
    return rc.ray.origin.clone().add(rc.ray.direction.clone().multiplyScalar(t));
  }
  project(v){ const p=v.clone().project(this.camera); return {x:(p.x+1)/2*this.w, y:(1-p.y)/2*this.h, z:p.z}; }
};

T.sky=function(scene,top,mid,bottom){
  const g=new THREE.SphereGeometry(220,32,16);
  const m=new THREE.ShaderMaterial({
    uniforms:{top:{value:new THREE.Color(top)},mid:{value:new THREE.Color(mid)},bottom:{value:new THREE.Color(bottom)}},
    vertexShader:'varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader:'uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP; void main(){ float h=vP.y; vec3 c= h>0.0 ? mix(mid,top,pow(clamp(h*1.6,0.0,1.0),0.7)) : mix(mid,bottom,clamp(-h*4.0,0.0,1.0)); gl_FragColor=vec4(c,1.0); }',
    side:THREE.BackSide, depthWrite:false, fog:false
  });
  const s=new THREE.Mesh(g,m); s.renderOrder=-1; scene.add(s); return s;
};

T.Particles=class{
  constructor(scene,max,additive){
    this.max=max||900; this.list=[];
    const g=new THREE.BufferGeometry();
    this.pos=new Float32Array(this.max*3); this.col=new Float32Array(this.max*3); this.siz=new Float32Array(this.max); this.alp=new Float32Array(this.max);
    g.setAttribute('position',new THREE.BufferAttribute(this.pos,3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color',new THREE.BufferAttribute(this.col,3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size',new THREE.BufferAttribute(this.siz,1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha',new THREE.BufferAttribute(this.alp,1).setUsage(THREE.DynamicDrawUsage));
    this.geo=g;
    this.mat=new THREE.ShaderMaterial({
      uniforms:{scale:{value:400}},
      vertexShader:'attribute float size; attribute float alpha; varying vec3 vC; varying float vA; void main(){ vC=color; vA=alpha; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=max(1.0,size*scale/-mv.z); gl_Position=projectionMatrix*mv; }',
      fragmentShader: additive
        ? 'varying vec3 vC; varying float vA; void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d); if(r>0.5) discard; float a=pow(1.0-r*2.0,1.6); gl_FragColor=vec4(vC*a*vA*2.0,a*vA); }'
        : 'varying vec3 vC; varying float vA; void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d); if(r>0.5) discard; float a=smoothstep(0.5,0.1,r); gl_FragColor=vec4(vC,a*vA); }',
      transparent:true, depthWrite:false, vertexColors:true,
      blending: additive?THREE.AdditiveBlending:THREE.NormalBlending
    });
    this.points=new THREE.Points(g,this.mat); this.points.frustumCulled=false; this.points.renderOrder=5;
    scene.add(this.points);
    this._c=new THREE.Color();
  }
  add(p){ if(this.list.length>=this.max) this.list.shift(); p.age=0; this.list.push(p); }
  burst(x,y,z,o){
    this._c.set(o.color||'#ffffff');
    const n=o.count||10;
    for(let i=0;i<n;i++){
      const a=Math.random()*Math.PI*2, el=(o.flat?0:Math.random()*(o.cone||1.2)), sp=(o.speed||2)*(0.4+Math.random()*0.8);
      this.add({x:x+(Math.random()-0.5)*(o.spread||0),y:y+(Math.random()-0.5)*(o.spread||0)*0.5,z:z+(Math.random()-0.5)*(o.spread||0),
        vx:Math.cos(a)*Math.cos(el)*sp, vy:Math.sin(el)*sp+(o.up||0), vz:Math.sin(a)*Math.cos(el)*sp,
        life:(o.life||0.6)*(0.6+Math.random()*0.7), size:(o.size||0.12)*(0.6+Math.random()*0.8), grow:o.grow||0,
        r:this._c.r, g:this._c.g, b:this._c.b, grav:o.grav!=null?o.grav:-4, drag:o.drag||1.5, a0:o.alpha||1});
    }
  }
  update(dt,scale){
    this.mat.uniforms.scale.value=scale;
    const L=this.list; let n=0;
    for(let i=L.length-1;i>=0;i--){ const p=L[i]; p.age+=dt; if(p.age>=p.life){ L.splice(i,1); } }
    for(let i=0;i<L.length;i++){
      const p=L[i], k=p.age/p.life, dr=Math.exp(-p.drag*dt);
      p.vx*=dr; p.vz*=dr; p.vy=p.vy*dr+p.grav*dt;
      p.x+=p.vx*dt; p.y+=p.vy*dt; p.z+=p.vz*dt;
      if(p.y<0.01&&p.grav<0){ p.y=0.01; p.vy*=-0.3; }
      this.pos[n*3]=p.x; this.pos[n*3+1]=p.y; this.pos[n*3+2]=p.z;
      this.col[n*3]=p.r; this.col[n*3+1]=p.g; this.col[n*3+2]=p.b;
      this.siz[n]=p.size*(1+p.grow*k); this.alp[n]=p.a0*(1-k)*(k<0.1?k*10:1);
      n++;
    }
    this.geo.setDrawRange(0,n);
    ['position','color','size','alpha'].forEach(a=>this.geo.attributes[a].needsUpdate=true);
  }
};

T.mat=function(color,o){ o=o||{}; return new THREE.MeshStandardMaterial(Object.assign({color,roughness:0.7,metalness:0},o)); };
T.glow=function(color,intensity){ return new THREE.MeshStandardMaterial({color:0x000000,emissive:new THREE.Color(color),emissiveIntensity:intensity||2,roughness:1}); };
T.shadowAll=function(obj,cast,recv){ obj.traverse(o=>{ if(o.isMesh){ o.castShadow=cast!==false; if(recv) o.receiveShadow=true; } }); return obj; };
T.canvasTex=function(w,h,draw,repeat){
  const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(c); t.anisotropy=4;
  if(repeat){ t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(repeat[0],repeat[1]); }
  return t;
};
T.rng=function(seed){ return function(){ seed|=0; seed=seed+0x6D2B79F5|0; let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; };

T.HealthBars=class{
  constructor(scene){ this.scene=scene; this.pool=[]; this.used=0; }
  begin(){ this.used=0; }
  draw(x,y,z,w,ratio,color){
    let b=this.pool[this.used];
    if(!b){
      const bg=new THREE.Sprite(new THREE.SpriteMaterial({color:0x000000,opacity:0.6,transparent:true,depthTest:false}));
      const fg=new THREE.Sprite(new THREE.SpriteMaterial({color:0xffffff,depthTest:false}));
      bg.center.set(0,0.5); fg.center.set(0,0.5); bg.renderOrder=10; fg.renderOrder=11;
      this.scene.add(bg); this.scene.add(fg); b={bg,fg}; this.pool.push(b);
    }
    b.bg.visible=b.fg.visible=true;
    b.bg.position.set(x-w/2-0.02,y,z); b.bg.scale.set(w+0.04,0.1,1);
    b.fg.position.set(x-w/2,y,z+0.001); b.fg.scale.set(Math.max(0.001,w*ratio),0.06,1);
    b.fg.material.color.set(color);
    this.used++;
  }
  end(){ for(let i=this.used;i<this.pool.length;i++){ this.pool[i].bg.visible=this.pool[i].fg.visible=false; } }
};

T.iconSheet=function(builders,opt){
  opt=opt||{};
  const size=opt.size||160, out={};
  let r;
  try{ r=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true}); }catch(e){ return out; }
  r.setSize(size,size); r.setPixelRatio(1);
  const scene=new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff,0x334433,1.05));
  const d=new THREE.DirectionalLight(0xffffff,1.1); d.position.set(3,5,6); scene.add(d);
  const cam=new THREE.PerspectiveCamera(30,1,0.05,100);
  for(const id in builders){
    const obj=builders[id](); scene.add(obj);
    const box=new THREE.Box3().setFromObject(obj), c=box.getCenter(new THREE.Vector3()), s=box.getSize(new THREE.Vector3());
    const dist=Math.max(s.x,s.y,s.z)*2.05+0.2;
    cam.position.set(c.x+dist*0.42*(opt.flip&&opt.flip[id]?-1:1), c.y+dist*0.32, c.z+dist*0.85); cam.lookAt(c);
    r.render(scene,cam);
    out[id]=r.domElement.toDataURL('image/png');
    scene.remove(obj);
  }
  r.dispose();
  return out;
};
})();
