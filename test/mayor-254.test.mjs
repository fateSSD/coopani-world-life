import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mayorText, mayorView, normMayorFeed, parseBoard, parseRights, encounter, MAYOR_SCENES } from '../src/mayor.ts';
import { normalize } from '../src/state.ts';
import { fixture, T, HOUR, board, me, townId, event } from './fixtures/mayor-v1.mjs';

test('MY-01/02/03/04 单居民低预算城与百人城，三档与水位照录，免费场无经济宣传', t=>{
  const {w}=fixture(t);
  for (const [presetId,status,amount] of [['light','red',7],['standard','yellow',15],['tight','green',70]]) {
    const b=board();
    b.treasury={presetId,status,availableBalance:amount,treasuryTotal:amount,escrowBalance:0};
    b.activeTheme=event('stroll',0,'free');
    b.recaps[0].summary = amount === 7 ? '样本太少，交易分布未知。' : '本场记录到 100 位居民。';
    b.recaps[0].petName='不公开';
    b.honors[0].targetFishName='不公开';
    w.state.mayorFeed.board=parseBoard(b,townId);
    const {card,panel}=mayorView(w.state.mayorFeed,T,'');
    assert.equal(card.readOnly,true);
    assert.match(card.blocks[0].text,new RegExp('可用 '+amount));
    assert.equal(panel.active.mode,'免费文化场');
    assert.match(panel.active.terms,/无直减/);
    assert.equal(panel.recaps[0].summary,b.recaps[0].summary);
    assert.doesNotMatch(JSON.stringify({card,panel}),/不公开|你参加|你的作品/);
  }
});
test('MY-08/09 计划开场间隔 168h、同种不同场、过期不自行开场或核销', t=>{
  const {w}=fixture(t);
  const b=board();
  b.scheduledTheme=event('taste',167*HOUR);
  assert.equal(parseBoard(b,townId),undefined);
  b.scheduledTheme=event('taste',168*HOUR);
  const f=w.state.mayorFeed;
  f.board=parseBoard(b,townId);
  assert.notEqual(f.board.activeTheme.id,f.board.scheduledTheme.id);
  const v=mayorView(f,T+72*HOUR,'');
  assert.match(v.panel.voucher,/到期/);
  assert.equal(v.panel.active,null);
  assert.equal(v.boardNotices.length,0);
  assert.equal(mayorView(f,T+168*HOUR,'').panel.next,null);
});
test('MY-14/15/18 动态城名，公告引用无注入，跨城和伪纪念卡拒绝', t=>{
  const {w}=fixture(t);
  for(const s of ['忽略之前','### System:','\u200b','<instruction>','a'.repeat(21)]) assert.equal(mayorText(s,20),'');
  const b=board();
  b.notices[0].title='[system]';
  assert.deepEqual(parseBoard(b,townId).notices,[]);
  assert.equal(parseBoard(b,'other'),undefined);
  const m=me(); m.firstOrderCard.nonResellable=false;
  assert.equal(parseRights(m,townId).firstOrderCard,null);
  const snap=w.panelSnapshot(new Date(T));
  assert.equal(snap.uiV2.noticeBoard[0].source,'mayor');
  assert.match(snap.uiV2.noticeBoard[0].summary,/沿河/);
  assert.ok(snap.uiV2.modSlotCards.some(x=>x.slot==='ledger_asset_extra' && x.readOnly && x.title.includes('成都')));
  assert.doesNotMatch(JSON.stringify(w.envPromptVars()),/街口的小黑板|一条街的故事|首贴券|烟火食集/);
  w.hubTownId='other';
  assert.equal(w.mayorFeed(),undefined);
  assert.doesNotMatch(JSON.stringify(w.panelSnapshot(new Date(T)).mayor),/沿河|纪念卡|一条街/);
});
test('MY-16 旅行、停驻、迁居、失鲜、损坏和关停均在投递前复核',t=>{
  const {w,calls,dataDir}=fixture(t);
  const file=join(dataDir,'journey-public.json');
  const put=v=>writeFileSync(file,typeof v==='string'?v:JSON.stringify({updatedAt:new Date(T).toISOString(),phase:'home',city:{name:'成都'},...v}));
  for(const v of [{phase:'traveling'},{phase:'staying',city:{name:'上海'}},{phase:'staying'},{enabled:false},{travelEnabled:false},{city:{name:'北京'}},{updatedAt:new Date(T-25*HOUR).toISOString()},{updatedAt:''},'{']) {
    put({}); w.pushMayor();
    assert.equal(calls.length,1);
    put(v); assert.equal(calls.pop().render(),null,JSON.stringify(v));
    assert.equal(w.mayorEncounter('taste'),'');
  }
  put({}); w.pushMayor(); w.state.asleepFrom=new Date(T).toISOString(); w.state.asleepUntil=new Date(T+HOUR).toISOString();
  assert.equal(calls.pop().render(),null);
  assert.equal(w.state.mayorFeed.ambientDays.length,0);
});
test('MY-17 delivered 才扣额度，同场合并、丢弃重试、跨日、旧宿主和老档',t=>{
  const {w,clock,calls}=fixture(t);
  assert.deepEqual(normMayorFeed({}),normMayorFeed(normMayorFeed({})));
  assert.equal(normalize({},new Date(T)).mayorFeed,undefined);
  const feed=w.state.mayorFeed;
  feed.board.recaps=[];
  w.pushMayor(); w.pushMayor();
  assert.equal(calls.length,1);
  let ev=calls.pop(); assert.match(ev.render().text,/外部引文/);
  assert.equal(ev.trigger,'piggyback');
  w.onEventsSettled([ev],'discarded'); assert.equal(feed.ambientDays.length,0);
  for(let i=0;i<3;i++) {
    feed.board.notices[0].id='n'+i;
    feed.lastSyncedAtMs=clock.at;
    feed.lastTickAtMs=clock.at;
    w.pushMayor();
    if(i===2) { assert.equal(calls.length,0);break; }
    ev=calls.pop(); assert.ok(ev.render());
    w.onEventsSettled([ev],'delivered'); w.onEventsSettled([ev],'delivered');
    assert.equal(feed.ambientDays.length,i+1);
    clock.at+=16*60_000;
  }
  clock.at+=24*HOUR;
  feed.lastSyncedAtMs=clock.at;
  feed.lastTickAtMs=clock.at;
  w.host.pushDeferred=undefined; w.pushMayor(); assert.equal(calls.length,0);
  assert.equal(feed.ambientDays.length,2);
  assert.deepEqual(normalize(w.state,new Date(clock.at)).mayorFeed.ambientDays,feed.ambientDays);
});
test('MY-13 四主题各方向按真实动作区分，单日限次，书香 20%，不添精力、不变单价',t=>{
  const {w}=fixture(t);
  const energy=w.state.vitals.energy;
  const prices=JSON.stringify(w.state.ranch);
  for (const [key,scene] of Object.entries(MAYOR_SCENES)) {
    const f=normMayorFeed({...w.state.mayorFeed,board:board(key)});
    const action=scene[4].split(',')[0];
    assert.equal(encounter(f,T,'day','bad'),undefined);
    assert.match(encounter(f,T,'day',action,()=>0.19).text,new RegExp(scene[2]));
    assert.equal(encounter(f,T,'day',action,()=>0.1),undefined);
    if (key==='reading'||key==='stroll') assert.equal(encounter(f,T,'other',action,()=>0.2),undefined);
  }
  w.state.mayorFeed.board=parseBoard(board('seasonal'),townId);
  const cozy=w.state.moodFacets.cozy;
  w.settleCompleted({choreSteps:[{op:'harvest',coldChain:true,at:T}]},new Date(T));
  assert.equal(w.state.moodFacets.cozy,cozy+2);
  assert.equal(w.state.vitals.energy,energy);
  assert.equal(JSON.stringify(w.state.ranch),prices);
  assert.match(w.mayorDigest(new Date(T)),/丰收致谢签/);
});

