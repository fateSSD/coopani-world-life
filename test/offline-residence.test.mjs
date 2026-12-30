import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture,T} from './fixtures/mayor-v1.mjs';
import {LifeWorld} from '../src/world.ts';
import {LIFE_DEFAULTS} from '../src/config.ts';

const city = {id:'beijing',name:'北京',metaVersion:1,townInstanceId:'11111111-2222-4333-8444-000000000001',
  buffs:{labor_pay_mult:1.2},streets:[{id:'qianmen',name:'前门大街',mods:{work:5}}]};
const self = '/v1/core/pets/me', detail = '/v1/towns/beijing';
const reload = w => w.webUi().invoke('now','reloadTown',[{refreshView:true}]);
const snapshot = (w,tab) => w.webUi().invoke(tab,'snapshot',[{passive:true}]);
function setup(t) {
  const {auth,dataDir,tool} = fixture(t);
  const path = join(dataDir,'life-state.json');
  const f = {auth,tool,reads:[],posts:[],down:'',disk:()=>JSON.parse(readFileSync(path)),
    write:s=>writeFileSync(path,JSON.stringify(s)),open:(actor=auth)=>{
      const w = new LifeWorld({dataDir,botName:'合成鱼',now:()=>new Date(T),
        cfg:{...LIFE_DEFAULTS(),enabled:true,weatherMode:'builtin',hubUrl:auth.hubUrl,hubTownId:'lanzhou-reedpond'}});
      w.hubAuth = actor;
      return w;
    }};
  t.mock.method(globalThis,'fetch',async(raw,o={})=>{
    const url = new URL(raw), p = url.pathname;
    assert.equal(url.origin,auth.hubUrl);
    if (o.method === 'POST') f.posts.push(p);
    f.reads.push(p);
    if (f.wait && p === self) await f.wait();
    if (f.down === '*' || f.down === p) return Response.json({ok:false,error:{code:'DOWN'}},{status:503});
    const ok = data=>Response.json({ok:true,data});
    if (p === self) return ok({petId:auth.petId,residency:f.absent ? null :
      {townId:city.id,townName:city.name,street:'qianmen'}});
    if (p === '/v1/towns') return ok({towns:[city]});
    if (p === detail) return ok(city);
    return ok({items:[],jobs:[]});
  });
  return f;
}

for (const down of ['*',self,detail]) test('已记城街断线重启，仅显示上次记录，重读当屏恢复 '+down,async t=>{
  const f = setup(t);
  await reload(f.open());
  const saved = f.disk();
  assert.equal(saved.hubTownName,'北京');
  assert.equal(saved.street,'前门大街');
  assert.ok(saved.hubResidenceOwner && !saved.hubResidenceOwner.includes(f.auth.token));
  f.down = down;
  const w = f.open();
  const off = await reload(w);
  for (const tab of ['now','home']) {
    const d = await snapshot(w,tab);
    assert.deepEqual([d.town.id,d.town.name,d.street,d.home.street],['beijing','北京','前门大街','前门大街']);
    assert.match(d.hub.residenceNotice,/上次记录.*待核实/);
    assert.equal(d.town.source,'failed');
    assert.equal(d.town.origin,'');
    assert.deepEqual(d.town.buffs,{});
    assert.deepEqual(d.streetQuotes,[]);
    assert.match(d.uiV2.header.homeTownLabel,/北京/);
  }
  const status = (await f.tool(w,'life_status',{})).text;
  assert.match(status,/北京 · 前门大街/);
  assert.match(status,/上次记录/);
  const balance = w.state.money.ownCash;
  assert.match((await f.tool(w,'life_work',{action:'work',job_id:'porter'})).text,/未接班/);
  assert.equal(w.state.money.ownCash,balance);
  assert.equal(w.state.activity,null);
  assert.equal(f.disk().hubTownId,'beijing');
  f.down = '';
  f.reads.length = 0;
  const back = await reload(w);
  assert.equal(back.view.hub.residenceNotice,'');
  assert.equal(back.view.epoch,off.view.epoch);
  assert.ok(back.view.townRead > off.view.townRead);
  assert.equal(back.town.source,'server');
  assert.equal(back.view.street,'前门大街');
  assert.deepEqual(f.reads.sort(),[self,'/v1/towns',detail,'/v1/core/catalog/snapshot'].sort());
  assert.deepEqual(f.posts,[]);
});

test('配置本身、换身份、旧服标识冲突和明确无登记不显示旧人的城街',async t=>{
  const f = setup(t);
  f.down = '*';
  const empty = await reload(f.open());
  assert.equal(empty.town.id,'');
  f.down = '';
  await reload(f.open());
  f.down = '*';
  const saved = f.disk();
  for (const mode of ['other','url','legacy','null']) {
    const old = {...saved};
    if (mode === 'url' || mode === 'legacy') {
      delete old.hubResidenceOwner;
      if (mode === 'url') old.hubJoinedKey = 'http://127.0.0.1:2|beijing|2026-12-29';
      else delete old.hubJoinedKey;
    }
    f.write(old);
    if (mode === 'null') { f.down = ''; f.absent = true; }
    const w = f.open(mode === 'other' ? {...f.auth,petId:'other'} : f.auth);
    const {town,view} = await reload(w);
    const known = mode === 'legacy';
    assert.equal(town.id,known ? 'beijing' : '',mode);
    assert.equal(view.street,known ? '前门大街' : '',mode);
    assert.equal(view.hub.residenceAbsent,mode === 'null');
    assert.equal(f.disk().street,'前门大街');
  }
  assert.deepEqual(f.posts,[]);
});

test('重读途中换本人，不交付旧身份的城街回执',async t=>{
  const f = setup(t), w = f.open(), hit = Promise.withResolvers(), go = Promise.withResolvers();
  f.wait = () => {hit.resolve();return go.promise;};
  const pending = reload(w);
  await hit.promise;
  w.hubAuth = {...f.auth,petId:'other'};
  go.resolve();
  assert.deepEqual(await pending,{ok:false});
  assert.deepEqual(f.posts,[]);
});
