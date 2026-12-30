import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, T } from './fixtures/mayor-v1.mjs';
import { readLedgerV2 } from '../src/ledger.ts';
import { freshDlcCareerState } from '../src/dlc-career-types.ts';

const job = 'chef_helper', shiftId = 'cooking-typical-duty';
async function setup(t, cold = false) {
  const {w, auth, call, dataDir} = fixture(t);
  const s = w.state;
  w.opts.cfg.dlcCareerAcademyEnabled = true;
  s.dlcCareer = freshDlcCareerState(T);
  s.dlcCareer.certs.cooking = {level:'mid',status:'formal',obtainedAtMs:T-86400000,expiresAtMs:T+86400000,retakesLeft:0};
  s.street = s.home.street = '宽窄巷子';
  s.skills.cooking = 0;
  s.job.certs = ['厨师证'];
  for (const k in s.vitals) s.vitals[k] = 100;
  Object.assign(s.money,{cash:3039,ownCash:3000,allowanceCash:39});
  w.store.save(s);
  const f = {
    w, cold, lower:false, version:1, requests:[], cached:false,
    panel:()=>w.webUi().invoke('career','snapshot',[{passive:true}]),
    seen:(snap,...keys)=>w.webUi().invoke('career','visiblePay',[snap.workKey,keys]),
    job:()=>call('life_work',{action:'work',job_id:job}),
    duty:()=>call('life_career',{action:'start_shift',major:'cooking',shiftId}),
    list:()=>call('life_work',{action:'list',what:job}),
    board:()=>call('life_career',{action:'board'}),
    read:()=>w.refreshTownInfo(w.stateGeneration,{force:true}),
    ledger:()=>readLedgerV2(dataDir).map(e=>e.ownDelta),
  };
  t.mock.method(globalThis,'fetch',async raw=>{
    const u = new URL(raw);
    assert.equal(u.origin,auth.hubUrl);
    f.requests.push(u.pathname);
    const ok = data=>Response.json({ok:true,data});
    const town = {id:'demo',name:'成都',buffs:f.lower?{}:{cooking_pay_mult:1.2},metaVersion:f.version};
    if (u.pathname==='/v1/core/pets/me') return ok({petId:w.hubAuth.petId,residency:{townId:'demo',townName:'成都',street:'s'}});
    if (u.pathname==='/v1/towns') return ok({towns:[{...town,townInstanceId:'11111111-2222-4333-8444-00000000000'+(f.lower?'2':'1')}]});
    if (u.pathname==='/v1/core/catalog/snapshot') return ok({items:[],jobs:[]});
    if (u.pathname==='/v1/towns/demo') {
      if (f.cold) return Response.json({ok:false,error:{code:'UNAVAILABLE'}},{status:503});
      if (f.cached) return new Response(null,{status:304});
      return ok({...town,streets:[{id:'s',name:'宽窄巷子',mods:{work:0}}]});
    }
    throw Error(u.pathname);
  });
  await f.read();
  f.requests.length=0;
  return f;
}

function unused(f) {
  const s=f.w.state;
  assert.equal(s.job.lastAt,'');
  assert.equal(s.activity,null);
  assert.ok(!s.dlcCareer.activeShift);
  assert.deepEqual([s.money.ownCash,s.money.allowanceCash],[3000,39]);
  assert.deepEqual(f.ledger(),[]);
}

test('新班报价缺失、已过期或目录换实例但详情 304，工具和面板均不再报旧薪可接',async t=>{
  for (const mode of ['cold','ttl','304']) await t.test(mode,async t=>{
    const f=await setup(t,mode==='cold');
    if (mode==='ttl') f.w.townPayCache.at-=901000;
    if (mode==='304') {f.lower=true;f.cached=true;await f.read();}
    f.requests.length=0;
    const list=await f.list(), board=await f.board(), snap=await f.panel();
    const row=snap.career.jobs.find(j=>j.id===job);
    assert.equal(row.pay,undefined);
    assert.equal(row.qualified,false);
    assert.equal(row.payPending,true);
    assert.match(list.text,/待核价.*重读城设定/);
    assert.doesNotMatch(list.text,/318|当前可接/);
    const line=board.text.split('\n').find(s=>s.includes(shiftId));
    assert.match(line,/待核价/);
    assert.doesNotMatch(line,/可接|预计净得/);
    assert.match(board.text,/重读城设定/);
    assert.equal(f.requests.length,0);
    if (mode==='cold') {
      for (const start of [f.job,f.duty]) assert.match((await start()).text,/未核价.*未扣材料/);
    }
    unused(f);
    f.cached=f.cold=false;
    await f.read();
    assert.match((await f.board()).text,/cooking-typical-duty.*可接/);
    assert.equal((await f.panel()).career.jobs.find(j=>j.id===job).pay,f.lower?265:318);
  });
});

test('同号重建降薪需另一次明确接班。四连点、自动刷新、闲暇调用和旧行不代为接受',async t=>{
  for (const mode of ['work','shift','panel-work','panel-shift']) await t.test(mode,async t=>{
    const f=await setup(t), shift=mode.endsWith('shift');
    const begin=shift?f.duty:f.job;
    const key=shift?'shift:cooking:'+shiftId:'work:'+job;
    const initial=await f.panel();
    if (mode.startsWith('panel')) assert.equal(await f.seen(initial,key),true);
    else await (shift?f.board:f.list)();
    assert.equal(f.requests.length,0);
    f.lower=true;
    const replies=await Promise.all([begin(),begin(),begin(),begin()]);
    for (const r of replies) {
      assert.match(r.text,shift?/498\.02 元降至 454\.71 元/:/318 元降至 265 元/);
      assert.match(r.text,/未接班、未扣费.*未占用班次/);
    }
    unused(f);
    await f.panel();
    assert.equal(await f.seen(initial,key),false);
    const idle=t.mock.method(f.w,'spendProvenanceIdle',()=>true);
    assert.match((await begin()).text,/降至/);
    idle.mock.restore();
    unused(f);
    await begin();
    assert.deepEqual(f.ledger(),[shift?-16:-6]);
    assert.equal(shift?f.w.state.dlcCareer.activeShift.townPayMultSnapshot:f.w.state.activity.workPay,shift?1:265);
  });
});

test('后台快照、他人已读、过期报价及无关岗位不妨碍直接接班。同价与涨薪无需确认',async t=>{
  for (const mode of ['passive','identity','expired','different','unchanged','raise']) await t.test(mode,async t=>{
    const f=await setup(t);
    if (mode==='raise') {f.lower=true;await f.read();}
    if (mode==='passive') await f.panel();
    else if (mode==='different') await f.board();
    else await f.list();
    if (mode==='identity') {f.w.hubAuth={...f.w.hubAuth,petId:'other'}; await f.read();}
    if (mode==='expired') f.w.shownPay.get('work:'+job).until=Date.now()-1;
    f.lower=!['unchanged','raise'].includes(mode);
    const r=await f.job();
    assert.equal(f.w.state.activity?.workPay,f.lower?265:318,r.text);
    assert.deepEqual(f.ledger(),[-6]);
  });
});
