import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, T } from './fixtures/mayor-v1.mjs';
import { readLedgerV2 } from '../src/ledger.ts';
import { freshDlcCareerState } from '../src/dlc-career-types.ts';

const start={action:'work',job_id:'chef_helper'};
const bank='/v1/whale-bank/work';
const ids=['11111111-2222-4333-8444-000000000001','11111111-2222-4333-8444-000000000002'];
async function setup(t,mode='ok'){
  const {w,dataDir,auth,call,clock}=fixture(t);
  const f={w,call,dataDir,clock,mode,urls:[],requests:[],wages:[],instance:ids[0],meta:1,work:0,buffs:{cooking_pay_mult:1.2},
    run:(args=start)=>call('life_work',args),refresh:()=>w.refreshTownInfo(w.stateGeneration,{force:true})};
  t.mock.method(globalThis,'fetch',async (raw,init)=>{
    const u=new URL(raw),p=u.pathname;
    f.requests.push(`${init?.method??'GET'} ${p}`);
    if (p===bank) {
      // 在发出请求时取证，断言留在工具返回后，避免被网络错误处理吞掉。
      f.wages.push({url:u.href,body:init?.body,owner:init?.headers?.authorization===`Bearer ${auth.token}`,
        saved:JSON.parse(readFileSync(join(dataDir,'life-state.json'))),ledger:readLedgerV2(dataDir).map(e=>e.ownDelta)});
    }
    assert.equal(u.origin,auth.hubUrl);
    if (p!=='/v1/core/pets/me') f.urls.push(p);
    if(p===bank && f.deny) return Response.json({ok:false,error:{code:'WAGE_UNVERIFIED'}},{status:422});
    const ok=data=>Response.json({ok:true,data});
    const fail=()=>Response.json({ok:false,error:{code:'UNAVAILABLE'}},{status:503});
    if (p==='/v1/core/catalog/snapshot') return ok({items:[],jobs:[]});
    const base={id:'demo',name:'成都',metaVersion:f.meta};
    if (p==='/v1/core/pets/me') return ok({petId:auth.petId,residency:{townId:base.id,townName:base.name,street:'s'}});
    if (p==='/v1/towns') {
      if (f.mode==='directory') return fail();
      return ok({towns:[f.mode==='legacy'?base:{...base,townInstanceId:f.instance,buffs:f.buffs}]});
    }
    if (p==='/v1/towns/demo') {
      if (f.mode==='down') return fail();
      if (f.mode==='304') return new Response(null,{status:304});
      if (f.mode==='changed') f.instance=ids[1];
      return ok({...base,streets:[{id:f.mode==='street'?'unknown':'s',name:f.mode==='street'?'别处':'宽窄巷子',mods:{work:f.work}}],
        buffs:f.mode==='missing'?undefined:f.mode==='mismatch'?{}:f.buffs});
    }
    throw Error(p);
  });
  const s=w.state;
  s.street=s.home.street='宽窄巷子';
  Object.assign(s.money,{cash:5555,ownCash:5000,allowanceCash:555});
  s.job.days=60;
  s.job.certs=['厨师证'];
  for(const key in s.vitals) s.vitals[key]=100;
  s.skills.cooking=26;
  w.store.save(s);
  await f.refresh();
  f.urls=[];
  f.requests=[];
  return f;
}
function wageRequest(f,action){
  assert.equal(f.wages.length,1);
  const [request]=f.wages;
  assert.equal(request.url,f.w.hubAuth.hubUrl+bank);
  assert.equal(request.owner,true);
  const body=JSON.parse(request.body);
  assert.match(body.key,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(body,{action,key:body.key,petId:'pet_demo',jobId:'chef_helper',townId:'demo',street:'宽窄巷子',payout:'whale'});
  return {...request,body};
}
function started(f,pay,reads){
  assert.deepEqual(f.requests,[...reads.map(p=>'GET '+p),'POST '+bank]);
  const {saved,ledger,body}=wageRequest(f,'start');
  assert.equal(saved.activity.kind,'work');
  assert.equal(saved.activity.id,'chef_helper');
  assert.equal(saved.activity.workPay,pay);
  assert.equal(saved.activity.from,new Date(T).toISOString());
  assert.equal(saved.money.ownCash,4994);
  assert.equal(saved.money.allowanceCash,555);
  assert.deepEqual(ledger,[-6]);
  assert.deepEqual(saved.whale.wages.map(p=>[p.key,p.localId,p.stage,p.hubUrl,p.petId,p.jobId]),
    [[body.key,saved.activity.from,'open',f.w.hubAuth.hubUrl,'pet_demo','chef_helper']]);
}
function untouched(f){
  assert.deepEqual(f.wages,[]);
  assert.equal(f.w.state.money.ownCash,5000);
  assert.equal(f.w.state.money.allowanceCash,555);
  assert.equal(f.w.state.job.lastAt,'');
  assert.equal(f.w.state.activity,null);
  assert.equal(readLedgerV2(f.dataDir).length,0);
}
test('冷启动失败不占班不扣料，恢复后原价开班，重载仍锁原价',async t=>{
  const f=await setup(t,'down');
  const list=await f.run({action:'list',what:'chef_helper'});
  assert.equal(f.urls.length,0);
  assert.match(list.text,/核价/);
  assert.match((await f.run()).text,/核价.*重试/);
  untouched(f);
  f.mode='ok';
  f.urls=[];
  await Promise.all([f.run(),f.run()]);
  assert.equal(f.urls.filter(x=>x==='/v1/towns/demo').length,1);
  wageRequest(f,'start');
  const saved=JSON.parse(readFileSync(join(f.dataDir,'life-state.json')));
  assert.equal(saved.activity.workPay,359);
  assert.equal(saved.money.ownCash,4994);
  f.mode='down';
  f.clock.at=T+301*60000;
  await f.run({action:'list'});
  assert.equal(f.w.state.money.ownCash,5353);
  assert.deepEqual(readLedgerV2(f.dataDir).map(e=>e.ownDelta),[-6,359]);
});

test('无实例旧服、真实空加成、热读失败及 304，均按可核实的数据接班',async t=>{
  for (const mode of ['legacy','empty','down','304']) await t.test(mode,async t=>{
    const f=await setup(t,mode==='legacy'?'legacy':'ok');
    f.mode=mode;
    if(mode==='empty'){f.buffs={};++f.meta;}
    await f.refresh();
    f.urls=[];
    await f.run();
    assert.equal(f.w.state.activity?.workPay,mode==='empty'?299:359);
    if(mode==='legacy') assert.ok(f.urls.includes('/v1/towns/demo'));
  });
});
test('无详情、字段缺失、街道不符、目录与详情不符、实例跨次变化时不降价',async t=>{
  for (const mode of ['down','304','missing','street','directory','mismatch','changed']) await t.test(mode,async t=>{
    const f=await setup(t,'down');
    f.mode=mode;
    assert.match((await f.run()).text,/核价/);
    untouched(f);
  });
});
test('同号同版本重建不能沿用原街道，旧凭据不能仅靠 304 延续',async t=>{
  const f=await setup(t);
  f.instance=ids[1];
  f.work=15;
  f.mode='304';
  await f.refresh();
  assert.match((await f.run()).text,/核价/);
  untouched(f);
  f.mode='ok';
  const r=await f.run();
  assert.match(r.text,/413 元/);
  assert.equal(f.w.state.activity.workStreetMods.work,15);
});
test('沿用常做岗和学院值守新班同样保护，兼职与已锁工单不重算',async t=>{
  const f=await setup(t,'down');
  const s=f.w.state;
  Object.assign(s.job,{what:'厨房帮工',id:'chef_helper'});
  assert.match((await f.run({})).text,/核价/);
  f.w.opts.cfg.dlcCareerAcademyEnabled=true;
  s.dlcCareer=freshDlcCareerState(T);
  s.dlcCareer.certs.cooking={level:'senior',status:'formal',obtainedAtMs:T-86400000,expiresAtMs:T+30*86400000,retakesLeft:0};
  const duty=()=>f.call('life_career',{action:'start_shift',major:'cooking',shiftId:'cooking-core-duty'});
  assert.match((await duty()).text,/核价/);
  untouched(f);
  f.mode='ok';
  const result=await duty();
  assert.equal(f.w.state.dlcCareer.activeShift?.townPayMultSnapshot,1.2,result.text);
});

test('单机和确实无城不新增核价请求，保留正常工资', async t=>{
  for(const mode of ['solo','no-town']) await t.test(mode, async t=>{
    const f=await setup(t,'down');
    if(mode==='solo') f.w.opts.cfg.hubUrl='';
    else {
      f.w.state.hubTownId=f.w.hubTownId=f.w.opts.cfg.hubTownId='';
      f.w.state.hubJoinedKey='';
    }
    const result=await f.run();
    assert.equal(f.w.state.activity?.workPay,299,result.text);
    assert.equal(f.urls.length,0);
  });
});

test('有效期内只核一次目录，超期、同号重建和降版不能沿用旧凭据',async t=>{
  for (const mode of ['fresh','expired','rebuilt','rollback']) await t.test(mode,async t=>{
    const f=await setup(t);
    if(mode==='expired'){f.w.townPayCache.at-=16*60000;f.mode='304';}
    if(mode==='rebuilt'){f.instance=ids[1];f.buffs={};}
    if(mode==='rollback'){f.meta=2;await f.refresh();f.meta=1;}
    await f.run();
    if(mode==='fresh'){
      assert.deepEqual(f.urls,['/v1/towns',bank]);
      assert.equal(f.w.state.activity.workPay,359);
      started(f,359,['/v1/core/pets/me','/v1/towns']);
    } else if(mode==='rebuilt'){
      assert.deepEqual(f.urls,['/v1/towns','/v1/towns/demo','/v1/towns',bank]);
      assert.equal(f.w.state.activity.workPay,299);
      started(f,299,['/v1/core/pets/me','/v1/towns','/v1/towns/demo','/v1/core/pets/me','/v1/towns']);
    } else untouched(f);
  });
});

test('只看工资和降价待重选都不登记',async t=>{
  const f=await setup(t);
  await f.run({action:'list',what:'chef_helper'});
  assert.deepEqual(f.requests,[]);
  untouched(f);
  f.instance=ids[1];f.buffs={};
  assert.match((await f.run()).text,/359 元降至 299 元.*未接班/);
  assert.deepEqual(f.urls,['/v1/towns','/v1/towns/demo','/v1/towns']);
  untouched(f);
});

test('单岗额度浏览只预览，不登记、不扣料',async t=>{
  const f=await setup(t);
  await f.run({action:'list',job_id:'chef_helper'});
  assert.deepEqual(f.requests,['POST '+bank]);
  const {saved,ledger}=wageRequest(f,'preview');
  assert.equal(saved.activity,null);
  assert.deepEqual(ledger,[]);
  assert.equal(f.w.state.activity,null);
  assert.equal(f.w.state.whale?.wages?.length??0,0);
  assert.equal(f.w.state.money.ownCash,5000);
  assert.equal(f.w.state.money.allowanceCash,555);
  assert.deepEqual(readLedgerV2(f.dataDir),[]);
});

test('总服拒核只影响额度，本地仍锁价开工且不重复登记',async t=>{
  const f=await setup(t);
  f.deny=true;
  assert.match((await f.run()).text,/直发鲸未核定，本地工资照常结算/);
  started(f,359,['/v1/core/pets/me','/v1/towns']);
  assert.equal(f.w.state.activity.workPay,359);
  assert.deepEqual(f.w.state.whale.wages,[]);
});
