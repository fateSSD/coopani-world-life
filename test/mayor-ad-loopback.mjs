// 独立验收入口。只创建 PGlite 空库与回环端口，使用 HUB_ROOT 的真实源码、路由和定价。
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture } from './fixtures/mayor-v1.mjs';
import { readWhaleLedger } from '../src/ledger.ts';

const root = process.env.HUB_ROOT;
assert.ok(root,'需指定隔离的 HUB_ROOT');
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
