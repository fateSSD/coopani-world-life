// 工资复验只连独立的 PG16。原件、候选均从实包加载，网络只在两套 Hono 实例内回环。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, appendFileSync, existsSync } from 'node:fs';

export async function setup(t) {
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
  const initial=hub;
  await (await initial('db/migrate')).runMigrations(pool);
  await (await initial('db/seed')).runSeed(pool);
  const {createApp}=await hub('app');
  const config=(await hub('config')).loadConfig({enableRateLimit:false,releasesFilePath:join(HUB_ROOT,'releases.json')});
  const a=createApp({pool,config}).app,b=createApp({pool:second,config}).app;
  const {LifeWorld}=await load(LIFE_ROOT,'src/world.ts');
  const {LifeWorld:Old}=await load(WAGE_OFFICIAL,'src/world.ts');
  const {LIFE_DEFAULTS}=await load(LIFE_ROOT,'src/config.ts');
  const home=mkdtempSync(join(tmpdir(),'synthetic-wage-r3-'));
  const url='https://wage.invalid', city='lanzhou-reedpond', minute=60000, day=1440;
  let now=Date.parse('2027-03-04T01:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const advance=m=>t.mock.timers.setTime(now+=m*minute);
  const date=iso=>{const ms=Date.parse(iso); assert.ok(ms>=now); t.mock.timers.setTime(now=ms)};
  let side=a;
  const report=(file,record)=>appendFileSync(process.env.WAGE_REPORT+'-'+file+'.jsonl',JSON.stringify(record)+'\n');
  const keys=new Map();
  const label=k=>!k?'-':keys.get(k)??(keys.set(k,'K'+(keys.size+11)),keys.get(k));
  const mask=text=>text?.replace(/[a-f0-9-]{36}/g,label);
  const requests=new Set();
  async function drain(){
    do {await new Promise(r=>setImmediate(r));await Promise.all([...requests]);} while(requests.size);
  }
  const events=[];
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    const u=new URL(input);
    assert.equal(u.origin,url);
    const data=init?.body?JSON.parse(init.body):{};
    const path=u.pathname.split('/').at(-1);
    const action=data.action??(init?.body?init.method??'POST':'read');
    const req=side.request(input,init);
    requests.add(req);
    const res=await req;
    if(['work','info','presence','journey'].includes(path)){
      const d=(await res.clone().json()).data;
      const e={utc:new Date(now).toISOString(),pool:side===a?'A':'B',path:u.pathname,action,key:label(data.key??d?.key),
        job:data.jobId,code:res.status,status:d?.status,wage:d?.wageCents,net:d?.netCents,city:data.cityId??data.payload?.cityId,phase:data.payload?.phase,home:data.payload?.homeId};
      events.push(e);report('http',e);
    }
    requests.delete(req);
    return res;
  });
  const make=(name,World=LifeWorld,town=city)=>{
    const cfg={...LIFE_DEFAULTS(),enabled:true,hubUrl:url,hubTownId:town,weatherMode:'builtin',updateNoticeEnabled:false,dlcCareerAcademyEnabled:true};
    const w=new World({dataDir:join(home,name),cfg,botName:'合成验收',now:()=>new Date(now),rnd:()=>0.01});
    w.host={log:{trace(){},debug(){},info(){},warn(){},error(){}},pushDeferred(){},pushEvent:async e=>e};
    return w;
  };
  const call=(w,name,args={})=>w.tools().find(x=>x.name===name).handler(args);
  const info=w=>call(w,'life_whale_bank_info');
  const acad=w=>call(w,'life_career',{action:'start_shift',major:'craft',shiftId:'craft-unlicensed-odd'});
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
  const rows=async w=>(await pool.query('SELECT shift_key,job_id,status,net_cents FROM wage_shifts WHERE pet_id=$1 ORDER BY started_ms',[w.hubAuth.petId])).rows;
  const read=(name,file='life-state.json')=>JSON.parse(readFileSync(join(home,name,file),'utf8'));
  const wages=name=>read(name).modData?.['life.verified-wages.v2']?.wages??[];
  const ledger=name=>{
    const path=join(home,name,'life-ledger.jsonl');
    return existsSync(path)?readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[];
  };
  return {before,pool,events,api,home,advance,date,minute,day,now:()=>now,Old,url,call,info,work,acad,ready,create,reopen,
    cash,rows,read,wages,ledger,report,label,mask,drain,useB:enabled=>{side=enabled?b:a}};
}
