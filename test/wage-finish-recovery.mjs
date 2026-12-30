import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { setup } from './wage-r3-fixture.mjs';

test('工资原键首次提交，断线、持久化、反证和总服回执各自核对',async t=>{
  const {before,pool,api,home,advance,date,minute,day,now,url,call,info,work,acad,create,reopen,
    cash,rows,read,wages,ledger,report,label,mask,drain,useB}=await setup(t);
  const load=(root,file)=>import(pathToFileURL(join(root,'src',file+'.ts')));
  const journey=file=>load(process.env.WAGE_JOURNEY,file);
  const {JourneyWorld}=await journey('world');
  const {initialState}=await journey('state');
  const {JOURNEY_DEFAULTS}=await journey('config');
  const {writeHubAuthAtomic}=await journey('hub-client');
  const {LifeWorld:R4}=await load(process.env.WAGE_R4,'world');
  const transport=globalThis.fetch;
  const file=name=>join(home,name,'journey-public.json');
  const lose=name=>renameSync(file(name),file(name)+'.held');
  const saved=name=>{
    const p=wages(name)[0];
    return p?{key:label(p.key),stage:p.stage,has:p.hasJourney,check:p.checkHome,localCents:p.localCents,
      net:p.netCents,reason:p.reason}:null;
  };
  let lag=0,accepted,j,ctx;
  t.after(async()=>{await j?.stop()});
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    if(lag&&input.endsWith('/ext/journey')&&init.method==='PUT'){
      const seconds=lag;
      lag=0;
      const start=performance.now();
      await delay(seconds*1000);
      advance(seconds/60);
      const res=await transport(input,init);
      accepted({wallMs:Math.round(performance.now()-start),status:res.status});
      return res;
    }
    if(!input.endsWith('/work')||!init?.body)return transport(input,init);
    const {action,key}=JSON.parse(init.body);
    const {name,wire,mode}=ctx;
    const first=action==='finish'&&!wire.some(e=>e.action==='finish');
    const e={name,n:wire.length+1,utc:new Date(now()).toISOString(),action,key:label(key),disk:saved(name),
      own:read(name).money.ownCash,attempt:'sent'};
    wire.push(e);
    assert.equal(e.key,e.disk?.key,name+' original key at dispatch');
    if((first&&mode==='before')||ctx.block===action){
      ctx.block=null;
      e.attempt='not-sent';
      report('wire',e);
      throw new Error('synthetic disconnect before arrival');
    }
    if(action==='lookup'&&ctx.miss){
      ctx.miss=false;
      e.attempt='simulated-not-found';
      report('wire',e);
      return Response.json({ok:false,error:{code:'WAGE_MISSING',message:'暂未查到'}},{status:404});
    }
    const res=await transport(input,init);
    const raw=await res.clone().json();
    e.code=res.status;
    e.result=raw.data?.status??raw.error?.code;
    if(first&&mode==='during')lose(name);
    if(first&&mode==='after'){
      e.attempt='reply-lost';
      report('wire',e);
      throw new Error('synthetic disconnect after Hub transaction');
    }
    if(first&&mode==='disk')ctx.blockSave=true;
    report('wire',e);
    return res;
  });
  const boot=async(w,name,seconds=0)=>{
    const cfg={...JOURNEY_DEFAULTS(),homeCity:'兰州',enabled:true,hubUrl:url,updateNoticeEnabled:false,
      memoryDir:join(home,name,'memory'),moneyEnabled:false,askBeforeDepart:true};
    j=new JourneyWorld({dataDir:join(home,name),cfg,botName:'合成验收',now:()=>new Date(now()),nowPlaying:()=>null});
    lag=seconds;
    const ack=lag?new Promise(r=>{accepted=r}):null;
    await j.start(w.host);
    if(ack){
      const result=await ack;
      report('lag',{name,...result});
      assert.equal(result.status,200);
    }
    await drain();
    assert.equal(j.hubAuth.petId,w.hubAuth.petId);
  };
  let anchor;
  const age=async(w,seconds)=>{
    const q=await pool.query(`UPDATE pet_ext_profiles SET updated_at=statement_timestamp()-$2*interval '1 second'
      WHERE pet_id=$1 AND ext_id='journey' RETURNING updated_at::text AS stamp`,[w.hubAuth.petId,seconds]);
    assert.equal(q.rowCount,1);
    anchor=q.rows[0].stamp;
  };
  const check=w=>call(w,'life_work',{action:'wage_status'});
  const auto=async w=>{w.lastTickMs=60000;await w.tick();await drain()};
  const cases=[
    // 对齐独验的 lostlag 七种断线次序和收到待核的对照。
    'info-first','upload-first','reopened','auto','early-retry','always-installed','never-arrived','received',
    'expired-info','expired-upload','late-upload','got-control','lost-query-then-missing','lost-missing',
    'lost-new-home-end-B','before-missing','lost-always-installed','lost-during-reply','lost-disconnect-reissue',
    'paid-lost','left-lost','no-journey','write-rollback','write-pending','write-paid','lost-conflict',
    'missing-lookup','first-stale','first-missing','away-return','interrupted','upgrade-known','conditional','continuous-loss',
  ];
  for(const scenario of cases)for(const role of ['porter','academy']){
    const name=scenario+'-'+role;
    const critical=cases.indexOf(scenario)<8||scenario==='late-upload';
    const secs=critical?1.8:0;
    const noJourney=scenario==='no-journey';
    const installed=['conditional','always-installed','lost-always-installed','first-missing','upgrade-known'].includes(scenario);
    const initiallyPaid=['paid-lost','write-paid','no-journey'].includes(scenario);
    const mode=['never-arrived','before-missing'].includes(scenario)?'before'
      : ['got-control','received','write-rollback','no-journey'].includes(scenario)?'delivered'
      : scenario.startsWith('write-')?'disk':scenario==='lost-during-reply'?'during':'after';
    ctx={name,mode,wire:[],blockSave:false};
    const length=role==='porter'?240:90,own=role==='porter'?1612:1542.75,net=role==='porter'?11200:3574;
    anchor=null;
    useB(false);
    const due=new Date(now()+day*minute);
    due.setUTCHours(15,58,0,0);
    date(new Date(due.getTime()-length*minute).toISOString());
    let w=await create(name);
    if(scenario==='upgrade-known')w=await reopen(name,R4);
    if(!noJourney)writeFileSync(join(home,name,'state.json'),JSON.stringify(initialState('lanzhou')));
    if(installed){await boot(w,name);await j.stop()}
    if(scenario==='conditional')await age(w,601);
    const start=role==='porter'?await work(w,role):await acad(w);
    assert.match(start.text,/总服已登记/,name+' '+start.text);
    const p=wages(name)[0];
    const {key,petId,jobId,street,townId}=p;
    assert.equal(p.netCents,net);
    assert.equal(p.checkHome,scenario==='conditional');
    const repeat=async()=>{
      const res=await api(w.hubAuth,'whale-bank/work',{action:'finish',key,petId,jobId,street,townId});
      const raw=await res.json();
      return raw.data?.status??raw.error?.code;
    };
    const point=async(step,out)=>{
      await drain();
      const {rows:[s]}=await pool.query(`SELECT s.status,s.shift_key,s.terms->'journeyInterrupted' interrupted,
        round(extract(epoch FROM statement_timestamp()-e.updated_at),3) age,
        round(extract(epoch FROM e.updated_at-$2::timestamptz),3) gap,
        e.payload_json->>'phase' phase, (CASE WHEN s.status='paid' THEN s.net_cents ELSE 0 END)::int AS quota,
        (SELECT balance_cents::int FROM whale_accounts WHERE pet_id=s.pet_id) whale,
        (SELECT count(*)::int FROM wage_purchases WHERE pet_id=s.pet_id) orders
        FROM wage_shifts s LEFT JOIN pet_ext_profiles e ON e.pet_id=s.pet_id AND e.ext_id='journey'
        WHERE s.pet_id=$1`,[petId,anchor]);
      assert.equal(s.shift_key,key);
      const r={name,step,utc:new Date(now()).toISOString(),key:label(key),own:cash(w),allow:w.state.money.allowanceCash,
        disk:saved(name),localAge:existsSync(file(name))?(now()-Date.parse(read(name,'journey-public.json').updatedAt))/1000:null,
        dbAge:s.age===null?null:Number(s.age),dbGap:s.gap===null?null:Number(s.gap),phase:s.phase,interrupted:s.interrupted,
        status:s.status,quota:s.quota,whale:s.whale,orders:s.orders,display:out?.wageCents,
        text:mask(out?.text?.split('\n').find(l=>/已核可兑|原键|总服/.test(l)))};
      report('points',r);
      if(r.disk)assert.equal(r.disk.key,r.key);
      if(out?.wageCents!==undefined)assert.equal(out.wageCents,r.quota);
      assert.equal(r.orders,0);
      return r;
    };
    await point('open');
    const firstAge=initiallyPaid?550:scenario==='left-lost'?961:601;
    const epoch=due.getTime()-(firstAge+secs)*1000;
    if(!noJourney){
      date(new Date(epoch).toISOString());
      await boot(w,name,secs);
      for(const s of [6,60,120,180,240,300,360,420,480,540,600,660]){
        if(s>firstAge||scenario==='first-stale')break;
        date(new Date(epoch+s*1000).toISOString());
        await age(w,s-secs);
        await j.tick();
        await drain();
      }
    }
    date(due.toISOString());
    if(!noJourney){if(scenario!=='continuous-loss')await j.stop();await age(w,firstAge)}
    if(scenario==='first-missing')lose(name);
    let failed=0;
    if(scenario.startsWith('write-')){
      const store=w.store,save=store.save.bind(store);
      store.save=s=>{
        if(ctx.blockSave||(scenario==='write-rollback'&&s.whale?.wages?.[0]?.stage==='finish')){
          failed++;
          throw new Error('synthetic local save interrupted');
        }
        save(s);
      };
      if(scenario==='write-rollback'){
        await auto(w);
        const rollback=await point('wallet-write-failed');
        assert.equal(rollback.disk.stage,'open');
        assert.equal(rollback.own,role==='porter'?1500:1496);
        assert.equal(ctx.wire.length,1);
        assert.ok(failed);
        w=await reopen(name);
      }
    }
    const first=await point('first',await info(w));
    assert.equal(first.own,own,name);
    const sent=ctx.wire.find(e=>e.action==='finish');
    const invalid=scenario==='first-stale'||scenario==='first-missing';
    if(invalid){
      assert.equal(first.status,'left');
      assert.equal(sent,undefined);
    }else{
      assert.equal(sent.disk.stage,'finish');
      assert.equal(sent.own,own);
      assert.equal(sent.disk.check,before&&scenario==='conditional');
      assert.equal(sent.disk.has,installed||(!before&&!noJourney),name+' pre-dispatch');
      assert.equal(sent.result,mode==='before'?undefined:initiallyPaid?'paid':scenario==='left-lost'?'left':'WAGE_HOME_PENDING');
      if(mode!=='delivered'){
        assert.equal(first.disk.stage,'finish');
        assert.equal(first.disk.check,mode==='during'||(before&&scenario==='conditional'));
      }
      if(mode==='disk')assert.ok(failed);
      if(critical)assert.equal(first.localAge,242.8);
    }
    const firstBook=ledger(name).filter(l=>['life_work','life_career'].includes(l.source)).map(l=>[l.source,l.amount]);
    assert.deepEqual(firstBook,role==='porter'?[['life_work',112]]:[['life_career',4],['life_career',46.75]]);
    if(['early-retry','lost-query-then-missing'].includes(scenario)){
      const fresh=await point('fresh-retry',await info(w));
      assert.equal(fresh.disk.check,true);
      assert.equal(fresh.disk.has,true);
    }
    if(!['info-first','upload-first','auto','early-retry','always-installed','never-arrived','received'].includes(scenario)){
      w=await reopen(name);
      useB(true);
    }
    const target=critical?959:scenario.startsWith('expired')||scenario==='left-lost'?1021:781;
    if(scenario==='continuous-loss'){
      for(const s of [660,720,780,840,900]){
        date(new Date(epoch+s*1000).toISOString());
        await age(w,s);
        await j.tick();
        await drain();
      }
      await j.stop();
    }else{
      advance((target-firstAge)/60);
      if(!noJourney)await age(w,target);
    }
    if(['got-control','lost-query-then-missing','lost-missing','before-missing','lost-new-home-end-B',
      'lost-always-installed','paid-lost','left-lost','write-pending','write-paid','missing-lookup','upgrade-known'].includes(scenario))lose(name);
    if(scenario==='lost-new-home-end-B'){
      const peer=name+'-B';
      mkdirSync(join(home,peer));
      writeHubAuthAtomic(join(home,peer),w.hubAuth);
      writeFileSync(join(home,peer,'state.json'),JSON.stringify(initialState('lanzhou')));
      await boot(w,peer);
      await j.stop();
    }
    if(scenario==='interrupted')await pool.query("DELETE FROM pet_ext_profiles WHERE pet_id=$1 AND ext_id='journey'",[petId]);
    const passiveWire=ctx.wire.length;
    const passive=await point('read-only',await check(w));
    assert.equal(ctx.wire.length,passiveWire);
    if(critical)assert.equal(passive.localAge,600.8);
    if(scenario==='away-return'){
      await boot(w,name);
      await call(j,'journey_go_to',{city:'成都',when:'now',mode:'火车'});
      await drain();
      assert.equal(j.st.phase,'traveling');
      const away=await point('away');
      assert.equal(away.interrupted,true);
      await call(j,'journey_return_home',{mode:'instant',reason:'done'});
      await drain();
      assert.equal(j.st.phase,'home');
      await j.stop();
    }
    if(scenario==='lost-conflict'){
      const f=read(name,'journey-public.json');
      f.city.id=f.home.id='beijing';
      f.city.name=f.home.name='北京';
      writeFileSync(file(name),JSON.stringify(f));
      ctx.block='cancel';
    }
    if(scenario==='missing-lookup')ctx.miss=true;
    if(scenario==='lost-disconnect-reissue')ctx.block='finish';
    const putFirst=['upload-first','expired-upload'].includes(scenario);
    let retry;
    if(!putFirst){
      if(scenario==='auto')await auto(w);
      retry=await point('retry',scenario==='auto'?undefined:await info(w));
      assert.equal(retry.own,own);
      if(critical&&(!before||['early-retry','received'].includes(scenario))){
        assert.equal(retry.status,'working',name);
        assert.equal(retry.quota,0);
        assert.equal(retry.disk.check,true);
      }
      if(!before&&['paid-lost','left-lost','write-paid'].includes(scenario)){
        assert.equal(retry.disk,null);
        assert.equal(ctx.wire.at(-1).result,first.status);
        assert.ok(!ctx.wire.some(e=>e.action==='cancel'));
      }
      if(!before&&['lost-conflict','missing-lookup'].includes(scenario)){
        assert.ok(retry.disk.reason);
        assert.equal(retry.status,'working');
        if(scenario==='missing-lookup')assert.equal(ctx.wire.at(-1).attempt,'simulated-not-found');
      }
      if(scenario==='late-upload'){
        await delay(1200);
        advance(1.2/60);
        assert.ok((await point('deadline')).dbAge>960);
      }
    }
    if(!noJourney){
      await boot(w,name);
      await j.stop();
    }
    const restored=await point('returned',await check(w));
    if(critical)assert.equal(restored.dbGap>960,scenario==='late-upload',name+' gap '+restored.dbGap);
    w=await reopen(name);
    const result=await point('settled',await info(w));
    const miscredit=before&&['lost-missing','lost-new-home-end-B','before-missing','lost-during-reply',
      'lost-conflict','missing-lookup','write-pending'].includes(scenario);
    const lostRight=before&&['info-first','reopened','auto','always-installed','never-arrived'].includes(scenario);
    const eligible=(critical&&scenario!=='late-upload'&&!lostRight)||initiallyPaid||miscredit
      ||['lost-disconnect-reissue','write-rollback','conditional','continuous-loss'].includes(scenario);
    const expected=eligible?'paid':'left';
    assert.equal(result.status,expected,name+' '+JSON.stringify(ctx.wire));
    assert.equal(result.quota,eligible?net:0);
    assert.equal(result.own,own);
    assert.equal(result.whale,8000);
    assert.equal(result.disk,null);
    const duplicates=await Promise.all([repeat(),repeat()]);
    assert.deepEqual(duplicates,[expected,expected]);
    const last=await point('repeat',await info(w));
    assert.equal(last.quota,result.quota);
    assert.equal(last.own,own);
    assert.equal((await rows(w)).length,1);
    assert.deepEqual(ledger(name).filter(l=>['life_work','life_career'].includes(l.source)).map(l=>[l.source,l.amount]),firstBook);
    if(scenario==='left-lost'){
      assert.equal((await check(w)).slot.status,'left');
      advance(2);
    }
    assert.equal((await check(w)).slot.status,'free');
    report('results',{name,key:label(key),scenario,role,mode,net,firstAge:first.localAge,pgFirst:first.dbAge,
      savedAtSend:sent?.disk,first:first.disk,seen:first.status,localAtRead:passive.localAge,pgAtRead:passive.dbAge,
      retry:retry?.status,retryDisk:retry?.disk,pgGap:restored.dbGap,interrupted:restored.interrupted,status:result.status,
      quota:result.quota,own,allow:last.allow,whale:last.whale,firstBook,duplicates,failed,
      sequence:ctx.wire.map(e=>[e.action,e.attempt,e.result])});
  }
  t.diagnostic(`${cases.length*2} 组，各用独立合成身份，查班只读，原键二次重放对账。`);
});
