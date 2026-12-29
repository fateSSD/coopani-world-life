// 独立验收入口。只创建 PGlite 空库与回环端口，使用 HUB_ROOT 的真实源码、路由和定价。
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture } from './fixtures/mayor-v1.mjs';
import { readWhaleLedger } from '../src/ledger.ts';
import { queueReceipts } from '../src/whale.ts';

const root = process.env.HUB_ROOT;
assert.ok(root,'需指定隔离的 HUB_ROOT');
const pin=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert.equal(pin,process.env.EXPECT_HUB_SHA,'需核对独立 Hub 归档的提交');
const sharedLimitProtocol=pin!=='28236352c4da10ee519aa78007ca786481223d44';
const hub = p=>import(pathToFileURL(join(root,p)).href);
const {serve}=createRequire(join(root,'package.json'))('@hono/node-server');
const {createApp}=await hub('src/app.ts');
const {loadConfig}=await hub('src/config.ts');
const {runMigrations}=await hub('src/db/migrate.ts');
const {newId,sha256Hex}=await hub('src/utils/crypto.ts');
const {HOUR,lockTown,schedule}=await hub('src/services/mayor.ts');
const {grant}=await hub('src/services/mayor-board.ts');
const {createPglitePool}=await hub('tests/helpers/pglite-pool.ts');
const pool=createPglitePool();
await runMigrations(pool);
const config=loadConfig({databaseUrl:'',adminKey:randomUUID(),ipHashSalt:randomUUID(),cronSecret:randomUUID(),enableRateLimit:false});
const {app}=createApp({pool,config});
const server=serve({hostname:'127.0.0.1',port:0,fetch:app.fetch});
await new Promise(resolve=>server.once('listening',resolve));
const url='http://127.0.0.1:'+server.address().port;
test.after(async()=>{
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await pool.close();
});

async function setup(kind) {
  const townId=newId('demo'), petId=newId('pet'), mayor=newId('pet'), token=randomUUID();
  const start=Date.now()-60000;
  await pool.withTransaction(async tx=>{
    for (const id of [mayor,petId]) await tx.query('INSERT INTO pets(id,display_name,registered_ip_hash) VALUES ($1,$1,$1)',[id]);
    await tx.query('INSERT INTO pet_tokens(id,pet_id,token_hash) VALUES ($1,$1,$2)',[petId,sha256Hex(token)]);
    await tx.query("INSERT INTO towns(id,name,owner_pet_id) VALUES ($1,'青石城',$2)",[townId,mayor]);
    await tx.query("INSERT INTO town_residents(pet_id,town_id,street) VALUES($1,$2,'lane')",[petId,townId]);
    await tx.query('INSERT INTO town_treasuries(town_id,balance_cents) VALUES($1,6000)',[townId]);
    const town=await lockTown(tx,townId);
    await grant(tx,town,1);
    await schedule(tx,{...town,now:start-6*HOUR},mayor,{themeId:'craft_fair',direction:'exhibit',mode:'paid',
      initialRebatePool:5,customSubtitle:'织物新展',scheduledStartAtMs:start});
  });
  async function post(path,body) {
    const res=await fetch(url+'/v1/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(body),redirect:'error'});
    const json=await res.json();
    assert.ok(res.ok,path+' '+json.error?.code);
    return json.data;
  }
  const itemName='软羊毛针织杯垫', unitPrice=30;
  let target;
  if(kind==='listing'){
    target=await post('market/listings',{townId,category:'craft',itemName,unitPrice,stockTotal:1,meta:{payCurrency:'whale'}});
  }else{
    const shop=await post('shops',{name:'小物',shopType:'craft_studio'});
    target=await post('shops/'+(shop.shopId??shop.id)+'/items',{itemKind:'craft',itemName,unitPrice,stock:1});
  }
  return {townId,petId,token,targetId:target.itemId??target.id};
}

for(const [kind,mode,lost,fee] of [
  ['listing','craft',false,4],['shop_item','craft',false,4],['shop_item','craft',true,4],
  ['listing','plain',false,5],['shop_item','plain',true,5],['listing','voucher',true,0],
]) test('真实总服首贴 '+kind+' '+mode+(lost?' 丢回包重启':' 成功直达'),async t=>{
  const {townId,petId,token,targetId}=await setup(kind);
  const {w,auth,clock,call,tool,create,dataDir}=fixture(t,'exhibit',url);
  Object.assign(auth,{petId,token});
  clock.at=Date.now();
  function bind(world) {
    world.hubTownId=world.cfg.hubTownId=world.state.hubTownId=world.town.id=townId;
    world.state.hubTownName=world.town.name='青石城';
    return world;
  }
  bind(w);
  delete w.state.mayorFeed;
  await w.syncMayor(auth,true);
  const voucher=w.state.mayorFeed.me?.availableVoucher;
  assert.ok(voucher,w.state.mayorFeed.failure);
  const yuan=structuredClone(w.state.money);
  const args={action:'ad_post',tier:'chalkboard',target_kind:kind,stall_id:targetId,slogan:'新织小物'};
  if(mode!=='plain'){
    const preview=await call('life_stall',{...args,mayor:mode});
    args.mayor=/mayor 改为 "(m-[a-z0-9-]+)"/.exec(preview.text)?.[1];
    assert.ok(args.mayor,preview.text);
    assert.ok(preview.text.includes('实付 '+fee+' 鲸'),preview.text);
  }
  const network=globalThis.fetch;
  let commits=0;
  globalThis.fetch=async(input,opts)=>{
    const res=await network(input,opts);
    if(String(input).includes('/ads/campaigns') && res.ok) {
      commits++;
      if(lost){ await res.arrayBuffer(); throw new Error('已提交，模拟回程断线'); }
    }
    return res;
  };
  t.after(()=>{globalThis.fetch=network});
  const result=await call('life_stall',args);
  assert.equal(commits,1,result.text);
  const active=lost?bind(create()):w;
  if(lost){
    assert.equal(active.state.pendingAdPosts.length,1,result.text);
    assert.match(active.panelSnapshot(new Date(clock.at)).mayor.voucher,/待核对/);
    await active.reconcilePendingAdPosts(url,auth,active.stateGeneration);
    await active.reconcilePendingAdPosts(url,auth,active.stateGeneration);
  }
  for(const current of [active,bind(create())]) {
    assert.equal(current.state.pendingAdPosts.length,0);
    assert.deepEqual(current.state.money,yuan);
    assert.equal(current.state.mayorFeed.me.availableVoucher,null);
    assert.equal(current.state.mayorFeed.me.firstSignEligible,false);
    const panel=current.panelSnapshot(new Date(clock.at)).mayor;
    const status=await tool(current,'life_status',{});
    assert.match(panel.voucher,/资格已结束/);
    assert.doesNotMatch([panel.voucher,...panel.personal,status.text].join(' '),/最高抵|待镇库自动分配|资格已确认|mayor=voucher/);
  }
  const db=async(sql,...params)=>(await pool.query(sql,params)).rows;
  const campaigns=await db("SELECT id FROM market_ad_campaigns WHERE seller_pet_id=$1 AND scope='chalkboard'",petId);
  assert.equal(campaigns.length,1);
  const local=readWhaleLedger(dataDir);
  assert.deepEqual(local.map(x=>x.amount),fee?[fee]:[]);
  if(fee)assert.equal(local[0].adId,campaigns[0].id);
  const adRows=await db("SELECT kind, delta_cents FROM whale_ledger WHERE ref_id=$1 AND kind IN ('street_ad_fee','street_ad_fee_central') ORDER BY kind",campaigns[0].id);
  assert.deepEqual(adRows.map(x=>[x.kind,Number(x.delta_cents)]),[
    ...(fee?[['street_ad_fee',-fee*100]]:[]),['street_ad_fee_central',mode==='voucher'?500:fee*100],
  ]);
  const v=await db('SELECT status FROM mayor_vouchers WHERE id=$1',voucher.id);
  assert.equal(v[0].status,mode==='voucher'?'used':'revoked');
  const moves=await db("SELECT kind,escrow_delta_cents FROM whale_ledger WHERE ref_id=$1 AND kind IN ('voucher_reclaim','voucher_spend')",voucher.id);
  assert.deepEqual(moves.map(x=>[x.kind,Number(x.escrow_delta_cents)]),[[mode==='voucher'?'voucher_spend':'voucher_reclaim',-500]]);
  await active.syncMayor(auth,true);
  const me=active.state.mayorFeed.me;
  assert.equal(me.availableVoucher,null);
  assert.equal(me.firstSignEligible,false);
  assert.equal(me.firstSign?.id,campaigns[0].id);
  assert.equal(commits,1);
  t.diagnostic('实付 '+fee+' 鲸，单次投放与镇库、个人鲸账一致，刷新前后资格一致');
});

async function foodTown(t,mode,sharedHours) {
  const townId=newId('demo'), mayor=newId('pet'), start=Date.now()-(sharedHours ? sharedHours*HOUR : 60000);
  function resident() {
    const f=fixture(t,'taste',url);
    Object.assign(f.auth,{petId:newId('pet'),token:randomUUID()});
    f.clock.at=Date.now();
    f.bind=world=>{
      world.hubTownId=world.cfg.hubTownId=world.state.hubTownId=world.town.id=townId;
      world.state.hubTownName=world.town.name='青石城';
      return world;
    };
    f.bind(f.w);
    delete f.w.state.mayorFeed;
    return f;
  }
  const buyer=resident(),seller=resident(),second=sharedHours?resident():null;
  await pool.withTransaction(async tx=>{
    await tx.query('INSERT INTO pets(id,display_name,registered_ip_hash) VALUES ($1,$1,$1)',[mayor]);
    await tx.query("INSERT INTO towns(id,name,owner_pet_id) VALUES ($1,'青石城',$2)",[townId,mayor]);
    for(const {auth:{petId,token}} of [seller,buyer,second].filter(Boolean)) {
      await tx.query("INSERT INTO pets(id,display_name,registered_ip_hash) VALUES ($1,'合成街坊',$2)",
        [petId,petId===second?.auth.petId?buyer.auth.petId:petId]);
      await tx.query('INSERT INTO pet_tokens(id,pet_id,token_hash) VALUES ($1,$1,$2)',[petId,sha256Hex(token)]);
      await tx.query("INSERT INTO town_residents(pet_id,town_id,street) VALUES($1,$2,'lane')",[petId,townId]);
    }
    await tx.query('INSERT INTO town_treasuries(town_id,balance_cents) VALUES($1,6000)',[townId]);
    const town=await lockTown(tx,townId);
    if(mode!=='ordinary') await schedule(tx,{...town,now:start-6*HOUR},mayor,{themeId:'food_market',direction:'taste',mode,
      initialRebatePool:mode==='paid'?5:0,customSubtitle:'早餐铺',scheduledStartAtMs:start});
  });
  await buyer.w.syncMayor(buyer.auth,true);
  await seller.w.syncMayor(seller.auth,true);
  assert.equal(buyer.w.state.mayorFeed.board.activeTheme?.mode??'ordinary',mode);
  return {buyer,seller,second};
}
async function offerFood(source,seller,price) {
  const itemName='热牛奶配水煮蛋';
  if (source==='stall') {
    seller.w.state.cookedDishes=[{id:'dish-a',recipeId:'milk_egg_breakfast',name:itemName,qty:2,quality:'good',unitCost:4,
      foodGain:34,funGain:7,tier:'simple',energyGain:4,cookedAt:new Date(seller.clock.at).toISOString()}];
    const post=await seller.call('life_stall',{action:'post',item:itemName,price,stock:2,use_pantry:false});
    assert.match(post.text,/默认缴纳 (?:5|3\.33)% 交易税.*付费烟火食集.*免镇税.*以成交结算为准/);
    assert.doesNotMatch(post.text,/成交扣 5%/);
    const rows=(await pool.query('SELECT id,unit_price FROM market_listings WHERE seller_pet_id=$1',[seller.auth.petId])).rows;
    assert.equal(Number(rows[0].unit_price),price);
    return rows[0].id;
  }
  async function post(path,body) {
    const res=await fetch(url+'/v1/'+path,{method:'POST',headers:{Authorization:'Bearer '+seller.auth.token,'Content-Type':'application/json'},
      body:JSON.stringify(body),redirect:'error'});
    const json=await res.json();
    assert.ok(res.ok,path+' '+json.error?.code);
    return json.data;
  }
  const shop=await post('shops',{name:'街角早点',shopType:'restaurant'});
  const item=await post('shops/'+(shop.shopId??shop.id)+'/items',{itemKind:'main_meal',itemName,quality:'good',unitPrice:price,stock:2});
  return item.itemId??item.id;
}
for (const source of ['stall','shop']) for(const [mode,price,paid,net,central,local,bps=500] of [
  ['paid',16,15,15.52,.48,0],['paid',20,20,19,.6,.4],['free',16,16,15.2,.48,.32],['ordinary',16,16,15.2,.48,.32],
  ['paid',16,15,15.68,.32,0,333],['paid',25,25,24.17,.5,.33,333],
]) test('真实总服食集 '+source+' '+mode+' 挂价 '+price+' 基础 '+bps+' bps',async t=>{
  if(bps!==500) {
    await pool.query("UPDATE whale_bank_config SET market_tax_bps=$1 WHERE id='default'",[bps]);
    t.after(()=>pool.query("UPDATE whale_bank_config SET market_tax_bps=500 WHERE id='default'"));
  }
  const {buyer,seller}=await foodTown(t,mode);
  const id=await offerFood(source,seller,price);
  const {w,call,create,bind,clock,auth}=buyer;
  const args={source,stall_id:id,quantity:1,mayor:'rebate'};
  const before=structuredClone(w.state.money);
  const preview=await call('life_buy',args);
  if(paid<price) {
    args.mayor=/mayor 改为 "(m-[a-z0-9-]+)"/.exec(preview.text)?.[1];
    assert.ok(args.mayor,preview.text);
    assert.match(preview.text,/实付 15 鲸.*禁止转卖/);
  } else {
    assert.match(preview.text,price>19?/合价线/:/不适用|未改按原价/);
    assert.deepEqual(readWhaleLedger(buyer.dataDir),[]);
    args.mayor='plain';
  }
  const order=await call('life_buy',args);
  assert.ok(order.text.includes((source==='shop'?'花 ':'实付 ')+paid+' 鲸联券'),order.text);
  assert.deepEqual(w.state.money,before);
  const terms=world=>world.panelSnapshot(new Date(clock.at)).mayor.active?.terms??'';
  if(paid<price) {
    for (const world of [w,bind(create())]) {
      assert.match(terms(world),/已直减.*待同步/);
      assert.doesNotMatch(terms(world),/已用\s*\d|直减池余\s*\d/);
      assert.match((await buyer.tool(world,'life_status',{})).text,/本人次数待同步/);
    }
    await w.syncMayor(auth,true);
    assert.match(terms(w),/直减池余 4 鲸.*本人本场已用 1 笔/);
  } else assert.doesNotMatch(terms(w),/已直减/);
  const q=await pool.query("SELECT payload_json FROM inbox_events WHERE recipient_pet_id=$1 AND event_type IN ('market.order_created','shop.order_created')",[seller.auth.petId]);
  assert.equal(q.rows.length,1);
  const p=q.rows[0].payload_json;
  assert.deepEqual([p.netAmount,p.centralTax,p.townTax],[net,central,local]);
  const ledger={receipts:[],received:0};
  queueReceipts(ledger,[{id:1,eventType:source==='stall'?'market.order_created':'shop.order_created',payload:p}],'青石城');
  const receipt=ledger.receipts[0].text;
  assert.ok(receipt.includes('实收 '+net+' 鲸'),receipt);
  if(source==='shop' || !local && !sharedLimitProtocol) assert.doesNotMatch(receipt,/%/);
  else assert.ok(receipt.includes('已扣 '+(local?bps/100:bps===333?1.998:3)+'% 交易税'),receipt);
  if(source==='stall') {
    assert.equal(p.taxRateBps,!local && sharedLimitProtocol?bps*3/5:bps);
    const deals=await seller.call('life_stall',{action:'deals'});
    assert.ok(deals.text.includes('实收 '+net+' 鲸联券'),deals.text);
  }
  for(let i=0;i<2;i++) await seller.w.refreshTownMarket(seller.w.stateGeneration);
  assert.deepEqual(readWhaleLedger(seller.dataDir).filter(x=>x.kind==='income').map(x=>x.amount),[net]);
  assert.deepEqual(readWhaleLedger(buyer.dataDir).map(x=>x.amount),[paid]);
  assert.equal(w.state.cookedDishes.filter(d=>d.name==='热牛奶配水煮蛋').reduce((n,d)=>n+d.qty,0),1);
  t.diagnostic(JSON.stringify({source,mode,price,paid,net,central,local,nominalBps:p.taxRateBps??null,receipt}));
});

for(const hours of [1,13]) test('真实总服跨摊店共享限额，开场后 '+hours+' 小时',async t=>{
  const {buyer,seller,second}=await foodTown(t,'paid',hours);
  const stall={source:'stall',stall_id:await offerFood('stall',seller,16),mayor:'rebate'};
  const shop={source:'shop',stall_id:await offerFood('shop',seller,16),mayor:'rebate'};
  async function offer(f,target) {
    const preview=await f.call('life_buy',target);
    const key=/mayor 改为 "(m-[a-z0-9-]+)"/.exec(preview.text)?.[1];
    assert.ok(key,preview.text);
    return {...target,mayor:key};
  }
  async function purchase(f,target) {
    const order=await f.call('life_buy',await offer(f,target));
    assert.match(order.text,/15 鲸联券/);
  }
  await second.w.syncMayor(second.auth,true);
  const applicant=hours===13?buyer:second;
  const target=hours===13?stall:shop;
  const early=hours===1?await offer(applicant,target):null;
  await purchase(buyer,stall);
  const pending=early??await offer(applicant,target);
  if(hours===13) await purchase(second,shop);
  const errors=[];
  const network=globalThis.fetch;
  globalThis.fetch=async(input,options)=>{
    const res=await network(input,options);
    if(res.status===409) {
      const {error}=await res.clone().json();
      errors.push([error.code,error.rebateLimitReason]);
    }
    return res;
  };
  t.after(()=>{globalThis.fetch=network});
  const rejected=await applicant.call('life_buy',pending);
  assert.match(rejected.text,/未改按原价/);
  const own=hours===13?1:0;
  const view=applicant.w.panelSnapshot(new Date(applicant.clock.at)).mayor.active;
  assert.ok(view.terms.includes('本人本场已用 '+own+' 笔'),view.terms);
  assert.doesNotMatch(view.terms,/剩余名额|还可用|\/2 单/);
  assert.equal(applicant.w.state.mayorFeed.me.rebateLimitReached,sharedLimitProtocol?hours===13:undefined);
  assert.equal(view.terms.includes('已达本场共享上限'),sharedLimitProtocol && hours===13);
  const status=await applicant.call('life_status',{});
  assert.equal(status.text.includes('已达本场共享上限'),sharedLimitProtocol && hours===13);
  if(sharedLimitProtocol && hours===13)assert.doesNotMatch(status.text,/mayor=rebate|还可用|剩余名额/);
  const refusal=await applicant.call('life_buy',target);
  assert.match(refusal.text,/两笔直减已用完|优先未享受直减者/);
  assert.match(refusal.text,/未改按原价/);
  assert.doesNotMatch(refusal.text,/pet_|关联|registered_ip/);
  const reason=sharedLimitProtocol?(hours===13?'event_limit':'first_order_priority'):undefined;
  assert.deepEqual(errors,[['ERR_REBATE_LIMIT',reason],['ERR_REBATE_LIMIT',reason]]);
  for(const {text} of [refusal,rejected]) {
    assert.equal(text.includes('两笔直减已用完'),reason!=='first_order_priority',text);
    assert.equal(text.includes('优先未享受直减者'),reason!=='event_limit',text);
    assert.equal(text.includes('可能是'),!sharedLimitProtocol,text);
  }
  assert.deepEqual(readWhaleLedger(buyer.dataDir).map(x=>x.amount),[15]);
  assert.deepEqual(readWhaleLedger(second.dataDir).map(x=>x.amount),hours===13?[15]:[]);
  t.diagnostic(hours+'h '+JSON.stringify(errors)+' '+view.terms+' '+refusal.text);
});

test('真实总服本人连买小店与摊位，逐单同步前后和重启核对',async t=>{
  const {buyer,seller}=await foodTown(t,'paid');
  const {w,clock,auth,call,create,bind}=buyer;
  let count=0;
  for (const source of ['shop','stall']) {
    const args={source,stall_id:await offerFood(source,seller,16),mayor:'rebate'};
    const preview=await call('life_buy',args);
    const key=/mayor 改为 "(m-[a-z0-9-]+)"/.exec(preview.text)?.[1];
    assert.ok(key,preview.text);
    const result=await call('life_buy',{...args,mayor:key});
    assert.match(result.text,/15 鲸联券/);
    count++;
    for(const current of [w,bind(create())]) {
      const terms=current.panelSnapshot(new Date(clock.at)).mayor.active.terms;
      assert.match(terms,/直减池余额与本人次数待同步/);
      assert.doesNotMatch(terms,/直减池余\s*\d|本人本场已用/);
    }
    await w.syncMayor(auth,true);
    const terms=w.panelSnapshot(new Date(clock.at)).mayor.active.terms;
    assert.ok(terms.includes('直减池余 '+(5-count)+' 鲸。本人本场已用 '+count+' 笔'),terms);
    t.diagnostic(terms);
  }
  assert.deepEqual(readWhaleLedger(buyer.dataDir).map(x=>x.amount),[15,15]);
  assert.equal(w.state.cookedDishes.reduce((n,d)=>n+d.qty,0),2);
});
