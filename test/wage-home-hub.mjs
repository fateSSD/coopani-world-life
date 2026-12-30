import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { setup } from './wage-r3-fixture.mjs';

test('Journey 发行包居家、驻留和心跳，接班与完工两次核对',async t=>{
  const h=await setup(t);
  const {before,pool,events,api,home,advance,minute,day,now,url,call,info,work,acad,ready,create,reopen,cash,rows,read,wages,report,drain}=h;
  const load=file=>import(pathToFileURL(join(process.env.WAGE_JOURNEY,'src',file+'.ts')));
  const {JourneyWorld}=await load('world');
  const {initialState}=await load('state');
  const {JOURNEY_DEFAULTS}=await load('config');
  const resident='lanzhou', job='craft-unlicensed-odd';
  const trip=(name,city)=>{
    const st=initialState(resident);
    if(city)Object.assign(st,{phase:'staying',hereId:city,tripId:randomUUID(),tripHomeId:resident,
      tripVisited:[city],everVisited:[city],tripStartedAt:new Date(now()-3600000).toISOString(),stayStartedAt:new Date(now()).toISOString()});
    writeFileSync(join(home,name,'state.json'),JSON.stringify(st));
  };
  const boot=async(w,name)=>{
    const cfg={...JOURNEY_DEFAULTS(),homeCity:'兰州',enabled:true,hubUrl:url,updateNoticeEnabled:false,
      memoryDir:join(home,name,'memory'),moneyEnabled:false,askBeforeDepart:true};
    const j=new JourneyWorld({dataDir:join(home,name),cfg,botName:'合成验收',now:()=>new Date(now()),nowPlaying:()=>null});
    await j.start(w.host);
    await drain();
    assert.equal(j.hubAuth?.petId,w.hubAuth.petId);
    return j;
  };
  const back=async j=>{
    const res=await call(j,'journey_return_home',{mode:'instant',reason:'done'});
    await drain();
    assert.equal(j.st.phase,'home',res.text);
    assert.equal(j.st.hereId,resident);
    return res.text;
  };
  const snapshot=async(w,name,step,text='')=>{
    await drain();
    const f=read(name,'journey-public.json');
    const {rows:[s]}=await pool.query(`SELECT p.city_id AS presence,p.updated_at AS "presenceAt",
      e.payload_json->>'phase' AS phase,e.payload_json->>'cityId' AS city,e.payload_json->>'homeId' AS home,
      e.updated_at AS "profileAt",round(extract(epoch FROM statement_timestamp()-e.updated_at),3) AS "extAge",
      e.updated_at>p.updated_at AS newer FROM pets a LEFT JOIN pet_ext_profiles e ON e.pet_id=a.id AND e.ext_id='journey'
      LEFT JOIN journey_presence p ON p.pet_id=a.id WHERE a.id=$1`,[w.hubAuth.petId]);
    const record={name,step,utc:new Date(now()).toISOString(),local:f.phase,localCity:f.city?.id,
      age:(now()-Date.parse(f.updatedAt))/1000,...s,own:cash(w),shifts:(await rows(w)).map(r=>r.status),text};
    report('places',record);
    return record;
  };
  const preview=(w,role)=>role==='porter'?call(w,'life_work',{action:'list',job_id:role}):call(w,'life_career',{action:'board',major:'craft',shiftId:job});
  const start=(w,role)=>role==='porter'?work(w,role):acad(w);
  const run=async(w,name,role)=>{
    const offer=await preview(w,role);
    const opened=await start(w,role);
    await snapshot(w,name,'open',offer.text.split('\n').filter(l=>/总服|购汇/.test(l)).join('\n')+' '+opened.text.split('\n').at(-1));
    return opened.text;
  };
  for(const role of ['porter','academy']){
    const name='return-'+role;
    const w=await create(name);
    trip(name,'beijing');
    let j=await boot(w,name);
    const away=await snapshot(w,name,'before-return');
    assert.equal(away.presence,'beijing');
    const homeText=await back(j);
    const current=await snapshot(w,name,'return',homeText);
    assert.deepEqual([current.presence,current.phase,current.city,current.newer],['beijing','home',resident,true]);
    await j.stop();
    j=await boot(w,name);
    await snapshot(w,name,'restart');
    await run(w,name,role);
    advance(role==='porter'?239:89);
    await j.tick();
    await drain();
    advance(1);
    const done=await info(w);
    const end=await snapshot(w,name,'finished',done.text);
    assert.equal(cash(w),role==='porter'?1612:1542.75);
    assert.equal(done.wageCents,before?0:role==='porter'?11200:3574);
    await j.stop();
    t.diagnostic(name+' '+end.phase+' '+end.presence+' '+cash(w)+' '+done.wageCents);
    advance(day);
  }
  const ageProfile=async(w,seconds)=>{
    const r=await pool.query(`UPDATE pet_ext_profiles SET updated_at=statement_timestamp()-$2*interval '1 second'
       WHERE pet_id=$1 AND ext_id='journey'`,[w.hubAuth.petId,seconds===600?599.25:seconds]);
    assert.equal(r.rowCount,1);
  };
  const push=async j=>{await j.tick();await drain()};
  const span=async(j,ticking,seconds)=>{
    let passed=0;
    for(;ticking&&passed+60<=seconds;passed+=60){advance(1);await push(j)}
    if(seconds>passed)advance((seconds-passed)/60);
  };
  const replay=async(w,p,action)=>{
    const {key,petId,street,townId,jobId}=p;
    const res=await api(w.hubAuth,'whale-bank/work',{key,petId,street,townId,jobId,action});
    const raw=await res.json();
    return raw.data?.status??raw.error?.code;
  };
  for(const role of ['porter','academy'])for(const at of ['open','finish'])for(const ticking of [true,false]){
    for(const seconds of ticking?[600,601,899,900]:[600,601,900]){
      advance(day);
      const name=[ticking?'tick':'off',seconds,role,at].join('-');
      let w=await create(name);
      trip(name);
      const j=await boot(w,name);
      const length=role==='porter'?240:90;
      if(at==='finish'){
        await run(w,name,role);
        assert.equal((await rows(w))[0].status,'working');
        advance(length-seconds/60);
        await push(j);
      }
      const sent=()=>events.filter(e=>e.path.endsWith('/ext/journey')).length;
      const count=sent();
      await ageProfile(w,seconds);
      await span(j,ticking,seconds);
      const seen=await snapshot(w,name,at+'-check');
      assert.equal(sent()-count,ticking&&seconds===900?1:0,name);
      const localOk=ticking||seconds<=600;
      const blind=ticking&&seconds>600&&seconds<900;
      const qualifies=localOk&&(!before||!blind);
      if(at==='open'){
        if(seconds===900){
          const beforeCalls=events.length;
          const firstList=await preview(w,role);
          const countCalls=()=>events.slice(beforeCalls).filter(e=>e.action==='preview').length;
          const initial=countCalls();
          assert.match(firstList.text,/工资待核价/);
          assert.equal(initial,0);
          const reloaded=await w.panelInvoke('now','reloadTown',[{refreshView:true}]);
          assert.equal(reloaded.ok,true);
          const secondList=await preview(w,role);
          const reloadCount=countCalls();
          assert.equal(reloadCount,ticking?1:0);
          assert.match(secondList.text,ticking?/预计完班可核/:/失鲜/);
          const opened=await start(w,role);
          const tip=out=>out.text.split('\n').filter(l=>/工资待核价|购汇|已登记|失鲜|预计完班可核/.test(l)).join(' ');
          report('reload',{name,first:tip(firstList),initial,reloaded:tip(secondList),reloadCount,opened:tip(opened),
            registered:(await rows(w))[0]?.status??'-'});
        }else await run(w,name,role);
        assert.equal((await rows(w))[0]?.status==='working',qualifies,name);
        if(blind){advance((900-seconds)/60);await push(j)}
        advance(length-1-(blind?(900-seconds)/60:0));
        await push(j);
        advance(1);
      }
      const p=wages(name)[0];
      const first=await info(w);
      const expected=role==='porter'?11200:3574;
      const step=await snapshot(w,name,'finish-initial',first.text.split('\n').find(l=>l.includes('购汇额度')||l.includes('已核可兑')));
      const pending=!before&&blind&&at==='finish';
      if(pending){
        assert.equal(first.wageCents,0);
        assert.deepEqual(step.shifts,['working']);
        assert.equal(await replay(w,p,'finish'),'WAGE_HOME_PENDING');
        assert.equal(await replay(w,p,'lookup'),'working');
        const status=await call(w,'life_work',{action:'wage_status'});
        assert.equal(status.slot.key,p.key);
        assert.match(status.text,/居家/);
        w=await reopen(name);
        assert.equal((await info(w)).wageCents,0);
        advance((900-seconds)/60);await push(j);
        w=await reopen(name);
      }
      const done=await info(w);
      const state=(await rows(w))[0]?.status;
      const retry=p?await replay(w,p,'finish'):'-';
      if(p)assert.equal(retry,state);
      const final=await info(w);
      assert.match(final.text,qualifies?(role==='porter'?/实际可兑 ¥100 → 100 鲸/:/实际可兑 ¥35.74 → 35.74 鲸/):/实际可兑 ¥0 → 0 鲸/);
      assert.equal(done.wageCents,qualifies?expected:0,name+' '+done.text);
      assert.equal(final.wageCents,done.wageCents);
      assert.equal(cash(w),role==='porter'?1612:1542.75);
      assert.notEqual(state,'working');
      assert.equal(wages(name).length,0);
      report('windows',{name,localSec:seen.age,extSec:seen.extAge,first:step.shifts,firstCents:first.wageCents,
        pending,status:state??'-',retry,cash:cash(w),verified:done.wageCents,
        available:final.text.match(/实际可兑 [^。]+/)?.[0]});
      await j.stop();
    }
  }
  t.diagnostic('两岗开班与结班，实包 tick 600/601/899/900 及停更 600/601/900 共 28 组。');
  const post=async(w,phase='home',cityId=resident)=>{
    const payload={phase,cityId,homeId:resident,legToId:phase==='traveling'?'chengdu':null,legArriveAt:null,returning:false};
    const res=await api(w.hubAuth,'core/pets/me/ext/journey',{schemaVer:1,payload},undefined,randomUUID(),'PUT');
    assert.equal(res.status,200);
  };
  const presence=async w=>assert.equal((await api(w.hubAuth,'journey/presence',{cityId:'beijing',slot:'morning'})).status,200);
  const probe=async(w,role,action='preview')=>{
    const {petId}=w.hubAuth;
    const cmd={action,key:randomUUID(),jobId:role==='porter'?role:job,petId,street:w.state.street,townId:w.state.hubTownId};
    const result=await (await api(w.hubAuth,'whale-bank/work',cmd)).json();
    return result.data?.status??result.error?.code;
  };
  const name='travel-again';
  advance(2*day);
  const traveler=await create(name);
  trip(name,'beijing');
  let j=await boot(traveler,name);
  const checkTrip=async(step,phase,stay,allowed)=>{
    const result=await probe(traveler,'porter');
    const s=await snapshot(traveler,name,step,result);
    assert.deepEqual([s.phase,s.presence,result],[phase,stay,allowed&&!before?'preview':'WAGE_UNVERIFIED'],step);
  };
  await checkTrip('stay','staying','beijing',false);
  await back(j);
  await checkTrip('return','home','beijing',true);
  await j.stop();j=await boot(traveler,name);
  await checkTrip('restart','home','beijing',true);
  advance(4*day);await push(j);
  const depart=await call(j,'journey_go_to',{city:'成都',when:'now',mode:'火车'});
  await drain();
  assert.equal(j.st.phase,'traveling',depart.text);
  await checkTrip('depart','traveling','beijing',false);
  const ride=(Date.parse(j.st.leg.arriveAt)-now())/minute;
  assert.ok(ride>0);
  advance(ride+1);await push(j);
  await checkTrip('arrive','staying','chengdu',false);
  await back(j);
  await checkTrip('again-home','home','chengdu',true);
  await j.stop();j=await boot(traveler,name);
  await checkTrip('second-restart','home','chengdu',true);
  await j.stop();
  t.diagnostic('实包北京驻留 → 兰州回家 → 重开 → 在途 → 成都驻留 → 回家 → 重开，分别核对总服预览。');
  if(before)return;
  // 不提供本地 Journey 文件，单独验总服能看见的反证和先后顺序。各用例使用新身份。
  for(const role of ['porter','academy'])for(const scenario of [
    'none','presence-only','new-stay','tie','bad-home','old-away-601','old-away-1801','stopped','stale-home','waiting-late',
    'waiting-away','waiting-interrupted','waiting-midnight','missing','missing-return','newer-stay-return','away-return','travel-return',
    'away','travel','unconfirmed-return','no-next','known-home']){
    advance(2*day);
    const id=scenario+'-'+role;
    const w=await create(id);
    const length=role==='porter'?240:90;
    if(scenario==='waiting-midnight'){
      const start=new Date(now()+day*minute);
      start.setUTCHours(15,59,0,0);
      h.date(new Date(start.getTime()-length*minute).toISOString());
      ready(w);
      await w.refreshTownInfo(w.stateGeneration,{force:true});
    }
    if(scenario==='presence-only'||scenario==='unconfirmed-return')await presence(w);
    if(scenario.startsWith('old-away')){
      await post(w,'staying','beijing');
      await ageProfile(w,Number(scenario.split('-').at(-1)));
    } else if(scenario==='bad-home')await post(w,'home','beijing');
    else if(!['none','presence-only'].includes(scenario))await post(w);
    if(scenario==='new-stay'||scenario==='tie')await presence(w);
    if(scenario==='tie')await pool.query(`UPDATE journey_presence SET updated_at=(SELECT updated_at FROM pet_ext_profiles
      WHERE pet_id=$1 AND ext_id='journey') WHERE pet_id=$1`,[w.hubAuth.petId]);
    if(scenario==='stopped')await ageProfile(w,961);
    const quoted=await probe(w,role);
    const list=await preview(w,role);
    const result=await start(w,role);
    const p=wages(id)[0];
    const denied=['presence-only','new-stay','tie','bad-home','old-away-601','old-away-1801','stopped'].includes(scenario);
    assert.equal(quoted,denied?'WAGE_UNVERIFIED':'preview',id);
    assert.equal(!!p,!denied,id+' '+result.text);
    advance(length);
    if(scenario.startsWith('waiting-'))await ageProfile(w,601);
    if(scenario==='stale-home')await ageProfile(w,961);
    if(scenario.startsWith('missing')){
      await pool.query("DELETE FROM pet_ext_profiles WHERE pet_id=$1 AND ext_id='journey'",[w.hubAuth.petId]);
      if(scenario==='missing-return')await post(w);
    }
    if(scenario==='newer-stay-return'){await presence(w);await post(w)}
    if(scenario.startsWith('travel'))await post(w,'traveling');
    if(scenario.startsWith('away'))await post(w,'staying','beijing');
    if(scenario==='away-return'||scenario==='travel-return')await post(w);
    if(scenario==='no-next')await ageProfile(w,901);
    const first=await info(w);
    const waiting=scenario.startsWith('waiting-')||scenario==='unconfirmed-return'||scenario==='no-next';
    if(waiting){
      assert.equal(first.wageCents,0);
      assert.equal(await replay(w,p,'finish'),'WAGE_HOME_PENDING');
      assert.equal(await replay(w,p,'lookup'),'working');
      if(scenario==='waiting-midnight'){
        advance(2);
        assert.equal(await probe(w,role,'start'),'WAGE_BUSY');
        await post(w);
        const repeated=await Promise.all([replay(w,p,'finish'),replay(w,p,'finish')]);
        assert.deepEqual(repeated,['paid','paid']);
      }else if(scenario==='waiting-away'||scenario==='waiting-interrupted'){
        await post(w,'traveling');
        if(scenario==='waiting-interrupted')await post(w);
      }else{
        await ageProfile(w,961);
        if(scenario==='waiting-late')await post(w);
      }
    }
    const final=await info(w);
    const expected=['none','known-home','waiting-midnight'].includes(scenario)?role==='porter'?11200:3574:0;
    assert.equal(final.wageCents,expected,id+' '+final.text);
    const state=(await rows(w))[0]?.status??'-';
    assert.equal(state,denied?'-':expected?'paid':'left',id);
    assert.equal(cash(w),role==='porter'?1612:1542.75);
    if(p)assert.equal(await replay(w,p,'finish'),state);
    const verified=(await info(w)).wageCents;
    assert.equal(verified,expected);
    if(scenario==='waiting-midnight')assert.equal((await call(w,'life_work',{action:'wage_status'})).slot.status,'free');
    if(scenario==='known-home'){
      advance(day);
      await pool.query("DELETE FROM pet_ext_profiles WHERE pet_id=$1 AND ext_id='journey'",[w.hubAuth.petId]);
      const missing=await probe(w,role);
      assert.equal(missing,'WAGE_UNVERIFIED');
      await post(w);
      assert.equal(await probe(w,role),'preview');
      report('history',{id,missing,renewed:'preview'});
    }
    report('conflicts',{id,quoted,tool:list.text.split('\n').filter(l=>/总服|购汇|待核价/.test(l)).join(' '),
      opened:result.text.split('\n').at(-1),first:first.wageCents,waiting,state,own:cash(w),verified});
  }
  t.diagnostic('两岗各 23 组独立总服对照，含跨日待确认、重复完班、出行再回家、档案消失、超时和不同到达顺序。');
});
