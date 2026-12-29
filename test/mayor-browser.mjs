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
import heritage from './fixtures/heritage-v1.json' with {type:'json'};
import { parseHeritage } from '../src/heritage.ts';
import { applyShopVisitEffects, describeShopItemEffect } from '../src/fish-shop.ts';
import { WORKBENCH_RECIPES, applyCabinetPlace, applyCabinetRemove } from '../src/state.ts';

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
  const {w:local}=fixture(t);
  const [vacant,site,sample]=heritage;
  const built={...sample,currentTermNo:2};
  const page=(sample)=>parseHeritage({...sample,townId:local.hubTownId},local.hubTownId);
  for(const [name,sample] of [['vacant',vacant],['site',site],['built',built]]) {
    local.readHeritage=async()=>page(sample);
    await local.syncHeritage(true);
    snapshots.set('/'+name,local.panelSnapshot(new Date(T)));
  }
  const front=snapshots.get('/built').heritage;
  local.readHeritage=async()=>page({...built,nextBefore:null,history:[built.history.at(-1),
    {...site.history[0],kind:'handover',termNo:2,atMs:built.history.at(-1).atMs-1},
    {...site.history[0],id:'e48b43e4-232d-4c6e-871b-dda71f6091d6',kind:'term_end',atMs:built.history.at(-1).atMs-1},
    {...site.history[0],id:'bf699ff3-6798-4dc0-907a-7ee2033f555b',atMs:null}]});
  snapshots.set('/past',await local.webUi().invoke('now','heritageHistory',[{revision:front.revision,before:front.nextBefore}]));
  snapshots.set('/short',{...snapshots.get('/built'),heritage:{...front,validForMs:650}});
  const {w:books}=fixture(t);
  const board=books.state.mayorFeed.board;
  board.activeTheme=board.scheduledTheme=null;
  board.treasury={...board.treasury,treasuryTotal:17,escrowBalance:0,availableBalance:17};
  board.ledger=[['facility_settle',-8,-8,0],['facility_escrow',0,8,24],['facility_refund',0,-8,25],['facility_escrow',0,8,26]]
    .map(([type,deltaTotal,deltaEscrow,hours],i)=>({id:'b'+i,type,summary:'建设',createdAtMs:T-hours*HOUR,deltaTotal,deltaEscrow}));
  snapshots.set('/works',books.panelSnapshot(new Date(T)));
  board.ledger=[];
  snapshots.set('/legacy',books.panelSnapshot(new Date(T)));
  const {w:collector,dataDir}=fixture(t);
  const now=new Date(T);
  const captureCollection=path=>snapshots.set(path,structuredClone({...collector.panelSnapshot(now),townConnected:true}));
  const purchase=(itemName,jobId,quality,orderId)=>applyShopVisitEffects(collector.state,{
    itemName,itemKind:'craft',quality,orderId,shopId:'shop',makerName:'小巷手作坊',totalWhale:111,qty:1,
    meta:{jobId,isWorkbench:jobId.startsWith('wb_')},workbenchCatalog:WORKBENCH_RECIPES,
  },now);
  purchase('手绣亚麻茶席垫','linen_embroidery','masterwork','tea');
  captureCollection('/empty');
  const book='精装双城风物摄影画册';
  const items=[['tea','手绣亚麻茶席垫','masterwork','linen_embroidery'],['album',book,'fine','wb_photo_city_photobook']].map(
    ([id,itemName,quality,jobId])=>{
      const item={id,itemName,itemKind:'craft',quality,unitPrice:111,stock:1,meta:{jobId,isWorkbench:id==='album'}};
      return {...item,effectSummary:describeShopItemEffect(item)};
    });
  snapshots.set('/shop-window',{...seller,townShops:[{id:'shop',name:'小巷手作坊',townId:f.townId,townName,
    status:'open',shopType:'craft_studio',shopTypeName:'手工艺坊',starRating:4,items}]});
  purchase(book,'wb_photo_city_photobook','fine','book');
  captureCollection('/candidate');
  const [tea,album]=collector.state.workOutputs;
  assert.equal(applyCabinetPlace(collector.state,'neighbor',tea.id,now).errorCode,'NOT_DISPLAYABLE');
  assert.equal(applyCabinetPlace(collector.state,'neighbor',album.id,now).ok,true);
  captureCollection('/locked');
  assert.equal(applyCabinetRemove(collector.state,'neighbor',album.id,now).ok,true);
  captureCollection('/removed');
  for (const id of ['wb_photo_silver_gelatin','wb_photo_lantern_slide','wb_silk_journal']) {
    purchase(WORKBENCH_RECIPES.find(w=>w.id===id).name,id,'masterwork',id);
  }
  for(const work of collector.state.workOutputs.slice(1,4)) assert.equal(applyCabinetPlace(collector.state,'neighbor',work.id,now).ok,true);
  captureCollection('/full');
  writeFileSync(join(dataDir,'journey-public.json'),JSON.stringify({schemaVersion:1,phase:'traveling',
    updatedAt:now.toISOString(),clock:{worldNow:now.toISOString(),speed:1},city:{id:'beijing',name:'北京',timezone:'Asia/Shanghai'},leg:{toName:'北京'}}));
  captureCollection('/away');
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
        invoke:async (method,args)=>{actions.push(method);
          if(method==='heritageHistory') {
            if(!Array.isArray(args)||args[0].before!=='${front.nextBefore}'||args[0].revision!=='${front.revision}') throw Error('游标不匹配');
            return (await fetch('/past')).json();
          }
          return (await fetch(path)).json()},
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
  assert.equal(await evaluate("document.querySelector('.lf-heritage')"),null);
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
  for(const [state,width,mode] of [['empty',360,'light'],['candidate',360,'dark'],['full',1280,'light'],['away',360,'dark'],['removed',1280,'dark']]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});
    await evaluate("document.documentElement.dataset.theme='"+mode+"';show('home','/"+state+"')");
    await wait("!!document.querySelector('[data-sub-tab=display]')");
    await evaluate("document.querySelector('[data-sub-tab=display]').click()");
    const selector=state==='empty'?'.lf-display-empty-grid':'.lf-neighbor-collection';
    await wait("!!document.querySelector('"+selector+"')");
    const text=await evaluate("document.querySelector('"+selector+"').innerText");
    assert.match(text,/仅在家陈列时生效/);
    assert.doesNotMatch(text,/手绣亚麻茶席垫|永久|购自街坊的精品\/臻品手作可入角/);
    if(state==='empty') assert.match(text,/0\/3 空置.*可入客厅珍藏角/);
    else {
      assert.match(text,/可入角候选/);
      assert.ok(text.includes(book));
      const disabled=await evaluate("document.querySelector('.lf-neighbor-collection .lf-cabinet-cand button').disabled");
      assert.equal(disabled,state==='full'||state==='away');
    }
    if(state==='away') {
      assert.match(text,/当前加成 \+0.*离家暂不生效/);
      assert.doesNotMatch(text,/当前心情恢复/);
      assert.equal(await evaluate("document.querySelectorAll('.lf-neighbor-collection .lf-cabinet-ops button:enabled').length"),0);
    }
    await capture(selector,'collection-'+state+'-'+mode+'-'+width);
    if(state==='full') {
      assert.match(text,/3\/3 已满/);
      await evaluate("document.querySelector('.lf-neighbor-collection .lf-cabinet-ops button:last-child').click()");
      await wait("!!document.querySelector('.lf-neighbor-collection .lf-cabinet-cand button:enabled')");
    }
  }
  await send('Emulation.setDeviceMetricsOverride',{width:360,height:1050,deviceScaleFactor:1,mobile:false});
  await evaluate("show('career','/shop-window')");
  await wait("!!document.querySelector('[data-sub-tab=shop]')");
  await evaluate("document.querySelector('[data-sub-tab=shop]').click()");
  await evaluate("document.querySelector('[data-shop-view=street]').click()");
  await wait("!!document.querySelector('[data-item-id=album]')");
  assert.doesNotMatch(await evaluate("document.querySelector('[data-shop-id=shop]').innerText"),/undefined/);
  const teaLabel=await evaluate("document.querySelector('[data-item-id=tea]').innerText");
  assert.match(teaLabel,/臻品.*手绣亚麻茶席垫[\s\S]*111/);
  assert.doesNotMatch(teaLabel,/可入|永久/);
  assert.match(await evaluate("document.querySelector('[data-item-id=album]').innerText"),/可入客厅珍藏角.*居家陈列/);
  await capture('[data-shop-id=shop]','collection-window-dark-360');
  for(const state of ['locked','removed']) {
    await evaluate("show('career','/"+state+"')");
    await wait("!!document.querySelector('[data-sub-tab=stalls]')");
    await evaluate("document.querySelector('[data-sub-tab=stalls]').click()");
    await evaluate("[...document.querySelectorAll('summary')].find(e=>e.textContent.includes('我的库存物品')).parentElement.open=true");
    for(const title of [book,'手绣亚麻茶席垫']) {
      await evaluate("[...document.querySelectorAll('[data-has-tip]')].find(e=>e.offsetWidth&&e.textContent.includes('"+title+"')).dispatchEvent(new MouseEvent('mouseenter',{clientX:32,clientY:56}))");
      const tip=await evaluate("document.querySelector('.lf-hover-tip:not([hidden])').innerText");
      assert.match(tip,/不可转卖/);
      assert.doesNotMatch(tip,/荣誉展柜|荣誉展示柜|永久/);
      if(title!==book) assert.doesNotMatch(tip,/可入|锁定/);
      else if(state==='locked') assert.match(tip,/街坊珍藏角锁定/);
      else assert.match(tip,/可入街坊珍藏角/);
      if(title===book || state==='locked') await capture('.lf-hover-tip:not([hidden])','collection-tip-'+(title===book?state:'tea'));
    }
  }
  const openTown=async path=>{
    await evaluate("show('now','/"+path+"')");
    await wait("!!document.querySelector('.lf-heritage')");
    await evaluate("document.querySelector('.lf-town').open=true;document.querySelector('.lf-heritage').open=true");
  };
  for(const width of [360,1280]) for(const mode of ['light','dark']){
    const tag=mode+'-'+width;
    await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});
    await evaluate("document.documentElement.dataset.colorMode=document.documentElement.dataset.theme='"+mode+"'");
    for(const path of ['works','legacy']){
      await evaluate("show('growth','/"+path+"')");
      await wait("!!document.querySelector('[data-sub-tab=ledger]')");
      await evaluate("document.querySelector('[data-sub-tab=ledger]').click()");
      await wait("document.body.innerText.includes('镇库阳光账本')");
      const ledger=await evaluate("document.querySelector('[data-mod-id=\"life.mayor\"]').innerText");
      assert.match(ledger,/可用 17 鲸.*托管 0 鲸.*总额 17 鲸/);
      if(path==='works') for(const word of ['建设预留','竣工实扣','建设撤回','总额变化 -8','托管变化 8']) assert.ok(ledger.includes(word),ledger);
      else assert.match(ledger,/没有可展示的收支/);
      await capture('[data-mod-id="life.mayor"]','ledger-'+path+'-'+tag);
    }
    for(const [path,words] of [['vacant',['还没有在建','还没有可查','暂无在任']],['site',['在建','预计完成','须等城服确认']],
      ['built',['已竣工','首场节目单','近 90 天','首场 ·','烟火食集','第 1 页']]]){
      await openTown(path);
      const text=await evaluate("document.querySelector('.lf-heritage').innerText");
      for(const s of words) assert.ok(text.includes(s),s+text);
      assert.doesNotMatch(text,/undefined|NaN|Invalid Date/);
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.lf-town button')].filter(b=>b.offsetWidth).map(b=>b.textContent)"),
        path==='built'?['上一页','下一页']:[]);
      await capture('.lf-heritage','heritage-'+path+'-'+tag);
    }
    await evaluate("document.querySelector('.lf-pages button:last-child').click()");
    await wait("document.body.innerText.includes('第 2 页')");
    const past=await evaluate("document.querySelector('.lf-chronicle').innerText");
    assert.match(await evaluate("document.querySelector('.lf-heritage').innerText"),/现任 · 第 2 届/);
    assert.match(past,/第 2 届城主接任/);
    assert.match(past,/第 1 届城主卸任/);
    assert.match(past,/日期不明/);
    assert.doesNotMatch(past,/首场 ·/);
    await capture('.lf-heritage','heritage-past-'+tag);
    await evaluate("document.querySelector('.lf-pages button').click()");
    assert.match(await evaluate("document.querySelector('.lf-chronicle').innerText"),/首场 ·/);
  }
  await openTown('short');
  await wait("!document.querySelector('.lf-heritage')");
  assert.doesNotMatch(await evaluate("document.querySelector('.lf-town').innerText"),/首场节目单|城镇大事记/);
  t.diagnostic('面板读取 '+await evaluate('[...new Set(actions)].join(",")'));
  t.diagnostic(output);
});
