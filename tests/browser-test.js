// 用法：node tests/browser-test.js   （需要 playwright；OLD=旧版网页目录 加测自动更新；API=接口地址 加测 MCP 节目 test-ep）
const {chromium}=require('playwright');const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const NEW=path.join(__dirname,'..'),OLD=process.env.OLD,out=process.env.SHOTS||path.join(os.tmpdir(),'shots');fs.mkdirSync(out,{recursive:true});
let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++};
const MIME={'.html':'text/html','.js':'text/javascript','.json':'application/json','.mp3':'audio/mpeg','.png':'image/png'};
function serve(st){return new Promise(res=>{const s=http.createServer((q,r)=>{let f=decodeURIComponent(q.url.split('?')[0]);if(f==='/')f='/index.html';
 if(st.block&&st.block(q)){r.writeHead(503);return r.end()}
 const p=path.join(st.root,f);if(!fs.existsSync(p)){r.writeHead(404);return r.end()}const b=fs.readFileSync(p),h={'content-type':MIME[path.extname(p)]||'text/plain','accept-ranges':'bytes'};
 const m=/bytes=(\d+)-(\d*)/.exec(q.headers.range||'');if(m){const a=+m[1],z=m[2]?+m[2]:b.length-1;r.writeHead(206,{...h,'content-range':`bytes ${a}-${z}/${b.length}`});return r.end(b.subarray(a,z+1))}
 r.writeHead(200,h);r.end(b)});s.listen(0,()=>res({url:`http://127.0.0.1:${s.address().port}/`,close:()=>s.close()}))})}
const phone={viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true};
const IDS=JSON.parse(fs.readFileSync(NEW+'/episodes/index.json')).episodes.filter(e=>e.show==='孙宇晨');const ALL=JSON.parse(fs.readFileSync(NEW+'/episodes/index.json')).episodes;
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
  for(const it of [...ALL.filter(e=>e.show!=='孙宇晨'),...IDS]){await p.tap(`.ep[data-id="${it.id}"]`);ok(await plays(p,it.duration),'点一下就播 '+it.id)}
  await p.screenshot({path:out+'/playing.png'});
  const box=await p.evaluate(()=>[...document.querySelectorAll('.ep,.ctl button')].every(b=>b.getBoundingClientRect().height>=44));ok(box,'按钮都够大（44 像素以上）');
  await p.tap('#play');ok(await p.evaluate(()=>document.getElementById('au').paused),'暂停');await p.tap('#play');
  await p.evaluate(()=>document.getElementById('au').currentTime=100);await p.tap('#back');ok(Math.abs(await tm(p)-85)<2,'退 15 秒');
  await p.tap('#rate');ok(await p.evaluate(()=>document.getElementById('au').playbackRate===1.25),'变速');
  await p.tap('#name');await p.waitForSelector('.line.now');await p.screenshot({path:out+'/text.png'});await p.tap('.line[data-i="5"]');await p.waitForTimeout(300);
  const t5=await p.evaluate(async id=>(await(await fetch('episodes/'+id+'.json')).json()).transcript[5].t,IDS.at(-1).id.replace('xy-',''));ok(Math.abs(await tm(p)-t5)<2,'点句子跳转');
  ok(await p.locator('#body li a[href^=https]').count()>3,'有来源链接');const seen=await p.evaluate(()=>{const r=document.getElementById('close').getBoundingClientRect();return r.top>=0&&r.height>=44&&document.elementFromPoint(r.x+40,r.y+r.height/2).id==='close'});ok(seen,'文稿滚到中间时，返回按钮仍在屏幕顶部看得见');
  const back=async(how,m)=>{if(await p.locator('#text').isHidden())await p.tap('#name');await how();await p.waitForTimeout(200);ok(await p.locator('#text').isHidden()&&await p.locator('.ep').first().isVisible(),'退回列表：'+m)};
  await back(()=>p.tap('#close'),'点返回列表');await back(()=>p.goBack().catch(()=>{}),'系统返回（左滑）');await back(()=>p.tap('#name'),'点收起');await back(async()=>{await p.reload();await rows(p,N)},'重开网页');
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});await p.waitForTimeout(300);ok(await p.locator('.ep').count()===N,'切后台再回来正常');await p.tap('#play');
  await p.evaluate(()=>{const a=document.getElementById('au');a.currentTime=a.duration-1});await p.waitForFunction(()=>/听完了/.test(document.getElementById('list').textContent),null,{timeout:9000});ok(true,'播完标「听完了」');
  await p.tap(`.ep[data-id="${IDS[0].id}"]`);await plays(p);ok(/听完了/.test(await p.textContent('#list')),'换一期后「听完了」还在');await p.evaluate(()=>document.getElementById('au').currentTime=60);await p.waitForTimeout(400);await p.tap('#play');await p.reload();await rows(p,N);await p.waitForFunction(()=>document.getElementById('au').currentTime>50,null,{timeout:6000});ok(true,'重开后从上次的地方继续');
  await saved(p,N);await ctx.setOffline(true);await p.reload();await rows(p,N);await p.tap(`.ep[data-id="${IDS[1].id}"]`);ok(await plays(p,IDS[1].duration),'断网重开也能播');
  await p.evaluate(()=>document.getElementById('au').currentTime=200);ok(await plays(p)&&await tm(p)>=200,'断网能拖动');
  ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 (async()=>{const st={root:NEW,block:q=>/episodes/.test(q.url)};const{s,p}=await open(st,{viewport:{width:320,height:600},colorScheme:'dark'});await p.goto(s.url);await p.waitForSelector('#retry');st.block=null;await p.click('#retry');await rows(p,N);ok(true,'取不到有提示，重试成功');
  await p.tap('.ep');await plays(p);ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'320 宽不溢出');await p.screenshot({path:out+'/dark.png'});s.close()})(),
 (async()=>{ // 中途的题、分档、自动接下一集
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'site-'));fs.cpSync(NEW,dir,{recursive:true,filter:f=>!f.includes('.git')});const ix=dir+'/episodes/index.json',J=JSON.parse(fs.readFileSync(ix));
  J.episodes=J.episodes.filter(e=>e.show==='孙宇晨');const S=J.episodes.length;for(const n of[2,1])J.episodes.push({...J.episodes.find(e=>e.id==='xy-sun-01-ai'),id:'ai-0'+n,show:'AI 基础',n,title:'测试第 '+n+' 集',date:'2026-12-2'+n});fs.writeFileSync(ix,JSON.stringify(J));
  const{s,p}=await open({root:dir});await p.goto(s.url);await rows(p,S+2);
  ok(await p.evaluate(()=>[...document.querySelectorAll('.show')].map(x=>x.firstChild.data).sort().join())===['AI 基础','孙宇晨'].sort().join(),'两档节目分开列');
  ok(await p.evaluate(()=>[...document.querySelectorAll('.ep')].map(x=>x.dataset.id).filter(x=>x.startsWith('ai')).join())==='ai-01,ai-02','有集数的从第 1 集排起');await p.screenshot({path:out+'/groups.png'});
  const Q=JSON.parse(fs.readFileSync(dir+'/episodes/sun-01-ai.json')).quiz,at=t=>p.evaluate(t=>{au.currentTime=t},t),card=()=>p.locator('#quiz').isVisible(),near=async t=>Math.abs(await tm(p)-t)<1.6;
  await p.tap('.ep[data-id="ai-01"]');await plays(p);ok(!await card(),'平时看不到题');
  await at(Q[0].t_q-1);await p.waitForSelector('#quiz .o',{timeout:4000});ok(true,'到点才出题');await p.screenshot({path:out+'/quiz.png'});
  ok(await p.evaluate(()=>{const r=document.getElementById('quiz').getBoundingClientRect();return r.top>=0&&[...document.querySelectorAll('#quiz .o,#quiz .go')].every(b=>b.getBoundingClientRect().height>=44)}),'题目整块在屏幕里，选项够大');
  const wrong=(Q[0].answer+1)%Q[0].options.length;await p.tap(`#quiz .o[data-k="${wrong}"]`);await p.waitForSelector('#quiz .why');ok(/答错了/.test(await p.textContent('#quiz .why'))&&await near(Q[0].t_ans),'答错给解释并跳到讲解');await p.screenshot({path:out+'/quiz-wrong.png'});
  await p.tap('[data-go=again]');await p.waitForTimeout(400);ok(await tm(p)<Q[0].t_q-5&&!await card(),'答错能重听这一段');
  await at(Q[1].t_q+1);await p.waitForSelector('#quiz .o');await p.tap(`#quiz .o[data-k="${Q[1].answer}"]`);await p.waitForSelector('#quiz .why');ok(/答对了/.test(await p.textContent('#quiz .why')),'答对有提示');await p.tap('[data-go=end]');await p.waitForTimeout(400);ok(!await card()&&await near(Q[1].t_end),'接着听');
  await at(Q[2].t_q+1);await p.waitForSelector('#quiz .o');await p.tap('[data-go=end]');await p.waitForTimeout(400);ok(!await card()&&await near(Q[2].t_end),'一键跳过');
  await at(Q[2].t_ans-.6);await p.waitForSelector('#quiz .yes',{timeout:4000});ok(!await p.evaluate(()=>au.paused),'不点也照常播，到时间自己亮答案');await at(Q[2].t_end-.6);await p.waitForSelector('#quiz',{state:'hidden',timeout:4000});ok(!await p.evaluate(()=>au.paused),'题目过后自动收起接着播');
  await p.tap('#name');ok(await p.locator('.ask').count()===Q.length,'文稿里也能看到题');await p.tap('#close');
  await p.evaluate(()=>{au.currentTime=au.duration-.8});await p.waitForFunction(()=>ep.id==='ai-02'&&!au.paused&&au.currentTime>.5,null,{timeout:9000}).then(()=>ok(true,'播完自动接下一集'),()=>ok(false,'播完自动接下一集'));ok(/答对 1\/2 题/.test(await p.textContent('.ep[data-id="ai-01"]')),'列表显示答对几题');
  ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 (async()=>{ // 验收查出过的问题
  const{s,p}=await open({root:NEW});await p.goto(s.url);await rows(p,N);const X=ALL.find(e=>e.id==='ai-01-next-token'),Y=ALL.find(e=>e.id==='xy-sun-01-ai');
  await p.tap(`.ep[data-id="${X.id}"]`);await p.waitForFunction(()=>au.currentTime>.3);await p.evaluate(()=>{au.currentTime=au.duration-5});ok(await p.waitForFunction(()=>/听完了/.test($('list').textContent),null,{timeout:14000}).then(()=>true,()=>false),'第一次打开就拖到最后，能播完');
  await saved(p,N);await p.tap(`.ep[data-id="${Y.id}"]`);await plays(p);await p.evaluate(t=>{au.currentTime=t+1},Y.marks[1]);await p.waitForSelector('#left');await p.evaluate(id=>document.querySelector(`.ep[data-id="${id}"]`).click(),IDS[1].id);
  ok(await plays(p,IDS[1].duration)&&await p.locator('#quiz').isHidden(),'题没答时换期，新的一期正常播');ok(await p.evaluate(([a,b])=>pos[a].t>200&&!(pos[b]?.t>20),[Y.id,IDS[1].id]),'进度没有记错到别的期');
  await p.evaluate(()=>{au.src='/none.mp3'});ok(await p.waitForFunction(()=>!au.error&&!au.paused&&au.currentTime>1,null,{timeout:9000}).then(()=>true,()=>false),'播放断了会自己接上');
  await p.evaluate(()=>{document.documentElement.style.font='28px sans-serif'});await p.evaluate(t=>{au.currentTime=t+1},IDS[1].marks[0]);await p.waitForSelector('#quiz .go');await p.waitForTimeout(200);ok(await p.evaluate(()=>{const g=document.querySelector('#quiz .go').getBoundingClientRect(),q=$('quiz').getBoundingClientRect();return g.bottom<=q.bottom+1&&g.top>=q.top}),'大字号下「跳过」也看得见');await p.screenshot({path:out+'/big.png'});
  ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 OLD&&(async()=>{const st={root:OLD};const{s,p}=await open(st);await p.goto(s.url);await p.waitForFunction(()=>window.__xy&&[...__xy.EP.values()].filter(e=>e.hasAudio).length===4,null,{timeout:20000});await p.waitForFunction(()=>navigator.serviceWorker.controller);
  st.root=NEW;await p.reload().catch(()=>{});await rows(p,N);await p.waitForTimeout(800);ok(true,'装过旧版的手机打开一次就换成新版');ok(!p.errs.length,'没有报错 '+p.errs.join());
  ok(await p.waitForFunction(async()=>!(await indexedDB.databases()).some(d=>d.name==='xinyuan'),null,{timeout:8000}).then(()=>true,()=>false),'旧数据清掉');s.close()})(),
 process.env.API&&(async()=>{ // MCP 收进来的节目
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'site-'));fs.cpSync(NEW,dir,{recursive:true,filter:f=>!f.includes('.git')});const h=dir+'/index.html';fs.writeFileSync(h,fs.readFileSync(h,'utf8').replace(/const FEEDS=\[.*\];/,`const FEEDS=['episodes/index.json','${process.env.API}/index.json'];`));
  const{s,p}=await open({root:dir});await p.goto(s.url);await rows(p,N+1);ok(true,'MCP 发布的节目出现在列表');await p.tap('.ep[data-id="test-ep"]');ok(await plays(p),'能播');await p.tap('#name');ok(await p.locator('.line').count()>10,'文稿能看');ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 ]);
 console.log(fails?fails+' FAILED':'ALL PASSED');await b.close();process.exit(fails?1:0)
})().catch(e=>{console.log('CRASH',e.message);process.exit(1)});
