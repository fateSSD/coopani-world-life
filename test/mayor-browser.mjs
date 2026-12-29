// 可选真机浏览器检查。独立临时用户目录，只服务本机的包入口和合成快照。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, T, HOUR, townName } from './fixtures/mayor-v1.mjs';

test('六栏保留，真实浏览器查看公告、四种布局的本城活动、荣誉和镇库账本', {timeout:60000}, async t => {
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  assert.ok(existsSync(chrome));
  const output = process.env.LIFE_MAYOR_SHOTS || mkdtempSync(join(tmpdir(),'life-shots-'));
  mkdirSync(output,{recursive:true});
  const pkg = JSON.parse(readFileSync(new URL('../package.json',import.meta.url)));
  const panel = readFileSync(new URL('../'+pkg.cortico.webUiClient,import.meta.url));
  const {w,auth} = fixture(t);
  const f = w.state.mayorFeed;
  f.me.honorsReceived = [{id:'honor',createdAtMs:T-HOUR,townName,badgeLabel:'热心街坊',citation:'多谢邻里互助'}];
  const snapshot = w.panelSnapshot(new Date(T));
  f.failure = 'unsupported';
  const old = w.panelSnapshot(new Date(T));
  delete f.failure;
  const ad={petId:auth.petId,hubUrl:auth.hubUrl,townId:f.townId,voucherAtPost:f.me.availableVoucher.id};
  w.state.pendingAdPosts=[ad];
  const pending=w.panelSnapshot(new Date(T));
  w.state.pendingAdPosts=[];
  w.confirmTownAd(w.state,ad);
  const posted=w.panelSnapshot(new Date(T));
  f.pendingRebate={eventId:f.board.activeTheme.id,afterMs:T};
  const paid=w.panelSnapshot(new Date(T));
  delete f.pendingRebate;
  f.me.rebateLimitReached=true;
  f.me.rebateOrdersUsed=1;
  const capped=w.panelSnapshot(new Date(T));
  const seller={...snapshot,townConnected:true,marketQuote:{currency:'whale',marketTaxBps:500,exchangeRate:1,sellFeeRate:0.12}};
  const snapshots=new Map([['/snap',snapshot],['/old',old],['/pending',pending],['/posted',posted],
    ['/seller',seller],['/paid',paid],['/capped',capped]]);
  const server=createServer((req,res)=>{
    if(req.url==='/') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      res.end('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><style>body{background:var(--bg-canvas);margin:0}</style><div id="root"></div>');
    } else if(req.url==='/panel.js') {
      res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}); res.end(panel);
    } else if(snapshots.has(req.url)) {
      res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify(snapshots.get(req.url)));
    } else {res.writeHead(404);res.end()}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>{server.closeAllConnections();server.close()});
  const profile=mkdtempSync(join(tmpdir(),'life-mayor-chrome-'));
  const proc=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
    '--hide-scrollbars','--disable-background-networking','--disable-sync','--disable-component-update',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    '--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'],{windowsHide:true,stdio:'ignore'});
  t.after(async()=>{
    if(proc.exitCode===null) proc.kill();
    await delay(250);
    rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  });
  const portFile = join(profile,'DevToolsActivePort');
  for(let i=0;i<100 && !existsSync(portFile);i++) await delay(60);
  const port=Number(readFileSync(portFile,'utf8').split('\n')[0]);
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const socket = new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  t.after(()=>socket.close());
  let seq=0;
  const send = (method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;
    socket.onmessage=e=>{
      const msg=JSON.parse(e.data);
      if(msg.id===id) msg.error?reject(new Error(msg.error.message)):resolve(msg.result);
    };
    socket.send(JSON.stringify({method,params,id}));
  });
  const evaluate=async expression=>{
    const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!r.exceptionDetails,r.exceptionDetails?.exception?.description||expression);
    return r.result.value;
  };
  const wait=async expr=>{
    for(let i=0;i<50;i++) {
      if(await evaluate(expr)) return;
      await delay(60);
    }
    assert.fail(expr+' '+await evaluate('document.body.innerText.slice(0,180)'));
  };
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
  await wait('!!document.querySelector("#root")');
  await evaluate(`(async()=>{
    const {default:ui}=await import('/panel.js');
    const root=document.querySelector('#root');
    window.actions=[];
    window.show=async(panelId,path='/snap')=>{
      if(typeof window.dispose==='function') window.dispose();
      root.replaceChildren();
      window.dispose=await ui.panels[panelId].mount({root,panelId,pageId:'world:life',language:'zh',
        invoke:async method=>{actions.push(method);return (await fetch(path)).json()},
        timeout:(fn,n)=>setTimeout(fn,n),clearTimeout:id=>clearTimeout(id)});
    };
  })()`);
  const capture=async(selector,name,includeHeading=false)=>{
    const bounds=await evaluate(`(async()=>{
      const el=document.querySelector('${selector}');
      await document.fonts.ready;
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const b=el.getBoundingClientRect();
      const top=${includeHeading}?el.previousElementSibling.getBoundingClientRect().top:b.top;
      const overflow=[el,...el.querySelectorAll('*')].filter(t=>t.clientWidth&&t.scrollWidth>t.clientWidth+1);
      return {overflow:overflow.map(t=>t.tagName+'.'+t.className),left:b.left,right:b.right,width:innerWidth,height:Math.ceil(b.bottom-top),y:Math.max(0,Math.floor(top+scrollY)-6)};
    })()`);
    assert.deepEqual(bounds.overflow,[],name);
    assert.ok(bounds.height>40 && bounds.left>=0 && bounds.right<=bounds.width+1,JSON.stringify(bounds));
    const image=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,
      clip:{x:0,y:bounds.y,width:bounds.width,height:bounds.height+12,scale:1}});
    writeFileSync(join(output,name+'.png'),Buffer.from(image.data,'base64'));
    t.diagnostic(name+' '+bounds.width+'×'+(bounds.height+12));
  };
  await evaluate("show('now')");
  await wait("!!document.querySelector('.lf-town summary')");
  await evaluate("document.querySelector('.lf-town summary').click()");
  for(const width of [360,1280]) for(const mode of ['light','dark']) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});
    await evaluate("document.documentElement.dataset.theme='"+mode+"'");
    const text=await evaluate("document.querySelector('.lf-town').innerText");
    for(const word of ['街坊尝鲜','免费文化场','全城收摊小报','成交 28 单','首单纪念卡','首贴券','缓存于','不可交易']) assert.ok(text.includes(word),word);
    assert.equal(await evaluate("document.querySelectorAll('.lf-town button,.lf-town input,.lf-town select').length"),0);
    await capture('.lf-town',mode+'-'+width);
  }
  await evaluate("document.querySelector('.lf-notice-row button').click()");
  await wait("document.body.innerText.includes('菜摊沿河排开')");
  await evaluate("show('home')");
  await wait("!!document.querySelector('[data-sub-tab=display]')");
  await evaluate("document.querySelector('[data-sub-tab=display]').click()");
  await wait("document.body.innerText.includes('我的锦旗')");
  await capture('.lf-town-memory','honors');
  await evaluate("show('growth')");
  await wait("!!document.querySelector('[data-sub-tab=ledger]')");
  await evaluate("document.querySelector('[data-sub-tab=ledger]').click()");
  await wait("document.body.innerText.includes('镇库阳光账本')");
  await capture('[data-mod-id="life.mayor"]','ledger');
  await evaluate("show('now','/old')");
  await wait("document.body.innerText.includes('总服尚未支持')");
  await capture('.lf-town','old-hub');
  for(const [name,word] of [['pending','投广结果待核对'],['posted','首贴资格已结束'],['paid','直减池余额与本人次数待同步'],['capped','已达本场共享上限']]){
    await evaluate("show('now','/"+name+"')");
    await wait("!!document.querySelector('.lf-town summary')");
    await evaluate("document.querySelector('.lf-town').open=true");
    const text=await evaluate("document.querySelector('.lf-town').innerText");
    assert.ok(text.includes(word),text);
    assert.doesNotMatch(text,/最高抵|待镇库自动分配|资格已确认|可挂第一张/);
    if(name==='paid')assert.doesNotMatch(text,/直减池余\s*\d|已用\s*\d/);
    if(name==='capped'){
      assert.match(text,/本人本场已用 1 笔.*共享上限.*同一主体.*最多两笔/);
      assert.doesNotMatch(text,/剩余名额|还可用|可先询价|1\/2 单/);
    }
    await capture('.lf-town',name);
  }
  await evaluate("show('career','/seller')");
  for(const [tab,width,mode] of [['stalls',360,'light'],['shop',1280,'dark']]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});
    await evaluate("document.documentElement.dataset.theme='"+mode+"'");
    await wait("!!document.querySelector('[data-sub-tab="+tab+"]')");
    await evaluate("document.querySelector('[data-sub-tab="+tab+"]').click()");
    if(tab==='stalls')await evaluate("[...document.querySelectorAll('summary')].find(e=>e.textContent.includes('七大赛道门槛')).parentElement.open=true");
    const text=await evaluate(`(()=>{
      const el=[...document.querySelectorAll('.lf-note')].find(e=>e.offsetWidth&&e.textContent.includes('付费烟火食集'));
      if(!el)return '';
      el.id='seller-rule';
      return el.innerText;
    })()`);
    assert.match(text,/默认缴纳 5% 交易税.*符合条件.*免镇税.*免费场照常计税.*以成交结算为准/);
    await capture('#seller-rule',tab+'-tax',tab==='shop');
  }
  t.diagnostic('面板读取 '+await evaluate('[...new Set(actions)].join(",")'));
  t.diagnostic(output);
});
