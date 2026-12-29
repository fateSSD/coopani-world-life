// 仅用冻结 Hub 自带的合成六城回环。演练管理请求与 Life 的匿名读取分开。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { fixture } from './fixtures/mayor-v1.mjs';

const day=86_400_000;
const hub=process.env.HUB_ROOT;
const sha=process.env.EXPECT_HUB_SHA;
test('Hub P1 冻结版六城 HTTP 与 Life 真实读取', {timeout:90000}, async t=>{
  assert.ok(['53bcd7bb82597a30b327884ea551791aee901967','ef535ea75be3cd9a989c61024cdd51c0e00ea042',
    '00d0bf8273e29a82e35d5a911dbc185e3b342bff','72a99475e984bf15e7ec5e0a834f33872b7ca582',
    '1e7ae0b2a54420de5078b371ef3a29380ff5111f','78fe5b8c8a7d86c328897d3a3d7f0e26ca221f84'].includes(sha));
  assert.equal(execFileSync('git',['-C',hub,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),sha);
  assert.equal(execFileSync('git',['-C',hub,'status','--porcelain'],{encoding:'utf8'}),'');
  const proc=spawn(process.execPath,['--import','tsx','tests/helpers/mayor-p1-sample.ts'],
    {cwd:hub,windowsHide:true,stdio:['ignore','pipe','inherit']});
  const exit=once(proc,'exit');
  const lines=createInterface({input:proc.stdout});
  let url;
  t.after(async()=>{
    if(proc.exitCode!==null) return;
    const timer=setTimeout(()=>proc.kill(),5000);
    try { if(url) await fetch(url+'/fixture/stop',{method:'POST',redirect:'error'}); else proc.kill(); }
    finally { await exit;clearTimeout(timer);t.diagnostic('六城合成服务停止'); }
  });
  const [address]=await Promise.race([once(lines,'line'),exit.then(()=>{throw Error('fixture startup')})]);
  assert.match(address,/^http:\/\/127\.0\.0\.1:\d+$/);
  url=address;
  t.diagnostic(sha+' '+url);
  const post=async(path,body,token)=>{
    const res=await fetch(url+path,{method:'POST',redirect:'error',headers:{'content-type':'application/json',
      ...(token?{authorization:'Bearer '+token,'idempotency-key':randomUUID()}:{})},body:JSON.stringify(body)});
    assert.equal(res.status,200,path);
    return res.json();
  };
  const f=await post('/fixture',{});
  const data={};
  let now=f.serverNowMs;
  const refresh=async a=>{
    a.clock.at=now;
    await a.w.syncMayor(a.auth,true);
    return a.w.panelSnapshot(new Date(now));
  };
  const names={ready:'青石城',red:'山间城',lanes:'湖畔城',building:'南巷城',completed:'灯市城',empty:'空城'};
  const read=async name=>{
    const a=fixture(t,'taste',url), {w,auth}=a;
    const {townId,token,petId}=f[name==='empty'?'ready':name];
    Object.assign(auth,{token,petId});
    w.cfg.hubTownId=w.town.id=w.state.hubTownId=w.hubTownId=townId;
    w.town.name=w.state.hubTownName=names[name==='empty'?'ready':name];
    delete w.state.mayorFeed;
    if(name==='empty'){
      const towns=await (await fetch(url+'/v1/towns')).json();
      w.hubTownsCache=towns.data.towns;
      writeFileSync(join(a.dataDir,'journey-public.json'),JSON.stringify({
        updatedAt:new Date(now).toISOString(),phase:'staying',city:{name:names.empty}
      }));
    }
    const snap=await refresh(a);
    assert.equal(snap.heritage?.townId,f[name].townId,name+' '+snap.mayor.reason);
    assert.equal(snap.heritage.townName,names[name]);
    const h=snap.heritage;
    t.diagnostic(JSON.stringify({name,town:h.townName,projects:h.projects,exhibits:h.exhibits,term:h.term,culture:h.culture,basis:h.basis,
      rows:h.history.length,more:!!h.nextBefore,active:snap.mayor.active?.name,next:snap.mayor.next?.name}));
    return {...a,snap};
  };
  for(const name of Object.keys(names)) await t.test('读取 '+names[name],async()=>{data[name]=await read(name)});
  await t.test('单人零预算、空城访客、预约、施工与免费文化场互不串城',()=>{
    assert.equal(data.red.w.state.mayorFeed.board.treasury.availableBalance,0);
    assert.equal(data.empty.snap.heritage.visitor,true);
    assert.equal(data.empty.snap.heritage.visitLabel,'空城 · 仅同名，未确认停驻地');
    assert.equal(data.empty.snap.heritage.history.length,0);
    assert.equal(data.empty.snap.heritage.projects.length,0);
    assert.equal(data.empty.snap.mayor.active,null);
    assert.match(data.empty.snap.mayor.reason,/停驻/);
    assert.equal(data.building.snap.heritage.projects[0].completed,false);
    assert.equal(data.building.w.localFacilityScene('museum'),'');
    assert.equal(data.completed.snap.mayor.active.mode,'免费文化场');
    assert.match(data.lanes.snap.mayor.next.name,/手作雅集/);
    assert.match(data.completed.snap.heritage.culture,/烟火食集/);
  });
  await t.test('首场、竣工和匿名任期翻页不混入首页',async()=>{
    const {w,snap}=data.completed;
    const h=snap.heritage;
    assert.ok(h.history.some(x=>x.title.includes('首场')));
    assert.equal(h.history.filter(x=>x.title.includes('竣工')).length,3);
    const other=await w.webUi().invoke('now','heritageHistory',[{before:h.nextBefore,revision:h.revision}]);
    assert.equal(other.ok,true);
    assert.equal(other.nextBefore,null);
    assert.ok(other.history.some(x=>x.title.includes('第 1 届')));
    assert.equal(new Set([...h.history,...other.history].map(x=>x.id)).size,h.history.length+other.history.length);
    assert.equal(w.panelSnapshot(new Date(now)).heritage.history.length,10);
    t.diagnostic(other.history.map(x=>x.date+' '+x.title).join(', '));
  });
  await t.test('六种完工设施经真实接口到达生活工具，天气和旅途钟为合成输入',async()=>{
    for (const [name,kind,words] of [
      ['lanes','pond',['街角长椅','风雨长廊']],['lanes','study',['公共书屋']],
      ['completed','karaoke',['百姓戏台']],['completed','museum',['建馆纪念牌','首场节目单']],
      ['completed','pond',['元宵节','节庆灯街','取景']],
    ]){
      const {w,call,dataDir}=await read(name);
      w.state.money.ownCash=500;
      if(kind==='pond' && name==='lanes'){
        w.cfg.weatherMode='auto';
        w.externalWeather={city:names.lanes,sky:'小雨',rawWeather:'小雨',fetchedAt:Date.now(),source:'合成实况'};
      }
      if(kind==='pond' && name==='completed') writeFileSync(join(dataDir,'journey-public.json'),JSON.stringify({
        phase:'home',updatedAt:new Date(now).toISOString(),city:{name:names.completed,timezone:'Asia/Shanghai'},
        clock:{worldNow:'2027-02-20T13:00:00Z',speed:1}
      }));
      const {text}=await call('life_act',{kind});
      for(const word of words) assert.ok(text.includes(word),text);
      t.diagnostic(text);
    }
  });
  const advance=async ms=>{now=(await post('/fixture/advance',{ms})).serverNowMs};
  const ledger=snap=>snap.uiV2.modSlotCards.find(x=>x.modId==='life.mayor').blocks.map(x=>x.text).join(' ');
  await t.test('真实建设预留、撤回与解冻，同毫秒重拉',async()=>{
    const ready=data.ready;
    const mayor=(suffix,body)=>post('/v1/towns/'+f.ready.townId+'/mayor/facilities'+suffix,body,f.ready.mayorToken);
    const plan={facilityId:'bench',expectedCost:8};
    const {previewKey}=(await mayor('/preview',plan)).data;
    const {projectId}=(await mayor('',{...plan,previewKey,confirm:true})).data;
    const start=await refresh(ready);
    assert.equal(start.heritage.projects[0].completed,false);
    assert.equal(ready.w.localFacilityScene('pond'),'');
    assert.match(ledger(start),/可用 17 鲸.*建设预留.*总额变化 0.*托管变化 8/);
    t.diagnostic(ledger(start));
    await mayor('/'+projectId+'/cancel',{confirm:true});
    const canceled=await refresh(ready);
    assert.deepEqual(canceled.heritage.projects,[]);
    assert.match(ledger(canceled),/可用 25 鲸.*建设撤回.*总额变化 0.*托管变化 -8/);
    t.diagnostic(ledger(canceled));
  });
  await t.test('24 小时前一毫秒仍在建，到点只读新快照，竣工只实扣一次',async()=>{
    const a=data.building;
    await advance(day-1);
    assert.equal((await refresh(a)).heritage.projects[0].completed,false);
    await advance(1);
    assert.equal(a.w.localFacilityScene('museum'),'');
    const done=await refresh(a);
    assert.equal(done.heritage.projects[0].completed,true);
    assert.deepEqual(done.heritage.exhibits,['城镇展览馆建馆纪念牌']);
    assert.match(a.w.localFacilityScene('museum'),/建馆纪念牌/);
    assert.match(ledger(done),/可用 15 鲸.*竣工实扣.*总额变化 -10.*托管变化 -10/);
    assert.equal(ledger(await refresh(a)).match(/竣工实扣/g).length,1);
    t.diagnostic(ledger(done));
  });
  await t.test('跨 90 天沉寂后标签退出，历史仍在',async()=>{
    await advance(91*day);
    // 先用未走时的 Life 读旧页，城服已换摘要。必须拒收该页，并重新读取无游标的首页。
    const {w,snap:{heritage:h}}=data.completed;
    assert.equal((await w.olderHeritage({before:h.nextBefore,revision:h.revision})).ok,false);
    const latest=w.panelSnapshot(new Date(data.completed.clock.at)).heritage;
    assert.match(latest.culture,/安静/);
    assert.equal(latest.history.length,10);
    assert.notEqual(latest.revision,h.revision);
    const snap=await refresh(data.completed);
    assert.match(snap.heritage.culture,/安静/);
    assert.ok(snap.heritage.history.length>0);
    assert.match(ledger(snap),/没有可展示/);
    t.diagnostic(snap.heritage.basis+' '+ledger(snap));
  });
});
