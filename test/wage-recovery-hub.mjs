// 仅在隔离 PG16、合成身份下验收。WAGE_BEFORE=yes 固定首轮观测值。
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';

test('核薪跨日、撤班、旧版重存、跨端查账顺序及身份切换', async t => {
  const { WAGE_PG_PORT:port,WAGE_PG_DB:db,WAGE_PG_PASS:pass,HUB_ROOT,LIFE_ROOT,WAGE_OFFICIAL,WAGE_BEFORE }=process.env;
  assert.ok(/^wage_[0-9a-f]{10}$/.test(db) && /^\d+$/.test(port) && /^[a-f0-9]{32}$/.test(pass));
  const before=WAGE_BEFORE==='yes';
  const load=(root,file)=>import(pathToFileURL(join(root,file)));
  const hub=file=>load(HUB_ROOT,'dist/'+file+'.js');
  const {createPgPool}=await hub('db/pool');
  const conn=`postgresql://wage_test:${pass}@127.0.0.1:${port}/${db}`;
  const pool=createPgPool(conn,4), second=createPgPool(conn,4);
  t.after(()=>Promise.all([pool.close(),second.close()]));
  const check=(await pool.query("SELECT current_database() db, current_setting('server_version_num') v")).rows[0];
  assert.equal(check.db,db);
  assert.match(check.v,/^16/);
  const oldHub=file=>load(process.env.WAGE_OLD_HUB,'dist/'+file+'.js');
  const initial=before?hub:oldHub;
  await (await initial('db/migrate')).runMigrations(pool);
  await (await initial('db/seed')).runSeed(pool);
  const {createApp}=await hub('app');
  const config=(await hub('config')).loadConfig({enableRateLimit:false});
  const a=createApp({pool,config}).app,b=createApp({pool:second,config}).app;
  const {LifeWorld}=await load(LIFE_ROOT,'src/world.ts');
  const {LifeWorld:Old}=await load(WAGE_OFFICIAL,'src/world.ts');
  const {LIFE_DEFAULTS}=await load(LIFE_ROOT,'src/config.ts');
  const home=mkdtempSync(join(tmpdir(),'synthetic-wage-r2-'));
  const url='https://wage.invalid', city='lanzhou-reedpond', minute=60000, day=1440;
  let now=Date.parse(before?'2027-03-01T01:00:00Z':'2027-02-25T15:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const advance=m=>t.mock.timers.setTime(now+=m*minute);
  const date=iso=>{const ms=Date.parse(iso); assert.ok(ms>=now); t.mock.timers.setTime(now=ms)};
  let hook, side=a;
  const events=[];
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    const u=new URL(input);
    assert.equal(u.origin,url);
    const data=init?.body?JSON.parse(init.body):{};
    const path=u.pathname.split('/').at(-1);
    const send=()=>side.request(input,init);
    if(path==='work'||path==='exchange')events.push(data.action??(data.resolveOnly?'resolve':data.direction));
    return hook?hook({path,data,send}):send();
  });
  const make=(name,World=LifeWorld,town=city)=>{
    const cfg={...LIFE_DEFAULTS(),enabled:true,hubUrl:url,hubTownId:town,weatherMode:'builtin',updateNoticeEnabled:false,dlcCareerAcademyEnabled:true};
    const w=new World({dataDir:join(home,name),cfg,botName:'合成验收',now:()=>new Date(now),rnd:()=>0.01});
    w.host={log:{trace(){},debug(){},info(){},warn(){},error(){}},pushDeferred(){},pushEvent:async e=>e};
    return w;
  };
  const call=(w,name,args={})=>w.tools().find(x=>x.name===name).handler(args);
  const info=w=>call(w,'life_whale_bank_info');
  const buy=(w,amount)=>call(w,'life_whale_exchange',{direction:'to_whale',amount});
  const work=(w,job_id='flyer')=>call(w,'life_work',{action:'work',job_id});
  const api=(auth,path,body,app=side,key=randomUUID(),method=body?'POST':'GET')=>app.request(url+'/v1/'+path,{method,headers:{
    Authorization:'Bearer '+auth.token,'Content-Type':'application/json','Idempotency-Key':key},body:body?JSON.stringify(body):undefined});
  const ready=w=>{
    const s=w.state;
    for(const k of Object.keys(s.vitals))s.vitals[k]=95;
    s.conditions=[];s.updatedAt=new Date(now).toISOString();s.asleepUntil=null;
    s.rentLastDay=new Date(now+480*minute).toISOString().slice(0,10);
    w.persistState();
  };
  const create=async(name,auth,town=city,street='gaolanlu')=>{
    const w=make(name,LifeWorld,town);
    if(auth)w.hubAuth=auth;
    else{
      auth=await w.ensureHubReady(w.stateGeneration);
      assert.ok(auth);
      assert.ok((await api(auth,'towns/'+town+'/join',{street})).ok);
    }
    await w.refreshTownInfo(w.stateGeneration,{force:true});
    Object.assign(w.state.money,{ownCash:1500,allowanceCash:300,cash:1800,walletVersion:2});
    ready(w);
    return w;
  };
  const reopen=async(name,World=LifeWorld)=>{
    const w=make(name,World);
    await w.ensureHubReady(w.stateGeneration);
    w.persistState();
    return w;
  };
  const cash=w=>w.state.money.ownCash;
  const rows=async w=>(await pool.query('SELECT job_id,status FROM wage_shifts WHERE pet_id=$1 ORDER BY started_ms',[w.hubAuth.petId])).rows;
  const card=async w=>JSON.stringify((await w.panelInvoke('now','snapshot',[{passive:true}])).uiV2.modSlotCards.find(c=>c.title==='鲸联储晴雨表')??{});
  const pause=async(w,enabled)=>assert.ok((await w.panelInvoke('extensions','toggleDlcCareerAcademy',[{enabled}])).ok);
  function delay(match) {
    let release,started;
    const issued=new Promise(r=>started=r);
    const held=new Promise(r=>release=r);
    hook=async({path,data,send})=>{
      if(!match(path,data))return send();
      hook=undefined;
      const res=await send();
      started();
      await held;
      return res;
    };
    return {issued,release};
  }
  const cmd=(x,jobId='flyer')=>({jobId,petId:x.hubAuth.petId,key:randomUUID(),street:'皋兰路',townId:city,action:'start'});
  const request=(x,body,app=side)=>api(x.hubAuth,'whale-bank/work',body,app);
  const report=(file,content)=>{if(process.env.WAGE_REPORT)writeFileSync(process.env.WAGE_REPORT+'-'+file,content)};
  if(!before){
    // 用 038 原提交真实建账，包含未结班、拒单和旧 UUID 成交。保留开关，再幂等升级。
    side=(await oldHub('app')).createApp({pool,config}).app;
    const legacy=await create('upgrade');
    const auth=legacy.hubAuth,one=cmd(legacy),purchase=randomUUID();
    const exchange={direction:'to_whale',amount:15};
    assert.equal((await request(legacy,one)).status,200);
    advance(181);
    assert.equal((await request(legacy,{...one,action:'finish'})).status,200);
    const paid=await api(auth,'whale-bank/exchange',exchange,side,purchase);
    assert.equal(paid.status,201);
    const got=(await paid.json()).data;
    assert.equal((await api(auth,'whale-bank/exchange',{...exchange,amount:100})).status,429);
    const unsettled=await create('upgrade-open'),active=cmd(unsettled);
    assert.equal((await request(unsettled,active)).status,200);
    // 首轮会把名义到点当成空闲，因此能留下两张相交的未结班。
    const collide=await create('upgrade-overlap'),early=cmd(collide),late=cmd(collide);
    assert.equal((await request(collide,early)).status,200);
    advance(day);
    assert.equal((await request(collide,late)).status,200);
    advance(180);
    await pool.query('UPDATE whale_bank_config SET buy_enabled=false');
    const dump=async()=>{
      const data={};
      for(const table of ['wage_shifts','wage_purchases','whale_ledger','whale_accounts','whale_bank_config']){
        data[table]=(await pool.query('SELECT to_jsonb(t) AS val FROM '+table+' t ORDER BY 1')).rows;
      }
      return data;
    };
    const original=await dump();
    for(let i=0;i<2;i++){
      await (await hub('db/migrate')).runMigrations(pool);
      assert.deepEqual(await dump(),original);
    }
    side=a;
    const receipt=await api(auth,'whale-bank/exchange',exchange,b,purchase);
    assert.ok(receipt.ok);
    assert.deepEqual((await receipt.json()).data,got);
    assert.deepEqual(await dump(),original);
    const prior=await info(legacy);
    assert.equal(prior.buyEnabled,false);
    assert.equal(prior.wageCents,8500);
    assert.equal((await rows(unsettled))[0].status,'working');
    assert.equal((await request(unsettled,{...active,action:'cancel'})).status,200);
    assert.equal((await request(collide,{...late,action:'finish'},b)).status,409);
    assert.equal((await request(collide,{...early,action:'finish'})).status,200);
    assert.equal((await request(collide,{...late,action:'finish'},b)).status,409);
    assert.equal((await request(collide,{...late,action:'cancel'},b)).status,200);
    assert.equal((await info(collide)).wageCents,10000);
    t.diagnostic('038 两张已重叠的 working 在升级后先结原班，另一班两次拒绝重复核薪，明确放弃后不再占用');
    await pool.query('UPDATE whale_bank_config SET buy_enabled=true');
    date('2027-03-01T01:00:00Z');
    t.diagnostic('038 → 039 重跑两次，开关、未结班、拒单、历史原键成交查回、鲸账和账户逐行相同 '+JSON.stringify(Object.fromEntries(Object.entries(original).map(([k,v])=>[k,v.length]))));
  }
  for(const lag of [0,32]){
    const w=await create('cancel'+lag);
    const start=await work(w,'menu_copy');
    assert.match(start.text,/总服已登记/);
    advance(3);
    if(lag)hook=({data,send})=>{if(data.action==='cancel')throw Error('断线');return send()};
    const stopped=(await call(w,'life_act',{kind:'cancel'})).text;
    assert.equal(cash(w),1500);
    const open=(await rows(w))[0].status;
    advance(lag);
    hook=undefined;
    const second=(await work(w)).text;
    advance(181);
    const q=await info(w);
    t.diagnostic(`撤班延迟 ${lag} 分 → ${open} / ${stopped.split('现在五条')[0]} / ${second.split('\n').at(-1)} / 本地 ${cash(w)} 核 ${q.wageCents}`);
    assert.equal(cash(w),1600);
    assert.equal(q.wageCents,lag?0:10000);
    if(!before){
      assert.match(stopped,/本地/);
      assert.match(stopped,lag?/总服.*待核/:/总服.*释放/);
      if(lag) assert.match(second,/早退|名额.*占用/);
    }
  }
  date('2027-03-02T15:20:00Z');
  const p=await create('pause'),peer=await create('peer',p.hubAuth);
  if(!before){
    const quote=await call(p,'life_career',{action:'board',major:'craft',shiftId:'craft-unlicensed-odd'});
    assert.match(quote.text,/预计完班可核 ¥35.74/);
    assert.equal((await rows(p)).length,0);
  }
  const academy=await call(p,'life_career',{action:'start_shift',major:'craft',shiftId:'craft-unlicensed-odd'});
  assert.match(academy.text,/总服已登记/);
  advance(10);await pause(p,false);
  advance(85);await pause(p,true);
  side=b;
  const overlap=await work(peer);
  side=a;
  advance(80);await info(p);
  advance(100);const joint=await info(peer);
  t.diagnostic(`跨日停表，第二端 ${overlap.text.split('\n').at(-1)}，名义重叠后实核 ${joint.wageCents}，班数 ${(await rows(p)).length}`);
  assert.equal(joint.wageCents,before?13574:3574);
  assert.equal((await rows(p)).length,before?2:1);
  date('2027-03-04T01:00:00Z');
  let w=await create('downgrade');
  assert.match((await work(w)).text,/总服已登记/);
  advance(5);
  w.state.modData.__compatProbe={proof:'survives',nested:[1,2]};
  w.persistState();
  const old=await reopen('downgrade',Old);
  assert.deepEqual(old.state.modData.__compatProbe,{proof:'survives',nested:[1,2]});
  t.diagnostic('旧版原件重存后独立 modData 命名空间原样保留');
  assert.ok(old.state.activity);
  w=await reopen('downgrade');
  advance(181);
  const after=await info(w);
  t.diagnostic(`3.17.1 重存再升，工资本地 ${cash(w)} 额度 ${after.wageCents} 状态 ${(await rows(w))[0].status}`);
  assert.equal(after.wageCents,before?0:10000);
  w=await create('reads');
  const other=(await create('other')).hubAuth;
  const self=w.hubAuth;
  const two=await create('second',self);
  await work(w);advance(180);await info(w);
  await buy(w,80);await info(w);
  const race=delay(path=>path==='info');
  const slow=info(w);await race.issued;
  side=b;
  assert.equal((await buy(two,10)).whaleReceived,10);
  side=a;
  const fast=await info(w);assert.equal(fast.wageCents,1000);
  race.release();const delayed=await slow;
  const snapshot=await card(w);
  const capture=async(x,tag)=>{
    const data=await x.panelInvoke('now','snapshot',[{passive:true}]);
    report('panel-'+tag+'.json',JSON.stringify(data));
  };
  await capture(w,'late');
  t.diagnostic(`乱序查账 先发后回 ${delayed.wageCents??'作废'} 后发先回 ${fast.wageCents} 面板 ${w.bankInfo?.wageCents}`);
  assert.equal(w.bankInfo.wageCents,before?2000:1000);
  assert.match(snapshot,before?/已核可兑余额 ¥20/:/已核可兑余额 ¥10/);
  hook=async({path,send})=>{const res=await send();if(path==='exchange')throw Error('已发送');return res};
  assert.match((await buy(w,10)).text,/保留预扣/);hook=undefined;
  await capture(w,'pending');
  w.hubAuth=other;
  const switched=await info(w);
  await capture(w,'other');
  const foreign=await buy(w,15);
  const funds=await call(w,'life_finance',{currency:'whale',range:'all'});
  t.diagnostic(`换人 最近鲸账 ${switched.recentWhaleLedger?.length} 笔 / 汇总 ${funds.count} 笔 / ${foreign.text}`);
  assert.equal(switched.recentWhaleLedger.length,before?1:0);
  assert.equal(funds.count,before?1:0);
  if(!before)assert.doesNotMatch(foreign.text,/原参数|amount|10 元/);
  w.hubAuth=self;
  assert.equal((await buy(w,10)).whaleReceived,10);
  assert.equal(cash(w),1510);
  // 新单尚未到服或成功后丢回复，旧端只知道同参重试，不能将其变成新购或退款。
  for(const loss of before?['before','after']:['before','after','delayed']){
    advance(day);
    const name='purchase-'+loss;
    let x=await create(name);
    await work(x);advance(181);await info(x);
    let late;
    hook=async({path,send})=>{
      if(path!=='exchange')return send();
      if(loss!=='after')late=send;else await send();
      throw Error('未知');
    };
    assert.match((await buy(x,24)).text,/保留预扣/);
    hook=undefined;
    const original=x.state.whale.pending.key;
    const previous=await reopen(name,Old);
    const oldResponse=await buy(previous,24);
    const status=await info(previous);
    t.diagnostic(`旧版同参 ${loss} / ${oldResponse.text} / 余额 ${status.balance} 预扣后自有 ${cash(previous)}`);
    assert.equal(cash(previous),1576);
    assert.equal(status.balance,loss!=='after'&&!before?80:104);
    if(!before) assert.equal(previous.state.whale.pending.key,original);
    x=await reopen(name);
    if(!before){
      if(loss==='delayed')assert.equal((await late()).status,201);
      const result=await buy(x,24);
      if(loss==='before'){
        assert.match(result.text,/已退回/);
        assert.equal((await late()).status,409);
        assert.equal(cash(x),1600);
      }else{
        assert.equal(result.whaleReceived,24);
        assert.equal(cash(x),1576);
      }
      assert.equal((await info(x)).balance,loss==='before'?80:104);
    }
  }
  for(const startFirst of [true,false]){
    advance(day);
    const name='late'+startFirst;
    let x=await create(name);
    let late;
    hook=({data,send})=>{if(data.action==='start'){late=send;throw Error('登记仍在路上')}return send()};
    await work(x);
    hook=undefined;
    advance(1);
    const key=x.state.whale.wages[0].key;
    await info(x);
    const retained=x.state.whale.wages?.[0]?.key===key;
    assert.equal((await rows(x)).length,0);
    x=await reopen(name);
    if(startFirst)await late();
    advance(2);
    await call(x,'life_act',{kind:'cancel'});
    if(!startFirst)await late();
    const blocked=(await rows(x)).some(row=>row.status==='working');
    t.diagnostic(`查无保留 ${retained} 迟到先于撤班 ${startFirst} 残留 working ${blocked}`);
    assert.equal(retained,!before);
    assert.equal(blocked,before);
    const next=await work(x);
    advance(181);
    const q=await info(x);
    assert.equal(q.wageCents,before?0:10000,next.text);
  }
  date('2027-03-12T15:20:00Z');
  const delayedA=await create('effort'),delayedB=await create('peer-effort',delayedA.hubAuth);
  const acad=w=>call(w,'life_career',{action:'start_shift',major:'craft',shiftId:'craft-unlicensed-odd'});
  const tool=await call(delayedA,'life_career',{action:'equip_tools',major:'craft',tools:['tool-craft-effort-t2']});
  assert.ok(tool.ok,tool.text);
  const longer=await acad(delayedA);
  assert.match(longer.text,/104 分钟/);
  const ref=delayedA.state.whale.wages[0];
  advance(90);
  const otherJob=await work(delayedB);
  advance(14);
  const firstEnd=await info(delayedA);
  assert.equal(firstEnd.wageCents,3574);
  const retry={petId:ref.petId,key:ref.key,jobId:ref.jobId,street:ref.street,townId:ref.townId,action:'finish'};
  assert.equal((await api(delayedA.hubAuth,'whale-bank/work',retry,b)).status,200);
  advance(166);
  const bothEnd=await info(delayedB);
  t.diagnostic(`省力104分钟，90分时第二端 ${otherJob.text.split('\n').at(-1)}，104分核 ${firstEnd.wageCents}，最终 ${bothEnd.wageCents}`);
  assert.equal(bothEnd.wageCents,before?13574:3574);
  const project=(name,phase,seconds=0,id='beijing')=>{
    const cityName=id==='beijing'?'北京':'兰州';
    writeFileSync(join(home,name,'journey-public.json'),JSON.stringify({
      phase,updatedAt:new Date(now-seconds*1000).toISOString(),city:{id,name:cityName,timezone:'Asia/Shanghai'},
      home:{id:'lanzhou',name:'兰州'},clock:{worldNow:new Date(now).toISOString(),speed:1},
    }));
  };
  for(const age of [1,601,1801,'home','away-at-end','stale-at-end','traveling','conflict']){
    for(const type of ['ordinary','academy']){
      advance(day);
      const name=type+age;
      const x=await create(name);
      const local=typeof age==='number';
      if(local)project(name,'staying',age);
      else project(name,age==='traveling'?'traveling':'home',1,age==='conflict'?'beijing':'lanzhou');
      const opened=type==='ordinary'?await work(x,'porter'):await acad(x);
      advance(type==='ordinary'?241:91);
      if(age==='stale-at-end')project(name,'home',601,'lanzhou');
      else if(local||age==='away-at-end')project(name,'staying',1);
      else project(name,'home',1,'lanzhou');
      const q=await info(x);
      t.diagnostic(`地点 ${type} ${age} 本地 ${cash(x)} / 总服 ${q.wageCents} / ${opened.text.split('\n').at(-1).slice(-45)}`);
      if(!before){
        assert.equal(q.wageCents,age==='home'?(type==='ordinary'?11200:3574):0,opened.text);
        assert.ok(!(await rows(x)).some(r=>r.status==='working'));
      }
    }
  }
  // 同一笔 24 元，查账及预检均 1:1 零费，仅提交前换到 9001/2345 基点。
  advance(day);
  let price=await create('quote');
  await work(price);advance(180);
  assert.equal((await info(price)).wageCents,10000);
  const setPrice=async(rate=10000,fee=0)=>pool.query('UPDATE whale_bank_config SET exchange_rate_bps=$1,buy_fee_bps=$2',[rate,fee]);
  let firstOffer;
  hook=async({path,data,send})=>{
    if(path==='exchange'&&!data.resolveOnly){
      firstOffer=data.minNetCents;
      await setPrice(9001,2345);
      hook=undefined;
    }
    return send();
  };
  const repriced=await buy(price,24);
  const quoteStatus=await info(price);
  t.diagnostic(`变价 24 元，报价净额下限 ${firstOffer??'无'} 分 / ${repriced.text} / 本地 ${cash(price)} 总服 ${quoteStatus.balance} 鲸 余 ${quoteStatus.wageCents} 分 日用 ${quoteStatus.todayBuyUsed}`);
  if(before){
    assert.equal(repriced.whaleReceived,16.53);
    assert.equal(repriced.feeWhale,5.07);
    assert.equal(cash(price),1576);
    assert.equal(quoteStatus.wageCents,7600);
    return;
  }
  assert.equal(firstOffer,2400);
  assert.deepEqual([cash(price),quoteStatus.balance,quoteStatus.wageCents,quoteStatus.todayBuyUsed],[1600,80,10000,0]);
  assert.match(repriced.text,/16\.53/);
  assert.match(repriced.text,/5\.07/);
  assert.match(repriced.text,/accept_net/);
  await capture(price,'price');
  price=await reopen('quote');
  assert.match((await buy(price,24)).text,/accept_net/);
  assert.equal(cash(price),1600);
  const agree=net=>call(price,'life_whale_exchange',{direction:'to_whale',amount:24,accept_net:net});
  assert.match((await agree(24)).text,/accept_net/);
  assert.equal(cash(price),1600);
  const cost=await agree(16.53);
  assert.deepEqual([cost.whaleReceived,cost.feeWhale,cash(price)],[16.53,5.07,1576]);
  await setPrice();
  const hist=await api(price.hubAuth,'whale-bank/exchange',{direction:'to_whale',amount:24,wagePetId:price.hubAuth.petId,resolveOnly:true},b,cost.key);
  const book=(await hist.json()).data;
  assert.deepEqual([book.whaleReceived,book.feeWhale,book.exchangeRateBps,book.buyFeeBps],[16.53,5.07,9001,2345]);
  assert.equal((await info(price)).wageCents,7600);
  await setPrice(9001,2345);
  const repeated=await buy(price,24);
  assert.match(repeated.text,/accept_net/);
  assert.equal(cash(price),1576);
  assert.match((await buy(price,9)).text,/至少 10/);
  await setPrice();
  t.diagnostic('变价单封存后未用额度及日限。重开和旧净额选择均未成交，明确改选 16.53 后成交 1 笔，改回原价查回仍为 16.53+5.07。已报与预检间下调也阻断');
  // 在客户端没有旅程投影时，经总服现有上传接口提供反证，用数据库时钟构造已断更记录。
  const publish=async(x,phase,cityId,age=0,presence=cityId)=>{
    const r=await api(x.hubAuth,'journey/presence',{cityId:presence,slot:'morning',dateKey:new Date(now).toISOString().slice(0,10)});
    assert.equal(r.status,200);
    const ext=await api(x.hubAuth,'core/pets/me/ext/journey',{schemaVer:1,payload:{phase,cityId,homeId:'lanzhou'}},b,randomUUID(),'PUT');
    assert.equal(ext.status,200);
    if(age)for(const table of ['journey_presence','pet_ext_profiles']){
      await pool.query('UPDATE '+table+" SET updated_at=now()-$2*interval '1 second' WHERE pet_id=$1",[x.hubAuth.petId,age]);
    }
  };
  for(const mode of ['none','home','stale601','stale1801','mismatch','travel','away','end-away','end-stale','end-missing']){
    for(const role of ['porter','academy']){
      advance(day);
      const x=await create('hub-place-'+mode+role);
      if(mode==='home'||mode.startsWith('end-'))await publish(x,'home','lanzhou');
      if(mode.startsWith('stale'))await publish(x,'staying','beijing',Number(mode.slice(5)));
      if(mode==='mismatch')await publish(x,'home','lanzhou',0,'beijing');
      if(mode==='travel')await publish(x,'traveling','lanzhou');
      if(mode==='away')await publish(x,'staying','beijing');
      const accepted=role==='porter'?await work(x,role):await acad(x);
      const registered=(await rows(x)).length===1;
      assert.equal(registered,mode==='home'||mode==='none'||mode.startsWith('end-'),accepted.text);
      advance(role==='porter'?239:89);
      if(mode==='home')await publish(x,'home','lanzhou');
      if(mode==='end-away')await publish(x,'staying','beijing');
      if(mode==='end-stale')await publish(x,'home','lanzhou',601);
      if(mode==='end-missing'){
        await pool.query('DELETE FROM journey_presence WHERE pet_id=$1',[x.hubAuth.petId]);
        await pool.query("DELETE FROM pet_ext_profiles WHERE pet_id=$1 AND ext_id='journey'",[x.hubAuth.petId]);
      }
      advance(1);
      const outcome=await info(x);
      const state=(await rows(x))[0]?.status??'unverified';
      t.diagnostic(`总服旅程 ${role} ${mode} 登记 ${registered} 本地 ${cash(x)} 额度 ${outcome.wageCents} 终态 ${state}`);
      assert.equal(cash(x),role==='porter'?1612:1542.75);
      assert.equal(outcome.wageCents,mode==='none'||mode==='home'?(role==='porter'?11200:3574):0);
      assert.notEqual(state,'working');
      if(mode.startsWith('end-'))assert.match(outcome.text,/总服旅程地点冲突/);
    }
  }

  // 首轮私包 UUID 在二轮重存后，旧版可识别阻塞锁。原键仍在独立区。
  const {LifeWorld:R1}=await load(process.env.WAGE_R1,'src/world.ts');
  const originalSave=await create('r1-key');
  await work(originalSave);advance(180);await info(originalSave);
  const v1=await reopen('r1-key',R1);
  hook=({path,send})=>{if(path==='exchange')throw Error('首轮尚未到服');return send()};
  assert.match((await buy(v1,24)).text,/保留预扣/);
  hook=undefined;
  const privateKey=v1.state.whale.pending.key;
  const reprotected=await reopen('r1-key');
  assert.equal(reprotected.state.whale.pending.key,privateKey);
  const downgraded=await reopen('r1-key',Old);
  assert.equal(downgraded.state.whale.pending.key,'');
  const attempted=await buy(downgraded,24);
  assert.match(attempted.text,/缺少幂等键/);
  assert.equal(cash(downgraded),1576);
  assert.equal((await info(downgraded)).balance,80);
  const elevated=await reopen('r1-key');
  assert.equal(elevated.state.whale.pending.key,privateKey);
  assert.match((await buy(elevated,24)).text,/已退回/);
  assert.equal(cash(elevated),1600);
  t.diagnostic('首轮 UUID 待核经二轮迁移，原版只见自己认识的空键锁，再升原键封存后退款，无第二次扣款');

  // 跨日实际相邻的班次应当接续，原班在名义到点后仍不能被挤占。
  date('2027-05-01T15:20:00Z');
  const adj=await create('adjacent'),next=await create('adjacent2',adj.hubAuth);
  await call(adj,'life_career',{action:'equip_tools',major:'craft',tools:['tool-craft-effort-t2']});
  assert.match((await acad(adj)).text,/104 分钟/);
  advance(90);
  await next.refreshTownInfo(next.stateGeneration,{force:true});
  const whenBusy=await call(next,'life_work',{action:'list',job_id:'flyer'});
  assert.match(whenBusy.text,/本地工资.*未结班次/);
  advance(14);
  assert.equal((await request(next,cmd(next),b)).status,409);
  assert.equal((await info(adj)).wageCents,3574);
  await next.refreshTownInfo(next.stateGeneration,{force:true});
  assert.match((await call(next,'life_work',{action:'list',job_id:'flyer'})).text,/预计完班可核 ¥100/);
  assert.match((await work(next)).text,/总服已登记/);
  advance(180);
  assert.equal((await info(next)).wageCents,13574);
  const intervals=(await pool.query('SELECT started_ms,closed_ms FROM wage_shifts WHERE pet_id=$1 ORDER BY started_ms',[adj.hubAuth.petId])).rows;
  assert.equal(intervals[0].closed_ms,intervals[1].started_ms);
  t.diagnostic('省力班 90 分钟预览提示占用，104 分钟未结仍拒绝，原班结算后同毫秒衔接 180 分钟新班，合计 13574 分');

  // 两个独立连接同时开班与撤班，重试、查询均以同一终态为准。
  const sealed=await create('concurrent-keys');
  for(let i=0;i<8;i++){
    const req=cmd(sealed);
    assert.equal((await request(sealed,{...req,action:'lookup'})).status,404);
    const concurrent=await Promise.all([request(sealed,req,a),request(sealed,{...req,action:'cancel'},b)]);
    assert.deepEqual(concurrent.map(r=>r.status),[200,200]);
    assert.equal((await (await request(sealed,req,b)).json()).data.status,'cancelled');
  }
  assert.equal((await rows(sealed)).filter(r=>r.status==='working').length,0);
  const orphan=cmd(sealed);
  assert.equal((await request(sealed,orphan)).status,200);
  advance(day);
  const resumed=await reopen('concurrent-keys');
  const oldFunds=cash(resumed);
  const abandoned=key=>call(resumed,'life_work',{action:'cancel_record',shift_key:key,confirm:true});
  for(let i=0;i<2;i++){
    const status=await call(resumed,'life_work',{action:'wage_status'});
    assert.equal(status.slot.key,orphan.key);
    assert.equal(status.slot.status,'working');
  }
  assert.match((await abandoned(randomUUID())).text,/未操作/);
  assert.match((await call(resumed,'life_work',{action:'cancel_record',shift_key:orphan.key})).text,/未操作/);
  assert.equal((await abandoned(orphan.key)).status,'left');
  assert.equal(cash(resumed),oldFunds);
  assert.equal((await info(resumed)).wageCents,0);
  assert.equal((await request(resumed,cmd(resumed))).status,200);
  t.diagnostic('8 组并发开撤原键重放均为取消。旧档无凭据时只读找回总服原班，错键和未确认均无效，明确放弃后无扣款或发额、次日可接班');

  // 交易前的读和交易中的读都可能晚回。旧读不能复写新交易，新读期间须给出缓存提示。
  advance(day);
  const trade=await create('trade');
  await work(trade);advance(180);await info(trade);
  assert.equal((await buy(trade,25)).whaleReceived,25);
  const oldRead=delay(p=>p==='info'),priorRead=info(trade);
  await oldRead.issued;
  const tx=delay(p=>p==='exchange'),sale=buy(trade,20);
  await tx.issued;
  const during=await info(trade);
  assert.match(during.text,/预扣 ¥20 待核/);
  assert.match(during.text,/缓存/);
  const middle=delay(p=>p==='info'),later=info(trade);
  await middle.issued;
  tx.release();
  assert.equal((await sale).whaleReceived,20);
  middle.release();oldRead.release();
  for(const result of await Promise.all([later,priorRead]))assert.match(result.text,/作废/);
  assert.deepEqual([trade.bankInfo.balance,trade.bankInfo.wageCents,cash(trade)],[125,5500,1555]);
  assert.doesNotMatch(await card(trade),/预扣|当前实际可兑待重查/);
  await capture(trade,'trade');
  t.diagnostic('交易前及交易中旧读作废，余额 125 鲸，已核 55 元，实有 1555 元，待核提示清除');
  const slowIdentity=delay(p=>p==='info'),priorIdentity=info(trade);
  await slowIdentity.issued;
  const mine=trade.hubAuth;
  trade.hubAuth=other;
  assert.equal(trade.bankInfo,undefined);
  await info(trade);
  slowIdentity.release();
  assert.match((await priorIdentity).text,/作废/);
  assert.equal(trade.bankInfo.balance,80);
  trade.hubAuth=null;
  assert.equal(trade.bankInfo,undefined);
  assert.equal((await call(trade,'life_finance',{currency:'whale',range:'all'})).count,0);
  trade.hubAuth={...mine,hubUrl:'https://different.invalid'};
  assert.equal((await call(trade,'life_finance',{currency:'whale',range:'all'})).count,0);
  trade.hubAuth=mine;
  assert.equal((await info(trade)).recentWhaleLedger.length,2);
  const ledger=await load(LIFE_ROOT,'src/ledger.ts');
  const area=join(home,'trade');
  ledger.appendWhaleLedger(area,{id:'legacy-unknown',ts:new Date(now).toISOString(),kind:'income',source:'bank_exchange_in',amount:31});
  assert.equal(ledger.readWhaleLedger(area).length,3);
  assert.equal((await info(trade)).recentWhaleLedger.length,2);
  assert.equal((await call(trade,'life_finance',{currency:'whale',range:'all'})).count,2);

  // 查回的拒单回复到达前切换身份，旧回复不得退款。
  hook=({path,send})=>{if(path==='exchange')throw Error('断线未到服');return send()};
  await buy(trade,15);hook=undefined;
  assert.equal(cash(trade),1540);
  const reject=delay((path,data)=>path==='exchange'&&data.resolveOnly),recovery=buy(trade,15);
  await reject.issued;
  trade.hubAuth=other;
  reject.release();await recovery;
  assert.equal(cash(trade),1540);
  assert.doesNotMatch((await info(trade)).text,/预扣|待核金额|购汇入账/);
  trade.hubAuth=mine;
  assert.match((await info(trade)).text,/预扣 ¥15 待核/);
  assert.match((await buy(trade,15)).text,/已退回/);
  assert.equal(cash(trade),1555);
  assert.equal((await info(trade)).recentWhaleLedger.length,2);
  t.diagnostic('身份不明、异服同名、异人、无归属旧账均不展示。回原身份可见两笔，拒单迟到不跨人退款，原人封存后退 15 元');

  // 两本流水写失败，主档已提交，原版重存后以原流水编号逐本复原。
  advance(day);
  let backed=await create('journals');
  await work(backed);advance(180);await info(backed);
  const files=['life-ledger.jsonl','life-whale-ledger.jsonl'].map(f=>join(home,'journals',f));
  for(const file of files){if(existsSync(file))renameSync(file,file+'.prior');mkdirSync(file)}
  assert.equal((await buy(backed,24)).whaleReceived,24);
  assert.equal(backed.state.whale.pendingLedger.length,1);
  assert.equal(backed.state.pendingCashLedger.length,1);
  await reopen('journals',Old);
  backed=await reopen('journals');
  assert.equal(backed.state.whale.pendingLedger.length,1);
  assert.equal(backed.state.pendingCashLedger.length,1);
  for(const file of files){renameSync(file,file+'.blocked');if(existsSync(file+'.prior'))renameSync(file+'.prior',file)}
  for(let i=0;i<2;i++){
    backed.flushPendingCashLedger();backed.flushPendingWhaleLedger();backed.persistState();
    backed=await reopen('journals');
  }
  assert.equal(cash(backed),1576);
  assert.equal((await info(backed)).balance,104);
  assert.equal(ledger.readWhaleLedger(join(home,'journals')).length,1);
  assert.equal(ledger.readLedgerV2(join(home,'journals')).filter(e=>e.source==='life_whale_exchange').length,1);
  t.diagnostic('双流水落盘阻塞 → 原件重存 → 再升补两本流水各一笔，重开不重复，1576 元与 104 鲸');

  // 一份本地钱包先后切换两名总服账户，各保留自己的未知结果。一次已成交，一次未到达。
  advance(day);
  let dual=await create('dual-owner');
  const peerDual=await create('dual-peer');
  const idA=dual.hubAuth,idB=peerDual.hubAuth;
  await work(dual);await work(peerDual);advance(180);await info(dual);await info(peerDual);
  hook=async({path,send})=>{const res=await send();if(path==='exchange')throw Error('A 已成交');return res};
  assert.match((await buy(dual,17)).text,/保留预扣/);
  dual.hubAuth=idB;
  hook=({path,send})=>{if(path==='exchange')throw Error('B 未到服');return send()};
  assert.match((await buy(dual,21)).text,/保留预扣/);
  hook=undefined;
  assert.equal(cash(dual),1562);
  await reopen('dual-owner',Old);
  dual=await reopen('dual-owner');
  dual.hubAuth=idA;
  const aOnly=(await info(dual)).text;
  assert.match(aOnly,/预扣 ¥17/);assert.doesNotMatch(aOnly,/预扣 ¥21/);
  assert.equal((await buy(dual,17)).whaleReceived,17);
  dual.hubAuth=idB;
  const bOnly=(await info(dual)).text;
  assert.match(bOnly,/预扣 ¥21/);assert.doesNotMatch(bOnly,/预扣 ¥17|购汇入账/);
  assert.match((await buy(dual,21)).text,/已退回/);
  assert.equal(cash(dual),1583);
  assert.equal((await info(dual)).recentWhaleLedger.length,0);
  dual.hubAuth=idA;
  assert.equal((await info(dual)).recentWhaleLedger.length,1);
  t.diagnostic('同档 A 已成交 17 与 B 未到 21 同时待核，旧版重存再升只见本人，A 查回一次、B 封存后退款，钱包仅支出 17');

  // 在合成库新建未绑定同名城，保留 034 原有四城约束。学龄只用服务端实际核准的 30 班。
  await pool.query("INSERT INTO towns(id,name,streets_json) SELECT 'hangzhou','杭州',streets_json FROM towns WHERE id=$1",[city]);
  const input=readFileSync(process.env.WAGE_MATRIX,'utf8').trim().split(/\r?\n/).slice(1).map(line=>{
    const [role,job,town,street,,,admit,expectedCent,,,minutes]=line.split('\t');
    return {role,job,town,street,yes:admit==='true',net:Number(expectedCent),minutes:Number(minutes)};
  });
  assert.equal(input.length,167);
  const {JOBS,jobAllowedAt}=await load(LIFE_ROOT,'src/jobs.ts');
  const {wageJobs}=await hub('services/wage-jobs');
  assert.equal(wageJobs.length,53);
  assert.equal(JOBS.length,135);
  assert.deepEqual(input.filter(q=>q.role==='job').map(q=>q.job).sort(),JOBS.map(j=>j.id).sort());
  const cases=new Map();
  const postings=['role\tjob\ttown\tstreet\tbinding\thttp\tadmit\ttermMinutes\tquoteCent\tfinishHttp\tterminal\tpaidCent'];
  const localReports=['job\ttown\tlocalPlace\tphase\tlocalOnlyAllowed\tlock\tlocalNet\tregistered\tpaidCent'];
  let verified=0,school=0;
  for(const c of input){
    if(!cases.has(c.town)){
      const {rows:[profile]}=await pool.query('SELECT name,streets_json,journey_city_id FROM towns WHERE id=$1',[c.town]);
      if(c.town==='hangzhou')assert.equal(profile.journey_city_id,null);
      const streetId=profile.streets_json.find(s=>s.name===c.street).id;
      const actor=await create('matrix-'+c.town,undefined,c.town,streetId);
      const nextKey=job=>({...cmd(actor,job),street:c.street,townId:c.town});
      cases.set(c.town,{profile,streetId,actor,nextKey});
      for(let i=0;i<30;i++){
        advance(day);
        const req=nextKey('flyer');
        const start=await request(actor,req);
        assert.equal(start.status,200,c.town);
        advance(180);
        const done=await request(actor,{...req,action:'finish'},b);
        assert.equal((await done.json()).data.status,'paid');
      }
    }
    const {profile,actor,nextKey}=cases.get(c.town);
    advance(day);
    const req=nextKey(c.job),r=await request(actor,req);
    const json=await r.json(),res=json.data;
    let close=0,paid=0,terminal=json.error?.code,minutes=0;
    if(r.ok){
      assert.equal(res.status,'working');
      minutes=(res.dueMs-now)/minute;
      assert.equal(minutes,c.minutes,c.job);
      assert.equal(res.netCents,c.net,c.job);
      advance(minutes);
      const finish=await request(actor,{...req,action:'finish'},b);
      close=finish.status;
      terminal=(await finish.json()).data.status;
      assert.equal(terminal,'paid');
      const {rows:[accepted]}=await pool.query("SELECT net_cents FROM wage_shifts WHERE pet_id=$1 AND shift_key=$2 AND status='paid'",[req.petId,req.key]);
      paid=Number(accepted.net_cents);
      assert.equal(paid,c.net);
      if(c.role==='job')verified++;else school++;
    }else{
      assert.equal(r.status,422,c.job);
      assert.equal(terminal,'WAGE_UNVERIFIED');
    }
    assert.equal(c.yes,r.ok,c.job);
    postings.push([c.role,c.job,c.town,c.street,profile.journey_city_id??'-',r.status,!!res,minutes,res?.netCents??0,close,terminal,paid].join('\t'));
  }
  assert.deepEqual([verified,school],[49,8]);
  report('matrix.tsv',postings.join('\n')+'\n');
  t.diagnostic('HTTP 全 167 岗，普通 135 中核薪表内 53、登记及完工核额 49，学院 32 中 8，余 110 拒绝。五城各 30 天工龄均用真实登记、完工接口积累');
  const localById=async(job,trip=false)=>{
    advance(day);
    const c=input.find(e=>e.job===job),def=JOBS.find(e=>e.id===job);
    const {actor,profile,streetId}=cases.get(c.town);
    const name=(trip?'away-':'local-')+job;
    const x=trip?await create(name):await create(name,actor.hubAuth,c.town,streetId);
    x.state.job.days=30;ready(x);
    if(trip)project(name,'staying',1);
    assert.ok(jobAllowedAt(def,trip?'staying':'home',trip?'北京':profile.name));
    const quota=async()=>Number((await pool.query("SELECT COALESCE(sum(net_cents),0) n FROM wage_shifts WHERE pet_id=$1 AND status='paid'",[x.hubAuth.petId])).rows[0].n);
    const initial=await quota();
    const preview=await call(x,'life_work',{action:'list',job_id:job});
    const result=await work(x,job);
    assert.ok(x.state.activity,result.text+' '+preview.text);
    const lock=result.text.split('\n')[0].replaceAll('\t',' ').slice(0,205);
    const registered=(await rows(x)).some(s=>s.status==='working');
    assert.equal(registered,!trip&&c.yes,result.text);
    advance(def.minutes);
    if(trip)project(name,'staying',1);
    await info(x);
    const net=Math.round((cash(x)-1500)*100),added=await quota()-initial;
    assert.ok(net>0,result.text);
    assert.equal(added,registered?c.net:0,job);
    assert.ok(net>=added);
    localReports.push([job,trip?'lanzhou → beijing':c.town,def.place,trip?'staying':'home',true,lock,net/100,registered,added].join('\t'));
  };
  const allLimited=JOBS.filter(j=>j.place==='destination'&&j.cities?.length);
  const limited=allLimited.filter(j=>wageJobs.some(([id])=>j.id===id));
  assert.equal(allLimited.length,21);
  assert.equal(limited.length,13);
  for(const job of [...limited.map(j=>j.id),'hz_quadruped_tester','porter'])await localById(job);
  await localById('bj_pastry_packer',true);
  await localById('waiter',true);
  report('local-jobs.tsv',localReports.join('\n')+'\n');
  t.diagnostic('鱼生实接并结算 13 个限城 destination，另测杭州 home、搬货、停驻北京点心与端盘子。旅行只计本地，未绑定城的不限城 flyer 可核，限城岗均未核');

});
