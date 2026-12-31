import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, T } from './fixtures/mayor-v1.mjs';
import { readLedgerV2 } from '../src/ledger.ts';
import { freshDlcCareerState } from '../src/dlc-career-types.ts';

const towns = [
  {id:'demo',name:'成都',metaVersion:1,townInstanceId:'11111111-2222-4333-8444-000000000001',buffs:{cooking_pay_mult:1.2},
    streets:[{id:'s1',name:'宽窄巷子',mods:{}},{id:'s2',name:'春熙路',mods:{work:15}}]},
  {id:'other',name:'广州',metaVersion:1,townInstanceId:'11111111-2222-4333-8444-000000000002',buffs:{social_pay_mult:1.2},
    streets:[{id:'s3',name:'东山口',mods:{}}]},
];
const home={townId:'demo',townName:'成都',street:'s1'}, away={townId:'other',townName:'广州',street:'s3'};
const me='/v1/core/pets/me';
const ok=data=>Response.json({ok:true,data});
const fail=(status,code='UNAVAILABLE')=>Response.json({ok:false,error:{code}},{status});
const work={action:'work',job_id:'chef_helper'};
function setup(t,blank=false){
  const x=fixture(t);
  const {w,auth,dataDir}=x;
  const f={...x,registered:blank?null:home,calls:[],posts:[],profile:a=>({petId:a.petId,residency:f.registered}),
    read:(initial=false)=>w.refreshTownInfo(w.stateGeneration,{force:true,initial}),
    first:()=>w.refreshTownInfo(w.stateGeneration,{force:true,initial:true}),
    shift:()=>x.call('life_work',work),street:()=>x.call('life_move',{street:'春熙路'}),
    poll:()=>w.syncTownPresenceAndBulletin(new Date(x.clock.at),w.stateGeneration),
    disk:()=>JSON.parse(readFileSync(join(dataDir,'life-state.json')))};
  w.refreshShopsCatalog=w.refreshTownMarket=w.syncMayor=async()=>{};
  w.lastExtProfileSyncMs=w.lastBulletinFetchMs=Date.now();
  const s=w.state;
  if(blank){s.hubTownId=s.hubTownName=s.hubJoinedKey=s.lastJoinedTownAt='';delete s.mayorFeed;}
  s.street=s.home.street=blank?'':'宽窄巷子';
  Object.assign(s.money,{cash:5555,ownCash:5000,allowanceCash:555});
  s.job.days=60;
  s.job.certs=['厨师证'];
  s.skills.cooking=26;
  for(const key in s.vitals)s.vitals[key]=100;
  w.store.save(s);
  t.mock.method(globalThis,'fetch',async (raw,opts={})=>{
    const url=new URL(raw),p=url.pathname;
    assert.equal(url.origin,auth.hubUrl);
    f.calls.push(p);
    if(opts.method==='POST'){
      f.posts.push(p);
      const body=JSON.parse(opts.body);
      if(f.post)return f.post(p,body,opts);
      throw Error(p);
    }
    if(p===me)return f.readMe?f.readMe():ok(f.profile(auth));
    if(p==='/v1/core/catalog/snapshot')return ok({items:[],jobs:[]});
    if(p==='/v1/towns')return ok({towns});
    const town=towns.find(v=>p==='/v1/towns/'+v.id);
    return town?ok(town):fail(404);
  });
  return f;
}
function noCharge(f){
  assert.equal(f.w.state.activity,null);
  assert.equal(f.w.state.money.ownCash,5000);
  assert.equal(f.w.state.job.lastAt,'');
  assert.deepEqual(readLedgerV2(f.dataDir),[]);
}
test('空档已有登记优先。跨日、重读、两次异端迁城都不写城服，不动收据、店和房型',async t=>{
  const f=setup(t,true),w=f.w;
  const before=[w.state.home.tier,w.state.home.monthly];
  f.registered=away;
  await f.first();
  assert.equal(f.disk().hubTownId,'other');
  assert.equal(f.disk().street,'东山口');
  assert.deepEqual([w.state.home.tier,w.state.home.monthly],before);
  f.registered=home;
  f.clock.at+=86400000;
  await f.poll();
  assert.equal(f.disk().hubTownId,'demo');
  f.registered=away;
  await w.webUi().invoke('now','reloadTown',[]);
  assert.equal(f.disk().hubTownId,'other');
  w.noteShopTown('demo');
  assert.deepEqual(f.posts,[]);
  noCharge(f);
});
test('缺字段、错人、普通 403、无城街对应、读失败均不推断未登记，也不跨城锁薪',async t=>{
  for (const [key,reply] of Object.entries({
    missing:()=>ok({petId:'pet_demo'}), wrong:()=>ok({petId:'other',residency:null}),
    street:()=>ok({petId:'pet_demo',residency:{...home,street:'unknown'}}),
    name:()=>ok({petId:'pet_demo',residency:{...home,townName:'广州'}}),
    forbidden:()=>fail(403,'INSUFFICIENT_SCOPE'),unavailable:()=>fail(503),absent:()=>fail(404),
  }))await t.test(key,async t=>{
    const f=setup(t,true);
    f.readMe=reply;
    await f.first();
    assert.match((await f.shift()).text,/未核价/);
    assert.deepEqual(f.posts,[]);
    assert.equal(f.w.state.hubTownId,'');
    assert.equal(f.w.state.hubFirstJoinAttempt,undefined);
    noCharge(f);
  });
});
test('只有明确无登记的新户只新增一次，成功、冲突、丢回包和旧服均只读复核',async t=>{
  for(const mode of ['created','other','same','lost','unclear','legacy','shop','shop-read-failed'])await t.test(mode,async t=>{
    const f=setup(t,true);
    f.post=(p,b,o)=>{
      assert.equal(p,'/v1/towns/demo/join-if-absent');
      assert.deepEqual(Object.keys(b),['street']);
      assert.equal(o.redirect,'error');
      if(mode==='legacy')return fail(404);
      if(mode.startsWith('shop')){
        if(mode==='shop-read-failed')f.readMe=()=>fail(503);
        return fail(409,'ERR_SHOP_RELOCATION_REQUIRED');
      }
      if(mode==='unclear')throw Error('unknown');
      f.registered=mode==='other'?away:home;
      if(mode==='lost')throw Error('lost');
      if(['other','same'].includes(mode))return fail(409,'ERR_RESIDENCY_EXISTS');
      return ok({...home,petId:f.auth.petId,streetName:'宽窄巷子',shopRelocation:null});
    };
    await f.first();
    assert.equal(f.calls[f.calls.indexOf(f.posts[0])+1],me);
    if(mode==='shop')assert.match(f.w.residenceNotice,/原店未动.*家园.*随迁/);
    if(mode==='shop-read-failed')assert.doesNotMatch(f.w.residenceNotice,/原店未动|已入城/);
    f.w.state=f.w.store.load(new Date(T)).state;
    await f.first();await f.poll();await f.read();
    assert.deepEqual(f.posts,['/v1/towns/demo/join-if-absent']);
    if(f.registered)assert.equal(f.w.state.hubTownId,f.registered.townId);
    else {
      assert.equal(f.w.state.hubTownId,'');
      assert.match((await f.shift()).text,/未核价/);
    }
    assert.ok(!f.calls.includes('/v1/shops/sync-town'));
    noCharge(f);
  });
});
test('同城换街的两个入口只调用条件接口，不代付房费，失败或异端迁居不回退',async t=>{
  for(const mode of ['tool','panel','legacy','changed','lost','lost-before','invalid'])await t.test(mode,async t=>{
    const f=setup(t),w=f.w;
    await f.read();
    const combined=await f.call('life_move',{tier:'villa',street:'春熙路'});
    assert.match(combined.text,/单独办理/);
    f.post=(p,b)=>{
      assert.equal(p,'/v1/towns/demo/change-street');
      assert.deepEqual(b,{street:'s2'});
      if(mode==='changed'){f.registered=away;return fail(409,'ERR_RESIDENCY_CHANGED');}
      if(mode==='legacy')return fail(404,'TOWN_NOT_FOUND');
      if(mode==='invalid')return fail(400,'STREET_NOT_FOUND');
      if(mode==='lost-before')throw Error('offline');
      f.registered={...home,street:'s2'};
      if(mode==='lost')throw Error('lost');
      return ok({...f.registered,petId:f.auth.petId,streetName:'春熙路',shopRelocation:null});
    };
    const response=mode==='panel'?await w.webUi().invoke('now','move',[{street:'春熙路'}]):await f.street();
    assert.equal(f.calls[f.calls.indexOf(f.posts[0])+1],me);
    assert.equal(w.state.street,['tool','panel','lost'].includes(mode)?'春熙路':'宽窄巷子',JSON.stringify(response).slice(0,200));
    if(mode==='legacy')assert.match(response.text,/未确认换街/);
    await f.read();await f.poll();
    assert.deepEqual(f.posts,['/v1/towns/demo/change-street']);
    if(mode==='changed')assert.equal(w.state.hubTownId,'other');
    noCharge(f);
  });
});
test('跨端新班和学院值守核对本人。旧锁单的街道和倍率不重定价',async t=>{
  for(const mode of ['regular','duty','active','different','changed','ordinary403'])await t.test(mode,async t=>{
    const f=setup(t),w=f.w;
    await f.read();
    if(mode==='active'){
      await f.shift();assert.equal(w.state.activity.workPay,359);
      f.registered=away;await f.read();
      assert.equal(w.state.activity.workPay,359);
      f.clock.at=T+301*60000;
      await f.call('life_work',{action:'list'});
      assert.deepEqual(readLedgerV2(f.dataDir).map(e=>e.ownDelta),[-6,359]);
      return;
    }
    f.registered=away;
    f.calls.length=0;
    const bank='/v1/whale-bank/work',sent=[];
    f.post=(path,body,opts)=>{
      sent.push({body,owner:opts.headers.authorization===`Bearer ${f.auth.token}`,saved:f.disk()});
      throw Error(path);
    };
    function checkStart(reads,jobId,townId,street){
      assert.deepEqual(f.calls,[...reads,bank]);
      assert.deepEqual(f.posts,[bank]);
      assert.equal(sent.length,1);
      const [{body,owner,saved}]=sent;
      assert.equal(owner,true);
      const localId=saved.activity?.from??saved.dlcCareer?.activeShift?.shiftInstanceId;
      assert.ok(localId);
      assert.equal(saved.whale.wages.length,1);
      const [proof]=saved.whale.wages;
      assert.equal(proof.stage,'open');
      assert.equal(proof.localId,localId);
      assert.match(proof.key,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.deepEqual(body,{action:'start',petId:f.auth.petId,key:proof.key,jobId,townId,street,payout:'whale'});
    }
    if(mode==='duty'){
      w.opts.cfg.dlcCareerAcademyEnabled=true;
      const dlc=w.state.dlcCareer=freshDlcCareerState(T);
      dlc.certs.cooking={level:'senior',status:'formal',obtainedAtMs:T-86400000,expiresAtMs:T+30*86400000,retakesLeft:0};
      const duty=()=>f.call('life_career',{action:'start_shift',major:'cooking',shiftId:'cooking-core-duty'});
      f.readMe=()=>fail(503);
      assert.match((await duty()).text,/未核价/);
      noCharge(f);
      assert.deepEqual(f.posts,[]);
      f.readMe=undefined;
      const d=await duty();
      assert.equal(w.state.dlcCareer.activeShift?.townPayMultSnapshot,1,d.text);
      assert.equal(w.state.hubTownId,'other');
      checkStart([me,'/v1/towns',me,'/v1/towns','/v1/towns/other',me,'/v1/towns'],'cooking-core-duty','other','东山口');
      return;
    }
    if(mode==='different')f.readMe=()=>{w.hubAuth={...f.auth,petId:'different'};return ok(f.profile(f.auth));};
    if(mode==='changed'){
      let n=0;
      f.readMe=()=>ok({petId:f.auth.petId,residency:++n===1?away:home});
    }
    if(mode==='ordinary403'){w.state.mayorFeed.failure='rights';f.registered=home;}
    const result=await f.shift();
    if(mode==='regular'||mode==='ordinary403'){
      assert.equal(w.state.activity.workPay,mode==='regular'?299:359,result.text);
      assert.equal(w.state.hubTownId,mode==='regular'?'other':'demo');
      if(mode==='regular') checkStart([me,'/v1/towns','/v1/towns/other',me,'/v1/towns'],'chef_helper','other','东山口');
      else checkStart([me,'/v1/towns'],'chef_helper','demo','宽窄巷子');
    }else{
      assert.match(result.text,/未核价/);
      noCharge(f);
      assert.deepEqual(f.posts,[]);
    }
  });
});
test('初次读取失败、未落盘、已失效身份与旧记录不导致永久误锁或自动迁城',async t=>{
  const f=setup(t,true),w=f.w;
  f.post=()=>fail(409,'ERR_SHOP_RELOCATION_REQUIRED');
  f.readMe=()=>fail(503);
  await f.first();
  assert.equal(w.state.hubFirstJoinAttempt,undefined);
  f.readMe=undefined;
  const save=w.persistState.bind(w);
  w.persistState=()=>{throw Error('save')};
  await f.first();
  assert.equal(w.state.hubFirstJoinAttempt,undefined);
  assert.equal(f.posts.length,0);
  w.persistState=save;
  w.state.hubFirstJoinAttempt=JSON.stringify([f.auth.hubUrl,'previous'])+'|shop';
  await f.first();assert.equal(f.posts.length,1);
  w.state.hubFirstJoinAttempt=undefined;
  w.state.hubTownId='demo';
  await f.first();assert.equal(f.posts.length,1);
});
