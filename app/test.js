// 用法：NODE_PATH=$(npm root -g) node app/test.js   （URL=线上地址 可直接测线上；截图放 SHOTS）
const {chromium}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const ROOT=path.join(__dirname,'..'),out=process.env.SHOTS||path.join(os.tmpdir(),'appshots');fs.mkdirSync(out,{recursive:true});
let bad=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)bad++};
const T={'.html':'text/html','.js':'text/javascript','.json':'application/json','.mp3':'audio/mpeg','.png':'image/png'};
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split('?')[0]).replace('/podcast',''));if(f.endsWith('/'))f+='index.html';if(!fs.existsSync(f)){r.writeHead(404);return r.end()}
 const b=fs.readFileSync(f),h={'content-type':T[path.extname(f)]||'text/plain','accept-ranges':'bytes'},m=/bytes=(\d+)-(\d*)/.exec(q.headers.range||'');
 if(m){const a=+m[1],z=m[2]?+m[2]:b.length-1;r.writeHead(206,{...h,'content-range':`bytes ${a}-${z}/${b.length}`});return r.end(b.subarray(a,z+1))}r.writeHead(200,h);r.end(b)});
// 假的 YouTube 播放器：只记下被要求做什么。真的在本机网络里放不了
const YT=`window.YT={Player:class{constructor(el,o){this.o=o;this.t=o.playerVars.start||0;this.s=1;this.sets=[];window.P=this;const f=document.createElement('iframe');el.replaceWith(f);this.f=f;
 this.iv=setInterval(()=>{if(this.s===1)this.t+=.1},100);setTimeout(()=>{o.events.onReady({target:this});o.events.onStateChange({data:1,target:this});o.events.onApiChange({target:this})},50)}
 getPlayerState(){return this.s}getCurrentTime(){return this.t}getDuration(){return 300}getVideoData(){return{title:'假标题'}}seekTo(t){this.t=t}playVideo(){this.s=1}pauseVideo(){this.s=2}destroy(){clearInterval(this.iv);this.f.remove()}
 getOption(m,k){return window.TRACKS||[{languageCode:'en'}]}setOption(m,k,v){this.sets.push(v)}}};onYouTubeIframeAPIReady();`;
(async()=>{
 await new Promise(r=>srv.listen(0,r));const BASE=process.env.URL||`http://127.0.0.1:${srv.address().port}/podcast/app/`,OLDW=BASE.replace(/app\/$/,'watch/');
 const proxy=process.env.URL&&process.env.HTTPS_PROXY?{server:process.env.HTTPS_PROXY}:undefined;
 const b=await chromium.launch({proxy,args:['--autoplay-policy=no-user-gesture-required']});
 const open=async(o={},seed)=>{const c=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,ignoreHTTPSErrors:!!process.env.URL,permissions:['clipboard-read','clipboard-write'],...o});
  await c.route(/youtube\.com\/iframe_api/,r=>r.fulfill({contentType:'text/javascript',body:YT}));await c.route(/youtube\.com\/oembed/,r=>r.fulfill({json:{title:'网上取到的片名',author_name:'作者'}}));
  await c.route(/bilibili|ted\.com|vimeo\.com/,r=>r.fulfill({contentType:'text/html',body:'<body style="background:#123">'}));await c.route(/ytimg/,r=>r.fulfill({path:path.join(ROOT,'icon-512.png')}));
  if(seed)await c.addInitScript(s=>{if(!localStorage.seeded){localStorage.seeded=1;for(const k in s)localStorage.setItem(k,JSON.stringify(s[k]))}},seed);
  const p=await c.newPage();p.errs=[];p.on('pageerror',e=>p.errs.push(e.message));return{c,p}};
 const st=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('app-watch')));
 const wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:8000}).then(()=>true,()=>false),aud=p=>p.evaluate(()=>{const a=document.getElementById('au');return{t:a.currentTime,p:a.paused}});
 const N=JSON.parse(fs.readFileSync(ROOT+'/episodes/index.json')).episodes.length,K=JSON.parse(fs.readFileSync(__dirname+'/picks.json')).items.length;
 await Promise.all([
 (async()=>{ // 新手机走一遍
  const{p,c}=await open();await p.goto(BASE);ok(await wait(p,n=>document.querySelectorAll('.ep').length===n,N),`听：列出 ${N} 集`);
  ok(/第 1 集/.test(await p.textContent('#what')),'第一次打开停在第 1 集');ok((await aud(p)).p&&await p.locator('#mini').isHidden(),'没点之前不出声、没有小条');await p.waitForTimeout(300);await p.screenshot({path:out+'/1-听.png'});
  await p.tap('#play');ok(await wait(p,()=>au.currentTime>.5||document.getElementById('au').currentTime>.5),'点一下就播');
  await p.tap('[data-tab=watch]');ok(await wait(p,n=>JSON.parse(localStorage.getItem('app-watch')).items.length===n,K),`看：挑好的 ${K} 条自动出现`);await p.waitForTimeout(300);
  ok(await p.locator('#mini').isVisible()&&!(await aud(p)).p,'换到看，播客接着响，底部有小条');await p.screenshot({path:out+'/2-看.png'});await p.screenshot({path:out+'/2-看-整页.png',fullPage:true});
  ok(await p.evaluate(()=>[...document.querySelectorAll('button')].filter(b=>b.offsetParent&&b.offsetHeight<44&&!b.matches('.name')).map(b=>b.textContent).join())==='','看：按钮都够大');
  await p.tap('#watch .hall .go');await p.waitForTimeout(300);ok((await aud(p)).p,'开始看视频，播客自动暂停');ok(/bvid=BV17W411H77B&p=17/.test(await p.getAttribute('.stage iframe','src')),'哔哩哔哩第 17 P 对');ok(await p.locator('#foot').isHidden(),'看的时候没有别的东西');await p.screenshot({path:out+'/3-哔哩哔哩.png'});
  await p.goBack().catch(()=>{});await p.waitForTimeout(300);ok(await p.locator('#watch .row').first().isVisible()&&p.url().startsWith(BASE),'系统返回（左滑）回到列表，不离开');
  await p.fill('#paste','https://youtu.be/mQZB0l-rhxE\nhttps://www.ted.com/talks/julian_treasure_how_to_speak\nhttps://vimeo.com/76979871\n看看这个 https://example.com/v/1');await p.tap('.add .solid');ok(/加了 4 条/.test(await p.textContent('.say')),'YouTube、TED、Vimeo、其他网站都能加');await p.waitForTimeout(300);
  await p.locator('.row .name',{hasText:'网上取到的片名'}).tap();ok(await wait(p,()=>window.P&&P.sets.length),'YouTube 开播');
  ok(await p.evaluate(()=>P.o.playerVars.cc_load_policy===1&&P.sets.at(-1).translationLanguage?.languageCode==='zh-Hans'),'只有英文字幕时，请播放器翻成中文');ok(/机器翻译/.test(await p.textContent('.caps')),'说明是机器翻译，并写了手动办法');await p.waitForTimeout(400);await p.screenshot({path:out+'/4-YouTube字幕.png'});
  await p.evaluate(()=>{window.TRACKS=[{languageCode:'en'},{languageCode:'zh-CN'}]});await p.tap('.caps .chip:has-text("中文")');ok(await p.evaluate(()=>P.sets.at(-1).languageCode==='zh-CN'),'有中文字幕就用作者配的');
  await p.tap('.caps .chip:has-text("关")');ok(await p.evaluate(()=>!P.sets.at(-1).languageCode),'能关');await p.tap('.caps .chip:has-text("中文")');
  await p.setInputFiles('input[type=file]',{name:'a.srt',mimeType:'text/plain',buffer:Buffer.from('1\n00:00:00,000 --> 00:04:59,000\n自己的中文字幕\n')});ok(await wait(p,()=>document.querySelector('.cue').textContent==='自己的中文字幕'),'自己的字幕文件跟着放');await p.screenshot({path:out+'/5-自己的字幕.png'});
  await p.tap('#note');await p.waitForTimeout(100);ok(await p.evaluate(()=>P.s===2),'记笔记自动暂停');await p.fill('#note','一条笔记');await p.tap('button:has-text("记下")');ok(await p.locator('.note').count()===1,'笔记记下');
  await p.tap('button:has-text("看完了")');ok(/这条看完了/.test(await p.textContent('#watch')),'看完就停，不播下一条');await p.tap('#watch .go');await p.waitForTimeout(300);ok(await p.locator('#watch .row').first().isVisible(),'回到列表');
  await p.locator('.row .name',{hasText:'看看这个'}).tap();ok(await p.getAttribute('.stage a','href')==='https://example.com/v/1','放不了的网站给「去看」');await p.tap('button:has-text("‹ 返回")');await p.waitForTimeout(300);
  await p.locator('.row .name',{hasText:'julian'}).tap();ok(/embed\.ted\.com\/talks\/lang\/zh-cn\/julian/.test(await p.getAttribute('.stage iframe','src')),'TED 带中文字幕地址');await p.goBack().catch(()=>{});await p.waitForTimeout(300);
  await p.locator('.row',{hasText:'运动镜头详解'}).locator('button:has-text("移出")').tap();await p.reload();await p.waitForTimeout(800);ok(!(await st(p)).items.some(i=>i.vid==='BV1Db411T7Et'),'移出的不会自己回来');ok(await p.locator('#watch').isVisible(),'重开还在上次的页签');
  await p.tap('[data-tab=listen]');await p.tap('.chip[data-go=text]');ok(await wait(p,()=>document.querySelectorAll('.line').length>20),'文稿打开');await p.screenshot({path:out+'/6-文稿.png'});await p.goBack().catch(()=>{});await p.waitForTimeout(300);ok(await p.locator('#page').isHidden()&&await p.locator('#play').isVisible(),'返回关掉文稿');
  await p.tap('#play');await p.waitForTimeout(500);await p.evaluate(()=>document.getElementById('au').currentTime=181);ok(await wait(p,()=>document.getElementById('ask').textContent==='待答 1 题'),'播到题目静默记进待答');await p.tap('#ask');await p.waitForSelector('.q .o');await p.screenshot({path:out+'/7-题目.png'});
  const a0=await aud(p);await p.tap('.q .o');await p.waitForTimeout(300);const a1=await aud(p);ok(!a1.p&&a1.t-a0.t<4,'答题不动播放');ok(await p.locator('#mini').isVisible(),'题目页底部能暂停');await p.tap('#mplay');ok((await aud(p)).p,'小条能暂停');await p.tap('#close');await p.waitForTimeout(300);
  await p.reload();ok(await wait(p,()=>document.getElementById('au').currentTime>170),'重开从上次的地方接着');
  ok(await p.evaluate(()=>!localStorage.getItem('pos')&&!localStorage.getItem('hk-watch-v1')),'没有往旧页面的存储里写');ok(!p.errs.length,'没有报错 '+p.errs);await c.close()})(),
 (async()=>{ // 旧数据带过来
  const oldW={items:[{site:'yt',vid:'aaaaaaaaaaa',page:1,title:'旧片一',by:'',dur:600,pos:120,done:0,re:0,added:1,sum:'',notes:[{t:5,text:'旧笔记',ask:false,at:9}]},{site:'bili',vid:'BV17W411H77B',page:17,title:'黑泽明旧名',by:'',dur:0,pos:40,done:0,re:0,added:2,sum:'',notes:[]},{site:'yt',vid:'bbbbbbbbbbb',page:1,title:'看过的',by:'',dur:60,pos:0,done:5,re:0,added:1,sum:'总结',notes:[]}],days:{'2026-12-22':600},budget:45};
  const seed={'hk-watch-v1':oldW,pos:{'ai-01-next-token':{t:0,d:543.59,done:true,hit:[0],got:{0:true},pick:{0:1},n:1,right:1},'ai-02-ai-map':{t:200,d:400,done:false,hit:[0],got:{}}},last:'ai-02-ai-map',rate:1.25};
  const{p,c}=await open({colorScheme:'dark'},seed);await p.goto(BASE);await wait(p,n=>document.querySelectorAll('.ep').length===n,N);await wait(p,n=>JSON.parse(localStorage.getItem('app-watch')).items.length===n,K+2);
  const s=await st(p);ok(s.items.length===K+2,'旧片单 3 条都在，同一条不重复');ok(s.items.find(i=>i.vid==='aaaaaaaaaaa').notes.length===1&&s.items.find(i=>i.vid==='bbbbbbbbbbb').done===5&&s.budget===45,'笔记、看完标记、上限都带过来');
  ok(/第 2 集/.test(await p.textContent('#what'))&&await p.textContent('#rate')==='1.25×','播客停在上次那集，语速一样');const d2=JSON.parse(fs.readFileSync(ROOT+'/episodes/index.json')).episodes.find(e=>e.n===2).duration;ok(await wait(p,x=>Math.abs(document.getElementById('au').currentTime-x)<2,d2/2),'换过长度的录音，位置按比例接上');await p.screenshot({path:out+'/8-深色听.png'});
  await p.tap('[data-tab=watch]');await p.waitForTimeout(300);await p.screenshot({path:out+'/9-深色看.png'});ok(/旧片一/.test(await p.textContent('#watch h1')),'看到一半的旧片排最前');
  ok(await p.evaluate(x=>localStorage.getItem('hk-watch-v1')===x,JSON.stringify(oldW)),'旧片单原样没动');
  await p.locator('summary',{hasText:'搬到'}).tap();await p.tap('button:has-text("复制全部内容")');const txt=await p.evaluate(()=>navigator.clipboard.readText());
  const{p:q,c:c2}=await open();await q.goto(BASE);await wait(q,n=>document.querySelectorAll('.ep').length===n,N);await q.tap('[data-tab=watch]');await wait(q,n=>JSON.parse(localStorage.getItem('app-watch')).items.length===n,K);await q.locator('summary',{hasText:'搬到'}).tap();await q.fill('#import',txt);await q.tap('button:has-text("合并进来")');
  ok((await st(q)).items.length===K+2&&await q.evaluate(()=>JSON.parse(localStorage.getItem('app-pos'))['ai-01-next-token'].done),'另一台设备贴进来，视频和播客记录都在');
  await q.locator('#import').fill(JSON.stringify(oldW)).catch(()=>{});await q.tap('button:has-text("合并进来")');ok((await st(q)).items.length===K+2,'旧页面复制的内容也认');ok(!p.errs.length&&!q.errs.length,'没有报错 '+p.errs+q.errs);await c.close();await c2.close()})(),
 (async()=>{ // 旧链接写法、窄屏、电脑
  const{p,c}=await open({viewport:{width:320,height:640}});await p.goto(BASE+'#add='+encodeURIComponent('https://youtu.be/aaaaaaaaaaa'));await p.waitForTimeout(700);ok((await st(p)).items.some(i=>i.vid==='aaaaaaaaaaa')&&await p.locator('#watch').isVisible(),'#add= 链接照样能用');
  const no=()=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);ok(await no(),'320 宽不溢出（看）');await p.tap('[data-tab=listen]');ok(await no(),'320 宽不溢出（听）');await p.screenshot({path:out+'/10-窄屏.png'});await c.close();
  const{p:d,c:c3}=await open({viewport:{width:1280,height:800},isMobile:false,hasTouch:false,deviceScaleFactor:1});await d.goto(BASE);await wait(d,n=>document.querySelectorAll('.ep').length===n,N);await d.click('[data-tab=watch]');await d.waitForTimeout(500);await d.screenshot({path:out+'/11-电脑看.png'});await d.click('[data-tab=listen]');await d.waitForTimeout(200);await d.screenshot({path:out+'/12-电脑听.png'});ok(!d.errs.length,'电脑没有报错 '+d.errs);await c3.close()})()
 ].map(x=>x.catch(e=>{ok(false,'中断：'+e.message.split('\n').slice(0,4).join(' '))})));
 await b.close();srv.close();console.log(bad?`${bad} 项没过`:'全部通过');process.exit(bad?1:0)})();
