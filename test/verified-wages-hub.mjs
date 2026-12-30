// 独立空 PG16 库 + 已构建的 HUB_ROOT。只允许回环测试库，所有 HTTP 在进程内走真实 Hono 路由。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { readLedgerV2, readWhaleLedger } from '../src/ledger.ts';

test('PG16 · 总服双连接 + Life 真工具与落盘重启', async t => {
  const { WAGE_PG_PORT: port, WAGE_PG_DB: db, WAGE_PG_PASS: pass, HUB_ROOT } = process.env;
  assert.ok(/^wage_[0-9a-f]{10}$/.test(db) && /^\d+$/.test(port) && /^[a-f0-9]{32}$/.test(pass));
  const load = file => import(pathToFileURL(join(HUB_ROOT,'dist',file)));
  const {createApp} = await load('app.js');
  const {loadConfig} = await load('config.js');
  const {createPgPool} = await load('db/pool.js');
  const {runMigrations} = await load('db/migrate.js');
  const {runSeed} = await load('db/seed.js');
  const conn = `postgresql://wage_test:${pass}@127.0.0.1:${port}/${db}`;
  const pool = createPgPool(conn,4), second = createPgPool(conn,4);
  const dir = mkdtempSync(join(tmpdir(),'wage-e2e-'));
  t.after(async () => {
    await Promise.all([pool.close(),second.close()]);
    rmSync(dir,{recursive:true,force:true});
  });
  const meta = await pool.query("SELECT current_database() AS db, current_setting('server_version_num') AS version");
  assert.equal(meta.rows[0].db,db);
  assert.match(meta.rows[0].version,/^16/);
  await runMigrations(pool);
  await runMigrations(pool);
  const migrationIds=(await pool.query("SELECT id FROM _hub_migrations WHERE id >= '035' ORDER BY id")).rows.map(r=>r.id);
  assert.ok(migrationIds.includes('035_town_exchanges') && migrationIds.includes('038_verified_wages') && migrationIds.at(-1)==='039_wage_cancel_keys');
  t.diagnostic('连续两次迁移 ' + migrationIds.join(' → '));
  await runSeed(pool);
  const config = loadConfig({enableRateLimit:false});
  const a = createApp({pool,config}).app, b = createApp({pool:second,config}).app;
  const hubUrl='https://wage.invalid', townId='lanzhou-reedpond';
  const log = [], workLog=[];
  let fail = '', late, side = a;
  t.mock.method(globalThis,'fetch', async (url,init) => {
    assert.equal(new URL(url).origin,hubUrl);
    const body = init?.body ? JSON.parse(init.body) : {};
    const buy = url.endsWith('/whale-bank/exchange') && body.direction === 'to_whale';
    if (buy) {
      log.push({ key: new Headers(init.headers).get('idempotency-key'), lookup: !!body.resolveOnly });
      if (fail === 'before') {
        fail = '';
        late = () => b.request(url,init);
        throw new Error('模拟尚未到服');
      }
    }
    const resp = await side.request(url,init);
    if (url.endsWith('/whale-bank/work')) {
      workLog.push({ action:body.action, key:body.key, status:resp.status });
      if (fail===body.action) { fail=''; throw new Error('班次回执丢失'); }
    }
    if (buy && fail === 'after') { fail=''; throw new Error('已购汇但回执中断'); }
    if (buy && fail === 'broken') {
      fail='';
      const data = (await resp.json()).data;
      return Response.json({ok:true,data:{...data, ownPaid:'10'}});
    }
    return resp;
  });
  const hour=3600000, day=24*hour;
  let now = Date.parse('2026-12-10T01:00:00Z');
  t.mock.timers.enable({apis:['Date'], now});
  const advance = ms => t.mock.timers.setTime(now += ms);
  const create = (name,offline=false,World=LifeWorld) => {
    const cfg = { ...LIFE_DEFAULTS(), enabled:true, hubUrl:offline?'':hubUrl, hubTownId:offline?'':townId,
      weatherMode:'builtin',updateNoticeEnabled:false,dlcCareerAcademyEnabled:true };
    const w = new World({dataDir:join(dir,name),cfg,botName:'核薪样本',now:()=>new Date(now),rnd:()=>0.01});
    w.host = {log:{trace(){},debug(){},info(){},warn(){},error(){}},pushDeferred(){},pushEvent:async e=>e};
    return w;
  };
  let w = create('one');
  const auth = await w.ensureHubReady(w.stateGeneration);
  assert.ok(auth);
  const call = (name,args={},world=w) => world.tools().find(x=>x.name===name).handler(args);
  const info = () => call('life_whale_bank_info');
  const buy = (amount,world=w) => call('life_whale_exchange',{direction:'to_whale',amount},world);
  const work = job_id => call('life_work',{action:'work',job_id});
  const api = async (app, path, body, key=randomUUID()) => app.request(hubUrl+'/v1/'+path,{
    method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.token,'Idempotency-Key':key},
    body:JSON.stringify(body),
  });
  const restart = async () => {
    w=create('one');
    const fresh = await w.ensureHubReady(w.stateGeneration);
    assert.equal(fresh.petId,auth.petId);
    await w.refreshTownInfo(w.stateGeneration,{force:true});
  };
  const ready = world => {
    const s=world.state;
    for(const k of Object.keys(s.vitals)) s.vitals[k]=100;
    s.conditions=[]; s.activity=null; s.updatedAt=new Date(now).toISOString();
    s.asleepUntil=null; s.rentLastDay=new Date(now+8*hour).toISOString().slice(0,10);
    world.persistState();
  };
  const cash = (world=w) => [world.state.money.ownCash,world.state.money.allowanceCash];
  const wallet = world => Object.assign(world.state.money,{ownCash:500,allowanceCash:37,cash:537,walletVersion:2});
  const joinTown = await api(a,'towns/'+townId+'/join',{street:'gaolanlu'});
  assert.ok(joinTown.ok);
  await w.refreshTownInfo(w.stateGeneration,{force:true});
  wallet(w);
  ready(w);
  assert.equal((await info()).wageCents,0);
  assert.match((await buy(10)).text,/额度不足/);
  assert.deepEqual(cash(),[500,37]);
  assert.equal(log.length,0);
  assert.equal((await api(b,'whale-bank/exchange',{direction:'to_whale',amount:10})).status,409);
  const oldWorld = await import(pathToFileURL(join(process.env.WAGE_OFFICIAL,'src/world.ts')));
  const legacy = create('original',false,oldWorld.LifeWorld);
  legacy.hubAuth=auth;
  wallet(legacy); ready(legacy);
  assert.match((await buy(10,legacy)).text,/工资额度不足/);
  assert.deepEqual(cash(legacy),[500,37]);
  assert.equal((await info()).balance,80);
  t.diagnostic('旧档余额、零花和 3.17.1 原实包均无初始额度，旧端购汇拒绝后只退预扣');

  for(let i=1; i<=3; i++) {
    if (i>1) advance(day-3*hour);
    ready(w);
    if(i===1) fail='start';
    const res = await work('flyer');
    assert.match(res.text,/总服已登记|待总服核实/,res.text);
    assert.equal(w.state.whale.wages.length,1);
    const proof = w.state.whale.wages[0];
    const close = { action:'finish',key:proof.key,petId:auth.petId,jobId:'flyer',townId,street:'皋兰路' };
    assert.equal((await api(b,'whale-bank/work',close)).status,409);
    if (i===1) await restart();
    advance(3*hour);
    if(i===2) fail='finish';
    const received = await info();
    assert.equal(received.wageCents,i*10000,received.text);
    if(i===2) {
      const once = cash();
      await restart();
      assert.equal((await info()).wageCents,20000);
      assert.deepEqual(cash(),once);
    }
    assert.equal(w.state.whale.wages?.length ?? 0,0);
    const pair = await Promise.all([api(a,'whale-bank/work',close),api(b,'whale-bank/work',close)]);
    assert.ok(pair.every(r=>r.ok));
    assert.equal((await info()).wageCents,i*10000);
  }
  assert.equal(workLog.filter(r=>r.action==='start').length,3);
  const full = await info();
  assert.match(full.text,/已核可兑余额 ¥300.*今日剩余 100 鲸.*实际可兑 ¥100/);
  const snap = await w.panelInvoke('now','snapshot',[{passive:true}]);
  const card=snap.uiV2.modSlotCards.find(c=>c.title==='鲸联储晴雨表');
  assert.equal(card.readOnly,true);
  assert.match(JSON.stringify(card),/实际可兑 ¥100/);
  assert.match((await buy(101)).text,/上限/);
  const [before] = cash();
  const originalSave = w.store.save.bind(w.store);
  w.store.save = state => { if (state.whale?.pending) throw new Error('模拟预扣保存失败'); originalSave(state); };
  const pre = log.length;
  assert.match((await buy(100)).text,/未提交/);
  assert.equal(log.length,pre);
  assert.deepEqual(cash(),[before,37]);
  w.store.save = originalSave;
  // 在最后一笔入账失败时，前面的余额、鲸账、日限与原键快照必须全部回滚。
  await pool.query("ALTER TABLE wage_purchases ADD CONSTRAINT synthetic_stop CHECK (request_key <> 'stop')");
  const interrupted = await api(b,'whale-bank/exchange',{direction:'to_whale',amount:100},'stop');
  assert.equal(interrupted.status,500);
  await pool.query("ALTER TABLE wage_purchases DROP CONSTRAINT synthetic_stop");
  const rolled = await info();
  assert.deepEqual([rolled.wageCents,rolled.todayBuyUsed,rolled.balance],[30000,0,80]);
  assert.equal((await pool.query("SELECT 1 FROM whale_ledger WHERE ref_id='stop'")).rows.length,0);
  t.diagnostic('预扣落盘失败未发请求，数据库末步约束失败 500 后四项全部回滚');
  fail='after';
  assert.match((await buy(100)).text,/保留预扣/);
  const saved = JSON.parse(readFileSync(join(dir,'one','life-state.json')));
  assert.equal(saved.money.ownCash,before-100);
  assert.equal(saved.whale.pending.key,log.at(-1).key);
  await restart();
  assert.equal((await buy(100)).whaleReceived,100);
  assert.deepEqual(cash(),[before-100,37]);
  assert.deepEqual(log.slice(-2).map(r=>r.lookup),[false,true]);
  assert.equal(log.at(-1).key,log.at(-2).key);
  assert.equal(readLedgerV2(join(dir,'one')).filter(e=>e.source==='life_whale_exchange').length,1);
  assert.equal(readWhaleLedger(join(dir,'one')).filter(e=>e.source==='bank_exchange_in').length,1);
  const result=await info();
  assert.equal(result.wageCents,20000);
  assert.equal(result.todayBuyUsed,100);
  assert.equal(result.balance,180);
  t.diagnostic(full.text.split('\n').find(x=>x.includes('实际可兑')));
  t.diagnostic(result.text.split('\n').find(x=>x.includes('实际可兑')));
  advance(day); ready(w);
  assert.equal((await info()).todayBuyUsed,0);

  const [funds] = cash();
  fail='before';
  assert.match((await buy(10)).text,/保留预扣/);
  assert.equal(cash()[0],funds-10);
  await restart();
  assert.match((await buy(10)).text,/已退回/);
  assert.equal((await late()).status,409);
  assert.deepEqual(cash(),[funds,37]);
  fail='broken';
  assert.match((await buy(10)).text,/保留预扣/);
  await restart();
  const save = w.store.save.bind(w.store);
  w.store.save = s => {if(!s.whale?.pending) throw new Error('模拟记账盘满');save(s)};
  assert.match((await buy(10)).text,/保留预扣/);
  assert.ok(w.state.whale.pending);
  await restart();
  assert.equal((await buy(10)).whaleReceived,10);
  assert.deepEqual(cash(),[funds-10,37]);
  assert.equal((await info()).wageCents,19000);
  t.diagnostic('丢包、重启、延迟原请求、错回执、主档写失败均只扣一次或确认封存后退款');

  // 两个独立本地档用同一合成身份。让双方都先读到原日余额。
  const two=create('two');
  two.hubAuth=auth; wallet(two); ready(two);
  const oldFetch=globalThis.fetch;
  let release;
  const both=new Promise(r=>release=r);
  let waiting=0;
  globalThis.fetch=async (url,init)=>{
    if(url.endsWith('/exchange') && !JSON.parse(init.body).resolveOnly) {
      if(++waiting===2) release();
      await both;
      side=waiting--===2?a:b;
    }
    return oldFetch(url,init);
  };
  const outcomes = await Promise.all([buy(90),buy(90,two)]);
  globalThis.fetch=oldFetch;
  assert.equal(outcomes.filter(r=>r.whaleReceived===90).length,1);
  assert.equal(outcomes.filter(r=>r.text.includes('已退回')).length,1);
  assert.equal(cash()[0]+cash(two)[0],funds+500-100);
  assert.equal((await info()).wageCents,10000);
  assert.equal((await info()).todayBuyUsed,100);
  t.diagnostic('两端同时购 90，仅一单成交，另一端确认拒绝并退回');
  advance(day); ready(w);
  const old = {direction:'to_whale',amount:100};
  await pool.query("UPDATE whale_bank_config SET buy_daily_limit_cents=20000");
  const r=await Promise.all([api(a,'whale-bank/exchange',old),api(b,'whale-bank/exchange',old)]);
  assert.deepEqual(r.map(x=>x.status).sort(),[201,409]);
  assert.equal((await info()).wageCents,0);
  assert.equal((await call('life_whale_exchange',{direction:'to_own',amount:10})).netOwnCash,9);
  assert.equal((await info()).wageCents,0);

  const off=create('offline',true);
  wallet(off); ready(off);
  const text=(await call('life_work',{action:'work',job_id:'flyer'},off)).text;
  assert.match(text,/未核定/);
  advance(3*hour);
  await off.settleBeforeTool(new Date(now));
  assert.ok(cash(off)[0]>500);
  assert.ok(!off.state.whale?.wages?.length);
  assert.equal((await info()).wageCents,0);

  ready(w);
  const started=await work('delivery');
  assert.match(started.text,/总服已登记/);
  advance(60000);
  await call('life_act',{kind:'cancel'});
  assert.equal(w.state.activity,null);
  assert.equal((await info()).wageCents,0);
  ready(w);
  const academy=await call('life_career',{action:'start_shift',major:'craft',shiftId:'craft-unlicensed-odd'});
  assert.match(academy.text,/总服已登记/,academy.text);
  advance(90*60000);
  const end=await info();
  assert.equal(end.wageCents,3574,end.text);
  t.diagnostic('离线领薪不发额度，取消不发，学院无证基础班核 ¥35.74（材料已扣）');

  const total=await pool.query("SELECT COUNT(*) AS n,SUM(paid_cents) AS cents FROM wage_purchases WHERE pet_id=$1 AND ledger_id IS NOT NULL",[auth.petId]);
  assert.deepEqual(total.rows[0],{n:'4',cents:'30000'});
  t.diagnostic('总服 4 单实扣 30000 分；两端本地钱包独立，直接旧协议不能证明本机消费');
  advance(day);
  const open = {action:'start',townId,street:'皋兰路',petId:auth.petId,jobId:'flyer'};
  const requests = [a,b].map(app=>({app,body:{...open,key:randomUUID()}}));
  const starts = await Promise.all(requests.map(({app,body})=>api(app,'whale-bank/work',body)));
  assert.deepEqual(starts.map(x=>x.status).sort(),[200,409]);
  const accepted = requests[starts.findIndex(r=>r.ok)].body;
  const finish = {...accepted,action:'finish'};
  advance(3*hour);
  const closes=await Promise.all([a,b].map(app=>api(app,'whale-bank/work',finish)));
  assert.deepEqual(closes.map(r=>r.status),[200,200]);
  const after = await (await a.request(hubUrl+'/v1/whale-bank/info',{headers:{Authorization:'Bearer '+auth.token}})).json();
  assert.equal(after.data.wageCents,13574);
  const twins = await Promise.all([a,b].map(app=>api(app,'whale-bank/exchange',old,'same-order')));
  assert.deepEqual(twins.map(r=>r.status).sort(),[200,201]);
  assert.deepEqual(await twins[0].json(),await twins[1].json());
  t.diagnostic('并发接班仅一单成立，原键并发完班与并发购汇均仅入账一次');
  await pool.query("UPDATE pet_tokens SET revoked_at=clock_timestamp() WHERE pet_id=$1",[auth.petId]);
  const revoked=await api(b,'whale-bank/exchange',{direction:'to_whale',amount:10});
  assert.ok([401,403].includes(revoked.status));
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM wage_purchases WHERE pet_id=$1 AND ledger_id IS NOT NULL",[auth.petId])).rows[0].n,'5');
});
