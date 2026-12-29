import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture,T,HOUR,townId,board,me} from './fixtures/mayor-v1.mjs';
import examples from './fixtures/heritage-v1.json' with {type:'json'};

const day=24*HOUR;
const home=(...facilities)=>({...examples[0],townId,serverNowMs:T,facilities});
const library={facilityId:'library',startedAtMs:T-day+1,completesAtMs:T+1,status:'building'};
const bill=(t=T,total=25,escrow=8,ledger=[])=>({...board(),serverNowMs:t,ledger,
  treasury:{...board().treasury,treasuryTotal:total,escrowBalance:escrow,availableBalance:total-escrow}});
const entry=(type,id,deltaTotal,deltaEscrow)=>({id,type,createdAtMs:T,summary:'建设',deltaTotal,deltaEscrow});
const reserved=entry('facility_escrow','a',0,8);
const done=bill(T+1,17,0,[entry('facility_settle','b',-8,-8),reserved]);
const active={...home(library)};
const built={...home({...library,status:'completed'}),serverNowMs:T+1};
function town(id,name,metaVersion=1,journeyCityId){
  return {id,name,metaVersion,...(journeyCityId===undefined?{}:{journeyCityId})};
}
const creek=town('portone','墨溪'),isle=town('porttwo','汀洲');
function setup(t){
  const a=fixture(t),{w,auth,clock,dataDir}=a;
  const seen=[];
  const mock={board:bill(T,25,8,[reserved]),head:active,dir:[creek,isle]};
  const snapshot=()=>w.panelSnapshot(new Date(clock.at));
  const ledger=()=>snapshot().uiV2.modSlotCards.find(c=>c.modId==='life.mayor')?.blocks.map(b=>b.text).join('\n');
  const visit=(id='place-1',name='墨溪')=>writeFileSync(join(dataDir,'journey-public.json'),JSON.stringify({
    phase:'staying',home:{id:'chengdu',name:'成都'},city:{id,name,country:'中国',tz:'Asia/Shanghai',tags:[]},tripId:'trip-private',updatedAt:new Date(clock.at).toISOString()}));
  const visitor=(id,extra={})=>({...examples[2],townId:id,...extra});
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const path=new URL(url).pathname, key=path.split('/').at(-1);
    seen.push([new URL(url).pathname+new URL(url).search,new Headers(opts.headers).get('authorization'),opts.body]);
    const result=key==='public-board'?mock.board:key==='mayor-me'?me():key==='towns'?mock.dir:mock.head;
    const data=typeof result==='function'?await result(String(url)):result;
    if(data instanceof Response)return data;
    return Response.json({ok:true,data:key==='towns'?{towns:data}:data});
  });
  const head=()=>snapshot().heritage;
  const sync=(force=true)=>w.syncMayor(auth,force);
  const page=h=>w.webUi().invoke('now','heritageHistory',[{before:h.nextBefore,revision:h.revision}]);
  const hold=(key)=>{
    const gate=Promise.withResolvers(),seen=Promise.withResolvers(),previous=mock[key];
    mock[key]=()=>{seen.resolve();return gate.promise};
    return {started:seen.promise,release:()=>gate.resolve(previous)};
  };
  return {...a,seen,mock,head,sync,ledger,visit,visitor,page,hold};
}

test('旧服仅同名不认作当地，目录在两次读之间换名或出现近似城即失败，连续停驻不改挂',async t=>{
  const {w,call,clock,mock,sync,head,visit,visitor,seen}=setup(t);
  w.hubTownsCache=[creek,isle];
  visit();mock.head=visitor(creek.id);
  await sync();
  assert.equal(head()?.townId,creek.id);
  assert.match((await call('life_status',{})).text,/仅同名，未确认停驻地/);
  assert.equal(w.localFacilityScene('museum'),'');
  seen.length=0;
  await sync(false);
  assert.equal(seen.length,0);
  mock.head=()=>{mock.dir=[town(creek.id,'北港',2),town(isle.id,'墨溪',2)];return visitor(creek.id)};
  clock.at+=180000;visit();
  await sync(false);
  assert.equal(head(),undefined);
  mock.head=visitor(isle.id);
  await sync();
  assert.equal(head(),undefined);
  assert.doesNotMatch((await call('life_status',{})).text,/建馆纪念牌|城镇展览馆/);
  visit('place-2');
  await sync();
  assert.equal(head()?.townId,isle.id);
  mock.dir.push(town('third','墨溪市'));
  await sync();
  assert.equal(head(),undefined);
  mock.dir=[town('third','墨溪市')];
  visit('place-3');
  await sync();
  assert.equal(head(),undefined);
  for(const [url,auth,body] of seen.filter(([url])=>!url.endsWith('/mayor-me'))){
    assert.equal(auth,null);assert.equal(body,undefined);
    assert.doesNotMatch(url,/place-|trip-private|country|墨溪/);
  }
});

test('映射用原始 Journey 地点而非城镇 ID，改名保持绑定，目录冲突及跨版本撤回',async t=>{
  const {mock,sync,head,visit,visitor,call}=setup(t);
  const mapped=(version=1,id='lanzhou')=>visitor(creek.id,{journeyCityId:id,townMetaVersion:version,townName:version===1?'墨溪':version===3?'兰州':'北港'});
  visit('lanzhou','兰州');
  mock.dir=[town(creek.id,'墨溪',1,'lanzhou'),town('lanzhou','兰州',1,'elsewhere')];
  mock.head=mapped();
  await sync();
  assert.equal(head()?.townId,creek.id);
  assert.match((await call('life_status',{})).text,/兰州.*墨溪/);
  mock.dir[0]=town(creek.id,'北港',2,'lanzhou');
  mock.head=mapped(2);
  await sync();
  assert.equal(head().townName,'北港');
  for(const bad of [mapped(),mapped(2,'elsewhere'),visitor(creek.id),mapped(2,null)]){
    mock.head=bad;await sync();assert.equal(head(),undefined);
  }
  mock.head=mapped(2);
  mock.dir.push(town('collision','删除前',1,'lanzhou'));
  await sync();assert.equal(head(),undefined);
  mock.dir=[town('lanzhou','兰州',1,'elsewhere')];
  await sync();assert.equal(head(),undefined);
  mock.dir=[town(creek.id,'兰州',3,null)];
  mock.head=mapped(3,null);
  await sync();assert.equal(head(),undefined);
  mock.dir=[town(creek.id,'北港',4,'lanzhou')];mock.head=mapped(4);
  await sync();assert.equal(head()?.townId,creek.id);
});

test('分页前后都验目录，失败、晚到、停用、换地点和异步旧页不续期，并发同城读取合并',async t=>{
  const {w,mock,sync,head,visit,visitor,page,hold,seen}=setup(t);
  visit();mock.head=visitor(creek.id);
  await sync();const first=head();
  const hidden=hold('head');
  seen.length=0;
  const pending=page(first),duplicate=page(first);
  await hidden.started;
  mock.dir=[isle];
  hidden.release();
  assert.equal((await pending).ok,false);
  assert.equal((await duplicate).ok,false);
  assert.equal(seen.filter(([url])=>url.includes('/heritage?before=')).length,1);
  assert.equal(head(),undefined);
  mock.dir=[creek,isle];mock.head=visitor(creek.id);
  await sync();const next=head();
  const delayed=hold('head'),old=page(next);
  await delayed.started;
  visit('place-2','汀洲');mock.head=visitor(isle.id);
  await sync();
  delayed.release();
  assert.equal((await old).ok,false);
  assert.equal(head().townId,isle.id);
  const current=head();
  mock.dir=()=>{throw new Error('offline')};
  assert.equal((await page(current)).ok,false);assert.equal(head(),undefined);
  mock.dir=[creek,isle];await sync();
  assert.equal(head().townId,isle.id);
  seen.length=0;
  await Promise.all([w.syncHeritage(),w.syncHeritage()]);
  assert.equal(seen.length,0);
  mock.dir=[isle,isle];
  await sync();assert.equal(head(),undefined);
  mock.dir=new Response('',{status:503});await sync();assert.equal(head(),undefined);
});

const released=bill(T,25,0,[entry('facility_refund','refund',0,-8),reserved]);
released.treasury.status='green';
for(const prior of ['首次','上次为空','上次在建','重载']) {
  test(prior+'，公示成功后同毫秒撤工，空城史不能让警戒和旧托管留到下一轮',async t=>{
    const {w,mock,auth,create,seen}=setup(t);
    let x=w;
    if(prior==='首次') delete w.state.mayorFeed;
    else {
      if(prior==='上次为空'){mock.board=bill(T,25,0);mock.head=home()}
      await w.syncMayor(auth,true);
      if(prior==='重载') x=create();
    }
    seen.length=0;
    mock.board=bill(T,25,8,[reserved]);
    mock.head=()=>{mock.board=released;return home()};
    await x.syncMayor(auth,true);
    const view=x.panelSnapshot(new Date(T));
    assert.deepEqual(view.heritage.projects,[]);
    const card=view.uiV2.modSlotCards.find(c=>c.modId==='life.mayor').blocks.map(b=>b.text).join('\n');
    assert.match(card,/🟢 常态 · 可用 25 鲸 \/ 托管 0 鲸 \/ 总额 25 鲸/);
    assert.match(card,/建设预留.*托管变化 8/);
    assert.match(card,/建设撤回.*托管变化 -8/);
    assert.doesNotMatch(card,/警戒|可用 17|待同步/);
    assert.deepEqual(seen.map(([u])=>u.split('/').at(-1)),['public-board','mayor-me','heritage','public-board']);
    assert.deepEqual(seen.at(-1).slice(1),[null,undefined]);
    seen.length=0;await x.syncMayor(auth,true);
    assert.equal(seen.filter(([u])=>u.endsWith('public-board')).length,1);
  });
}

test('流水窗口看不到工程也只让公示定账，保留其他托管；稳定时和缺传承的老服不重复取账',async t=>{
  const {sync,ledger,mock,seen}=setup(t);
  mock.head=home();
  mock.board=bill(T,70,20);await sync();
  mock.board=bill(T,70,28);
  mock.head=()=>{mock.board=bill(T,70,20);return home()};
  await sync();
  assert.match(ledger(),/可用 50 鲸.*托管 20 鲸.*总额 70 鲸/);
  assert.doesNotMatch(ledger(),/建设撤回/);
  for(const head of [home(),()=>new Response('',{status:404})]) {
    mock.head=head;seen.length=0;await sync();
    assert.equal(seen.filter(([u])=>u.endsWith('public-board')).length,1);
    assert.match(ledger(),/可用 50 鲸.*托管 20 鲸/);
  }
});

test('同毫秒新流水而托管总额相同，核账时不显示水位；限流后只重试公示，不续权益或动待查',async t=>{
  const {w,clock,mock,sync,seen,ledger,call}=setup(t);
  mock.head=home();mock.board=bill(T);await sync();
  const f=w.state.mayorFeed;
  const activeTheme=structuredClone(f.board.activeTheme);
  const tx=f.pendingRebate={eventId:f.board.activeTheme.id,afterMs:T};
  const rights=structuredClone(f.me);
  mock.board=bill(T,25,8,[reserved]);
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  mock.head=()=>{mock.board=()=>{started.resolve();return gate.promise};return home()};
  seen.length=0;
  const running=sync();
  await Promise.race([started.promise,running.then(()=>assert.fail('新公示未复核'))]);
  assert.match(ledger(),/待同步/);
  assert.doesNotMatch(ledger(),/警戒|常态|可用|托管|建设预留/);
  assert.match((await call('life_status',{})).text,/镇库.*待同步/);
  const more=Array.from({length:6},()=>sync(false));
  gate.resolve(new Response('',{status:429,headers:{'Retry-After':'12'}}));
  await Promise.all([running,...more]);
  assert.equal(seen.length,4);
  assert.match(ledger(),/待同步/);
  mock.board={...released,activeTheme:null,notices:[]};
  clock.at+=11999;await sync(false);assert.equal(seen.length,4);
  clock.at++;await sync(false);assert.equal(seen.length,5);
  assert.deepEqual(seen.at(-1),['/v1/towns/demo/public-board',null,undefined]);
  assert.match(ledger(),/常态 · 可用 25 鲸.*托管 0 鲸/);
  assert.deepEqual(f.me,rights);assert.equal(f.lastSyncedAtMs,T);assert.equal(f.pendingRebate,tx);
  assert.deepEqual(f.board.activeTheme,activeTheme);assert.equal(f.board.notices.length,1);
});

test('公示先到而首页还在路上时不闪现警戒，普通读取合并，迟到的首页不能作废新账',async t=>{
  const {sync,mock,hold,ledger,seen}=setup(t);
  mock.head=home();
  const slow=hold('head'), first=sync();
  await slow.started;
  const readers=Array.from({length:5},()=>sync(false));
  assert.match(ledger(),/待同步/);
  assert.doesNotMatch(ledger(),/警戒|17 鲸|建设预留/);
  assert.equal(seen.length,3);
  mock.head=home();mock.board=released;await sync();
  slow.release();await Promise.all([first,...readers]);
  assert.match(ledger(),/常态 · 可用 25 鲸/);
  assert.equal(seen.length,6);
});

test('无传承的老服照常读账，首次城史断线则不将核对中的旧托管当成已确认',async t=>{
  const {mock,sync,ledger,seen,clock}=setup(t);
  mock.head=()=>new Response('',{status:404});
  await sync();
  assert.match(ledger(),/警戒 · 可用 17 鲸/);
  assert.equal(seen.length,3);
  mock.head=()=>{throw Error('offline')};
  await sync();
  assert.match(ledger(),/待同步/);
  assert.doesNotMatch(ledger(),/警戒|可用 17|建设预留/);
  mock.board=released;clock.at+=6000;
  await sync(false);
  assert.match(ledger(),/常态 · 可用 25 鲸/);
  assert.equal(seen.length,7);
});

test('竣工点只补公示账，等待时收起旧余额，保留本人权益和交易待查，历史预留不再断言未扣',async t=>{
  const {w,clock,sync,mock,ledger,seen,hold,head}=setup(t);
  await sync();
  const f=w.state.mayorFeed,rights=structuredClone(f.me);
  const tx={eventId:f.board.activeTheme.id,afterMs:T};
  f.pendingRebate=tx;
  seen.length=0;
  assert.match(ledger(),/托管 8 鲸.*总额 25 鲸/);
  clock.at++;mock.head=built;mock.board=done;
  const slow=hold('board');
  const running=sync(false);
  await Promise.race([slow.started,running.then(()=>assert.fail('未补公示账'))]);
  assert.ok(head().projects[0].completed);
  assert.match(ledger(),/待同步/);
  assert.doesNotMatch(ledger(),/25 鲸|建设预留/);
  slow.release();
  await running;
  assert.match(ledger(),/托管 0 鲸.*总额 17 鲸/);
  assert.match(ledger(),/竣工实扣/);
  assert.match(ledger(),/建设预留/);
  assert.doesNotMatch(ledger(),/尚未扣款|待同步/);
  assert.deepEqual(seen.map(x=>x[0]),['/v1/towns/demo/heritage','/v1/towns/demo/public-board']);
  assert.deepEqual(f.me,rights);
  assert.equal(f.lastSyncedAtMs,T);
  assert.deepEqual(f.pendingRebate,tx);
  clock.at+=60000;await sync(false);assert.equal(seen.length,2);
  seen.length=0;mock.board=done;await sync();
  assert.equal(seen.filter(x=>x[0].endsWith('public-board')).length,1);
});

test('补账限流退避、断线、旧时间和错误城市仅显示待同步，重启保留，重试不延长权益',async t=>{
  const {w,clock,create,sync,mock,ledger,seen}=setup(t);
  await sync();
  clock.at++;mock.head=built;
  mock.board=()=>new Response('',{status:429,headers:{'Retry-After':'18'}});
  await sync(false);
  assert.match(ledger(),/待同步/);
  const pending=create().panelSnapshot(new Date(clock.at)).uiV2.modSlotCards.find(c=>c.modId==='life.mayor');
  assert.match(JSON.stringify(pending),/待同步/);
  const n=seen.length;
  clock.at+=17000;await sync(false);assert.equal(seen.length,n);
  for(const bad of [()=>{throw Error('offline')},bill(T),{...done,townId:'elsewhere'}]){
    mock.board=bad;clock.at+=25000;await sync(false);
    assert.match(ledger(),/待同步/);
    assert.doesNotMatch(ledger(),/总额 25|托管 8/);
  }
  mock.board=done;clock.at+=25000;await sync(false);
  assert.match(ledger(),/托管 0 鲸.*总额 17 鲸/);
  assert.equal(w.state.mayorFeed.lastSyncedAtMs,T);
});

test('预留、同毫秒撤回和换届，旧公示请求不能覆盖新余额',async t=>{
  const {w,mock,sync,ledger,hold,head}=setup(t);
  mock.head=home();mock.board=bill(T,25,0);await sync();
  mock.board=bill(T,25,8,[reserved]);mock.head=active;
  const first=hold('board'),reserving=w.syncHeritage(true);
  await Promise.race([first.started,reserving.then(()=>assert.fail('预留未补账'))]);
  assert.match(ledger(),/待同步/);
  mock.board=bill(T,25,0,[entry('facility_refund','c',0,-8),reserved]);
  mock.head={...home(),currentTermNo:2};
  await sync();
  first.release();await reserving;
  assert.equal(head().term,'现任 · 第 2 届');
  assert.equal(head().projects.length,0);
  assert.match(ledger(),/可用 25 鲸.*托管 0 鲸/);
  assert.match(ledger(),/建设撤回/);
  assert.doesNotMatch(ledger(),/尚未扣款/);
});

test('Journey 回退家乡、缺来源、在途矛盾、停用和未来时刻均不能凭 city.id 认领',async t=>{
  const {dataDir,mock,visit,visitor,head,sync,seen,clock,w}=setup(t);
  mock.dir=[town('bay','北港',1,'lanzhou')];
  mock.head=visitor('bay',{journeyCityId:'lanzhou',townMetaVersion:1,townName:'北港'});
  const here={phase:'staying',updatedAt:new Date(T).toISOString(),city:{id:'lanzhou',name:'兰州'},home:{id:'chengdu',name:'成都'}};
  for(const extra of [{home:here.city},{home:undefined},{home:{id:'lanzhou',name:'河边'}},{leg:{toId:'lanzhou'}},
    {onWay:{}},{phase:'traveling'},{enabled:false},{updatedAt:new Date(T+1).toISOString()}]){
    writeFileSync(join(dataDir,'journey-public.json'),JSON.stringify({...here,...extra}));
    seen.length=0;await sync();
    assert.equal(head(),undefined);
    assert.ok(!seen.some(([url])=>url.endsWith('/heritage')));
  }
  visit('lanzhou','兰州');await sync();
  assert.match(head().visitLabel,/停驻地 兰州.*城镇 北港/);
  seen.length=0;clock.at+=180000;
  await Promise.all([w.syncHeritage(),w.syncHeritage()]);
  assert.deepEqual(seen.map(x=>x[0]),['/v1/towns','/v1/towns/bay/heritage','/v1/towns']);
  assert.equal(head()?.townId,'bay');
});

test('目录读取断线、元信息变化和跨身份旧页都收起旧内容，可信映射恢复后可读',async t=>{
  const {w,auth,mock,sync,head,visit,visitor,page,hold}=setup(t);
  visit();mock.head=visitor(creek.id);await sync();
  const first=head();
  mock.dir=()=>{throw Error('offline')};
  await w.readTownList(auth.hubUrl);
  assert.equal(head(),undefined);assert.equal((await page(first)).ok,false);
  mock.dir=[creek];await sync();
  const delayed=hold('head'),old=page(head());await delayed.started;
  w.hubAuth={...auth,token:'test-replacement'};
  assert.equal(head(),undefined);
  w.hubAuth=auth;mock.head=visitor(creek.id);await sync();
  delayed.release();
  assert.equal((await old).ok,false);
  mock.dir=[town(creek.id,'墨溪',2,null)];
  mock.head=visitor(creek.id,{townMetaVersion:2,townName:'墨溪',journeyCityId:null});
  await sync();
  const h=head();
  mock.head=()=>{mock.dir=[town(creek.id,'墨溪',3,null)];return visitor(creek.id,{townMetaVersion:2,townName:'墨溪',journeyCityId:null})};
  assert.equal((await page(h)).ok,false);assert.equal(head(),undefined);
  mock.dir=[town(isle.id,'汀洲',3,'place-1')];
  mock.head=visitor(isle.id,{townMetaVersion:3,townName:'汀洲',journeyCityId:'place-1'});
  await sync();assert.equal(head().townId,isle.id);
  assert.match(head().visitLabel,/停驻地 墨溪.*城镇 汀洲/);
});

test('工期边界失联和旧时间戳不解锁也不重放旧托管，重连以公示为准',async t=>{
  const {clock,mock,sync,ledger,head}=setup(t);
  await sync();clock.at++;
  mock.head=()=>{throw Error('offline')};
  await sync(false);assert.equal(head(),undefined);
  assert.match(ledger(),/待同步/);
  assert.doesNotMatch(ledger(),/总额 25|托管 8/);
  mock.board=done;mock.head=built;clock.at+=6000;
  await sync(false);
  assert.match(ledger(),/托管 0 鲸.*总额 17 鲸/);
  assert.equal(head(),undefined);
  await sync();assert.ok(head().projects[0].completed);
});
