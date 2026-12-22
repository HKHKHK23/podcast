// 用法：node tests/browser-test.js   （需要 playwright；OLD=旧版网页目录 加测自动更新；API=接口地址 加测 MCP 节目 test-ep）
const {chromium}=require('playwright');const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const REPO=path.join(__dirname,'..'),OLD=process.env.OLD,out=process.env.SHOTS||path.join(os.tmpdir(),'shots');fs.mkdirSync(out,{recursive:true});
let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++};
const MIME={'.html':'text/html','.js':'text/javascript','.json':'application/json','.mp3':'audio/mpeg','.png':'image/png'};
function serve(st){return new Promise(res=>{const s=http.createServer((q,r)=>{let f=decodeURIComponent(q.url.split('?')[0]);if(f==='/')f='/index.html';
 if(st.block&&st.block(q)){r.writeHead(503);return r.end()}
 const p=path.join(st.root,f);if(!fs.existsSync(p)){r.writeHead(404);return r.end()}const b=fs.readFileSync(p),h={'content-type':MIME[path.extname(p)]||'text/plain','accept-ranges':'bytes'};
 const m=/bytes=(\d+)-(\d*)/.exec(q.headers.range||'');if(m){const a=+m[1],z=m[2]?+m[2]:b.length-1;r.writeHead(206,{...h,'content-range':`bytes ${a}-${z}/${b.length}`});return r.end(b.subarray(a,z+1))}
 r.writeHead(200,h);r.end(b)});s.listen(0,()=>res({url:`http://127.0.0.1:${s.address().port}/`,close:()=>s.close()}))})}
const phone={viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true};
// 测试用的站点：第一期真节目，加上 4 份换了名字的拷贝（同档第 2 集，和另一档没有集数的 3 期）
const NEW=fs.mkdtempSync(path.join(os.tmpdir(),'site-'));fs.cpSync(REPO,NEW,{recursive:true,filter:f=>!f.includes('.git')});
const ix=NEW+'/episodes/index.json',J=JSON.parse(fs.readFileSync(ix)),E0=J.episodes.find(e=>e.n===1);
const {n:_,...bare}=E0;J.episodes=[...['a','b','c'].map((x,i)=>({...bare,id:'t-'+x,show:'别的',title:'测试'+x,date:'2027-01-0'+(i+1)})),{...E0,id:'t-2',n:2,title:'测试第 2 集'},E0];fs.writeFileSync(ix,JSON.stringify(J));
const ALL=J.episodes,IDS=ALL.filter(e=>!e.n),D0=JSON.parse(fs.readFileSync(NEW+'/'+E0.json)),Q=D0.quiz;D0.say='讲给朋友听：发生了什么？';fs.writeFileSync(NEW+'/'+E0.json,JSON.stringify(D0));
(async()=>{
 const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
 const open=async(st,o={})=>{const s=await serve(st);const ctx=await b.newContext({...phone,...o});const p=await ctx.newPage();p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));return{s,ctx,p}};
 const rows=(p,n)=>p.waitForFunction(n=>document.querySelectorAll('.ep').length===n,n,{timeout:20000});
 const saved=(p,n)=>p.waitForFunction(async n=>(await(await caches.open('xy-audio')).keys()).filter(k=>k.url.includes('.mp3')).length===n,n,{timeout:20000});
 const plays=(p,d)=>p.waitForFunction(d=>{const a=document.getElementById('au');return a.currentTime>1&&!a.paused&&(!d||Math.abs(a.duration-d)<1.5)},d,{timeout:9000}).then(()=>true,()=>false);
 const N=ALL.length,tm=p=>p.evaluate(()=>document.getElementById('au').currentTime);
 await Promise.all([
 (async()=>{ // 新手机
  const{s,p,ctx}=await open({root:NEW});await p.goto(s.url);await rows(p,N);ok(true,`打开列出 ${N} 期`);await p.screenshot({path:out+'/list.png'});
  ok(await p.evaluate(()=>!document.querySelector('textarea,select,input:not([type=range])')),'网页里没有任何生成或填写功能');
  for(const it of [...ALL.filter(e=>e.n),...IDS]){await p.tap(`.ep[data-id="${it.id}"]`);ok(await plays(p,it.duration),'点一下就播 '+it.id)}
  await p.screenshot({path:out+'/playing.png'});
  const box=await p.evaluate(()=>[...document.querySelectorAll('.ep,.ctl button')].every(b=>b.getBoundingClientRect().height>=44));ok(box,'按钮都够大（44 像素以上）');
  await p.tap('#play');ok(await p.evaluate(()=>document.getElementById('au').paused),'暂停');await p.tap('#play');
  await p.evaluate(()=>document.getElementById('au').currentTime=100);await p.tap('#back');ok(Math.abs(await tm(p)-85)<2,'退 15 秒');
  await p.tap('#rate');ok(await p.evaluate(()=>document.getElementById('au').playbackRate===1.25),'变速');
  await p.tap('[data-go=text]');await p.waitForSelector('.line.now');await p.screenshot({path:out+'/text.png'});let a0=await tm(p);await p.tap('.line[data-i="5"]');await p.waitForTimeout(300);
  const t5=D0.transcript[5].t;ok(Math.abs(await tm(p)-a0)<2,'点文稿句子不跳');await p.screenshot({path:out+'/from.png'});await p.tap('.from');await p.waitForTimeout(300);ok(Math.abs(await tm(p)-t5)<2,'点「从这里听」才跳');
  ok(await p.locator('#undo').isVisible(),'留着「回到刚才的位置」');await p.tap('#undo');await p.waitForTimeout(200);ok(Math.abs(await tm(p)-a0)<4&&await p.locator('#undo').isHidden(),'能回到刚才的位置');
  ok(await p.locator('#body li a[href^=https]').count()>3,'有来源链接');const seen=await p.evaluate(()=>{const r=document.getElementById('close').getBoundingClientRect();return r.top>=0&&r.height>=44&&document.elementFromPoint(r.x+40,r.y+r.height/2).id==='close'});ok(seen,'文稿滚到中间时，返回按钮仍在屏幕顶部看得见');
  const back=async(how,m)=>{if(await p.locator('#page').isHidden())await p.tap('[data-go=text]');await how();await p.waitForTimeout(200);ok(await p.locator('#page').isHidden()&&await p.locator('.ep').first().isVisible(),'退回列表：'+m)};
  await back(()=>p.tap('#close'),'点返回列表');await back(()=>p.goBack().catch(()=>{}),'系统返回（左滑）');await back(()=>p.tap('[data-go=text]'),'再点一次文稿');await back(async()=>{await p.reload();await rows(p,N)},'重开网页');
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});await p.waitForTimeout(300);ok(await p.locator('.ep').count()===N,'切后台再回来正常');await p.tap('#play');
  await p.evaluate(()=>{const a=document.getElementById('au');a.currentTime=a.duration-1});await p.waitForFunction(()=>/听完了/.test(document.getElementById('list').textContent),null,{timeout:9000});ok(true,'播完标「听完了」');
  await p.tap(`.ep[data-id="${IDS[0].id}"]`);await plays(p);ok(/听完了/.test(await p.textContent('#list')),'换一期后「听完了」还在');await p.evaluate(()=>document.getElementById('au').currentTime=60);await p.waitForTimeout(400);await p.tap('#play');await p.reload();await rows(p,N);await p.waitForFunction(()=>document.getElementById('au').currentTime>50,null,{timeout:6000});ok(true,'重开后从上次的地方继续');
  await saved(p,1);await ctx.setOffline(true);await p.reload();await rows(p,N);await p.tap(`.ep[data-id="${IDS[1].id}"]`);ok(await plays(p,IDS[1].duration),'断网重开也能播');
  await p.evaluate(()=>document.getElementById('au').currentTime=200);ok(await plays(p)&&await tm(p)>=200,'断网能拖动');
  ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 (async()=>{const st={root:NEW,block:q=>/episodes/.test(q.url)};const{s,p}=await open(st,{viewport:{width:320,height:600},colorScheme:'dark'});await p.goto(s.url);await p.waitForSelector('#retry');st.block=null;await p.click('#retry');await rows(p,N);ok(true,'取不到有提示，重试成功');
  await p.tap('.ep');await plays(p);ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'320 宽不溢出');await p.screenshot({path:out+'/dark.png'});s.close()})(),
 (async()=>{ // 题目、分档、自动接下一集
  const{s,p}=await open({root:NEW});await p.goto(s.url);await rows(p,N);const ID=E0.id,row=`.ep[data-id="${ID}"]`,shot=n=>p.screenshot({path:out+'/'+n+'.png'}),at=t=>p.evaluate(t=>{au.currentTime=t},t),card=()=>p.locator('#quiz').isVisible(),lit=()=>p.locator('#ask.lit').count(),paused=()=>p.evaluate(()=>au.paused);
  ok(await p.evaluate(()=>[...document.querySelectorAll('.show')].map(x=>x.firstChild.data).join())==='AI 基础,别的','分档列，AI 基础在最前');ok(await p.evaluate(()=>[...document.querySelectorAll('.ep')].map(x=>x.dataset.id).join()).then(x=>x.startsWith(ID+',t-2,t-c,t-b,t-a')),'有集数的从第 1 集排起，没有的新的在前');
  const pill=()=>p.textContent('#ask'),same=async(f,m)=>{const a=await tm(p),z=await paused();await f();await p.waitForTimeout(400);ok(Math.abs(await tm(p)-a)<3&&await paused()===z,m+'：位置和播放状态不变')},o=(i,k)=>`.q[data-i="${i}"] .o[data-k="${k}"]`;
  await p.tap(row);await plays(p);ok(await pill()==='题目'&&await p.locator('.todo').count()===0,'还没播到，没有待答');ok(await p.locator('#dots i').count()===Q.length,'进度条上标出题目位置');
  await at(Q[0].t-1);await p.waitForFunction(()=>$('ask').textContent==='待答 1',null,{timeout:6000});ok(await p.locator('#page').isHidden()&&!await paused(),'播到了静默记进待答，不弹不停');ok(/待答.*1 题/.test(await p.textContent('.todo')),'首页有总的待答');await shot('todo');
  await same(()=>p.tap('#ask'),'打开题目区');ok(await p.locator('.q').count()===Q.length+1&&/讲给朋友听/.test(await p.textContent('#body')),'每集的题都在，还有自己讲一遍');await shot('quiz');
  ok(await p.evaluate(()=>[...document.querySelectorAll('.q .o,.pill,#close,.ctl button')].every(b=>b.getBoundingClientRect().height>=44)),'题目按钮够大');
  await same(()=>p.tap(o(0,(Q[0].answer+1)%3)),'答题');ok(/答错了/.test(await p.textContent('.q[data-i="0"] .why'))&&await pill()==='题目','答错给解释，待答清掉');await shot('quiz-wrong');
  await same(()=>p.tap(o(1,Q[1].answer)),'答还没讲到的题');ok(/答对了/.test(await p.textContent('.q[data-i="1"] .why')),'没讲到也能答');
  await same(()=>p.tap('.q[data-i="1"] [data-go=redo]'),'重做');await p.tap(o(1,Q[1].answer));await same(()=>p.goBack().catch(()=>{}),'系统返回');ok(await p.locator('#page').isHidden()&&await p.locator('.ep').first().isVisible(),'系统返回先关题目区，不离开网页');
  await p.tap('#ask');ok(await p.locator('.q[data-i="0"] .o.no').count()===1,'重开还看得到自己选的');const a1=await tm(p);await p.tap('.q[data-i="0"] [data-go=hear]');await p.waitForTimeout(500);ok(await tm(p)<Q[0].t-5&&await p.locator('#undo').isVisible(),'重听这段才跳，并留下返回');await shot('undo');
  await p.waitForTimeout(1500);await p.reload();await rows(p,N);ok(await p.locator('#undo').isVisible(),'重开网页「回到刚才」还在');await p.tap('#undo');await p.waitForTimeout(400);ok(Math.abs(await tm(p)-a1)<4,'回到刚才的位置');await p.tap('#play');await plays(p);
  const sb=await p.locator('#seek').boundingBox();for(const x of[.2,.8])await same(()=>p.touchscreen.tap(sb.x+sb.width*x,sb.y+sb.height/2),'轻点进度条');await same(()=>p.mouse.click(sb.x+sb.width*.7,sb.y+sb.height/2),'鼠标轻点进度条');
  const v=await tm(p)/E0.duration;await p.mouse.move(sb.x+13+(sb.width-26)*v,sb.y+sb.height/2);await p.mouse.down();await p.mouse.move(sb.x+sb.width*.9,sb.y+sb.height/2,{steps:8});await p.mouse.up();await p.waitForTimeout(400);ok(await tm(p)>E0.duration*.8&&await p.locator('#undo').isVisible(),'拖进度条能跳，也能回去');
  await p.evaluate(()=>{au.currentTime=au.duration-1});await p.waitForFunction(()=>ep.id==='t-2'&&!au.paused&&au.currentTime>.5,null,{timeout:9000}).then(()=>ok(true,'播完自动接下一集'),()=>ok(false,'播完自动接下一集'));
  await p.evaluate(id=>{const q=rec(id);if(!q.hit.includes(2))q.hit.push(2);count='';ui()},ID);ok(/回到《/.test(await p.textContent('#undo')),'拖到头换了集，仍能回到原来那集');await p.evaluate(()=>{back=[];backs()});
  ok(/待答 1 题/.test(await p.textContent(row)),'听完的那集，没答的题还累积着');await same(()=>p.tap('.todo'),'从首页打开待答');await p.waitForSelector('.q');ok(await p.locator('.q .o').count()===3,'只列没答的');await shot('all');await same(()=>p.tap(o(2,Q[2].answer)),'在首页待答里答别集的题');ok(/答对 2\/3 题/.test(await p.textContent(row))&&await p.locator('.todo').count()===0,'计入那一集，待答清零');
  await p.tap('[data-go=hear]');await p.waitForFunction(id=>ep.id===id&&!au.paused&&au.currentTime>1,ID,{timeout:9000});await p.tap('#undo');await p.waitForFunction(()=>ep.id==='t-2',null,{timeout:5000}).then(()=>ok(true,'跨集重听后能回到原来那集'),()=>ok(false,'跨集重听后能回到原来那集'));
  ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 (async()=>{ // 验收查出过的问题
  const{s,p}=await open({root:NEW});await p.goto(s.url);await rows(p,N);const[A,B]=IDS;
  await p.tap(`.ep[data-id="${E0.id}"]`);await p.waitForFunction(()=>au.currentTime>.3);await p.evaluate(()=>{au.currentTime=au.duration-5});ok(await p.waitForFunction(()=>/听完了/.test($('list').textContent),null,{timeout:14000}).then(()=>true,()=>false),'第一次打开就拖到最后，能播完');
  await saved(p,1);await p.tap(`.ep[data-id="${B.id}"]`);await plays(p);await p.evaluate(t=>{au.currentTime=t+1},Q[1].t);await p.tap('#ask');await p.waitForSelector('.q .o');await p.evaluate(id=>document.querySelector(`.ep[data-id="${id}"]`).click(),A.id);
  ok(await plays(p,A.duration),'题没答时换期，新的一期正常播');ok(await p.evaluate(([a,b])=>pos[a].t>200&&!(pos[b]?.t>20),[B.id,A.id]),'进度没有记错到别的期');
  await p.evaluate(()=>{au.src='/none.mp3'});ok(await p.waitForFunction(()=>!au.error&&!au.paused&&au.currentTime>1,null,{timeout:9000}).then(()=>true,()=>false),'播放断了会自己接上');
  await p.evaluate(()=>{document.documentElement.style.font='28px sans-serif'});await p.setViewportSize({width:320,height:568});await p.waitForTimeout(300);ok(await p.evaluate(()=>[...document.querySelectorAll('#bar button:not([hidden])')].every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.top>=0})&&$('name').getBoundingClientRect().width>80),'小屏加大字号，播放条的按钮和标题都在屏幕里');await p.screenshot({path:out+'/big.png'});
  ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 (async()=>{ // 2.4 验收查出过的
  const{s,p}=await open({root:NEW});await p.goto(s.url);await rows(p,N);const ID=E0.id,row=`.ep[data-id="${ID}"]`;await p.tap(row);await plays(p);const sb=await p.locator('#seek').boundingBox(),y=sb.y+sb.height/2,drag=async(...xs)=>{const v=await tm(p)/E0.duration;await p.mouse.move(sb.x+13+(sb.width-26)*v,y);await p.mouse.down();for(const x of xs)await p.mouse.move(x??sb.x+13+(sb.width-26)*v,y,{steps:6});await p.mouse.up();await p.waitForTimeout(300)};
  await drag(sb.x+sb.width*.75);ok(await p.textContent('#ask')==='题目','拖过去的题不算播到');
  await p.evaluate(()=>{back=[];backs();au.currentTime=200});await p.waitForTimeout(300);await drag(sb.x+sb.width*.8,null);ok(await p.evaluate(()=>!drag)&&Math.abs(await tm(p)-200)<3,'拖出去又拖回来，进度条不卡');
  await drag(sb.x+sb.width+20);await p.waitForFunction(()=>ep.id==='t-2'&&au.currentTime>.5,null,{timeout:9000});ok(/回到《.*3:2/.test(await p.textContent('#undo')),'拖到最右换了集，原位置还在');await p.tap('#undo');await p.waitForFunction(id=>ep.id===id&&Math.abs(au.currentTime-201)<4,ID,{timeout:5000}).then(()=>ok(true,'能回去'),()=>ok(false,'能回去'));
  await p.tap('#ask');await p.waitForSelector('.q');await p.evaluate(()=>{au.currentTime=au.duration-.8;if(au.paused)au.play()});await p.waitForFunction(()=>ep.id==='t-2',null,{timeout:9000});ok(await p.getAttribute('.q','data-e')===ID,'答题时自动换集，题目页不变');await p.tap(`.q[data-i="0"] .o[data-k="${Q[0].answer}"]`);ok(await p.evaluate(id=>pos[id].got[0]===true,ID),'答案记到原来那集');
  await p.evaluate(id=>{localStorage.setItem('pos',JSON.stringify({[id]:{t:0,done:true,d:471,got:{0:true},n:1,right:1},'t-2':{t:300,d:471}}));Object.defineProperty(window,'save',{value(){}});removeEventListener('pagehide',save)},ID);await p.addInitScript(d=>{if(!sessionStorage.x){sessionStorage.x=1;localStorage.setItem('pos',d)}},JSON.stringify({[ID]:{t:0,done:true,d:E0.duration,got:{0:true},n:1,right:1},'t-2':{t:300,d:E0.duration}}));await p.reload();await rows(p,N);ok(/待答.*4 题/.test(await p.textContent('.todo')),'旧版记录升级后待答算得对 '+await p.textContent('.todo'));await p.tap(row);await plays(p);await p.waitForTimeout(500);ok(/待答.*4 题/.test(await p.textContent('.todo')),'重听不会丢待答');
  // 2.5 验收查出过的
  await p.evaluate(id=>{back=[];backs();pos[id]={t:0,hit:[]};au.ontimeupdate=null;load(id,true)},ID);await plays(p);await p.evaluate(t=>{au.currentTime=t-1},Q[0].t);await p.waitForTimeout(1800);await p.tap('#back');ok(await p.evaluate(id=>pos[id].hit.join()==='0',ID),'进度事件来得慢，播过的题也记得住');
  await p.evaluate(id=>{pos[id]={t:0,hit:[]};load('t-2',true)},ID);await plays(p);await p.evaluate(([id,t])=>jump(t,id),[ID,Q[2].t-20]);await plays(p);await p.waitForTimeout(500);ok(await p.evaluate(id=>pos[id].hit.length===0,ID),'跨集跳过去，跳过的题不算');
  await p.evaluate(([id,d,m])=>{pos['t-2']={t:143,m,d,got:{0:true}}},[ID,E0.duration,Q[2].t+2]);ok(await p.evaluate(()=>due(eps.find(e=>e.id==='t-2')).join())==='1,2','2.4 的旧记录待答不丢');await p.evaluate(()=>{delete pos['t-2']});
  await p.evaluate(()=>{au.currentTime=50});await p.waitForTimeout(400);await p.evaluate(()=>{back=[];jump(100);const u=ep.audio;ep.audio='/none.mp3?a=1';au.src='/none.mp3';window.fix=()=>{ep.audio=u}});await p.waitForFunction(()=>dead,null,{timeout:5000}).catch(()=>{});ok(await p.evaluate(()=>dead&&!!ep),'取不到音频有提示');await p.evaluate(()=>{fix();back=[];hop=0;jump(300)});ok(/1:40/.test(await p.textContent('#undo')),'取不到音频时拖动，原位置也留着 '+await p.textContent('#undo'));await p.tap('#undo');ok(await plays(p),'点「回到刚才」能重新接上');
  ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 (async()=>{ // 换过配音：旧的 471 秒换成新的，位置按比例接上，声音、文稿、题目一起换
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'site-'));fs.cpSync(NEW,dir,{recursive:true});const ID='xy-voice',f=dir+'/episodes/index.json',cut=n=>{require('child_process').execSync(`ffmpeg -v error -y -i "${NEW}/${E0.audio}" -t ${n} -c copy "${dir}/episodes/v.mp3"`);fs.writeFileSync(dir+'/episodes/v.json',JSON.stringify({...D0,summary:'长'+n}));fs.writeFileSync(f,JSON.stringify({v:1,episodes:[{...E0,id:ID,rev:'r'+n,json:'episodes/v.json',audio:'episodes/v.mp3',duration:n,marks:[n*.2,n*.6]}]}))};
  for(const cached of[true,false])for(const hit of[false,true]){cut(300);const{s,p}=await open({root:dir});await p.goto(s.url);await rows(p,1);if(cached)await saved(p,1);await p.tap('.ep');await plays(p);await p.evaluate(()=>{au.currentTime=150});await p.waitForTimeout(700);await p.tap('#play');await p.waitForTimeout(200);if(!cached)await p.evaluate(()=>caches.delete('xy-audio'));
   cut(400);await p.reload();if(hit)await p.evaluate(()=>{$('play').click()});await p.waitForFunction(()=>eps[0].duration===400&&ep?.duration===400||!au.paused&&au.currentTime>152,null,{timeout:9000});await p.waitForTimeout(600);await p.evaluate(()=>{if(!au.paused)$('play').click()});await p.waitForFunction(()=>ep.duration===400&&doc&&Math.abs(au.duration-400)<2,null,{timeout:6000}).catch(()=>{});await p.waitForTimeout(400);
   const a=await p.evaluate(()=>[au.currentTime,au.duration,ep.duration,doc?.summary]);const u=await p.evaluate(()=>{back=[{id:ep.id,t:75,d:300}];backs();const x=$('undo').textContent;$('undo').click();const t=au.currentTime;seek(200);return[x,t]});ok(u[0].endsWith('1:40')&&Math.abs(u[1]-100)<1,'换过配音后「回到刚才」按比例：'+u);await p.waitForTimeout(300);await p.evaluate(()=>save());a[0]=200;await p.reload();await rows(p,1);await p.waitForFunction(()=>au.readyState>0);await p.waitForTimeout(300);const b=await tm(p);ok(Math.abs(a[0]-200)<9&&Math.abs(a[1]-400)<2&&a[2]===400&&a[3]==='长400'&&Math.abs(b-a[0])<2&&!p.errs.length,`换过配音（${cached?'存过':'没存'}，${hit?'马上点播放':'没点'}）：${a.map(x=>+x?Math.round(x):x)}，再开 ${Math.round(b)} ${p.errs}`);s.close()}})(),
 OLD&&(async()=>{const st={root:OLD};const{s,p}=await open(st);await p.goto(s.url);await p.waitForFunction(()=>window.__xy&&[...__xy.EP.values()].filter(e=>e.hasAudio).length===4,null,{timeout:20000});await p.waitForFunction(()=>navigator.serviceWorker.controller);
  st.root=NEW;await p.reload().catch(()=>{});await rows(p,N);await p.waitForTimeout(800);ok(true,'装过旧版的手机打开一次就换成新版');ok(!p.errs.length,'没有报错 '+p.errs.join());
  ok(await p.waitForFunction(async()=>!(await indexedDB.databases()).some(d=>d.name==='xinyuan'),null,{timeout:8000}).then(()=>true,()=>false),'旧数据清掉');s.close()})(),
 (async()=>{ // 以后每次发新版，手机都要能换上（sw.js 不变时也要）
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'site-'));fs.cpSync(NEW,dir,{recursive:true});const{s,p}=await open({root:dir});await p.goto(s.url);await rows(p,N);await p.waitForFunction(()=>navigator.serviceWorker.controller);await p.reload();await rows(p,N);await p.waitForTimeout(800);
  const h=dir+'/index.html';fs.writeFileSync(h,fs.readFileSync(h,'utf8').replace(/VERSION='[^']*'/,"VERSION='next'"));await p.reload();ok(await p.waitForFunction(()=>VERSION==='next',null,{timeout:12000}).then(()=>true,()=>false),'发新版后，重开一次就换上');s.close()})(),
 process.env.API&&(async()=>{ // MCP 收进来的节目
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'site-'));fs.cpSync(NEW,dir,{recursive:true,filter:f=>!f.includes('.git')});const h=dir+'/index.html';fs.writeFileSync(h,fs.readFileSync(h,'utf8').replace(/const FEEDS=\[.*\];/,`const FEEDS=['episodes/index.json','${process.env.API}/index.json'];`));
  const{s,p}=await open({root:dir});await p.goto(s.url);await rows(p,N+1);ok(true,'MCP 发布的节目出现在列表');await p.tap('.ep[data-id="test-ep"]');ok(await plays(p),'能播');await p.tap('[data-go=text]');ok(await p.locator('.line').count()>10,'文稿能看');ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 ]);
 console.log(fails?fails+' FAILED':'ALL PASSED');await b.close();process.exit(fails?1:0)
})().catch(e=>{console.log('CRASH',e.message);process.exit(1)});
