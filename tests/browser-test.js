// 用法：node tests/browser-test.js   （需要 playwright；OLD=旧版网页目录 时加测「旧手机自动更新」）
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
const IDS=JSON.parse(fs.readFileSync(NEW+'/episodes/index.json')).episodes;
(async()=>{
 const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
 const open=async(st,o={})=>{const s=await serve(st);const ctx=await b.newContext({...phone,...o});const p=await ctx.newPage();p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));return{s,ctx,p}};
 const saved=p=>p.waitForFunction(n=>[...__xy.EP.values()].filter(e=>e.hasAudio).length===n,IDS.length,{timeout:20000});
 const plays=async p=>{const f=()=>p.evaluate(()=>document.getElementById('au').currentTime);await p.waitForTimeout(1200);const a=await f();await p.waitForTimeout(900);return await f()>a};
 await Promise.all([
 (async()=>{ // 新手机
  const{s,p,ctx}=await open({root:NEW});const ext=[];p.on('request',r=>{if(!r.url().startsWith(s.url)&&!/^(blob|data):/.test(r.url()))ext.push(r.url())});
  await p.goto(s.url);await p.waitForFunction(n=>document.querySelectorAll('#libBody [data-menu]').length===n,IDS.length);ok(true,`第一次打开列出 ${IDS.length} 期`);
  await saved(p);ok(true,'音频全部存到手机');await p.screenshot({path:out+'/lib.png'});
  for(const it of IDS){await p.evaluate(id=>__xy.PL.load(id,true),it.id);ok(await plays(p),'能播 '+it.id);
   const r=await p.evaluate(()=>{const e=__xy.PL.ep,d=document.getElementById('au').duration,last=e.transcript.at(-1);return{d,e:last.t+last.d,mono:e.transcript.every((s,i,a)=>!i||s.t>a[i-1].t),src:e.sources.length}});
   ok(Math.abs(r.d-r.e)<1.5&&r.mono&&r.src>0,`时间点对得上 ${r.d.toFixed(0)} 秒`);
   await p.evaluate(()=>__xy.PL.seek(__xy.PL.dur()-1.5));await p.waitForFunction(()=>__xy.PL.ep.played,null,{timeout:6000});ok(true,'播到结尾')}
  await p.evaluate(()=>__xy.PL.load('xy-sun-04-ai-plateau',true));await p.click('#miniT');await p.waitForTimeout(500);await p.locator('.tr p[data-i="5"]').click();await p.waitForTimeout(600);
  ok(await p.evaluate(()=>Math.abs(document.getElementById('au').currentTime-__xy.PL.ep.transcript[5].t)<1.5),'点句子跳转');await p.screenshot({path:out+'/player.png'});
  await p.locator('.tr sup a').first().click();ok(await p.locator('#pSeg [data-p=src].on').count()===1,'来源编号能点开');await p.click('#pClose');await p.waitForTimeout(400);
  await p.click('nav [data-v=make]');await p.fill('#mScript',fs.readFileSync(NEW+'/scripts/sun-03-mind.md','utf8'));await p.waitForTimeout(500);ok(/6 章 · \d+ 句 · 8 个来源/.test(await p.textContent('#mParse')),'文字稿解析');
  await p.click('#mGo');await p.waitForTimeout(600);ok(await p.evaluate(n=>__xy.EP.size===n+1,IDS.length),'手机朗读节目能生成');await p.screenshot({path:out+'/make.png',fullPage:true});
  await p.click('nav [data-v=set]');await p.waitForTimeout(300);ok(!/gemini/i.test(await p.evaluate(()=>{document.querySelectorAll('.view').forEach(v=>v.classList.add('on'));const t=document.querySelector('main').innerText;document.querySelectorAll('.view').forEach(v=>v.classList.toggle('on',v.id==='v-set'));return t})),'界面没有 Gemini');await p.screenshot({path:out+'/set.png'});
  // 删除后能恢复
  await p.click('nav [data-v=lib]');await p.locator('[data-menu="xy-sun-01-ai"]').first().click();await p.click('#s2Body [data-k=del]');await p.click('#s2Body [data-k=del]');await p.waitForTimeout(500);
  await p.reload();await p.waitForTimeout(800);ok(await p.evaluate(()=>!__xy.EP.has('xy-sun-01-ai')),'删掉的不会自己回来');
  await p.click('nav [data-v=set]');await p.click('#sRestore');await p.waitForFunction(()=>__xy.EP.get('xy-sun-01-ai')?.hasAudio);ok(true,'设置里能恢复');
  await ctx.setOffline(true);await p.evaluate(()=>__xy.PL.load('xy-sun-02-invest',true));ok(await plays(p),'断网也能播');
  ok(!ext.length,'不访问任何外部网站 '+ext.join());ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})(),
 (async()=>{ // 音频存不下来时仍能在线听
  const{s,p}=await open({root:NEW,block:q=>/\.mp3/.test(q.url)&&!q.headers.range});await p.goto(s.url);await p.waitForFunction(n=>__xy.EP.size===n,IDS.length);
  await p.evaluate(()=>__xy.PL.load('xy-sun-04-ai-plateau',true));ok(await plays(p)&&!(await p.evaluate(()=>__xy.PL.ep.hasAudio)),'没下载完也能在线听');s.close()})(),
 (async()=>{ // 网络坏了有提示能重试
  const st={root:NEW,block:q=>/episodes/.test(q.url)};const{s,p}=await open(st,{viewport:{width:320,height:640}});await p.goto(s.url);await p.waitForSelector('#retry');st.block=null;await p.click('#retry');await saved(p);ok(true,'失败有提示，重试成功');
  ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'320 宽不溢出');s.close()})(),
 OLD&&(async()=>{ // 装过旧版的手机
  const st={root:OLD};const{s,p}=await open(st);await p.goto(s.url);await p.waitForFunction(()=>window.__xy&&__xy.EP.size===3,null,{timeout:20000});await p.waitForFunction(()=>navigator.serviceWorker.controller);
  await p.evaluate(async()=>{const e=__xy.EP.get('xy-sun-01-ai');e.pos=e.transcript[10].t+1;await __xy.DB.put('ep',e);await __xy.DB.put('kv',['xy-sun-03-mind'],'builtinGone');await __xy.DB.del('ep','xy-sun-03-mind');await __xy.DB.put('kv','OLDKEY','key')});
  await p.reload();await p.waitForTimeout(600);st.root=NEW;await p.reload();
  await p.waitForFunction(n=>window.__xy&&__xy.EP.size===n&&[...__xy.EP.values()].every(e=>e.rev&&e.hasAudio),IDS.length,{timeout:25000});ok(true,'旧手机打开原链接，自动变成 4 期新配音（含以前删掉的）');
  ok(await p.evaluate(()=>{const e=__xy.EP.get('xy-sun-01-ai');return Math.abs(e.pos-e.transcript[10].t)<.1}),'听到哪一句保留');ok(await p.evaluate(async()=>await __xy.DB.get('kv','key')===undefined),'旧 Gemini 密钥已清');ok(!p.errs.length,'没有报错 '+p.errs.join());s.close()})()
 ]);
 console.log(fails?fails+' FAILED':'ALL PASSED');await b.close();process.exit(fails?1:0)
})().catch(e=>{console.log('CRASH',e.message);process.exit(1)});
