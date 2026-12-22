/* 听：播客。逻辑来自 ../index.html 2.8 版，换了布局和存储键 */
'use strict';
(()=>{
if(typeof App==='undefined')return;
// 节目来自两处：网页自带的 episodes/，和 MCP 接口收进来的（FEEDS 第二项，部署后填地址）
const FEEDS=['../episodes/index.json'];
const AUDIO='app-audio';
const $=s=>document.getElementById(s),au=$('au');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mmss=t=>{t=Math.max(0,Math.floor(t||0));return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')};
const ICON={no:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',done:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-label="听完了"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',play:'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l12.5-7.5z"/></svg>',pause:'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"/></svg>'};
const {store,nav}=App;
let eps=store.get('eps',[]),pos=store.get('pos',{}),rate=store.get('rate',1),ep=null,doc=null,now=-1,epReady=eps.length>0;
// 旧播客页的收听记录：那边有变化就并进来，只读不写
(()=>{const old=store.old('pos')||{},imp=store.get('imp',{});for(const id in old){const k=JSON.stringify(old[id]);if(imp[id]===k)continue;imp[id]=k;
  const a=pos[id],b=old[id];if(!b||typeof b!=='object')continue;pos[id]=a?{...a,...b,got:{...a.got,...b.got},pick:{...a.pick,...b.pick},hit:a.hit||b.hit?[...new Set([...(a.hit||[]),...(b.hit||[])])]:undefined}:b;
  const g=Object.values(pos[id].got||{});if(g.length){pos[id].n=g.length;pos[id].right=g.filter(Boolean).length}}
 store.set('imp',imp);store.set('pos',pos);if(!store.get('last'))store.set('last',store.old('last'));if(!store.get('rate'))store.set('rate',rate=store.old('rate')||1)})();

/* 列表 */
function renderList(fail){if(fail!=null)$('fail').hidden=!fail||!!eps.length;const n=eps.reduce((a,e)=>a+due(e).length,0);
 $('todo').hidden=!n;$('todo').innerHTML=`攒下没答的题<span>${n} 题</span>`;App.changed()}
$('retry').onclick=()=>sync();$('todo').onclick=()=>open('quiz',true);
// 进度条上的小圆点是题目的位置，答过的变色
const dots=(e,g={})=>(e.marks||[]).map((t,i)=>`<i style="left:${t/e.duration*100}%"${i in g?` class="${g[i]?'r':'w'}"`:''}></i>`).join('');
// 待答：已经播到、还没答的题。播到只记下来，不出声不弹窗，一直留着
const due=e=>{const p=pos[e.id]||{},M=e.marks||[],m=p.done?1/0:Math.max(p.t||0,p.m||0)*(p.d?e.duration/p.d:1);
 return(p.hit||M.map((t,i)=>i).filter(i=>p.t!=null&&M[i]<=m)).filter(i=>i<M.length&&!(i in(p.got||{})))}; // 旧版记录没有 hit，按听到哪里推
// 分集的系列排在最前。同一档节目：有集数的从第 1 集排起，没有的新的在前
const series=g=>{const l=eps.filter(e=>(e.show||'其他')===g);return l.every(e=>e.n)?l.sort((a,b)=>a.n-b.n):l};
async function sync(){
 const got=await Promise.all(FEEDS.map(async f=>{const base=/^https?:/.test(f)?f:new URL('../',location.href).href;const r=await fetch(f,{cache:'no-store'});if(!r.ok)throw 0;
  return (await r.json()).episodes.filter(e=>e&&/^[\w-]+$/.test(e.id)&&e.title&&e.json&&e.audio&&e.duration>0).map(e=>({...e,json:new URL(e.json+'?r='+e.rev,base).href,audio:new URL(e.audio+'?r='+e.rev,base).href,feed:f}))}).map(p=>p.catch(()=>null)));
 const bad=FEEDS.filter((f,i)=>!got[i]);
 const seen=new Set();eps=[...got.filter(Boolean).flat(),...eps.filter(e=>bad.includes(e.feed))].filter(e=>!seen.has(e.id)&&seen.add(e.id)).sort((a,b)=>String(b.date+b.id).localeCompare(a.date+a.id));
 epReady=true;store.set('eps',eps);backs();renew();renderList(bad.length);if(!bad.length)keepOffline()}
// 这一集换过配音：没在播就马上换新的；正在播手机里存的旧版就等暂停再换
const mixed=()=>isFinite(au.duration)&&Math.abs(au.duration-ep.duration)>3; // 网上已是新声音，手里还是旧文稿
// 位置带着它那一版的时长存，用的时候才换算到正在放的这一版
const fit=(id,t,d)=>{const n=(ep?.id===id?ep:eps.find(e=>e.id===id))?.duration;return d&&n?t*n/d:t};
function renew(){if(!ep||dead)return;const e=eps.find(e=>e.id===ep.id);if(e&&e.audio!==ep.audio&&(au.paused||mixed()))load(e.id,!au.paused)}
async function keepOffline(){ // 没听完的存到手机，断网也能听；听完的不再占空间。缓存只用 app-audio
 if(!window.caches)return;try{const c=await caches.open(AUDIO),rest=eps.filter(e=>(!pos[e.id]?.done||e.id===ep?.id)&&e.id!==ep?.id),keep=[...(ep?[ep]:[]),...rest].slice(0,30),need=new Set([...keep.flatMap(e=>[e.audio,e.json]),...eps.filter(e=>due(e).length).map(e=>e.json)]);
  for(const k of await c.keys())if(need.has(k.url))have.add(k.url);else{have.delete(k.url);await c.delete(k)}
  for(const u of need)if(!await c.match(u)){const r=await fetch(u);if(r.ok){await c.put(u,r);have.add(u)}}}catch{}}
const have=new Set();let haveReady=false,local=false,tried=false;
if(window.caches)caches.open(AUDIO).then(c=>c.keys()).then(l=>l.forEach(k=>have.add(k.url))).catch(()=>{}).finally(()=>{haveReady=true});else haveReady=true;
const source=l=>{local=l;tried=false;au.src=ep.audio+(l?'&local':'')};
const subText=(e,msg)=>[e.show,e.n&&`第 ${+e.n} 集`,msg].filter(Boolean).join(' · ');
function load(id,play){const e=eps.find(x=>x.id===id);if(!e)return;save();ep=e;doc=null;now=-1;dead=false;count='';want=!!play;
 source(have.has(e.audio)||!navigator.onLine);au.playbackRate=au.defaultPlaybackRate=rate;const p=pos[id];seen=p&&!p.done&&p.t>5?Math.min(p.t*(p.d?e.duration/p.d:1),e.duration-2):0;if(seen)au.currentTime=seen; // 换过配音就按比例接上
 if(play)au.play().catch(()=>{});
 store.set('last',id);$('name').textContent=$('mname').textContent=e.title;$('what').textContent=subText(e);mark();backs();$('rate').textContent=rate+'×';renderList();ui();media();if(page==='text')renderText('正在取文稿…');
 fetch(e.json).then(r=>r.json()).then(d=>{if(ep===e){doc=d;ui();if(page==='text')renderText()}}).catch(()=>{if(ep===e&&page==='text')renderText()})}
// 每期一条记录：t 位置，hit 播到过的题，d 当时的总长，got 答对没有，pick 选了哪项
const rec=id=>{const p=pos[id]??={t:0,hit:[]};if(!p.hit){const e=eps.find(e=>e.id===id),g=p.got;p.got={};p.hit=due(e);p.got=g||{}}return p};
// 从上次到现在真正播过的这一段里有题，就记进待答。跳转前、暂停、保存时都先结一次，锁屏时进度事件来得慢也不漏
function heard(){if(!ep||dead||au.seeking||au.currentTime<=seen||mixed())return;const t=au.currentTime,p=rec(ep.id);(ep.marks||[]).forEach((m,i)=>{if(m>seen&&m<=t&&!p.hit.includes(i))p.hit.push(i)});seen=t}
function save(done){heard();done=done||au.ended;if(!ep||!(done||au.currentTime)||mixed())return;const p=rec(ep.id),keep=!done&&p.done&&au.currentTime<30; // 听完后又点开几秒，不算重听
 Object.assign(p,{t:done||keep?0:au.currentTime,d:ep.duration,done:!!done||!!keep});store.set('pos',pos)}
const dur=()=>isFinite(au.duration)&&au.duration||(ep?ep.duration:0);
const seek=t=>{heard();at=seen=au.currentTime=Math.max(0,Math.min(dur()-.3,t));ui()};
let drag=false,dead=false,seen=0,count='';
function ui(){const t=au.currentTime,d=dur();for(const k of['play','mplay']){$(k).innerHTML=au.paused?ICON.play:ICON.pause;$(k).setAttribute('aria-label',au.paused?'播放':'暂停')}$('mini').style.setProperty('--p',(d?t/d*100:0)+'%');mini();
 if(!drag){$('seek').value=d?t/d*1000:0;$('seek').style.setProperty('--p',(d?t/d*100:0)+'%');$('cur').textContent=mmss(t)}
 $('rem').textContent='-'+mmss(d-t);
 const p=pos[ep?.id]||{},c=ep?due(ep).length+'/'+Object.keys(p.got||{}).length+ep.id:'';if(c!==count){count=c;const n=ep?due(ep).length:0;$('ask').hidden=!ep?.marks?.length&&!doc?.say;$('ask').textContent=n?`待答 ${n} 题`:'题目';$('ask').classList.toggle('hot',!!n);$('dots').innerHTML=ep?dots(ep,p.got):'';renderList()}
 const b=back.find(b=>b.id===ep?.id);if(b&&!au.paused&&!au.seeking&&t>=fit(b.id,b.t,b.d)&&t<fit(b.id,b.t,b.d)+2)drop(b);follow()}
function media(){if(!('mediaSession' in navigator))return;const m=navigator.mediaSession;m.metadata=new MediaMetadata({title:ep.title,artist:ep.show||'信源',artwork:[{src:'../icon-512.png',sizes:'512x512',type:'image/png'}]});
 for(const[a,f]of Object.entries({play:()=>au.play(),pause:()=>au.pause(),seekbackward:()=>seek(au.currentTime-15),seekforward:()=>seek(au.currentTime+15),seekto:d=>seek(d.seekTime)}))try{m.setActionHandler(a,f)}catch{}}
$('play').onclick=$('mplay').onclick=()=>{if(!ep)return;if(dead){if(!navigator.onLine&&haveReady&&!have.has(ep.audio)){const tip='这集还没存到本机，联网后才能听';$('what').textContent=subText(ep,tip);App.toast(tip);return}return load(ep.id,true)}if(au.paused){want=true;au.play().catch(()=>{})}else au.pause()};$('back').onclick=()=>seek(au.currentTime-15);
$('rate').onclick=()=>{rate={1:1.25,1.25:1.5,1.5:2}[rate]||1;au.playbackRate=au.defaultPlaybackRate=rate;store.set('rate',rate);$('rate').textContent=rate+'×'};
// 进度条要拖才动，轻点（包括点到题目圆点）不跳
let from=null;$('seek').onpointerdown=e=>{from=e.clientX};$('seek').onpointermove=e=>{if(from!=null&&Math.abs(e.clientX-from)>8)from=null};
$('seek').oninput=()=>{if(from!=null)return;drag=true;$('seek').style.setProperty('--p',$('seek').value/10+'%');$('cur').textContent=mmss($('seek').value/1000*dur())};
$('seek').onchange=()=>{const t=$('seek').value/1000*dur();drag=false;if(from!=null){from=null;return ui()}jump(t)};
for(const ev of['pointerup','pointercancel','touchend'])$('seek').addEventListener(ev,()=>setTimeout(()=>{from=null;if(drag){drag=false;ui()}},60)); // 拖出去又拖回原处，不会有 change
// 所有跳转都走这里，并留下「回到刚才」。每集记一个位置，最近的排最后；一分钟内连跳几次，记的仍是最初的位置
// 用过或自然播到那里才消失
let back=[].concat(store.get('back',[])),hop=0;for(const b of back)b.d=b.d||pos[b.id]?.d||eps.find(e=>e.id===b.id)?.duration; // 2.6 存的没有时长
function backs(){store.set('back',back);const b=back.at(-1);$('undo').hidden=!b;if(b){const e=eps.find(e=>e.id===b.id);$('undo').textContent=(ep&&b.id===ep.id||!e?'回到刚才的位置 ':`回到《${e.title}》`)+mmss(fit(b.id,b.t,b.d))}}
const drop=b=>{back=back.filter(x=>x!==b);backs()};
function jump(t,id=ep.id){const t0=dead?at:au.currentTime,old=back.find(b=>b.id===ep?.id),same=ep?.id===id,b=ep&&(old&&Date.now()-hop<6e4?old:{id:ep.id,t:t0,d:ep.duration});
 const q=pos[id],was=q&&!q.done&&q.t>5&&!same?{id,t:q.t,d:q.d}:null; // 跳到别集时，那一集原来听到的地方也留着
 if(!same||dead){const d=ep?.duration;load(id,true);if(same)t=fit(id,t,d)}seek(t);hop=Date.now();
 if(was&&!back.some(x=>x.id===id))back=[was,...back];
 if(b&&(b===old||t0>5||!same)&&!(same&&Math.abs(fit(b.id,b.t,b.d)-t)<5))back=back.filter(x=>x.id!==b.id).concat(b).slice(-5);backs()}
$('undo').onclick=()=>{const b=back.at(-1);drop(b);if(!eps.some(e=>e.id===b.id))return;if(ep?.id!==b.id||dead)load(b.id,!au.paused||dead);seek(fit(b.id,b.t,b.d));backs()};
let last=0,at=0,want=false;au.onplaying=()=>{want=true;tried=false};au.onseeking=()=>{seen=at=au.currentTime};au.ontimeupdate=()=>{if(!au.error)at=au.currentTime;if(!au.paused)heard();ui();if(Date.now()-last>4000){last=Date.now();if(!au.paused)save()}};
au.onplay=()=>{want=used=true;dispatchEvent(new Event('app-listening'));ui();renderList()};au.onloadedmetadata=()=>{ui();renew()};au.onpause=()=>{if(!au.error)want=false;ui();if(!au.ended){save();renew();renderList()}};au.onended=()=>{save(true);renderList();ui();App.advance('ep:'+ep.id,true)};
au.onerror=()=>{if(ep&&!tried){const t=at,on=want;source(!local);tried=true;au.playbackRate=au.defaultPlaybackRate=rate;if(t>1)au.currentTime=t;if(on)au.play().catch(()=>{});return}
 if(ep){const tip=!navigator.onLine?'这集还没存到本机，联网后才能听':'这一期没取到，检查网络后再点一次';$('what').textContent=subText(ep,tip);if(want)App.toast(tip)}dead=true};
au.onseeked=()=>save();addEventListener('pagehide',()=>save());
document.addEventListener('visibilitychange',()=>{if(document.hidden)save();else{if(ep)ui();sync()}});

/* 题目区：每期都有，随时能做，不限时。答题不碰播放：不停、不跳 */
let all=[],total=false; // 正在看的题 [{e,doc,ids}]；total 是首页的「待答」，否则是某一集。自动换集时这一页不变
const getDoc=e=>e===ep&&doc?Promise.resolve(doc):fetch(e.json).then(r=>r.json());
function card(e,d,i){const q=d.quiz[i],p=pos[e.id]||{},open=i in(p.got||{}),k0=p.pick?.[i],ok=p.got?.[i];
 return `<section class="q" data-e="${esc(e.id)}" data-i="${i}"><div class="st"><span>第 ${i+1} 题</span><span>${open?'':due(e).includes(i)?'待答':'还没讲到，想答也行'}</span></div><p>${esc(q.q)}</p>`+
  q.options.map((o,k)=>`<button class="o${open&&k===q.answer?' yes':open&&k===k0?' no':''}" data-k="${k}"${open?' disabled':''}><em>${open&&k===q.answer?ICON.done:open&&k===k0?ICON.no:k+1}</em>${esc(o)}</button>`).join('')+
  (open?`<div class="why">${ok?'<b>答对了。</b>':'<b class="x">答错了。</b>'}${esc(q.explain)}</div><div class="foot"><button class="go2" data-go="hear">重听这段</button><button class="go2" data-go="redo">重做</button></div>`:'')+'</section>'}
const say=d=>d.say?`<section class="q"><div class="st">自己讲一遍</div><p>${esc(d.say)}</p><p class="say">用语音发到项目聊天，Claude 会说你漏了什么。</p></section>`:'';
const renderQuiz=()=>{$('body').innerHTML=(total?'<h2>待答</h2>':'')+(all.map(a=>(total?`<h3>${esc(a.e.title)}</h3>`:`<h2>${esc(a.e.title)}</h2>`)+a.ids.map(i=>card(a.e,a.doc,i)).join('')+say(a.doc)).join('')||'<p class="msg">题目没取到，检查网络。</p>')};
function answer(b){const q=b.closest('.q'),e=eps.find(x=>x.id===q.dataset.e),i=+q.dataset.i,d=all.find(a=>a.e.id===q.dataset.e).doc,p=rec(e.id);
 if(b.dataset.go==='hear'){const t0=i?d.quiz[i-1].t:0,t=Math.max(t0,...(d.chapters||[]).filter(c=>c.seg<=d.quiz[i].seg&&c.t!=null).map(c=>c.t));jump(fit(e.id,t,d.duration),e.id);au.play().catch(()=>{});return}
 p.got??={};p.pick??={};if(b.dataset.go==='redo'){delete p.got[i];delete p.pick[i]}else{p.pick[i]=+b.dataset.k;p.got[i]=p.pick[i]===d.quiz[i].answer}
 const g=Object.values(p.got);p.n=g.length;p.right=g.filter(Boolean).length;store.set('pos',pos);q.outerHTML=card(e,d,i);renderList();ui()}

/* 文稿和来源 */
const clean=t=>t.replace(/\[[\d\s,，、]+\]/g,'');
function times(){const L=doc.transcript;if(L.every(s=>s.t!=null))return L.map(s=>s.t);const n=L.map(s=>clean(s.text).length),all=n.reduce((a,b)=>a+b,0)||1;let k=0;return n.map(x=>{const t=k/all*dur();k+=x;return t})}
function renderText(wait='文稿没取到，检查网络。'){if(!doc){$('body').innerHTML=`<p class="msg">${wait}</p>`;return}
 const ch=new Map((doc.chapters||[]).map(c=>[c.seg,c.title]));
 $('body').innerHTML=`<h2>${esc(doc.title)}</h2>`+doc.transcript.map((s,i)=>(ch.has(i)?`<h3>${esc(ch.get(i))}</h3>`:'')+`<button class="line${s.sp==='B'?' b':''}" data-i="${i}">${esc(s.text)}</button>`).join('')+
 (doc.sources?.length?'<h3>来源</h3><ol>'+doc.sources.map(s=>`<li value="${+s.n}">${/^https?:/.test(s.url)?`<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title||s.url)}</a>`:esc(s.title)}<small>${esc([s.date,s.note].filter(Boolean).join(' · '))}</small></li>`).join('')+'</ol>':'');now=-1;follow(true)}
function follow(jump){if(!doc||page!=='text')return;const i=times().findLastIndex(t=>t<=au.currentTime+.05);if(i===now)return;now=i;document.querySelector('.line.now')?.classList.remove('now');
 const l=document.querySelector(`.line[data-i="${i}"]`);if(l){l.classList.add('now');if(jump||!au.paused&&Date.now()-hand>8000)l.scrollIntoView({block:'center',behavior:jump?'auto':'smooth'})}}
// 文稿和题目共用一页，放进浏览历史：点「返回列表」、手机左滑、系统返回键都能回到列表
let page='',hand=0;
const mark=()=>{$('page').hidden=!page;for(const b of document.querySelectorAll('.chip[data-go]'))b.setAttribute('aria-expanded',page===b.dataset.go&&(page==='text'||!total&&on===ep?.id))};
const hide=()=>{turn++;page='';all=[];total=false;$('body').innerHTML='';mark()};
const shut=()=>{if(!page)return;hide();nav.leave()};
let turn=0,on='';
async function open(kind,every){nav.enter(hide);const my=++turn;page=kind;all=[];total=!!every;$('page').scrollTop=0;
 if(kind==='text'){mark();return renderText()}
 const L=total?eps.filter(e=>due(e).length):[ep];on=total?'':ep.id;mark();$('body').innerHTML='<p class="msg">正在取题目…</p>';
 const l=(await Promise.all(L.map(e=>getDoc(e).then(doc=>({e,doc,ids:total?due(e):(doc.quiz||[]).map((q,i)=>i)})).catch(()=>null)))).filter(Boolean);
 if(my===turn&&page==='quiz'){all=l;mark();renderQuiz()}}
document.querySelector('#hero .acts').onclick=e=>{const b=e.target.closest('.chip[data-go]');if(!b||!ep)return;b.getAttribute('aria-expanded')==='true'?shut():open(b.dataset.go)};
$('close').onclick=shut;
for(const ev of['touchmove','wheel'])$('page').addEventListener(ev,()=>{hand=Date.now()},{passive:true});
// 点文稿里的一句只露出按钮，再点按钮才跳
$('body').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.closest('.q'))return answer(b);
 if(b.className==='from'){jump(+b.dataset.t);b.remove();return au.play()}
 if(!doc)return;const was=$('body').querySelector('.from'),i=+b.dataset.i;was?.remove();hand=Date.now();if(was?.dataset.i==i)return;const t=times()[i]+.01;b.insertAdjacentHTML('afterend',`<button class="from" data-i="${i}" data-t="${t}">从这里听 ${mmss(t)}</button>`)};

/* 底部小条：播放器看不见的时候才出现 */
let used=false,inView=true;
new IntersectionObserver(l=>{inView=l.at(-1).isIntersecting;mini()}).observe($('play'));
function mini(){$('mini').hidden=!(ep&&(used||!au.paused)&&(!inView||page||!App.isCur('ep:'+ep.id)))}
$('mname').onclick=()=>{if(page)shut();App.pick('ep:'+ep.id);scrollTo({top:0,behavior:'smooth'})};
App.pauseAudio=()=>au.pause();
App.ep={list:()=>[...new Set(eps.map(e=>e.show||'其他'))].sort((a,b)=>!!series(b)[0].n-!!series(a)[0].n).flatMap(g=>series(g).map(e=>{const p=pos[e.id],w=due(e).length;return{key:'ep:'+e.id,topic:g,title:e.title,ear:true,done:!!p?.done,
  note:['听',p&&!p.done&&p.t>5?'还剩 '+mmss(e.duration-fit(e.id,p.t,p.d)):mmss(e.duration),w&&`待答 ${w} 题`].filter(Boolean).join(' · ')}})),
 ready:()=>epReady,
 last:()=>store.get('last')&&'ep:'+store.get('last'),
 show(id,play){if(ep?.id!==id)load(id,play);else if(play)au.play().catch(()=>{})},playing:()=>!au.paused};
App.listen={dump:()=>pos,merge(o){let n=0;for(const id in o){const b=o[id],a=pos[id];if(!/^[\w-]+$/.test(id)||!b||typeof b!=='object')continue;
  const c=(x,k)=>x&&typeof x[k]==='object'&&x[k]||{},num=v=>Number.isFinite(+v)&&+v>0?+v:0,bt=num(b.t),got={...c(b,'got'),...c(a,'got')};
  const far=!a||(!a.done&&(b.done||bt/(num(b.d)||1)>a.t/(a.d||1)));const r=pos[id]={...(a||{}),...(far?{t:bt,d:num(b.d)||undefined,done:!!b.done}:{}),got,pick:{...c(b,'pick'),...c(a,'pick')},hit:[...new Set([].concat(a?.hit||[],Array.isArray(b.hit)?b.hit.map(Number):[]))]};
  const g=Object.values(got);if(g.length){r.n=g.length;r.right=g.filter(Boolean).length}n++}store.set('pos',pos);renderList();return n}};

/* 启动 */
$('play').innerHTML=$('mplay').innerHTML=ICON.play;$('rate').textContent=rate+'×';backs();App.boot=()=>{renderList();if(!epReady)setTimeout(()=>{if(!epReady){epReady=true;App.changed()}},4000);sync()};
})();
