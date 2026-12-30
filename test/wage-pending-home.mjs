import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { setup } from './wage-r3-fixture.mjs';

test('已结薪待居家确认，查账、自动推进和重开不改变原键的服务端期限',async t=>{
  const {before,pool,events,api,home,advance,date,minute,day,now,url,call,info,work,acad,create,reopen,
    cash,rows,read,wages,ledger,report,label,mask,drain,useB}=await setup(t);
  const load=(root,file)=>import(pathToFileURL(join(root,'src',file+'.ts')));
  const {JourneyWorld}=await load(process.env.WAGE_JOURNEY,'world');
  const {initialState}=await load(process.env.WAGE_JOURNEY,'state');
  const {JOURNEY_DEFAULTS}=await load(process.env.WAGE_JOURNEY,'config');
  const {LifeWorld:R3}=await load(process.env.WAGE_PREV,'world');
  const {readJourney}=await load(process.env.LIFE_ROOT,'bridge');
  const transport=globalThis.fetch;
  let lag=0,accepted,dropCancel=false;
  // 在 Hono 收到请求之前等待，真实计时器不使用模拟 Date。
  t.mock.method(globalThis,'fetch',async (input,init)=>{
    if(dropCancel&&input.endsWith('/work')&&init?.body&&JSON.parse(init.body).action==='cancel'){
      dropCancel=false;
      throw new Error('offline');
    }
    if(lag&&input.endsWith('/ext/journey')&&init.method==='PUT'){
      const seconds=lag;
      lag=0;
      const started=performance.now();
      await delay(seconds*1000);
      advance(seconds/60);
      const res=await transport(input,init);
      accepted({wallMs:Math.round(performance.now()-started),status:res.status});
      return res;
    }
    return transport(input,init);
  });
  let j;
  t.after(async()=>{await j?.stop()});
  const boot=async(w,name,secs=0)=>{
    const cfg={...JOURNEY_DEFAULTS(),homeCity:'兰州',enabled:true,hubUrl:url,updateNoticeEnabled:false,
      memoryDir:join(home,name,'memory'),moneyEnabled:false,askBeforeDepart:true};
    j=new JourneyWorld({dataDir:join(home,name),cfg,botName:'合成验收',now:()=>new Date(now()),nowPlaying:()=>null});
    lag=secs;
    const ack=secs?new Promise(r=>{accepted=r}):undefined;
    await j.start(w.host);
    if(ack){
      const response=await ack;
      assert.equal(response.status,200);
      report('lag',{name,simulatedMs:secs*1000,...response});
    }
    await drain();
    assert.equal(j.hubAuth?.petId,w.hubAuth.petId);
  };
  const tick=async()=>{await j.tick();await drain()};
  let originalProfile;
  const age=async(w,seconds)=>{
    const q=await pool.query(`UPDATE pet_ext_profiles SET updated_at=statement_timestamp()-$2*interval '1 second'
      WHERE pet_id=$1 AND ext_id='journey' RETURNING updated_at::text AS stamp`,[w.hubAuth.petId,seconds]);
    originalProfile=q.rows[0]?.stamp;
    assert.equal(q.rowCount,1);
  };
  const status=w=>call(w,'life_work',{action:'wage_status'});
  const command=async(w,p,action='finish')=>{
    const {key,jobId,petId,street,townId}=p;
    const res=await api(w.hubAuth,'whale-bank/work',{action,key,jobId,petId,street,townId});
    const raw=await res.json();
    return raw.data?.status??raw.error?.code;
  };
  const pairs=['info','put'];
  const cases=[
    ...[845,945,959,1021].flatMap(at=>pairs.map(order=>({at,order,lag:at===959?1.8:0}))),
    ...pairs.map(order=>({at:845,order,mode:'skew'})),
    {at:959,order:'auto',lag:1.8,mode:'upgrade'},
    {at:959,order:'info',lag:1.8,mode:'no-return'},
    {at:900,order:'put',mode:'continuous'},
    {at:845,order:'info',mode:'first-stale'},
    {at:845,order:'info',mode:'abandon'},
    {at:845,order:'info',mode:'travel'},
    {at:845,order:'info',mode:'return'},
    {at:845,order:'info',mode:'missing'},
    {at:845,order:'info',mode:'late-missing'},
    {at:845,order:'info',mode:'mismatch'},
    {at:845,order:'info',mode:'interrupted'},
    {at:845,order:'info',mode:'disabled'},
    {at:845,order:'info',mode:'lost-cancel'},
    {at:959,order:'info',lag:1.8,mode:'late-put'},
  ];
  for(const {at,order,lag:secs=0,mode='aligned'} of cases)for(const role of ['porter','academy']){
    useB(false);
    const name=[mode,at,order,role].join('-');
    originalProfile=null;
    const length=role==='porter'?240:90;
    const earned=role==='porter'?1612:1542.75;
    const quota=role==='porter'?11200:3574;
    const due=new Date(now()+day*minute);
    due.setUTCHours(15,58,0,0);
    date(new Date(due.getTime()-length*minute).toISOString());
    const base=events.length;
    let w=await create(name);
    if(mode==='upgrade')w=await reopen(name,R3);
    const dir=join(home,name), file=join(dir,'journey-public.json');
    writeFileSync(join(dir,'state.json'),JSON.stringify(initialState('lanzhou')));
    // 部分组先接班再开 Journey，其他组在接班时已有居家资料。
    if(mode!=='aligned'&&mode!=='late-missing'){await boot(w,name);await j.stop()}
    const opened=role==='porter'?await work(w,role):await acad(w);
    assert.match(opened.text,/总服已登记/,name+' '+opened.text);
    const p=wages(name)[0];
    assert.equal(p.netCents,quota);
    assert.equal(p.key,(await rows(w))[0].shift_key);
    const since=()=>events.slice(base);
    const count=a=>since().filter(e=>e.action===a).length;
    const point=async(step,out)=>{
      await drain();
      const proj=readJourney(dir,new Date(now()));
      const proof=wages(name)[0];
      const [r]=(await pool.query(`SELECT s.status,s.shift_key,s.terms->'journeyInterrupted' AS interrupted,
        s.terms->'homeConfirmed' AS confirmed, e.payload_json->>'phase' AS phase,
        round(extract(epoch FROM statement_timestamp()-e.updated_at),3) AS age,
        round(extract(epoch FROM e.updated_at-$2::timestamptz),3) AS gap,
        (CASE WHEN s.status='paid' THEN s.net_cents ELSE 0 END)::int AS quota,
        (SELECT balance_cents::int FROM whale_accounts WHERE pet_id=s.pet_id) AS whale,
        (SELECT count(*)::int FROM wage_purchases WHERE pet_id=s.pet_id) AS purchases
        FROM wage_shifts s LEFT JOIN pet_ext_profiles e ON e.pet_id=s.pet_id AND e.ext_id='journey'
        WHERE s.pet_id=$1`,[p.petId,originalProfile])).rows;
      assert.equal(r.shift_key,p.key);
      if(proof)assert.equal(proof.key,p.key);
      const record={name,step,utc:new Date(now()).toISOString(),local:proj.phase,
        localAge:existsSync(file)?(now()-Date.parse(read(name,'journey-public.json').updatedAt))/1000:null,
        rounded:proj.staleSec,stale:proj.clockStale,pgAge:r.age===null?null:Number(r.age),pgGap:r.gap===null?null:Number(r.gap),server:r.phase,interrupted:r.interrupted,
        confirmed:r.confirmed,own:cash(w),allow:w.state.money.allowanceCash,key:label(p.key),stage:proof?.stage,
        checkHome:proof?.checkHome,hasJourney:proof?.hasJourney,reason:proof?.reason,localCents:proof?.localCents,locked:p.netCents,status:r.status,quota:r.quota,
        whale:r.whale,purchases:r.purchases,finish:count('finish'),cancel:count('cancel'),PUT:count('PUT'),
        display:out?.wageCents,tip:mask(out?.text?.split('\n').find(l=>/已核可兑|原键|总服/.test(l)))};
      report('timeline',record);
      assert.equal(r.purchases,0);
      if(out?.wageCents!==undefined)assert.equal(out.wageCents,r.quota,name+step);
      return record;
    };
    await point('open',opened);
    const start=due.getTime()-(mode==='skew'?600:601+secs)*1000;
    date(new Date(start).toISOString());
    await boot(w,name,secs);
    await point('boot');
    if(mode!=='first-stale'){
      for(const second of [6,60,120,180,240,300,360,420,480,540,600]){
        date(new Date(start+second*1000).toISOString());
        await age(w,second-secs);
        await tick();
        const ticked=await point('tick'+second);
        assert.equal(ticked.localAge,second-(second<360?6:360),name+' tick'+second);
      }
    }
    date(due.toISOString());
    await age(w,601);
    const first=await point('first',await info(w));
    assert.equal(first.own,earned,name);
    assert.equal(first.quota,0);
    assert.equal(first.whale,8000);
    assert.equal(first.localAge,mode==='first-stale'?601:mode==='skew'?240:241+secs);
    const firstLedger=ledger(name);
    assert.deepEqual(firstLedger.map(l=>[l.source,l.amount]),role==='porter'?[['life_work',112]]:[['life_career',4],['life_career',46.75]]);
    if(mode!=='continuous')await j.stop();
    if(mode==='first-stale'){
      assert.equal(first.status,'left');
      assert.equal(first.cancel,1);
      await boot(w,name);
    }else{
      assert.equal(first.status,'working');
      assert.equal(first.stage,'finish');
      assert.equal(first.checkHome,true);
      if(mode==='late-missing')assert.equal(first.hasJourney,!before);
      assert.equal(since().find(e=>e.action==='finish').code,409);
      assert.equal(await command(w,p),'WAGE_HOME_PENDING');
      assert.equal(cash(w),earned);
      useB(true);
      w=await reopen(name);
      if(mode==='continuous'){
        for(const second of [660,720,780,840,900]){
          date(new Date(start+second*1000).toISOString());
          await age(w,second);
          await tick();
          await point('tick'+second);
        }
      }else{
        // 仅 skew 故意按两种经过时间推进，单独保留原始错时条件。
        const delta=mode==='skew'?420:at-601;
        advance(delta/60);
        await age(w,at);
      }
      const readOnly=await point('read',await status(w));
      assert.deepEqual([readOnly.status,readOnly.finish,readOnly.cancel,readOnly.quota],['working',first.finish,0,0]);
      if(mode!=='continuous')assert.equal(readOnly.localAge,mode==='skew'?660:at+secs-360);
      const peer=await command(w,{...p,key:randomUUID()},'start');
      assert.equal(peer,at>960?'WAGE_UNVERIFIED':'WAGE_BUSY');
      report('peer',{name,peer});
      const stale=readOnly.stale;
      const failed=before&&stale&&order!=='put';
      if(mode==='abandon'){
        const other=await create(name+'-other');
        const cross=await command(other,p);
        assert.equal(cross,'WAGE_UNVERIFIED');
        report('identity',{name,cross});
        const abandon=confirm=>call(w,'life_work',{action:'cancel_record',shift_key:p.key,confirm});
        await abandon(false);
        assert.equal((await rows(w))[0].status,'working');
        assert.equal((await abandon(true)).status,'left');
      }else if(mode==='travel'||mode==='return'){
        await boot(w,name);
        const depart=await call(j,'journey_go_to',{city:'成都',when:'now',mode:'火车'});
        await drain();
        assert.equal(j.st.phase,'traveling',depart.text);
        assert.equal((await point('depart')).interrupted,true);
        if(mode==='return'){
          const back=await call(j,'journey_return_home',{mode:'instant',reason:'done'});
          await drain();
          assert.equal(j.st.phase,'home',back.text);
          assert.equal((await point('return')).interrupted,true);
        }
      }else if(['missing','late-missing','mismatch','disabled','lost-cancel'].includes(mode)){
        if(mode.endsWith('missing'))renameSync(file,file+'.bak');
        else{
          const f=read(name,'journey-public.json');
          f.updatedAt=new Date(now()-661000).toISOString();
          if(mode==='disabled')f.enabled=false;
          else{
            f.home.id=f.city.id='beijing';
            f.home.name=f.city.name='北京';
          }
          writeFileSync(file,JSON.stringify(f));
          if(mode==='lost-cancel'){
            dropCancel=true;
            const dropped=await point('cancel-offline',await info(w));
            assert.equal(dropped.stage,before?'finish':'cancel');
            if(!before)assert.match(dropped.reason,/常住城/);
            assert.equal(dropCancel,false);
            w=await reopen(name);
            await boot(w,name);
            await point('home-before-retry');
          }
        }
      }else if(mode==='interrupted'){
        await pool.query("DELETE FROM pet_ext_profiles WHERE pet_id=$1 AND ext_id='journey'",[p.petId]);
        await boot(w,name);
        assert.equal((await point('restored')).interrupted,true);
      }
      if(order!=='put'){
        if(order==='auto'){
          w.lastTickMs=60000;
          await w.tick();
          await drain();
        }
        const second=await point('retry',order==='auto'?undefined:await info(w));
        const wait=(['aligned','skew','upgrade','no-return','late-put'].includes(mode)&&at<=960&&!failed)
          || (mode==='late-missing'&&before);
        const lostBefore=before&&mode==='lost-cancel';
        assert.equal(second.status,wait?'working':lostBefore?'paid':'left',name+' retry');
        assert.equal(second.own,earned,name);
        assert.equal(second.quota,lostBefore?quota:0);
        if(wait){
          assert.equal(second.cancel,0);
          assert.equal(second.stage,'finish');
          assert.equal(second.checkHome,true);
          assert.equal(await command(w,p),'WAGE_HOME_PENDING');
        }
        if(mode==='late-put'){
          await delay(1200);
          advance(1.2/60);
          assert.ok((await point('arrival-late')).pgAge>960);
        }
        if(mode==='no-return'){
          advance(2/60);
          await age(w,961);
          const expired=await point('timeout',await info(w));
          assert.equal(expired.status,'left');
          assert.equal(expired.quota,0);
        }
      }
      if(mode!=='continuous'){
        await j.stop();
        await boot(w,name);
        const after=await point('reconnect',await status(w));
        if((at>960&&order==='put')||(!before&&mode==='late-put'))assert.equal(after.interrupted,true);
        if(mode==='aligned'||mode==='upgrade'||mode==='late-put'){
          assert.equal(after.pgGap>960,at>960||mode==='late-put',name+' gap '+after.pgGap);
        }
      }
    }
    w=await reopen(name);
    const final=await point('settled',await info(w));
    const paid=(before&&['late-missing','lost-cancel'].includes(mode))||['aligned','skew','upgrade','continuous'].includes(mode)&&at<=960
      &&!(before&&['skew','upgrade','aligned'].includes(mode)&&(at===959||mode==='skew')&&order!=='put');
    assert.equal(final.status,paid?'paid':'left',name+' '+JSON.stringify(final));
    assert.equal(final.quota,paid?quota:0);
    assert.equal(final.own,earned);
    assert.equal(final.whale,8000);
    assert.match(final.tip,paid?(role==='porter'?/实际可兑 ¥100 → 100 鲸/:/实际可兑 ¥35.74 → 35.74 鲸/):/实际可兑 ¥0 → 0 鲸/);
    assert.equal(wages(name).length,0);
    const retry=await Promise.all([command(w,p),command(w,p)]);
    assert.deepEqual(retry,[final.status,final.status]);
    assert.equal((await rows(w)).length,1);
    const repeated=await point('repeat',await info(w));
    assert.equal(repeated.own,earned);
    assert.equal(repeated.quota,final.quota);
    if(mode!=='first-stale')assert.equal((await status(w)).slot.status,'free');
    const all=ledger(name);
    const localIncome=entries=>entries.filter(l=>l.source==='life_work'||l.source==='life_career');
    assert.deepEqual(localIncome(all),localIncome(firstLedger));
    report('cases',{name,role,secs,order,at,initial:first.localAge,pgFirst:first.pgAge,locked:p.netCents,earned,paid,
      status:final.status,quota:final.quota,retry,finish:final.finish,cancel:final.cancel,available:final.tip?.match(/实际可兑 [^。]+/)?.[0],
      ledger:all.map(l=>[l.source,l.amount]),wire:since().map(e=>[e.action,e.code,e.status??e.phase??e.wage])});
    await j.stop();
  }
  t.diagnostic(`${cases.length*2} 组，逐笔核实本地结薪、原键、未发额度、重查与终态。`);
});
