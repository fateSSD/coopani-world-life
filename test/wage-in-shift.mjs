import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { setup } from './wage-r3-fixture.mjs';

test('在班推进、只读浏览与旅程反证，按原键对照本机和总服', async t => {
  const {before,pool,api,home,advance,date,minute,day,now,url,call,info,work,acad,create,reopen,
    cash,rows,read,wages,ledger,report,label,mask,drain,useB,events}=await setup(t);
  const mod=file=>import(pathToFileURL(join(process.env.WAGE_JOURNEY,'src',file+'.ts')));
  const {JourneyWorld}=await mod('world');
  const {initialState}=await mod('state');
  const {JOURNEY_DEFAULTS}=await mod('config');
  const {writeHubAuthAtomic,readHubAuth}=await mod('hub-client');
  const transport=globalThis.fetch;
  let ctx,journey,host;
  t.after(async()=>{await journey?.stop()});
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    if(ctx?.blockTrip && input.endsWith('/ext/journey') && init.method==='PUT'){
      ctx.dropped++;
      throw new Error('synthetic Journey uplink offline');
    }
    if(!input.endsWith('/work') || !init?.body)return transport(input,init);
    const {action,key}=JSON.parse(init.body);
    const {name}=ctx;
    const proof=wages(name).find(p=>p.key===key);
    const e={name,action,key:label(key),stage:proof?.stage,seen:proof?.hasJourney,reason:proof?.reason,
      own:read(name).money.ownCash,hasFile:existsSync(join(home,name,'journey-public.json'))};
    assert.ok(proof, name+' disk key on dispatch');
    const res=await transport(input,init);
    e.result=(await res.clone().json()).data?.status;
    ctx.wire.push(e);
    report('wire',e);
    return res;
  });
  const boot=async(name,auth)=>{
    const dir=join(home,name);
    mkdirSync(dir,{recursive:true});
    if(!existsSync(join(dir,'state.json')))writeFileSync(join(dir,'state.json'),JSON.stringify(initialState('lanzhou')));
    if(!existsSync(join(dir,'coopanion-hub-auth.json')))writeHubAuthAtomic(dir,auth);
    const cfg={...JOURNEY_DEFAULTS(),homeCity:'兰州',enabled:true,hubUrl:url,updateNoticeEnabled:false,
      memoryDir:join(dir,'memory'),moneyEnabled:false,askBeforeDepart:true};
    journey=new JourneyWorld({dataDir:dir,cfg,botName:'合成验收',now:()=>new Date(now()),nowPlaying:()=>null});
    await journey.start(host);
    await drain();
    assert.equal(journey.hubAuth.petId,auth.petId);
  };
  const cases=[
    'mid-missing','mid-keep','mid-only','start-missing','list-missing','reopen-missing','reopen-keep','absent',
    'read-only','snapshot','list-zero','never-read','unknown-view','stale-view','other-person','other-disk','other-hub',
    'away','away-offline','missing-restored','mapped-conflict','other-order','other-job',
    'no-shared-auth','unknown-owner','switched-hub','disabled-view','other-away','prestart-view','dlc-off',
  ];
  const changed=['mid-missing','mid-only','list-missing','reopen-missing','away-offline','missing-restored','mapped-conflict'];
  for(const scenario of cases)for(const role of ['porter','academy']){
    const name=scenario+'-'+role;
    ctx={name,wire:[],dropped:0};
    useB(false);
    const dir=join(home,name),file=join(dir,'journey-public.json');
    const duration=role==='porter'?240:90, net=role==='porter'?11200:3574;
    const startTime=new Date(now()+day*minute);
    startTime.setUTCHours(1,0,0,0);
    date(startTime.toISOString());
    let w=await create(name);
    host=w.host;
    const owner=w.hubAuth;
    const other=['other-person','other-disk','other-away'].includes(scenario)?await create(name+'-other'):null;
    if(scenario==='start-missing'){await boot(name,owner);await journey.stop()}
    const start=role==='porter'?await work(w,role):await acad(w);
    assert.match(start.text,/总服已登记/,name+' '+start.text);
    const [p]=wages(name),{key,petId,jobId,street,townId}=p;
    assert.equal(p.petId,owner.petId);
    assert.equal(p.netCents,net);
    const proof=()=>wages(name).find(x=>x.key===key);
    const point=async step=>{
      await drain();
      const [db]=(await pool.query(`SELECT s.status,s.shift_key,s.terms->'hasJourney' AS seen,
        s.terms->'journeyInterrupted' AS interrupted, e.payload_json->>'phase' phase,
        (CASE WHEN s.status='paid' THEN s.net_cents ELSE 0 END)::int AS quota,
        (SELECT balance_cents::int FROM whale_accounts WHERE pet_id=s.pet_id) whale,
        (SELECT count(*)::int FROM wage_purchases WHERE pet_id=s.pet_id) orders
        FROM wage_shifts s LEFT JOIN pet_ext_profiles e ON e.pet_id=s.pet_id AND e.ext_id='journey'
        WHERE s.pet_id=$1`,[petId])).rows;
      const r=proof();
      assert.equal(db.shift_key,key);
      const shared=readHubAuth(dir);
      const event={name,step,key:label(key),stage:r?.stage,seen:r?.hasJourney,reason:r?.reason,own:cash(w),
        time:new Date(now()).toISOString(),saved:read(name).updatedAt,hasFile:existsSync(file),
        owner:w.hubAuth?.petId===petId && w.activeHubUrl()===p.hubUrl,shared:shared?.petId===petId && shared?.hubUrl===p.hubUrl,
        status:db.status,pgSeen:db.seen,pgPhase:db.phase,interrupted:db.interrupted,quota:db.quota,whale:db.whale,orders:db.orders};
      report('points',event);
      return event;
    };
    const opened=await point('open');
    const list=()=>call(w,'life_work',{action:'list'});
    const check=()=>call(w,'life_work',{action:'wage_status'});
    const tick=async()=>{w.lastTickMs=60000;await w.tick();await drain()};
    const trace=[];
    const original=w.advanceWithWork.bind(w);
    w.advanceWithWork=(at,ext)=>{
      const j=w.journey;
      const result=original(at,ext);
      const event={name,elapsed:result.hours,installed:j.installed,readState:j.readState,phase:j.phase,
        fresh:j.locationFresh,stale:j.clockStale,home:ext.strictHome,inTrip:ext.inTrip,seen:w.state.whale.wages?.find(x=>x.key===key)?.hasJourney};
      trace.push(event);
      report('progress',event);
      return result;
    };
    const left=scenario==='prestart-view'?duration-2:3;
    const paused=scenario==='dlc-off'&&role==='academy';
    const changes=scenario==='dlc-off'?!paused:changed.includes(scenario);
    if(scenario==='dlc-off'){
      advance(duration-4);
      w.cfg.dlcCareerAcademyEnabled=false;
      await list();
      advance(1);
    }else advance(duration-left);
    if(scenario==='list-zero')await list();
    if(other)writeHubAuthAtomic(dir,other.hubAuth);
    if(scenario==='other-person'||scenario==='other-away')w.hubAuth=other.hubAuth;
    if(scenario!=='absent'){
      await boot(name,other?.hubAuth??owner);
      if(scenario.startsWith('away')||scenario==='other-away'){
        ctx.blockTrip=scenario==='away-offline';
        const reply=await call(journey,'journey_go_to',{city:'成都',when:'now',mode:'火车'});
        await drain();
        assert.equal(journey.st.phase,'traveling',reply.text);
      }else await journey.stop();
    }
    if(scenario==='other-hub')writeHubAuthAtomic(dir,{...owner,hubUrl:'https://other.invalid'});
    if(scenario==='switched-hub')w.cfg.hubUrl='https://other.invalid';
    if(scenario==='unknown-owner')w.hubAuth=null;
    if(scenario==='no-shared-auth')renameSync(join(dir,'coopanion-hub-auth.json'),join(dir,'auth-held'));
    if(scenario==='unknown-view')writeFileSync(file,'{}');
    if(['stale-view','disabled-view','mapped-conflict','prestart-view'].includes(scenario)){
      const j=read(name,'journey-public.json');
      if(scenario==='stale-view')j.updatedAt=new Date(now()-661000).toISOString();
      else if(scenario==='disabled-view')j.enabled=false;
      else if(scenario==='prestart-view')j.updatedAt=j.clock.worldNow=new Date(startTime.getTime()-60000).toISOString();
      else{j.home.id=j.city.id='beijing';j.home.name=j.city.name='北京'}
      writeFileSync(file,JSON.stringify(j));
    }
    if(scenario==='other-order')w.state.whale.wages[0].localId='unmatched';
    if(scenario==='other-job')w.state.whale.wages[0].jobId='unmatched';
    const wireBefore=ctx.wire.length;
    if(scenario==='read-only')await check();
    else if(scenario==='snapshot')w.panelSnapshot(new Date(now()));
    else if(scenario.startsWith('list-')||other||['other-hub','switched-hub','unknown-owner','no-shared-auth'].includes(scenario))await list();
    else if(scenario!=='never-read')await tick();
    const mid=await point('during');
    const midTrace=trace.at(-1);
    if(['other-order','other-job'].includes(scenario)){
      Object.assign(w.state.whale.wages[0],{localId:p.localId,jobId:p.jobId});
      w.persistState();
    }
    assert.equal(ctx.wire.length,wireBefore);
    assert.equal(mid.status,'working');
    assert.equal(mid.quota,0);
    if(scenario==='snapshot')assert.equal(w.journey.installed,true);
    if(['read-only','snapshot','never-read'].includes(scenario))assert.equal(trace.length,0);
    else if(scenario==='list-zero')assert.equal(trace.at(-1).elapsed,0);
    else{
      assert.ok(trace.at(-1).elapsed>0);
      assert.equal(mid.saved,mid.time);
    }
    if(scenario==='switched-hub')w.cfg.hubUrl=url;
    if(other||['other-hub','unknown-owner','no-shared-auth'].includes(scenario)){
      w.hubAuth=owner;
      writeHubAuthAtomic(dir,owner);
    }
    if(scenario.startsWith('away')||scenario==='other-away'){
      ctx.blockTrip=false;
      const result=await call(journey,'journey_return_home',{mode:'instant',reason:'done'});
      await drain();
      assert.equal(journey.st.phase,'home',result.text);
      await journey.stop();
    }else if(scenario==='mapped-conflict'){
      await boot(name,owner);
      await journey.stop();
    }else if(!['mid-keep','reopen-keep','absent'].includes(scenario)){
      renameSync(file,file+'.held');
      if(scenario==='missing-restored'){
        advance(1);
        await tick();
        await point('absent');
        renameSync(file+'.held',file);
      }
    }
    if(scenario==='dlc-off'){
      if(paused)assert.ok(w.state.dlcCareer.pausedAtMs);
      w.cfg.dlcCareerAcademyEnabled=true;
      await list();
    }
    if(scenario==='mid-missing'){
      useB(true);
      await boot(name+'-peer',owner);
      await journey.stop();
      useB(false);
    }
    if(['reopen-keep','reopen-missing','away-offline','mapped-conflict','missing-restored'].includes(scenario)){
      w=await reopen(name);
      await point('restart');
      useB(true);
    }
    const atDue=await point('before-settlement');
    advance(scenario==='missing-restored'?2:paused?left+1:left);
    const status=await check();
    assert.equal(status.slot.status,'working');
    assert.equal(ctx.wire.length,wireBefore);
    const out=await info(w);
    const final=await point('settled');
    const replay=async()=>((await (await api(owner,'whale-bank/work',{action:'finish',key,petId,jobId,street,townId})).json()).data?.status);
    const dupe=await Promise.all([replay(),replay()]);
    w=await reopen(name);
    const repeated=await info(w);
    const after=await point('repeat');
    const book=ledger(name).filter(l=>['life_work','life_career'].includes(l.source)).map(l=>[l.source,l.amount]);
    const entry={name,scenario,role,key:label(key),start:opened.seen,trace:midTrace,midSeen:mid.seen,midIssue:mid.reason,
      midOwner:mid.owner,midShared:mid.shared,dbSeen:mid.pgSeen,midInterrupted:mid.interrupted,fileAtDue:atDue.hasFile,priorIssue:atDue.reason,
      dropped:ctx.dropped,wire:ctx.wire.map(e=>e.action+'/'+e.result).join(' '),status:final.status,quota:final.quota,net,own:after.own,
      whale:after.whale,book,dupe,notice:mask(status.text),text:mask(out.text.split('\n').find(s=>s.includes('已核可兑')))};
    report('results',entry);
    const rejected=['start-missing','away'].includes(scenario)||(!before&&changes);
    assert.equal(final.status,rejected?'left':'paid',name+' '+out.text);
    assert.equal(final.quota,rejected?0:net);
    assert.equal(after.own,role==='porter'?1612:1542.75);
    assert.equal(after.own,final.own);
    assert.equal(after.quota,final.quota);
    assert.equal(after.orders,0);
    assert.equal(after.whale,8000);
    assert.equal(out.wageCents,final.quota);
    assert.equal(repeated.wageCents,final.quota);
    assert.equal(after.stage,undefined);
    assert.deepEqual(dupe,[final.status,final.status]);
    assert.equal((await rows(w)).length,1);
    assert.deepEqual(book,role==='porter'?[['life_work',112]]:[['life_career',4],['life_career',46.75]]);
    if(scenario==='away-offline')assert.ok(ctx.dropped>0 && !mid.interrupted);
    if(scenario==='away')assert.equal(mid.interrupted,true);
    if(['other-person','other-away','unknown-owner','switched-hub'].includes(scenario))assert.equal(mid.owner,false);
    if(['other-person','other-away','no-shared-auth','other-disk','other-hub'].includes(scenario))assert.equal(mid.shared,false);
    if(!before&&['missing-restored','mapped-conflict','away-offline','away'].includes(scenario)){
      assert.ok(atDue.reason);
      assert.match(status.text,/班内曾记录/);
    }
    if(!before&&changes)assert.equal(ctx.wire.at(-1).action,'cancel');
    if(scenario==='mid-missing')assert.ok(events.some(e=>e.pool==='B'&&e.action==='PUT'&&e.utc===mid.time));
    if(scenario!=='start-missing')assert.equal(mid.seen,!before&&(changes||['mid-keep','reopen-keep','away'].includes(scenario)),name);
  }
  t.diagnostic(`${cases.length*2} 组，实际推进与无推进分列，逐笔重放和重开对账。`);
});
