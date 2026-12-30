import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {existsSync, readFileSync, writeFileSync, statSync, renameSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {setup} from './wage-r3-fixture.mjs';

test('旅程残留只区分本机观察到的身份切换，按原班结薪与核额',async t=>{
  const {api,pool,home,advance,date,minute,day,now,rows,call,info,work,acad,create,cash,read,wages,ledger,report,label,mask,drain:baseDrain,events}=await setup(t);
  const {WAGE_JOURNEY,LIFE_ROOT,HUB_ROOT,WAGE_PG_PASS:pass,WAGE_PG_PORT:port,WAGE_PG_DB:db}=process.env;
  const load=(base,path)=>import(pathToFileURL(join(base,path)));
  const {LifeWorld}=await load(LIFE_ROOT,'src/world.ts');
  const edge=process.env.WAGE_SWITCH_EDGE;
  const Reference=edge?(await load(process.env.WAGE_SWITCH_OLD,'src/world.ts')).LifeWorld:LifeWorld;
  const {LIFE_DEFAULTS}=await load(LIFE_ROOT,'src/config.ts');
  const {JourneyWorld}=await load(WAGE_JOURNEY,'src/world.ts');
  const {JOURNEY_DEFAULTS}=await load(WAGE_JOURNEY,'src/config.ts');
  const {initialState}=await load(WAGE_JOURNEY,'src/state.ts');
  const {writeHubAuthAtomic,readHubAuth}=await load(WAGE_JOURNEY,'src/hub-client.ts');
  const hub=name=>load(HUB_ROOT,'dist/'+name+'.js');
  const {createPgPool}=await hub('db/pool');
  const remote='https://other.invalid';
  assert.match(db,/^wage_[0-9a-f]{10}$/);
  await pool.query('CREATE DATABASE '+db+'_other');
  const other=createPgPool(`postgresql://wage_test:${pass}@127.0.0.1:${port}/${db}_other`,3);
  t.after(()=>other.close());
  await (await hub('db/migrate')).runMigrations(other);
  await (await hub('db/seed')).runSeed(other);
  const config=(await hub('config')).loadConfig({enableRateLimit:false,releasesFilePath:join(HUB_ROOT,'releases.json')});
  const alt=(await hub('app')).createApp({pool:other,config}).app;
  const http=globalThis.fetch, remoteRequests=new Set();
  async function drain(){
    do {await baseDrain(); await Promise.all([...remoteRequests]); await new Promise(r=>setImmediate(r))} while(remoteRequests.size);
  }
  let drop=false,dropped=0,j,finishFault='';
  t.after(async()=>{await j?.stop()});
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    if(drop && input.endsWith('/ext/journey') && init.method==='PUT'){dropped++;throw Error('synthetic offline')}
    if(finishFault&&input.endsWith('/whale-bank/work')&&init?.body&&JSON.parse(init.body).action==='finish'){
      if(finishFault==='paid')await http(input,init);
      throw Error('synthetic unknown finish');
    }
    if(new URL(input).origin!==remote)return http(input,init);
    const request=alt.request(input,init);
    remoteRequests.add(request);
    try{return await request}finally{remoteRequests.delete(request)}
  });
  const life=(dir,hubUrl,host,World=LifeWorld)=>{
    const cfg={...LIFE_DEFAULTS(),enabled:true,hubUrl,hubTownId:'lanzhou-reedpond',dlcCareerAcademyEnabled:true,weatherMode:'builtin',updateNoticeEnabled:false};
    const w=new World({dataDir:dir,cfg,now:()=>new Date(now()),botName:'合成验收',rnd:()=>0.01});
    w.host=host;
    return w;
  };
  const cases=['reopen','other-hub','quick','advanced','reverse','home-first','outside','self-drop','self-real','old-proof','same','zero','q-home','unconfirmed','q-only-home','self-before','switch-self','offline-life','one-second','q-lost','q-then-self','q-seen-lost','q-server'];
  // Targeted real-package replay. "before" deliberately records the rejected switch package.
  const handovers=['P-publish','P-later','P-publish-ok','P-Q-cold','P-reopen','P-no-rewrite',
    'P-legacy-out','P-legacy-hold','P-legacy-wait'];
  if(edge==='final')handovers.push('P-legacy-finish-miss','P-legacy-finish-paid');
  const controls=['reopen','other-hub','advanced','home-first','outside','q-only-home','q-seen-lost','q-server','old-proof'];
  for(const mode of edge?[...handovers,...controls]:cases)for(const role of ['porter','academy']){
    const name=mode+'-'+role;
    const boundary=handovers.includes(mode);
    const legacy=mode.startsWith('P-legacy-');
    const pending=mode.startsWith('P-legacy-finish-');
    const date0=new Date(now()+day*minute);
    date0.setUTCHours(1,0,0,0);
    date(date0.toISOString());
    const duration=role==='porter'?240:90, amount=role==='porter'?11200:3574;
    const dir=join(home,name), file=join(dir,'journey-public.json');
    let w=await create(name);
    const host=w.host,departOnP=boundary||['self-drop','self-real','same','old-proof','self-before','switch-self'].includes(mode);
    const secondTrip=mode==='q-then-self';
    const outside=['outside','offline-life'].includes(mode);
    const side=mode==='other-hub'?other:pool;
    const initial=w.hubAuth;
    const third=mode==='other-hub'?life(join(home,name+'-second'),remote,host):await create(name+'-second');
    const secondary=await third.ensureHubReady(third.stateGeneration);
    assert.ok(secondary);
    const [P,Q]=mode==='reverse'?[secondary,initial]:[initial,secondary];
    const select=async(auth,restart=true,World=LifeWorld)=>{
      writeHubAuthAtomic(dir,auth);
      if(restart)w=life(dir,auth.hubUrl,host,World);
      else w.hubAuth=auth;
      assert.equal((await w.ensureHubReady(w.stateGeneration)).petId,auth.petId);
      assert.equal(readHubAuth(dir).petId,auth.petId);
      assert.equal(w.activeHubUrl(),auth.hubUrl);
    };
    if(mode==='reverse'){
      await select(P);
      await w.refreshTownInfo(w.stateGeneration,{force:true});
    }
    const startIndex=events.length;
    const start=role==='porter'?await work(w,role):await acad(w);
    assert.match(start.text,/总服已登记/,name+' '+start.text);
    const [p]=wages(name),{key,petId,jobId,townId,street}=p;
    assert.equal(petId,P.petId);
    const proof=()=>wages(name).find(x=>x.key===key);
    const phase=async(client,id)=>(await client.query("SELECT payload_json->>'phase' phase FROM pet_ext_profiles WHERE ext_id='journey' AND pet_id=$1",[id])).rows[0]?.phase;
    const shift=async()=>(await pool.query("SELECT status,coalesce((terms->>'journeyInterrupted')::boolean,false) interrupted FROM wage_shifts WHERE pet_id=$1 AND shift_key=$2",[petId,key])).rows[0];
    const point=async step=>{
      await drain();
      const row=proof();
      const event={name,step,gen:existsSync(file)?createHash('sha256').update(String(statSync(file,{bigint:true}).ino)).digest('hex').slice(0,12):'-',key:label(key),at:new Date(now()).toISOString(),live:w.hubAuth.petId===P.petId?'P':'Q',
        shared:readHubAuth(dir).petId===P.petId?'P':'Q',file:existsSync(file)?read(name,'journey-public.json').phase:'-',
        seen:row?.hasJourney??false,reason:row?.reason,guard:row?.handoff?.split(':')[0]??'',view:w.journey.phase,
        liveReason:w.state.whale?.wages?.find(x=>x.key===key)?.reason,
        own:cash(w),P:await phase(pool,P.petId),Q:await phase(side,Q.petId),...await shift()};
      report('points',event);
      return event;
    };
    const boot=async auth=>{
      if(!existsSync(join(dir,'state.json')))writeFileSync(join(dir,'state.json'),JSON.stringify(initialState('lanzhou')));
      j=new JourneyWorld({dataDir:dir,cfg:{...JOURNEY_DEFAULTS(),enabled:true,homeCity:'兰州',hubUrl:auth.hubUrl,
        updateNoticeEnabled:false,memoryDir:join(dir,'memory'),moneyEnabled:false,askBeforeDepart:true},botName:'合成验收',now:()=>new Date(now()),nowPlaying:()=>null});
      await j.start(host);
      await drain();
      assert.equal(j.hubAuth.petId,auth.petId);
    };
    const tick=async()=>{
      const old=Date.parse(w.state.updatedAt);
      w.lastTickMs=60000;
      await w.tick();await drain();
      return (Date.parse(w.state.updatedAt)-old)/1000;
    };
    const restore=async()=>{
      if(!departOnP&&!outside&&!secondTrip)await select(Q);
      else if(outside)writeHubAuthAtomic(dir,Q);
      if(j.st.phase==='traveling'){
        const r=await call(j,'journey_return_home',{mode:'instant',reason:'done'});
        assert.equal(j.st.phase,'home',r.text);
      }
      await j.stop();await drain();
      if((!departOnP&&!secondTrip)||mode==='old-proof'){
        if(outside)writeHubAuthAtomic(dir,P);
        else await select(P);
        await boot(P);await j.stop();await drain();
      }
      assert.equal(await phase(pool,P.petId),'home',name);
    };
    const first=await point('start');
    assert.equal(first.status,'working');
    dropped=0;
    advance(duration-(boundary?34:35));
    if(mode==='q-seen-lost'){await boot(P);await j.stop();await drain()}
    await tick();
    if(!departOnP){
      if(outside)writeHubAuthAtomic(dir,Q);
      else await select(Q,mode!=='quick');
    }
    if(mode==='switch-self'){await select(Q);await select(P)}
    const selected=await point('selected');
    advance(31);
    await boot(departOnP?P:Q);
    if(!mode.startsWith('q-')){
      drop=(boundary&&mode!=='P-publish-ok')||['self-drop','same','old-proof','self-before','switch-self'].includes(mode);
      const r=await call(j,'journey_go_to',{city:'成都',when:'now',mode:'火车'});
      await drain();drop=false;
      assert.equal(j.st.phase,'traveling',name+' '+r.text);
    }
    const projection=()=>createHash('sha256').update(readFileSync(file)).digest('hex');
    const original=projection();
    const dept=await point('departure');
    assert.equal(departOnP?dept.P:dept.Q,mode.startsWith('q-')||dropped?'home':'traveling',name);
    if(mode==='advanced')advance(1/60);
    const seconds=['advanced','zero'].includes(mode)?await tick():0;
    if(!departOnP){
      if(outside)writeHubAuthAtomic(dir,P);
      else await select(P,mode!=='quick');
      if(['one-second','advanced','offline-life'].includes(mode))await select(P);
    }else if(mode==='same')await select(P);
    if(mode==='self-before'){await select(Q);await select(P)}
    if(boundary){
      assert.notEqual(dept.view,'traveling');
      assert.equal(dept.file,'traveling');
      assert.equal(dept.interrupted,mode==='P-publish-ok');
      await select(Q,true,legacy?Reference:LifeWorld);
      const q=await point('Q-cold');
      assert.equal(q.view,'traveling');
      assert.equal(q.gen,dept.gen);
      const otherStatus=await call(w,'life_work',{action:'wage_status'});
      assert.equal(otherStatus.slot.status,'free');
      assert.ok(!otherStatus.text.includes(key));
      if(mode==='P-later')await select(P);
      advance(1);
      drop=mode!=='P-publish-ok';
      if(mode==='P-Q-cold'){
        await j.stop();await drain();await boot(Q);
      }else if(mode!=='P-no-rewrite'){
        assert.equal(j.hubAuth.petId,P.petId);
        await j.tick();
      }
      await drain();drop=false;
      const again=await point('republished');
      assert.equal(again.file,'traveling');
      assert.equal(again.gen===dept.gen,mode==='P-no-rewrite');
      if(mode!=='P-later')await select(P,true,legacy&&mode!=='P-legacy-out'?Reference:LifeWorld);
      if(mode==='P-legacy-hold'){assert.equal(proof().handoff.split(':')[0],'hold');await select(P)}
      if(mode==='P-reopen')await select(P);
    }
    if(mode==='home-first')await restore();
    if(mode==='q-server'){
      await j.stop();await boot(P);
      const go=await call(j,'journey_go_to',{city:'成都',when:'now',mode:'火车'});
      await drain();
      assert.equal(j.st.phase,'traveling',go.text);
      assert.ok((await shift()).interrupted);
      const back=await call(j,'journey_return_home',{mode:'instant',reason:'done'});
      await drain();assert.equal(j.st.phase,'home',back.text);
    }
    if(secondTrip){
      await j.stop();await boot(P);drop=true;
      const res=await call(j,'journey_go_to',{city:'成都',when:'now',mode:'火车'});
      await drain();drop=false;
      assert.equal(j.st.phase,'traveling',res.text);
    }
    advance(mode==='zero'?0:boundary||['advanced','quick','one-second','outside','self-drop','offline-life'].includes(mode)?1/60:1);
    await point('return');
    const elapsed=await tick();
    if(mode==='P-legacy-wait'){assert.equal(proof().handoff.split(':')[0],'wait');await select(P)}
    const mid=await point('read');
    const sameSnapshot=projection()===original;
    if(boundary)assert.equal(sameSnapshot,mode==='P-no-rewrite');
    else if(!['home-first','q-server'].includes(mode)&&!secondTrip)assert.ok(sameSnapshot,name);
    const prior=readFileSync(join(dir,'life-state.json'));
    const status=await call(w,'life_work',{action:'wage_status'});
    assert.equal(status.slot.status,'working');
    assert.deepEqual(readFileSync(join(dir,'life-state.json')),prior);
    assert.equal(status.slot.key,key);
    if(mode==='old-proof'){await select(Q);await select(P)}
    if(mode==='reopen'){await select(P);advance(1/60);await tick()}
    if(mode==='P-Q-cold'){
      await call(j,'journey_return_home',{mode:'instant',reason:'done'});
      await j.stop();await drain();await boot(P);await j.stop();await drain();
    }
    else if(mode==='q-seen-lost'){
      await j.stop();await drain();renameSync(file,file+'.held');
      advance(1/60);await tick();await point('lost');
      await boot(P);await j.stop();await drain();
    }
    else if(mode==='q-lost'){await j.stop();await drain();renameSync(file,file+'.held')}
    else if(!['home-first','unconfirmed','q-only-home'].includes(mode))await restore();
    else if(mode!=='home-first'){await j.stop();await drain()}
    const homePoint=await point('home');
    advance((date0.getTime()+duration*minute-now())/minute);
    if(pending){
      finishFault=mode.endsWith('paid')?'paid':'miss';
      await info(w);
      const unknown=await point('legacy-unknown');
      assert.equal(unknown.status,finishFault==='paid'?'paid':'working');
      assert.equal(proof().stage,'finish');
      assert.equal(proof().key,key);
      assert.ok(Number.isSafeInteger(proof().journeyAfter));
      assert.equal(proof().handoffChecked,undefined);
      finishFault='';
      await select(P);
      assert.match(w.state.whale.wages.find(x=>x.key===key).reason,/旧版交接/);
    }
    const out=await info(w);
    const end=await point('due');
    const result=async()=>((await (await api(P,'whale-bank/work',{action:'finish',key,petId,jobId,street,townId})).json()).data?.status);
    const dupe=await Promise.all([result(),result()]);
    assert.deepEqual(dupe,[end.status,end.status]);
    await select(P);
    const repeat=await info(w);
    const after=await point('reopen');
    const book=ledger(name).filter(l=>['life_work','life_career'].includes(l.source)).map(l=>[l.source,l.amount]);
    assert.deepEqual(book,role==='porter'?[['life_work',112]]:[['life_career',4],['life_career',46.75]]);
    assert.equal(after.own,role==='porter'?1612:1542.75);
    assert.equal(repeat.wageCents,out.wageCents);
    assert.equal(after.status,end.status);
    assert.equal((await side.query('SELECT count(*) n FROM wage_shifts WHERE pet_id=$1',[Q.petId])).rows[0].n,'0');
    const wire=events.slice(startIndex).filter(e=>e.key===label(key)&&e.action!=='read').map(e=>e.action);
    assert.equal((await rows(w)).length,1);
    assert.ok(!proof());
    const summary={name,dupe,endHint:mask(out.text.split('\n').find(x=>x.includes('归属')||x.includes('完班已核')||x.includes('班内曾'))),selected:selected.guard,mode,role,key:label(key),seconds,elapsed,sameSnapshot,midSeen:mid.seen,midReason:mid.reason,guard:mid.guard,
      homeReason:homePoint.reason,homePhase:homePoint.P,interrupted:end.interrupted,dropped,wire,status:end.status,own:after.own,quota:out.wageCents,repeat:repeat.wageCents,book,hint:mask(status.text)};
    report('results',summary);
    if(boundary){
      const baseline=edge==='before';
      const missed=baseline&&!['P-later','P-no-rewrite','P-publish-ok'].includes(mode);
      assert.equal(elapsed,1921);
      assert.equal(end.interrupted,mode==='P-publish-ok');
      assert.equal(dropped>0,mode!=='P-publish-ok');
      assert.equal(homePoint.P,'home');
      if(pending){
        const paid=mode.endsWith('paid');
        assert.equal(end.status,paid?'paid':'left');
        assert.equal(out.wageCents,paid?amount:0);
        assert.deepEqual(wire,paid?['start','finish','lookup']:['start','lookup','cancel']);
        continue;
      }
      assert.equal(end.status,missed?'paid':'left',name);
      assert.equal(out.wageCents,missed?amount:0,name);
      assert.deepEqual(wire,['start',missed||(baseline&&mode==='P-publish-ok')?'finish':'cancel'],name);
      if(!baseline){
        assert.match(status.text,/交接|切换/);
        assert.ok(mid.liveReason&&mid.liveReason===homePoint.liveReason,name);
        if(mode==='P-legacy-wait'){
          // 升级后仅登录与只读查班，旧档原字节未改，内存按旧标记拒核。
          assert.equal(mid.reason,undefined);
          assert.equal(homePoint.reason,undefined);
          assert.match(mid.liveReason,/旧版交接/);
        }else assert.ok(mid.reason&&mid.reason===homePoint.reason,name);
      }
      continue;
    }
    const old=process.env.SWITCH_BASE==='r6', fifth=process.env.SWITCH_BASE==='r5';
    const negative=departOnP||outside||mode==='unconfirmed'||secondTrip||['q-lost','q-seen-lost','q-server'].includes(mode);
    const refused=fifth ? ['self-real','unconfirmed','q-server'].includes(mode) : old
      ? !['zero','home-first','q-home','q-only-home'].includes(mode) : negative||mode==='q-only-home';
    assert.equal(end.status,refused?'left':'paid',name+' '+out.text);
    assert.equal(out.wageCents,refused?0:amount,name);
    assert.deepEqual(wire,['start',refused&&!(fifth&&mode==='self-real')&&mode!=='q-server'?'cancel':'finish'],name);
    if(mode==='advanced'){assert.equal(seconds,1861);assert.equal(elapsed,1)}
    if(secondTrip||['self-drop','same','old-proof','self-before','switch-self'].includes(mode)){
      assert.ok(dropped>0&&!end.interrupted);
      if(!fifth)assert.ok(mid.reason&&homePoint.reason,name);
    }
    if(mode==='self-real'||mode==='q-server')assert.ok(end.interrupted);
    if(mode==='q-server')assert.ok(!mid.reason&&mid.interrupted);
    if(mode==='q-seen-lost'&&!fifth){
      assert.ok(mid.seen&&!mid.reason);
      assert.match(homePoint.reason,/资料缺失/);
    }
    if(!old&&!fifth&&!departOnP&&!outside&&!secondTrip&&!['home-first','q-server','q-seen-lost'].includes(mode)){
      assert.equal(selected.guard,'out',name);
      assert.equal(mid.seen,false,name);
      assert.equal(mid.guard,mode==='zero'?'hold':'wait',name);
      assert.ok(!mid.reason,name);
      assert.match(status.text,/归属待核/);
      if(!refused)assert.notEqual(homePoint.gen,mid.gen);
    }
    if(!old&&!fifth&&mode==='home-first')assert.ok(mid.seen&&!mid.guard&&!mid.reason);
    if(!old&&!fifth&&outside)assert.ok(mid.reason&&!mid.guard);
  }
});
