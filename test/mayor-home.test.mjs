import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJourney } from '../src/bridge.ts';
import { mayorHomeIssue } from '../src/mayor.ts';
import { fixture, T, HOUR } from './fixtures/mayor-v1.mjs';

const city={id:'lanzhou',name:'兰州'};
function projection(dir,patch={}) {
  writeFileSync(join(dir,'journey-public.json'),JSON.stringify({
    updatedAt:new Date(T).toISOString(),phase:'home',home:city,city,...patch,
  }));
  return readJourney(dir,new Date(T));
}

test('城服地点与真实家乡分开核实，空映射、失鲜、家乡回落与在途字段不授权', t=>{
  const {dataDir}=fixture(t);
  assert.equal(mayorHomeIssue(readJourney(dataDir,new Date(T))), '');
  const j=projection(dataDir);
  assert.equal(mayorHomeIssue(j,city.id),'');
  assert.match(mayorHomeIssue(j,'lanzhou-reedpond'),/不同/);
  for (const id of [null,undefined,'']) assert.match(mayorHomeIssue(j,id),/未确认/);
  for (const patch of [
    {phase:'traveling'}, {phase:'staying'}, {home:null}, {city:{name:city.name}},
    {home:{...city,id:'beijing'}}, {city:{...city,name:'北京'}}, {leg:{}}, {onWay:{}},
    {enabled:false}, {travelEnabled:false}, {clock:{enabled:false}},
    {updatedAt:new Date(T-25*HOUR).toISOString()}, {updatedAt:new Date(T+1).toISOString()},
  ]) assert.ok(mayorHomeIssue(projection(dataDir,patch),city.id),JSON.stringify(patch));
});

test('本城活动只认城服已核实的居民与地点，改名不改资格，同名异地和旧实例不放行', t=>{
  const {w,dataDir,auth}=fixture(t);
  const now=new Date(T), j=projection(dataDir);
  const feed=w.state.mayorFeed;
  const sync=(name,id)=>{
    w.town.name=feed.me.townName=feed.board.townName=name;
    const p=w.heritageCache(now);
    p.head={townName:name};
    p.synced=T;
    p.binding={id:w.town.id,name,journeyCityId:id,metaVersion:2};
  };
  for(const name of ['兰州','黄河试验城','北京']) {
    sync(name,city.id);
    assert.equal(w.mayorIssue(now,j),'');
    const here={id:'beijing',name:'北京'};
    assert.ok(w.mayorIssue(now,projection(dataDir,{city:here,home:here})));
    assert.ok(w.mayorIssue(now,projection(dataDir)));
  }
  sync('兰州',null);
  assert.match(w.mayorIssue(now),/未确认/);
  sync('兰州',city.id);
  const q={townId:w.town.id};
  w.confirmedPlace.set(q,w.mayorPlace(j));
  assert.equal(w.mayorPaymentIssue(q,auth),'');
  w.heritagePoll.binding.townInstanceId='another';
  assert.ok(w.mayorPaymentIssue(q,auth));
  delete feed.me;
  assert.ok(w.mayorIssue(now));
});

test('联合城服的停驻访客与常住城恰巧同名，面板与工具仍标为停驻', t=>{
  const {w,dataDir}=fixture(t);
  const j=projection(dataDir,{phase:'staying',city:{name:w.town.name,id:'chengdu'}});
  assert.ok(w.mayorIssue(new Date(T),j));
  const snap=w.panelSnapshot(new Date(T));
  assert.equal(snap.journey.phase,'staying');
  assert.doesNotMatch(snap.uiV2.header.currentPlaceLabel,/居家/);
  assert.equal(snap.mayor.active,null);
});

test('已核实常住但城史明确无地点映射，只说明本城活动范围，不承诺工钱', async t=>{
  const {w,dataDir,call}=fixture(t);
  const now=new Date(T), j=projection(dataDir);
  w.town.source='server';
  w.town.buffs={cooking_pay_mult:1.2};
  const p=w.heritageCache(now,j);
  p.head={townId:w.town.id,townName:w.town.name,journeyCityId:null,facilities:[],history:[],culture:{},exhibits:[]};
  p.synced=T;
  const s=w.panelSnapshot(now);
  assert.equal(s.mayor.unmappedHome,true);
  assert.match(s.mayor.reason,/无需重新迁居.*直减.*招贴.*偶遇.*生计.*职业档案/);
  assert.doesNotMatch(s.mayor.reason,/到账|权益暂停/);
  assert.equal(s.town.buffs.cooking_pay_mult,1.2);
  assert.equal(s.mayor.active,null);
  assert.ok((await call('life_status',{})).text.includes(s.mayor.reason));
  assert.equal(w.mayorEncounter('taste'),'');
  const original=w.state.mayorFeed;
  for (const change of [{failure:'rights'},{me:undefined},{lastSyncedAtMs:T-HOUR}]) {
    w.state.mayorFeed={...original,...change};
    assert.doesNotMatch(w.mayorIssue(now,j),/无需重新迁居/);
  }
  w.state.mayorFeed=original;
  w.town.source='failed';
  assert.doesNotMatch(w.mayorIssue(now,j),/无需重新迁居/);
  w.town.source='server';
  p.head.journeyCityId='beijing';
  p.binding={journeyCityId:'beijing'};
  assert.match(w.mayorIssue(now,j),/地点不同/);
  p.binding.journeyCityId=city.id;
  assert.equal(w.mayorIssue(now,j),'');
});
