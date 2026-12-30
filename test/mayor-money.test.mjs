import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFileSync, unlinkSync } from 'node:fs';
import { normalize } from '../src/state.ts';
import { readWhaleLedger } from '../src/ledger.ts';
import { queueReceipts } from '../src/whale.ts';
import { addPantryItem } from '../src/farm.ts';
import { mayorReceiptMatches, validMayorQuote } from '../src/mayor.ts';
import { T, HOUR, townName, townId, event, board, me, fixture } from './fixtures/mayor-v1.mjs';

const buy={source:'stall',stall_id:'lst_a',mayor:'rebate'};
const shop={source:'shop',stall_id:'shi_a',mayor:'rebate'};
test('MY-05 食集免镇税与常规订单混批，以实际分账为准，缺失分账不推算',()=>{
  const normal={payCurrency:'whale',townName,qty:1,itemSubtotal:16,netAmount:15.2,taxAmount:.8,centralTax:.48,townTax:.32,taxRateBps:500};
  const waived={...normal,netAmount:15.52,taxAmount:.48,townTax:0};
  function display(type,...payloads) {
    const state={receipts:[],received:0};
    const events=payloads.map((payload,i)=>({id:i+1,eventType:type+'.order_created',payload:{...payload,orderId:'o'+i}}));
    queueReceipts(state,events,townName);
    queueReceipts(state,events,townName);
    assert.equal(state.receipts.length,1);
    return state.receipts[0].text;
  }
  for (const kind of ['market','shop']) {
    const text=display(kind,waived);
    assert.match(text,/实收 15\.52 鲸.*交易税 0\.48 鲸.*0\.48 鲸入鲸联储国库、0 鲸入成都城邦金库/);
    assert.doesNotMatch(text,/%|3:2/);
    const partial=display(kind,{...waived,townTax:undefined});
    assert.doesNotMatch(partial,/NaN|undefined 鲸|%|入鲸联储国库/);
    assert.match(partial,/交易税 0\.48 鲸.*成都城邦金库的分账待核对/);
  }
  const batch=display('market',normal,waived);
  assert.match(batch,/合计实收 30\.72 鲸.*交易税 1\.28 鲸.*0\.96 鲸入鲸联储国库、0\.32 鲸入成都城邦金库/);
  assert.doesNotMatch(batch,/%|3:2/);
  const fractional={...waived,netAmount:15.68,taxAmount:.32,centralTax:.32,taxRateBps:199.8};
  assert.match(display('market',fractional),/实收 15\.68 鲸联券.*已扣 1\.998% 交易税 0\.32 鲸/);
  assert.doesNotMatch(display('market',{...fractional,taxRateBps:333}),/%/);
  assert.doesNotMatch(display('market',fractional,normal),/%/);
});
const ad={action:'ad_post',tier:'chalkboard',target_kind:'listing',stall_id:'lst_me',slogan:'今日有新作',mayor:'voucher'};
function quote(body,fee=5) {
  const {benefit,targetKind,targetId,qty}=body;
  const originalAmount=benefit==='rebate'?20*qty:fee;
  const rebateAmount=benefit==='rebate'?2:benefit==='voucher'?Math.min(fee,5):fee-Math.round(fee*.8);
  return {townId,targetKind,targetId,qty,benefit,eventId:benefit==='voucher'?null:event().id,voucherId:benefit==='voucher'?'v1':null,
    unitPrice:20,originalAmount,paidAmount:originalAmount-rebateAmount,rebateAmount,nonResellable:benefit==='rebate',expiresAtMs:T+120000};
}
function receipt(q) {
  const base={mayorQuote:q,eventId:q.eventId,voucherId:q.voucherId,paidAmount:q.paidAmount,rebateAmount:q.rebateAmount,unitPrice:q.unitPrice,qty:q.qty,
    nonResellable:q.nonResellable,itemName:'番茄',quality:'good',buyerWhaleBalance:0};
  if(q.benefit!=='rebate') return {...base,id:'ad_a',tier:'chalkboard',townId,currency:'whale',targetId:q.targetId,targetKind:q.targetKind,
    coveredStock:2,feePaid:q.paidAmount,whaleBalance:0,expiresAt:new Date(T+24*HOUR).toISOString()};
  if(q.targetKind==='shop_item') return {...base,orderId:'visit_a',itemId:q.targetId,shopId:'shp_a',shopType:'produce',shopName:'小店',shopTypeName:'蔬果',
    totalWhale:q.paidAmount,itemKind:'produce',stampCount:1,isRegular:false,makerName:'街坊',meta:{},taxAmount:1};
  return {...base,id:'order_a',listingId:q.targetId,itemSubtotal:q.originalAmount,shippingFee:0,buyerTotal:q.paidAmount,
    payCurrency:'whale',sellerTownId:townId,makerName:'街坊',metaSnapshot:{nonResellable:true,category:'produce',quality:'good'},effectsSnapshot:{}};
}

// 真实 HTTP、合成 Hub。专用端点先记录成交，可选择在回包前断开。
async function mock(t) {
  const h={calls:[],records:new Map(),fee:5,price:20,board:board('seasonal'),me:me()};
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url,'http://localhost');
    const p=u.pathname;
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
    const key=req.headers['idempotency-key']??body.clientRequestId;
    h.calls.push({p,method:req.method,key,body,auth:req.headers.authorization});
    const ok=data=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,data}))};
    const fail=(code='NOT_FOUND',status=404)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:false,error:{code,message:code,rebateLimitReason:h.limitReason}}))};
    if(p.endsWith('/public-board')) {
      if(h.delay){const {delay}=h;h.delay=null;return delay(ok,fail)}
      return h.old?fail():ok(h.board);
    }
    if(p.endsWith('/mayor-me'))return h.old?fail():ok(h.me);
    if(p.endsWith('/mayor-quote'))return h.old?fail():h.refuse?fail(h.refuse,409):ok({serverNowMs:T,quote:quote(body,h.fee)});
    if(p.endsWith('/mayor-receipt'))return ok(h.records.has(key)&&!h.unknown?{status:'committed',receipt:h.records.get(key)}:{status:'unknown'});
    if(p==='/v1/ads/campaigns') {
      if(h.reject)return fail(h.reject,409);
      const r={...body,id:'ad_plain',sellerPetId:'pet_demo',itemName:'番茄',currency:'whale',feePaid:5,coveredStock:2,
        createdAt:new Date(T).toISOString(),expiresAt:new Date(T+24*HOUR).toISOString()};
      h.records.set(key,r);
      if(h.disconnect)return res.destroy();
      return ok(r);
    }
    if(p.startsWith('/v1/ads/requests/')&&p.endsWith('/cancel')) {
      const ad=h.records.get(p.split('/').at(-2));
      return h.unknown?fail():ok(ad&&!h.cancelled?{status:'committed',ad}:{status:'cancelled'});
    }
    if(p.endsWith('-mayor')) {
      if(h.reject)return fail(h.reject,409);
      const r=receipt(body.mayorQuote);
      h.records.set(key,r);
      if(h.disconnect)return res.destroy();
      return ok(h.corrupt?{...r,paidAmount:20}:r);
    }
    if(p==='/v1/whale-bank/info')return ok({balance:h.balance??30,deposits:[],barometer:{exchangeRate:1,buyFeeRate:0,marketTaxRate:.05,sellFeeRate:.1,depositRates:{d7:.015,d30:.06}}});
    if(p==='/v1/market/listings'){
      const mine=u.searchParams.has('mine');
      return ok({buyerTownId:townId,total:1,listings:[{id:mine?'lst_me':'lst_a',townId,townName,sellerPetId:mine?'pet_demo':'other',
        sellerName:mine?'合成鱼':'街坊',isMine:mine,category:'produce',itemName:'番茄',unitPrice:h.price,stockLeft:3,stockTotal:3,
        isCrossTown:false,meta:{payCurrency:'whale',quality:'good'},createdAt:new Date(T).toISOString(),expiresAt:new Date(T+48*HOUR).toISOString()}]});
    }
    if(p==='/v1/shops')return ok({total:1,shops:[{id:'shp_a',townId,townName,name:'小店',ownerPetId:h.ownShop?'pet_demo':'other',status:'open',shopType:'produce',shopTypeName:'蔬果',
      items:[{id:'shi_a',itemName:'番茄',itemKind:'produce',unitPrice:20,quality:'good',stock:3}]}]});
    if(p==='/v1/ads/taste') return ok({itemName:'小碟',townId:h.tasteTown??townId,quality:'good',satietyGain:2,cozyGain:1,energyDelta:0});
    if(p==='/v1/ads/board')return ok({ads:[],coupons:[],capabilities:{streetAds:true,adCurrency:'whale'}});
    if(p==='/v1/errands')return ok({townId,errands:[]});
    if(h.plainVisit && p.endsWith('/visit'))return ok({orderId:'plain_v',shopId:'shp_a',itemId:body.itemId,qty:body.qty,
      totalWhale:20,itemKind:'produce',itemName:'番茄',quality:'good',shopName:'小店',shopTypeName:'蔬果',makerName:'街坊',meta:{}});
    if(p.endsWith('/trade'))return ok({...receipt(quote({targetId:'lst_a',targetKind:'listing',qty:1,benefit:'rebate'})),mayorQuote:undefined,
      eventId:null,nonResellable:false,paidAmount:20,rebateAmount:0,buyerTotal:20,metaSnapshot:{category:'produce',quality:'good'}});
    return fail();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close()});
  const fx=fixture(t,'seasonal','http://127.0.0.1:'+server.address().port);
  const confirm=async args=>{
    const name=args.action?'life_stall':'life_buy';
    const response=await fx.call(name,args);
    const key=/mayor 改为 "(m-[a-z0-9-]+)"/.exec(response.text)?.[1];
    assert.ok(key,response.text);
    return {name,args:{...args,mayor:key},text:response.text};
  };
  return {...fx,h,confirm};
}

for(const [kind,target] of [['小店',shop],['摊位',buy],['首贴券',ad],['主动放弃首贴券',{...ad,mayor:'plain'}]]){
  test('成交与在途公示同一毫秒，旧补读不可清除待同步 '+kind,async t=>{
    const {w,h,auth,call,confirm}=await mock(t);
    const order=target.mayor==='plain'?{name:'life_stall',args:target}:await confirm(target);
    const card=()=>w.panelSnapshot(new Date(T)).uiV2.modSlotCards.find(c=>c.modId==='life.mayor').blocks.map(b=>b.text).join(' ');
    const ready=Promise.withResolvers(),release=Promise.withResolvers();
    h.delay=done=>{ready.resolve();release.promise.then(()=>done(board('seasonal')))};
    w.invalidateTreasury(T);
    const stale=w.refreshTreasury();
    await ready.promise;
    const result=await call(order.name,order.args);
    release.resolve();await stale;
    assert.equal(h.records.size,1,result.text);
    assert.match(card(),/余额和流水待同步/);
    assert.doesNotMatch(card(),/黄灯|常态|托管 [0-9]|总额 [0-9]/);
    assert.match((await call('life_status',{})).text,/镇库余额和流水待同步/);
    h.board.treasury={...h.board.treasury,treasuryTotal:23,escrowBalance:13};
    await w.syncMayor(auth);
    assert.match(card(),/可用 10 鲸 .*托管 13 鲸 .*总额 23 鲸/);
    const requests=h.calls.filter(c=>c.p.endsWith('/public-board')).length;
    for(let i=0;i<10;i++)await w.syncMayor(auth);
    assert.equal(h.calls.filter(c=>c.p.endsWith('/public-board')).length,requests);
  })
}
for(const oldFailure of [false,true])test('完整新读先于旧补账'+(oldFailure?'失败':'成功')+'交付',async t=>{
  const {w,h,auth,call,confirm}=await mock(t);
  const order=await confirm(shop);
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  h.delay=(done,fail)=>{ready.resolve();release.promise.then(()=>oldFailure?fail('RATE_LIMITED',429):done(board('seasonal')))};
  w.invalidateTreasury(T);
  const old=w.refreshTreasury();
  await ready.promise;
  await call(order.name,order.args);
  h.board.treasury={...h.board.treasury,treasuryTotal:23,escrowBalance:13};
  await w.syncMayor(auth,true);
  release.resolve();await old;
  assert.deepEqual(w.state.mayorFeed.board.treasury,h.board.treasury);
  assert.equal(w.state.mayorFeed.pendingTreasuryAtMs,undefined);
  assert.equal(w.treasuryRetryAt,0);
})
test('已取得公示时直接确认小店直减，不能报旧水位；拒单不撤销有效公示',async t=>{
  const {w,h,call,confirm}=await mock(t);
  for(const reject of ['ERR_MARKUP_EXCEEDED',null]){
    const order=await confirm(shop);
    h.reject=reject;
    const result=await call(order.name,order.args);
    assert.equal(!!w.state.mayorFeed.pendingTreasuryAtMs,!reject,result.text);
  }
})

test('空账本只在同城授权且尚待首读时提示面板复看，不占位，不发起同步',async t=>{
  const {w,h,auth}=await mock(t);
  const snapshot=()=>w.panelSnapshot(new Date(T));
  const hasCard=()=>snapshot().uiV2.modSlotCards.some(c=>c.modId==='life.mayor');
  delete w.state.mayorFeed;
  assert.equal(snapshot().awaitingBoard,true);
  assert.equal(hasCard(),false);
  assert.deepEqual(h.calls,[]);
  w.cfg.enabled=false;
  assert.equal(snapshot().awaitingBoard,false);
  w.cfg.enabled=true;w.hubAuth=undefined;
  assert.equal(snapshot().awaitingBoard,false);
  w.hubAuth=auth;h.old=true;
  await w.syncMayor(auth,true);
  assert.equal(snapshot().awaitingBoard,false);
  assert.equal(hasCard(),false);
  h.old=false;
  await w.syncMayor(auth,true);
  assert.equal(snapshot().awaitingBoard,false);
  assert.equal(hasCard(),true);
})

test('MY-05/06 以分校验零额、缺项、实付、活动实例、绑定与熟客条互斥',()=>{
  for(const [price,save] of [[9,0],[10,1],[19,1],[20,2],[50,2],[20,1]]){
    const q={...quote({targetKind:'listing',targetId:'lst_a',qty:1,benefit:'rebate'}),unitPrice:price,originalAmount:price,rebateAmount:save,paidAmount:price-save};
    assert.equal(validMayorQuote(q),save>0);
    const r=receipt(q);
    assert.equal(mayorReceiptMatches(q,r),save>0);
    for(const mod of [{nonResellable:false},{rebateAmount:'1'},{eventId:'food_market'},{paidAmount:q.paidAmount+.001},{couponApplied:true},{metaSnapshot:{}}]) {
      assert.equal(mayorReceiptMatches(q,{...r,...mod}),false);
    }
  }
});
test('MY-07 鱼市询价、并发确认、实付鲸账，同品同品质普通批次独立',async t=>{
  const {confirm,w,h,dataDir,call}=await mock(t);
  w.state.pantry=addPantryItem([],{name:'番茄',freshVeg:true,quality:'good',qty:1,acquiredAt:new Date(T).toISOString(),origin:'home-grown',unitCost:1});
  const {name,args,text}=await confirm(buy);
  assert.match(text,/实付 18 鲸.*禁止转卖/);
  assert.equal(h.records.size,0);
  const money=structuredClone(w.state.money);
  const pair=await Promise.all([call(name,args),call(name,args)]);
  assert.match(pair.map(x=>x.text).join('|'),/实付 18 鲸联券/);
  assert.equal(h.calls.filter(c=>c.p.endsWith('/trade-mayor')).length,1);
  assert.deepEqual(w.state.money,money);
  assert.deepEqual(readWhaleLedger(dataDir).map(r=>r.amount),[18]);
  assert.deepEqual(w.state.pantry.map(x=>[x.qty,!!x.nonResellable]),[[1,false],[2,true]]);
  assert.equal(w.state.whale.purchase,undefined);
  await call(name,args);
  assert.equal(h.records.size,1);
});
for(const target of [buy,shop]) test('MY-07 断线、旧档重载和原键查单 '+target.source,async t=>{
  const {h,w,create,tool,confirm,dataDir,call}=await mock(t);
  const {name,args}=await confirm(target);
  h.disconnect=true;
  const r=await call(name,args);
  assert.ok(w.state.whale?.purchase?.mayorQuote,r.text);
  const key=w.state.whale.purchase.key;
  assert.equal(readWhaleLedger(dataDir).length,0);
  const w2=create();
  assert.equal(w2.state.whale.purchase.key,key);
  assert.match(w2.panelSnapshot(new Date(T)).mayor.active.terms,/交易结果待核对.*待同步/);
  h.unknown=true;
  await tool(w2,name,target);
  assert.equal(w2.state.whale.purchase.key,key);
  h.unknown=false;
  const rr=await tool(w2,name,target);
  assert.equal(w2.state.whale.purchase,undefined,rr.text);
  assert.equal(h.calls.filter(c=>c.p.endsWith('-mayor')).length,1);
  assert.equal(h.calls.filter(c=>c.p.endsWith('/mayor-receipt')&&c.key===key).length,2);
  assert.deepEqual(readWhaleLedger(dataDir).map(r=>r.amount),[18]);
  assert.ok(w2.state.pantry.some(x=>x.nonResellable));
  assert.match(create().panelSnapshot(new Date(T)).mayor.active.terms,/已直减.*待同步/);
});
for (const target of [buy,shop]) test('MY-06/07 直减后覆盖在途慢响应、重启、旧快照及跨场 '+target.source,async t=>{
  const {h,w,auth,create,confirm,call,tool,dataDir}=await mock(t);
  const {name,args}=await confirm(target);
  let release,started;
  const wait=new Promise(resolve=>started=resolve);
  h.delay=done=>{release=()=>done(board('seasonal'));started()};
  const slow=w.syncMayor(auth,true);
  await wait;
  const r=await call(name,args);
  release(); await slow;
  assert.deepEqual(readWhaleLedger(dataDir).map(r=>r.amount),[18],r.text);
  const restored=create();
  const terms=world=>world.panelSnapshot(new Date(T)).mayor.active.terms;
  for (const world of [w,restored]) {
    assert.match(terms(world),/已直减.*待同步/);
    assert.doesNotMatch(terms(world),/直减池余\s*\d|已用\s*\d/);
    assert.match((await tool(world,'life_status',{})).text,/直减池余额与本人次数待同步/);
  }
  await restored.syncMayor(auth,true);
  assert.match(terms(restored),/待同步/);
  h.board.serverNowMs=T+1;
  h.board.activeTheme.rebatePoolRemaining=3;
  await restored.syncMayor(auth,true);
  assert.match(terms(restored),/待同步/);
  h.me.serverNowMs=T+2;
  h.me.rebateOrdersUsed=1;
  await restored.syncMayor(auth,true);
  assert.match(terms(restored),/直减池余 3 鲸.*本人本场已用 1 笔/);
  h.board.activeTheme.rebatePoolRemaining=5;
  h.me.rebateOrdersUsed=0;
  await restored.syncMayor(auth,true);
  assert.match(terms(restored),/直减池余 3 鲸.*本人本场已用 1 笔/);
  h.board.activeTheme.id='other-event';
  h.me.serverNowMs=h.board.serverNowMs=T+3;
  await restored.syncMayor(auth,true);
  assert.match(terms(restored),/直减池余 5 鲸.*本人本场已用 0 笔/);
  assert.deepEqual(readWhaleLedger(dataDir).map(r=>r.amount),[18]);
});
test('MY-06 旧主体、旧城和旧场次的回执不会遮盖当前权益',async t=>{
  const {w,auth}=await mock(t);
  const q=quote({targetId:'lst_a',targetKind:'listing',qty:1,benefit:'rebate'});
  const owner=auth.hubUrl+'|'+auth.petId;
  w.confirmTownBuy(w.state,owner+'old',q,'old-pet');
  w.confirmTownBuy(w.state,owner,{...q,townId:'away'},'old-town');
  assert.deepEqual(w.state.mayorFeed.receipts,[]);
  w.confirmTownBuy(w.state,owner,{...q,eventId:'old-event'},'old-event');
  assert.equal(w.state.mayorFeed.pendingRebate,undefined);
  assert.match(w.panelSnapshot(new Date(T)).mayor.active.terms,/直减池余 5 鲸.*本人本场已用 0 笔/);
});
test('MY-06 共享上限仅使用可选布尔值，旧版和异常值不折算名额',async t=>{
  const {h,w,auth,call}=await mock(t);
  for (const flag of [true,false,undefined,'true']) {
    h.me.rebateLimitReached=flag;
    await w.syncMayor(auth,true);
    for (const text of [w.panelSnapshot(new Date(T)).mayor.active.terms,(await call('life_status',{})).text]) {
      assert.match(text,/本人本场已用 0 笔.*同一主体.*摊位和小店.*最多两笔.*跨午夜.*前 12 小时.*优先未享受者/);
      assert.doesNotMatch(text,/0\/2|还可用|剩余名额/);
      assert.equal(text.includes('已达本场共享上限'),flag===true);
      if(flag===true) assert.doesNotMatch(text,/mayor=rebate/);
    }
  }
});
for(const target of [buy,shop]) test('MY-06 共享限额拒绝理由只取本次响应，询价与确认均不降级 '+target.source,async t=>{
  const {h,w,auth,confirm,call,dataDir}=await mock(t);
  h.me.rebateLimitReached=true;
  await w.syncMayor(auth,true);
  for(const reason of ['event_limit','first_order_priority',undefined,'private-user-123']) {
    h.limitReason=reason;
    h.refuse='ERR_REBATE_LIMIT';
    const quote=await call('life_buy',target);
    h.refuse=undefined;
    const {name,args}=await confirm(target);
    h.reject='ERR_REBATE_LIMIT';
    const commit=await call(name,args);
    for(const {text} of [quote,commit]) {
      assert.match(text,/未改按原价/);
      assert.equal(text.includes('两笔直减已用完'),reason!=='first_order_priority',text);
      assert.equal(text.includes('优先未享受直减者'),reason!=='event_limit',text);
      assert.doesNotMatch(text,/private-user|ERR_|关联|pet_demo/);
    }
  }
  assert.equal(h.calls.filter(x=>/\/(trade|visit)$/.test(x.p)).length,0);
  assert.equal(w.state.mayorFeed.pendingRebate,undefined);
  assert.deepEqual(readWhaleLedger(dataDir),[]);
});
test('MY-10/11/12 反向交易、旧服、改价、池耗尽、券过期和熟客条均不降级，普通单独立',async t=>{
  const {h,w,call,confirm}=await mock(t);
  h.old=true; assert.match((await call('life_buy',buy)).text,/不支持/); h.old=false;
  for(const code of ['ERR_SELF_OR_ALT_SUBSIDY','ERR_MARKUP_EXCEEDED','ERR_VOUCHER_EXPIRED','ERR_REBATE_EXHAUSTED']) {
    h.refuse=code;
    assert.match((await call('life_buy',buy)).text,/未改按原价/);
  }
  h.refuse=null;
  const {name,args}=await confirm(buy);
  h.price=21;
  assert.match((await call(name,args)).text,/有变/);
  h.price=20;
  assert.match((await call(name,{...buy,couponId:'c'})).text,/叠加/);
  const next=await confirm(buy);
  h.reject='ERR_REBATE_EXHAUSTED';
  assert.match((await call(name,next.args)).text,/用完/);
  assert.equal(w.state.whale?.purchase,undefined);
  assert.equal(h.calls.filter(x=>x.p.endsWith('/trade')).length,0);
  assert.match((await call(name,{...buy,mayor:'plain'})).text,/实付 20/);
  assert.equal(w.state.mayorFeed.receipts.length,0);
});
for(const [fee,benefit,paid] of [[5,'voucher',0],[9,'voucher',4],[5,'craft',4]]) test('MY-09/12 黑板 '+fee+' 鲸 '+benefit+' 实付 '+paid+' 鲸，断线核账不碰元',async t=>{
  const {h,w,confirm,dataDir,call,auth}=await mock(t);
  h.fee=fee; h.balance=paid;
  if(benefit==='craft') w.state.mayorFeed.board.activeTheme=event('debut');
  const money=structuredClone(w.state.money);
  const {name,args,text}=await confirm({...ad,mayor:benefit});
  assert.match(text,new RegExp('实付 '+paid+' 鲸'));
  h.disconnect=paid===4;
  const result=await call(name,args);
  if(h.disconnect) {
    assert.equal(w.state.pendingAdPosts.length,1,result.text);
    await w.reconcilePendingAdPosts(auth.hubUrl,auth,w.stateGeneration);
    await w.reconcilePendingAdPosts(auth.hubUrl,auth,w.stateGeneration);
  } else assert.match(result.text,/实付 0 鲸/);
  assert.equal(h.calls.filter(c=>c.p.endsWith('campaigns-mayor')).length,1);
  assert.equal(w.state.pendingAdPosts.length,0);
  assert.deepEqual(w.state.money,money);
  assert.deepEqual(readWhaleLedger(dataDir).map(x=>x.amount),paid?[paid]:[]);
  assert.equal(w.state.mayorFeed.receipts.length,1);
  assert.equal(h.calls.filter(c=>c.p.endsWith('/campaigns')).length,0);
});
const staleSign=/最高抵|可抵|资格已确认|待镇库自动分配|可挂第一张|mayor=voucher/;
for(const [mode,kind,drop] of [['craft','listing',false],['craft','shop_item',false],['craft','shop_item',true],
  ['plain','listing',false],['plain','shop_item',true],['voucher','listing',true]]) {
  test('MY-09 首贴资格随成功投广结清 '+mode+' '+kind+(drop?' 断线重载':' 直达'),async t=>{
    const {h,w,auth,call,create,tool,confirm,dataDir}=await mock(t);
    h.ownShop=true;
    h.board=board('debut');
    w.state.mayorFeed.board.activeTheme=event('debut');
    const target={...ad,stall_id:kind==='listing'?'lst_me':'shi_a',target_kind:kind,mayor:mode==='plain'?undefined:mode};
    const args=mode==='plain'?target:(await confirm(target)).args;
    h.disconnect=drop;
    const yuan=structuredClone(w.state.money);
    const result=await call('life_stall',args);
    assert.equal(h.records.size,1,result.text);
    const active=drop?create():w;
    if(drop){
      assert.equal(active.state.pendingAdPosts.length,1,result.text);
      await active.reconcilePendingAdPosts(auth.hubUrl,auth,active.stateGeneration);
      await active.reconcilePendingAdPosts(auth.hubUrl,auth,active.stateGeneration);
    }
    assert.equal(active.state.pendingAdPosts.length,0);
    for(const world of [active,create()]){
      const panel=world.panelSnapshot(new Date(T)).mayor;
      const status=await tool(world,'life_status',{});
      assert.doesNotMatch([panel.voucher,...panel.personal,status.text].join(' '),staleSign);
      assert.match(status.text,/首贴资格已结束/);
      assert.equal(world.state.mayorFeed.me.availableVoucher,null);
      assert.equal(world.state.mayorFeed.me.firstSignEligible,false);
      assert.deepEqual(world.state.money,yuan);
      assert.equal(world.state.mayorFeed.receipts.length,mode==='plain'?0:1);
    }
    await active.syncMayor(auth,true); // 同毫秒的旧权益快照
    assert.equal(active.state.mayorFeed.me.availableVoucher,null);
    assert.equal(active.state.mayorFeed.me.firstSignEligible,false);
    assert.deepEqual(readWhaleLedger(dataDir).map(row=>row.amount),mode==='voucher'?[]:mode==='craft'?[4]:[5]);
    assert.equal(h.calls.filter(x=>x.p.startsWith('/v1/ads/campaigns')).length,1);
  });
}
test('MY-09 明确拒绝和终态撤单不耗券，未决时不提示可用、不重复投放',async t=>{
  const {h,w,auth,create,tool,confirm,call,dataDir}=await mock(t);
  const first=await confirm(ad);
  h.reject='ERR_MARKUP_EXCEEDED';
  assert.match((await call(first.name,first.args)).text,/未扣款/);
  assert.equal(w.state.pendingAdPosts.length,0);
  assert.equal(w.state.mayorFeed.me.availableVoucher.id,'v1');
  h.reject=null;
  h.disconnect=h.unknown=true;
  await call('life_stall',{...ad,mayor:undefined});
  const next=create();
  const panel=next.panelSnapshot(new Date(T)).mayor;
  const status=(await tool(next,'life_status',{})).text;
  assert.match(panel.voucher,/待核对/);
  assert.match(status,/待核对/);
  assert.doesNotMatch([...panel.personal,status].join(' '),staleSign);
  assert.match((await tool(next,'life_stall',ad)).text,/待核对/);
  assert.match((await tool(next,'life_stall',{...ad,mayor:undefined})).text,/待核对/);
  assert.equal(h.calls.filter(x=>x.p.endsWith('/campaigns')).length,1);
  h.unknown=false;h.cancelled=true;
  await next.reconcilePendingAdPosts(auth.hubUrl,auth,next.stateGeneration);
  const restored=create();
  assert.equal(restored.state.pendingAdPosts.length,0);
  assert.match(restored.panelSnapshot(new Date(T)).mayor.voucher,/最高抵 5/);
  assert.deepEqual(readWhaleLedger(dataDir),[]);
});
test('MY-09 八折回执只影响原身份同城发单时的券，新券与其他身份不被旧单覆盖',async t=>{
  const {h,w,auth,create,confirm,call,dataDir}=await mock(t);
  w.state.mayorFeed.board.activeTheme=event('debut');
  h.disconnect=true;
  const {name,args}=await confirm({...ad,mayor:'craft'});
  await call(name,args);
  const next=create();
  const p=next.state.pendingAdPosts[0];
  assert.equal(p.voucherAtPost,'v1');
  for(const bad of [{petId:'other'},{townId:'other'},{hubUrl:'http://127.0.0.1:2'}]){
    next.confirmTownAd(next.state,{...p,...bad});
    assert.equal(next.state.mayorFeed.closedSign,undefined);
  }
  h.me.serverNowMs=T+1;
  h.me.availableVoucher.id='v2';
  await next.syncMayor(auth,true);
  await next.reconcilePendingAdPosts(auth.hubUrl,auth,next.stateGeneration);
  h.me.availableVoucher.id='v1';
  h.me.serverNowMs=T+2;
  await next.syncMayor(auth,true);
  assert.equal(create().state.mayorFeed.me.availableVoucher.id,'v2');
  assert.deepEqual(readWhaleLedger(dataDir).map(row=>row.amount),[4]);
});
test('MY-09 旧档只留下八折回执时恢复旧券失效事实，送达清回执后旧快照仍不可复活',async t=>{
  const {w,auth,create,h}=await mock(t);
  w.state.mayorFeed.receipts.push({id:'ad_a',kind:'ad',eventId:'old',paid:4,saved:1});
  w.saveDeliveredState();
  const next=create();
  assert.equal(next.state.mayorFeed.me.availableVoucher,null);
  next.state.mayorFeed.receipts=[];
  next.saveDeliveredState();
  const again=create();
  h.me.serverNowMs=T+1;
  await again.syncMayor(auth,true);
  assert.equal(again.state.mayorFeed.me.availableVoucher,null);
  h.me.availableVoucher=null;
  await again.syncMayor(auth,true);
  assert.equal(again.state.mayorFeed.me.firstSignEligible,false);
});
test('MY-09 旧档回执已送达且资格已结束，陈旧券不可恢复，同毫秒新券保留',async t=>{
  const {w,auth,create,h}=await mock(t);
  w.state.mayorFeed.me.firstSignEligible=false;
  w.saveDeliveredState();
  const next=create();
  assert.equal(next.state.mayorFeed.me.availableVoucher,null);
  await next.syncMayor(auth,true);
  assert.equal(next.state.mayorFeed.me.availableVoucher,null);
  h.me.availableVoucher.id='v2';
  await next.syncMayor(auth,true);
  assert.equal(create().state.mayorFeed.me.availableVoucher.id,'v2');
});
test('MY-15/16 顺序颠倒、公开与本人鉴权分离、撤稿、城主离线与旧版保留缓存',async t=>{
  const {h,w,auth}=await mock(t);
  let release,wait;
  const started=new Promise(r=>wait=r);
  h.delay=done=>{release=()=>done(board('taste'));wait()};
  const slow=w.syncMayor(auth,true); await started;
  h.board.notices=[]; h.board.serverNowMs=T+100;
  await w.syncMayor(auth,true); release(); await slow;
  assert.equal(w.state.mayorFeed.board.activeTheme.direction,'seasonal');
  assert.equal(w.state.mayorFeed.board.notices.length,0);
  assert.ok(h.calls.filter(c=>c.p.endsWith('/public-board')).every(c=>!c.auth));
  assert.ok(h.calls.filter(c=>c.p.endsWith('/mayor-me')).every(c=>c.auth==='Bearer synthetic'));
  h.board=board('taste'); await w.syncMayor(auth,true);
  assert.equal(w.state.mayorFeed.board.activeTheme.direction,'seasonal');
  h.old=true; await w.syncMayor(auth,true);
  assert.match(w.mayorDigest(new Date(T)),/尚未支持/);
  assert.equal(w.mayorEncounter('produce'),'');
});

test('MY-07/15/16 本人确认后临行、超时、免费场与恢复损坏单都不走普通价',async t=>{
  const {h,w,call,confirm,dataDir,clock}=await mock(t);
  const file=dataDir+'/journey-public.json';
  const a=await confirm(buy);
  writeFileSync(file,JSON.stringify({updatedAt:new Date(T).toISOString(),phase:'traveling'}));
  assert.match((await call(a.name,a.args)).text,/旅途|途中/);
  unlinkSync(file);
  clock.at=T+120000;
  assert.match((await call(a.name,a.args)).text,/报价已到期/);
  clock.at=T;
  w.state.mayorFeed.board.activeTheme.mode='free';
  assert.match((await call(a.name,buy)).text,/场次/);
  assert.equal(h.records.size,0);
  w.state.mayorFeed.board.activeTheme.mode='paid';
  const b=await confirm(buy);
  h.corrupt=true;
  await call(b.name,b.args);
  assert.ok(w.state.whale.purchase?.mayorQuote);
  w.state.whale.purchase.mayorQuote=false;
  w.state=normalize(w.state,new Date(T));
  assert.match((await call(b.name,{...buy,mayor:'plain'})).text,/原优惠单/);
  assert.equal(h.calls.filter(x=>x.p.endsWith('/trade')).length,0);
  assert.equal(readWhaleLedger(dataDir).length,0);
});
test('MY-07 已直减批次不可上摊，未扣库存，不发上架请求',async t=>{
  const {h,w,confirm,call}=await mock(t);
  const {name,args}=await confirm(buy);
  await call(name,args);
  const before=structuredClone(w.state.pantry);
  assert.ok(before.length && before.every(x=>x.nonResellable));
  const r=await call('life_stall',{action:'post',item:'番茄',stock:1,price:20,category:'produce',use_pantry:true});
  assert.match(r.text,/绑定|转卖|不可出售/,r.text);
  assert.deepEqual(w.state.pantry,before);
  assert.ok(!h.calls.some(c=>c.method==='POST'&&c.p==='/v1/market/listings'));
});

test('MY-07/11 询价后漏传确认不按原价扣，明选原规则废弃旧码',async t=>{
  const {h,confirm,call}=await mock(t);
  const {name,args}=await confirm(buy);
  const plain={source:'stall',stall_id:'lst_a'};
  assert.match((await call(name,plain)).text,/请明确/);
  assert.match((await call(name,{...plain,mayor:'plain'})).text,/实付 20/);
  assert.match((await call(name,args)).text,/确认码/);
  assert.equal(h.records.size,0);
  assert.equal(h.calls.filter(c=>c.p.endsWith('/trade')).length,1);
});
test('MY-09 先请求的权益快照后到，不得覆盖已核销的首贴券',async t=>{
  const {h,confirm,w,auth,call}=await mock(t);
  const {name,args}=await confirm(ad);
  let release,started;
  const wait=new Promise(resolve=>started=resolve);
  h.delay=done=>{release=()=>done(board('seasonal'));started()};
  const pending=w.syncMayor(auth,true);
  await wait;
  const r=await call(name,args);
  release(); await pending;
  assert.match(r.text,/实付 0/);
  assert.equal(w.state.mayorFeed.me.availableVoucher,null);
});
test('MY-13/16 街坊尝鲜只认本城试吃实收，老店方向不误奖',async t=>{
  const {h,w,call}=await mock(t);
  const opts={action:'taste',stall_id:'lst_a',target_kind:'listing'};
  const f=w.state.mayorFeed;
  f.board.activeTheme=event('regular');
  const energy=w.state.vitals.energy;
  await call('life_buy',opts);
  assert.equal(f.lastEncounter,undefined);
  f.board.activeTheme=event('taste');
  h.tasteTown='away';
  await call('life_buy',opts);
  assert.equal(f.lastEncounter,undefined);
  h.tasteTown=townId;
  const r=await call('life_buy',opts);
  assert.match(r.text,/街坊尝鲜/);
  assert.equal(f.lastEncounter.direction,'taste');
  assert.equal(w.state.vitals.energy,energy);
});

test('MY-06 显式确认只重验居民，不把成交前的核验时间当作全量公示时间',async t=>{
  const {h,w,call,auth,confirm}=await mock(t);
  const {name,args}=await confirm(shop);
  const n=h.calls.length;
  h.board.serverNowMs=h.me.serverNowMs=T+1;
  const r=await call(name,args);
  assert.match(r.text,/花 18 鲸联券（直减 2 鲸）/);
  const terms=()=>w.panelSnapshot(new Date(T+1)).mayor.active.terms;
  assert.match(terms(),/已直减.*待同步/);
  h.board.activeTheme.rebatePoolRemaining=3;
  h.me.rebateOrdersUsed=1;
  const checks=h.calls.slice(n).filter(x=>/\/(public-board|mayor-me)$/.test(x.p));
  await w.syncMayor(auth,true);
  assert.match(terms(),/直减池余 3 鲸.*本人本场已用 1 笔/);
  assert.deepEqual(checks.map(x=>x.p),['/v1/towns/'+townId+'/mayor-me']);
  assert.equal(h.records.size,1);
});
test('MY-06 同码确认前常住身份已失效，不使用旧权益也不自动成交',async t=>{
  const {h,call,confirm}=await mock(t);
  const {name,args}=await confirm(shop);
  h.me.townId='other';
  for (let i=0;i<2;i++) assert.match((await call(name,args)).text,/未成交|未下单/);
  assert.equal(h.records.size,0);
  assert.equal(h.calls.filter(x=>x.p.endsWith('-mayor')).length,0);
});

// 合成 409 与真实订单分开核对。相同错误码不指明交易中哪一方未通过。
const isolationCode='ERR_TRAVELING_ISOLATION';
for (const target of [buy,shop]) {
  const channel=target.source;
  const commits=h=>h.calls.filter(c=>/\/(?:trade|visit)(?:-mayor)?$/.test(c.p));
  test('食集提示：双人询价不归因且不下单 '+channel, async t=>{
    const {h,call,dataDir}=await mock(t);
    h.refuse=isolationCode;
    const {text}=await call('life_buy',target);
    const query=h.calls.filter(c=>c.p.endsWith('/mayor-quote'));
    assert.equal(query.length,1);
    assert.equal(query[0].body.atHome,true);
    assert.equal(commits(h).length,0);
    assert.deepEqual(readWhaleLedger(dataDir),[]);
    assert.equal(text,'这笔交易暂不符合本城活动条件。仅询价，未改按原价下单。');
  });
  test('食集提示：确认拒绝不归因，旧码不降级，只有明选原价才购买 '+channel, async t=>{
    const {h,confirm,call,dataDir,w}=await mock(t);
    const {args}=await confirm(target);
    h.reject=isolationCode;
    const rejected=await call('life_buy',args);
    const stale=await call('life_buy',args);
    assert.match(stale.text,/未找到有效确认码/);
    assert.equal(commits(h).length,1);
    assert.ok(commits(h)[0].p.endsWith('-mayor'));
    assert.equal(commits(h)[0].body.atHome,true);
    assert.equal(h.records.size,0);
    assert.equal(w.state.whale?.purchase,undefined);
    assert.deepEqual(readWhaleLedger(dataDir),[]);
    h.reject=undefined;
    h.plainVisit=true;
    const plain=await call('life_buy',{...target,mayor:'plain'});
    assert.match(plain.text,/实付 20|花 20 鲸联券/);
    assert.equal(commits(h).length,2);
    assert.match(commits(h)[1].p,/\/(?:trade|visit)$/);
    assert.equal(commits(h)[1].body.mayorQuote,undefined);
    assert.deepEqual(readWhaleLedger(dataDir).map(r=>r.amount),[20]);
    assert.equal(rejected.text,'这笔交易暂不符合本城活动条件，未改按原价成交。');
  });
  test('食集提示：回执未明与已付补领不复用拒绝文案 '+channel, async t=>{
    const {h,confirm,call,dataDir,create,tool}=await mock(t);
    const {args}=await confirm(target);
    h.disconnect=true;
    const uncertain=await call('life_buy',args);
    assert.match(uncertain.text,/回执未确认/);
    h.refuse=h.reject=isolationCode;
    h.unknown=true;
    const restored=create();
    const unknown=await tool(restored,'life_buy',target);
    assert.match(unknown.text,/回执未确认/);
    h.unknown=false;
    const paid=await tool(restored,'life_buy',target);
    for(const result of [uncertain,unknown,paid])assert.doesNotMatch(result.text,/未改按原价|不符合本城活动条件|未在常住地/);
    assert.equal(h.records.size,1);
    assert.equal(commits(h).length,1);
    assert.equal(h.calls.filter(c=>c.p.endsWith('/mayor-quote')).length,1);
    const lookups=h.calls.filter(c=>c.p.endsWith('/mayor-receipt'));
    assert.equal(lookups.length,2);
    assert.ok(lookups.every(c=>c.method==='GET' && c.key===commits(h)[0].key));
    assert.deepEqual(readWhaleLedger(dataDir).map(r=>r.amount),[18]);
    assert.equal(restored.state.whale.purchase,undefined);
  });
}
for (const benefit of ['voucher','craft']) {
  test('食集提示：单人招贴询价只说明本人适用条件 '+benefit,async t=>{
    const {h,w,call,dataDir}=await mock(t);
    if(benefit==='craft')w.state.mayorFeed.board.activeTheme=event('debut');
    h.refuse=isolationCode;
    const {text}=await call('life_stall',{...ad,mayor:benefit});
    assert.equal(h.calls.filter(c=>c.p.endsWith('/mayor-quote')).length,1);
    assert.ok(!h.calls.some(c=>c.p.includes('/ads/campaigns')));
    assert.deepEqual(readWhaleLedger(dataDir),[]);
    assert.equal(text,'招贴优惠需本人在常住地居家。仅询价，未投放招贴。');
  });
  test('食集提示：单人招贴拒绝与旧码不误报成交 '+benefit,async t=>{
    const {h,w,call,confirm,dataDir}=await mock(t);
    if(benefit==='craft')w.state.mayorFeed.board.activeTheme=event('debut');
    const {name,args}=await confirm({...ad,mayor:benefit});
    h.reject=isolationCode;
    const {text}=await call(name,args);
    const stale=await call(name,args);
    assert.equal(h.calls.filter(c=>c.p.endsWith('/campaigns-mayor')).length,1);
    assert.ok(!h.calls.some(c=>c.p.endsWith('/campaigns')));
    assert.deepEqual(readWhaleLedger(dataDir),[]);
    assert.equal(h.records.size,0);
    assert.equal(w.state.pendingAdPosts?.length??0,0);
    assert.equal(text,'招贴优惠需本人在常住地居家（未扣款、未上榜）');
    assert.match(stale.text,/确认码.*投放/);
    assert.doesNotMatch(stale.text,/成交|下单/);
  });
}
test('食集提示：招贴报价过期不说买卖成交也不投放',async t=>{
  const {h,clock,call,confirm}=await mock(t);
  const {name,args}=await confirm(ad);
  clock.at=T+120000;
  const {text}=await call(name,args);
  assert.ok(!h.calls.some(c=>c.p.includes('/ads/campaigns')));
  assert.match(text,/已到期.*未投放招贴/);
  assert.doesNotMatch(text,/成交|下单/);
});
