import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, T } from './fixtures/mayor-v1.mjs';

const town = (id, version) => ({
  id, name:id==='demo'?'成都':'广州', metaVersion:version,
  streets:[{id:'a',name:'街道'+version,mods:{work:version===1?15:0}}],
  buffs:id==='demo'?{cooking_pay_mult:1.2}:{social_pay_mult:1.2},
});
const ok = data => Response.json({ok:true,data});
const failed = () => Response.json({ok:false,error:{code:'NOT_FOUND'}},{status:404});

function setup(t) {
  const {w,dataDir,auth}=fixture(t);
  w.refreshShopsCatalog=w.refreshTownMarket=async()=>{};
  let joined='demo';
  const f={w,joins:[],version:1,read:()=>w.refreshTownInfo(w.stateGeneration,{force:true}),
    move:id=>w.moveHubTown(id,new Date(T),w.stateGeneration)};
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw), id=url.pathname.split('/')[3];
    assert.equal(url.origin,auth.hubUrl);
    if (url.pathname==='/v1/core/pets/me') return ok({petId:auth.petId,residency:{townId:joined,townName:town(joined,f.version).name,street:'a'}});
    if (url.pathname==='/v1/towns') return ok({towns:['demo','other'].map(k=>town(k,f.version))});
    if (url.pathname==='/v1/core/catalog/snapshot') return ok({items:[],jobs:[],version:f.version});
    if (url.pathname==='/v1/towns/'+id+'/join') {
      f.joins.push(id);
      if (f.reject) return failed();
      joined=id;
      return ok({townId:id,street:'a',streetName:'街道'+f.version});
    }
    if (url.pathname==='/v1/towns/'+id) {
      const next=f.delay;
      f.delay=undefined;
      if (next) { next.hit();return next.reply; }
      return ok(town(id,f.version));
    }
    throw Error(url.pathname);
  });
  f.slow=async()=>{
    const {promise:ready,resolve:hit}=Promise.withResolvers();
    const {promise:reply,resolve:send}=Promise.withResolvers();
    f.delay={hit,reply};
    const done=f.read();
    await ready;
    return async res=>{send(res);await done};
  };
  f.snapshot=()=>JSON.stringify([w.town,w.state.hubTownId,w.state.hubJoinedKey,w.state.street,
    w.hubTownMeta,w.hubTownEtag,w.hubCatalog,w.hubTownsCache,readFileSync(join(dataDir,'life-state.json'),'utf8')]);
  return f;
}

test('迁居成功后旧详情成功、空值、失败和同城往返均不得写回或重入',async t=>{
  for (const back of [false,true]) for (const response of [town('demo',1),{...town('demo',1),buffs:{}},null]){
    await t.test([back?'往返':'迁居',response?Object.keys(response.buffs).join()||'空':'失败'].join(' '),async t=>{
      const f=setup(t);
      await f.read();
      const release=await f.slow();
      f.version++;
      assert.ok((await f.move('other')).ok);
      if (back) { f.version++;assert.ok((await f.move('demo')).ok); }
      const saved=f.snapshot();
      await release(response?ok(response):failed());
      assert.equal(f.w.hubTownMeta.metaVersion,f.version);
      assert.equal(f.snapshot(),saved);
      assert.deepEqual(f.joins,back?['other','demo']:['other']);
    });
  }
});

test('城不符、身份切换、拒迁和忙碌不覆盖原城',async t=>{
  const f=setup(t);
  await f.read();
  const saved=f.snapshot();
  const release=await f.slow();
  await release(ok(town('other',2)));
  assert.equal(f.snapshot(),saved);
  f.reject=true;
  assert.equal((await f.move('other')).ok,false);
  assert.equal(f.snapshot(),saved);
  f.w.state.activity={kind:'work',from:new Date(T).toISOString(),until:new Date(T+60000).toISOString(),label:'工作'};
  assert.equal((await f.move('other')).ok,false);
  f.w.state.activity=null;
  assert.deepEqual(f.joins,['other']);
  const finish=await f.slow();
  f.w.hubAuth={...f.w.hubAuth,petId:'another'};
  await finish(ok(town('demo',4)));
  assert.equal(f.snapshot(),saved);
});
