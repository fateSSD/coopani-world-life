import test from 'node:test';
import assert from 'node:assert/strict';
import examples from './fixtures/heritage-v1.json' with {type:'json'};
import { T, HOUR, townId } from './fixtures/mayor-v1.mjs';
import { parseHeritage, facilityScene } from '../src/heritage.ts';

const [empty, building, completed] = examples;
const day = 24*HOUR;
const site = (facilityId, status='completed') => {
  const startedAtMs = T - (status === 'completed' ? day : 0);
  return {facilityId,status,startedAtMs,completesAtMs:startedAtMs+day};
};
const town = (...ids) => ({...empty,townId,serverNowMs:T,facilities:ids.map(id=>site(id))});
const read = data => parseHeritage(data,data.townId);

test('v1 三份脱敏回包，匿名公开字段，拒绝未知版本、错误城市与异常时序',()=>{
  for (const data of examples) {
    const got=read({...data,privateNote:'private'});
    assert.equal(got.townId,data.townId);
    assert.equal(got.history.length,data.history.length);
    assert.equal(got.nextBefore,data.nextBefore);
    assert.doesNotMatch(JSON.stringify(got),/private/);
    assert.equal(parseHeritage(data,'elsewhere'),undefined);
  }
  assert.match(read(completed).history.at(-1).title,/首场.*烟火食集/);
  for(const fields of [
    {version:2},{currentTermNo:0},{culture:null},{history:null},{serverNowMs:NaN},{nextBefore:'unsafe?'},
    {exhibits:building.exhibits.concat({kind:'personal_photo',title:'私人',atMs:T})},
    {exhibits:[{...completed.exhibits[0],title:'私人购入的画'}]},
    {culture:{...completed.culture,themeId:'unknown'}},{culture:{...empty.culture,status:'formed'}},
    {history:[{...completed.history[0],kind:'trade'}]}, {history:[{...completed.history[0],id:'internal'}]},
    {facilities:[site('bench'),site('bench')]},{facilities:[site('unknown')]},
    {facilities:[site('bench','building'),site('stage','building')]},
    {facilities:[{...building.facilities[0],status:'completed'}]},
    {facilities:[{...site('bench'),status:'approved'}]},
  ]) assert.equal(read({...completed,...fields}),undefined,JSON.stringify(fields));
  assert.equal(read({...empty,exhibits:completed.exhibits}),undefined);
});

const scenes = [
  ['bench','pond',{},/街角长椅/],
  ['library','study',{},/公共书屋/],
  ['arcade','pond',{rain:true},/风雨长廊/],
  ['stage','karaoke',{},/百姓戏台/],
  ['museum','museum',{},/首场节目单.*烟火食集/],
  ['lantern_street','pond',{festivalNight:'元宵节'},/节庆灯街.*元宵节.*取景/],
];
for(const [id,action,facts,expected] of scenes){
  test(id+' 只取已竣工、动作与条件相符的场景，施工、撤回和单纯浏览不触发',()=>{
    const data=town(id);
    if(id==='museum') data.exhibits=[{...completed.exhibits[0],atMs:T},completed.exhibits[1]];
    for(const local of [town(),{...town(),facilities:[site(id,'building')]}]){
      assert.equal(facilityScene(read(local),action,facts),'');
    }
    const h=read(data);
    assert.match(facilityScene(h,action,facts),expected);
    assert.equal(facilityScene(h,'list',facts),'');
    if(id==='arcade'||id==='lantern_street') assert.equal(facilityScene(h,action,{}),'');
    if(id==='museum') assert.equal(facilityScene(read(town(id)),action,facts),'');
  });
}
