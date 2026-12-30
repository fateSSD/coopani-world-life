import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup } from './wage-r3-fixture.mjs';

test('旧端领薪、只保存、撤班与正常跨日分开核对',async t=>{
  const {before,events,advance,date,day,now,Old,call,info,work,ready,create,reopen,cash,rows,wages,ledger,report,label,mask,useB}=await setup(t);
  const status=w=>call(w,'life_work',{action:'wage_status'});
  const end=(w,shift_key,confirm=true)=>call(w,'life_work',{action:'cancel_record',shift_key,confirm});
  const preview=w=>call(w,'life_work',{action:'list',job_id:'flyer'});
  const state=async(w,name,step,text='')=>{
    const payments=ledger(name).filter(l=>l.source==='life_work');
    report('local',{name,step,utc:new Date(now()).toISOString(),cash:cash(w),allowance:w.state.money.allowanceCash,activity:w.state.activity?.from,
      proofs:wages(name).map(p=>[label(p.key),p.stage,p.localId,p.localCents??null,p.netCents]),payments,
      server:(await rows(w)).map(s=>[label(s.shift_key),s.job_id,s.status,Number(s.net_cents)]),text:mask(text)});
  };
  for(const name of ['paid-old','save-only','cancel10','cancel35','busy']){
    if(name!=='paid-old')advance(day);
    let w=await create(name);
    const base=events.length;
    const start=await work(w);
    assert.match(start.text,/总服已登记/);
    const p=wages(name)[0];
    assert.equal(p.localId,w.state.activity.from);
    assert.equal(p.key,(await rows(w))[0].shift_key);
    await state(w,name,'start',start.text);
    advance(10);
    const old=await reopen(name,Old);
    await info(old);
    if(name.startsWith('cancel')){
      if(name==='cancel35')advance(25);
      await call(old,'life_act',{kind:'cancel'});
      assert.equal(cash(old),name==='cancel10'?1500:1512);
    } else if(name!=='save-only'){
      advance(180);
      await info(old);
      assert.equal(cash(old),1600);
    }
    await state(old,name,'legacy');
    assert.equal(wages(name)[0].key,p.key);
    assert.equal(wages(name)[0].stage,'open');
    assert.equal(wages(name)[0].localCents,undefined);
    w=await reopen(name);
    if(name==='save-only')advance(180);
    const first=await info(w);
    const second=await info(w);
    await state(w,name,'upgraded',second.text);
    const paid=name==='save-only';
    assert.equal(first.wageCents,paid?10000:0);
    assert.equal(second.wageCents,first.wageCents);
    assert.equal(cash(w),name.startsWith('cancel')?cash(old):1600);
    assert.equal((await rows(w))[0].status,paid?'paid':'working');
    if(paid){
      assert.equal(events.slice(base).filter(e=>e.action==='finish').length,1);
      assert.equal(wages(name).length,0);
      t.diagnostic('只保存后升回，由新端结班 100 元，原键完工一次。');
      continue;
    }
    assert.ok(!events.slice(base).some(e=>e.action==='finish'||e.action==='cancel'));
    if(name==='paid-old')assert.deepEqual(events.slice(base).map(e=>e.action),['start','read','read','read','read']);
    const check=await status(w);
    await state(w,name,'inspect',check.text);
    assert.ok(check.text.includes(p.key));
    assert.equal(check.slot.status,'working');
    assert.match((await end(w,p.key,false)).text,/未操作/);
    assert.match((await end(w,randomUUID())).text,/未操作/);
    if(!before){
      assert.match(check.text,/旧版.*不能补核/);
      assert.match(check.text,/跨日/);
      assert.match(second.text,/不能补核/);
    }
    if(!name.startsWith('cancel')){
      advance(day-190);
      ready(w);
      await w.refreshTownInfo(w.stateGeneration,{force:true});
      const offer=await preview(w);
      await state(w,name,'next-preview',offer.text.split('\n').filter(l=>/总服|购汇/.test(l)).join('\n'));
      assert.match(offer.text,/未结班次/);
      if(!before)assert.match(offer.text,/wage_status/);
      if(name==='busy'){
        const next=await work(w);
        assert.match(next.text,/未结班次/);
        if(!before)assert.match(next.text,/wage_status/);
        advance(190);
        assert.equal((await info(w)).wageCents,0);
        assert.equal(cash(w),1701);
        await state(w,name,'second-local-only',next.text);
      }
    }
    assert.deepEqual((await rows(w)).map(s=>s.status),['working']);
    assert.ok(!events.slice(base).some(e=>e.action==='finish'||e.action==='cancel'));
    const was=cash(w);
    const ack=await end(w,p.key);
    const early=name==='cancel10';
    assert.equal(ack.status,early?'cancelled':'left',ack.text);
    assert.match((await end(w,p.key)).text,/未操作/);
    w=await reopen(name);
    const after=await info(w);
    await state(w,name,'closed',ack.text+' '+after.text);
    assert.equal(cash(w),was);
    assert.equal(wages(name).length,0);
    assert.equal(after.wageCents,0);
    assert.equal((await status(w)).slot.status,name==='cancel35'?'left':'free');
    if(name!=='busy')assert.equal(/总服已登记，完班可核/.test(after.text),before);
    t.diagnostic(name+' '+mask(check.text)+' '+ack.status+' 本地 '+cash(w)+' 核 '+after.wageCents);
    if(name==='paid-old'||early){
      await w.refreshTownInfo(w.stateGeneration,{force:true});
      assert.match((await work(w)).text,/总服已登记/);
      advance(181);
      assert.equal((await info(w)).wageCents,10000);
      assert.equal(cash(w),was+(early?100:101));
      await state(w,name,'fresh-paid');
    }
  }
  date('2027-03-15T15:20:00Z');
  const name='cross-day';
  const a=await create(name);
  await work(a);
  const key=wages(name)[0].key;
  advance(60);
  const active=await reopen(name);
  const read=await status(active);
  assert.equal(read.slot.key,key);
  assert.match((await end(active,key)).text,/未操作/);
  if(!before)assert.match(read.text,/本机仍在/);
  await state(active,name,'active',read.text);
  useB(true);
  const peer=await create('second',active.hubAuth);
  const other=await status(peer);
  assert.equal(other.slot.key,key);
  if(!before)assert.match(other.text,/其他设备/);
  assert.match((await end(peer,key,false)).text,/未操作/);
  await state(peer,'second','other',other.text);
  const outsider=await create('stranger');
  assert.match((await end(outsider,key)).text,/未操作/);
  assert.ok(!(await status(outsider)).text.includes(key));
  assert.deepEqual((await rows(active)).map(s=>s.status),['working']);
  useB(false);
  advance(121);
  assert.equal((await info(active)).wageCents,10000);
  assert.equal(cash(active),1600);
  await state(active,name,'cross-finished');
  assert.equal((await status(active)).slot.status,'free');
  t.diagnostic('正常跨日原班保留，同人另一设备只读，原端完班核 100 元。');
});
