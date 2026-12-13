const {chromium}=require('playwright-core');const S=require('@sparticuz/chromium').default;
const fs=require('fs');const out=process.env.SHOTS||'shots';const E=process.env.EP_DIR||'out';fs.mkdirSync(out,{recursive:true});
let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++};
(async()=>{
 const b=await chromium.launch({executablePath:await S.executablePath(),args:[...S.args,'--autoplay-policy=no-user-gesture-required'],headless:true});
 const ctx=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,colorScheme:'light'});
 const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await p.goto('http://127.0.0.1:8765/index.html');await p.waitForTimeout(800);
 ok(await p.locator('.empty').isVisible(),'empty state');
 await p.screenshot({path:out+'/1-empty.png'});
 await p.setInputFiles('#file',[E+'/sun-01-ai.podcast.json']);await p.waitForTimeout(1500);
 ok((await p.locator('#libBody .row').count())===1,'imported bundle shows 1 row');
 await p.screenshot({path:out+'/2-lib.png'});
 await p.locator('#libBody [data-play]').first().click();await p.waitForTimeout(1500);
 ok(await p.locator('#player.on').count()===1,'player opened');
 const t1=await p.evaluate(()=>document.getElementById('au').currentTime);await p.waitForTimeout(1500);const t2=await p.evaluate(()=>document.getElementById('au').currentTime);
 ok(t2>t1,'audio advancing '+t1.toFixed(2)+'→'+t2.toFixed(2));
 const dur=await p.evaluate(()=>document.getElementById('au').duration);ok(dur>400&&dur<460,'duration '+dur);
 // chapter seek
 await p.click('#pSeg [data-p=ch]');await p.locator('#pPane [data-t]').nth(2).click();await p.waitForTimeout(600);
 const ct=await p.evaluate(()=>document.getElementById('au').currentTime);const chapT=await p.evaluate(()=>__xy.PL.chapters()[2].t);ok(Math.abs(ct-chapT)<1.5,'chapter jump '+ct.toFixed(1)+' vs '+chapT);
 ok((await p.textContent('#pChap'))===(await p.evaluate(()=>__xy.PL.chapters()[2].title)),'chapter label');
 await p.click('#pSeg [data-p=tr]');await p.waitForTimeout(900);
 const curI=await p.evaluate(()=>{const c=document.querySelector('.tr p.cur');return c?+c.dataset.i:-1});const exp=await p.evaluate(()=>__xy.PL.ep.chapters[2].seg);ok(curI>=exp&&curI<=exp+1,'transcript highlight '+curI+' vs '+exp);
 await p.screenshot({path:out+'/3-player.png'});
 // tap transcript line
 await p.locator('.tr p[data-i="5"]').click();await p.waitForTimeout(500);const t5=await p.evaluate(()=>__xy.PL.ep.transcript[5].t);const ct2=await p.evaluate(()=>document.getElementById('au').currentTime);ok(Math.abs(ct2-t5)<1,'tap line seeks');
 // citation link
 await p.locator('.tr sup a').first().click();await p.waitForTimeout(400);ok(await p.locator('#pSeg [data-p=src].on').count()===1,'citation opens sources');
 await p.screenshot({path:out+'/4-sources.png'});
 // speed
 await p.click('#tSpeed');await p.waitForTimeout(400);await p.locator('#s2Body .row',{hasText:'1.5×'}).click();await p.waitForTimeout(400);
 ok(await p.evaluate(()=>document.getElementById('au').playbackRate)===1.5,'speed 1.5');
 // bookmark
 await p.click('#tMark');await p.click('#pSeg [data-p=mk]');ok(await p.locator('#pPane .row').count()===1,'bookmark added');
 // sleep
 await p.click('#tSleep');await p.waitForTimeout(400);await p.locator('#s2Body .row',{hasText:'15 分钟'}).click();await p.waitForTimeout(700);ok(/\d+:\d+/.test(await p.textContent('#tSleepV')),'sleep timer shows countdown');
 await p.click('#pPlay');await p.waitForTimeout(300);const paused=await p.evaluate(()=>document.getElementById('au').paused);ok(paused,'pause');
 await p.click('#pClose');await p.waitForTimeout(500);
 // import second as pair mp3+json
 await p.setInputFiles('#file',[E+'/sun-02-invest.mp3',E+'/sun-02-invest.json']);await p.waitForTimeout(1500);
 ok((await p.locator('#libBody h2').allTextContents()).some(t=>t.includes('孙宇晨')),'show group heading');
 const n2=await p.evaluate(()=>__xy.EP.size);ok(n2===2,'pair import → 2 eps');
 // queue via menu
 await p.locator('[data-menu="xy-sun-02-invest"]').first().click();await p.waitForTimeout(300);await p.locator('#s2Body [data-k=q]').click();await p.waitForTimeout(400);
 ok((await p.evaluate(()=>__xy.KV.queue)).includes('xy-sun-02-invest'),'queued');
 await p.screenshot({path:out+'/5-lib2.png'});
 // make tab
 await p.click('nav [data-v=make]');await p.fill('#mMaterial','测试素材 https://example.com 2026-01-01');
 await ctx.grantPermissions(['clipboard-read','clipboard-write']);await p.click('#mCopy');await p.waitForTimeout(300);
 const clip=await p.evaluate(()=>navigator.clipboard.readText());ok(clip.includes('测试素材')&&clip.includes('若禾')&&!clip.includes('{{'),'prompt copied & filled');
 await p.fill('#mScript',fs.readFileSync('/mnt/project-files/podcast/episodes/sun-03-mind.md','utf8'));await p.waitForTimeout(600);
 const info=await p.textContent('#mParse');ok(/6 章 · 47 句 · 8 个来源/.test(info),'parse info: '+info);
 await p.screenshot({path:out+'/6-make.png',fullPage:true});
 await p.click('#mGo');await p.waitForTimeout(800);ok((await p.evaluate(()=>__xy.EP.size))===3,'speech episode created');
 // reload persistence
 const pos=await p.evaluate(()=>__xy.EP.get('xy-sun-01-ai').pos);
 await p.reload();await p.waitForTimeout(1500);
 ok((await p.evaluate(()=>__xy.EP.size))===3,'persist after reload');
 const pos2=await p.evaluate(()=>__xy.EP.get('xy-sun-01-ai').pos);ok(pos2>30&&Math.abs(pos2-pos)<2,'position kept '+pos2.toFixed(1));
 ok(await p.locator('#mini').isVisible(),'mini player restored');
 await p.screenshot({path:out+'/7-reload.png'});
 // settings
 await p.click('nav [data-v=set]');await p.waitForTimeout(500);ok((await p.textContent('#sCount'))==='3 集','settings count');await p.screenshot({path:out+'/8-set.png'});
 // gemini error path (no network to google may differ) — fake fetch
 await p.evaluate(()=>{window.fetch=async()=>new Response(JSON.stringify({candidates:[{content:{parts:[{inlineData:{mimeType:'audio/L16;codec=pcm;rate=24000',data:btoa(String.fromCharCode(...new Uint8Array(48000)))}}]}}]}),{status:200})});
 await p.fill('#sKey','TESTKEY');await p.dispatchEvent('#sKey','change');await p.click('#sTest');await p.waitForTimeout(500);ok(/可以用/.test(await p.textContent('#sTestStat')),'gemini test parses PCM: '+await p.textContent('#sTestStat'));
 await p.click('nav [data-v=make]');await p.selectOption('#mEngine','gemini');await p.waitForTimeout(200);
 await p.fill('#mScript',fs.readFileSync('/mnt/project-files/podcast/episodes/sun-01-ai.md','utf8').replace('# 孙宇晨谈','# 测试 孙宇晨谈'));await p.waitForTimeout(500);
 await p.click('#mGo');await p.waitForTimeout(2500);const st=await p.textContent('#mStat');ok(/已生成/.test(st),'gemini generate flow: '+st);
 const g=await p.evaluate(()=>[...__xy.EP.values()].find(e=>e.title.startsWith('测试')));ok(g&&g.mode==='audio'&&g.transcript.every(s=>s.t!=null)&&g.chapters.every(c=>c.t!=null),'gemini ep has timings');
 // dark + narrow
 const d=await b.newContext({viewport:{width:320,height:640},colorScheme:'dark'});const p2=await d.newPage();await p2.goto('http://127.0.0.1:8765/index.html');await p2.waitForTimeout(500);
 await p2.setInputFiles('#file',[E+'/sun-03-mind.podcast.json']);await p2.waitForTimeout(1200);
 const ov=await p2.evaluate(()=>document.documentElement.scrollWidth>innerWidth);ok(!ov,'no horizontal overflow at 320');await p2.screenshot({path:out+'/9-dark320.png'});
 await p2.locator('#libBody [data-play]').first().click();await p2.waitForTimeout(1000);const ov2=await p2.evaluate(()=>document.getElementById('player').scrollWidth>innerWidth+1);ok(!ov2,'player no overflow at 320');await p2.screenshot({path:out+'/10-dark-player.png'});
 ok(errs.length===0,'no page errors '+JSON.stringify(errs.slice(0,5)));
 console.log(fails?fails+' FAILED':'ALL PASSED');await b.close();
})().catch(e=>{console.log('CRASH',e.message);process.exit(1)});
