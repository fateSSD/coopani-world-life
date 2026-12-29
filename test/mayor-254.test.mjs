import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mayorText, mayorView, normMayorFeed, parseBoard, parseRights, encounter, MAYOR_SCENES } from '../src/mayor.ts';
import { normalize } from '../src/state.ts';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';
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

test('MY-13 聚会仅取本城本场实结，节庆烹饪、研修与采风各有方向', t=>{
  const {w}=fixture(t,'table');
  const f=w.state.mayorFeed;
  const local={scope:'same_town',townId,settledAt:new Date(T).toISOString()};
  for(const x of [{townId:'other'},{scope:'global'},{settledAt:null},{settledAt:new Date(T-2*HOUR).toISOString()}]) {
    w.onMayorParty({...local,...x});
    assert.equal(f.lastEncounter,undefined);
  }
  w.onMayorParty(local);
  assert.equal(f.lastEncounter.direction,'table');
  const before=w.state.moodFacets.cozy;
  assert.match(w.mayorEncounter('cold'),/致谢签/);
  assert.equal(w.state.moodFacets.cozy,before);
  t.mock.method(Math,'random',()=>0.19);
  for(const [direction,act] of [
    ['table',{cookedDish:{name:FESTIVAL_RECIPES[0].name}}],
    ['reading',{id:'study'}],
    ['reading',{hobbyTask:{action:'shop'},hobbyResult:{settled:true,hobbyId:'reading_journal'}}],
    ['stroll',{hobbyTask:{action:'outing'},hobbyResult:{settled:true,hobbyId:'photography'}}],
    ['exhibit',{id:'craft_shop'}],
  ]) {
    f.board.activeTheme=event(direction);
    f.perks=[]; delete f.lastEncounter;
    const step={kind:'act',finishedAtMs:T,...act};
    w.settleCompleted({completed:[{...step,stoppedEarly:true}]},new Date(T));
    assert.equal(f.lastEncounter,undefined);
    w.settleCompleted({completed:[step]},new Date(T));
    assert.equal(f.lastEncounter?.direction,direction);
  }
});
test('MY-02/04/15/17 一人红灯免费场与百名活跃居民并行取板，本人权益和全城匿名小报隔离',async t=>{
  const {createServer}=await import('node:http');
  let town=board('stroll');
  town.treasury={presetId:'light',treasuryTotal:7,availableBalance:7,escrowBalance:0,status:'red'};
  town.activeTheme=event('stroll',0,'free');
  town.recaps[0].summary='居民样本太少，成交分布未知。';
  let reads=0;
  const server=createServer((req,res)=>{
    const member=Number(req.headers.authorization?.match(/^Bearer test-(\d+)$/)?.[1]);
    const pub=req.url.endsWith('/public-board') && !req.headers.authorization;
    const privateRead=req.url.endsWith('/mayor-me') && Number.isInteger(member);
    if(req.method!=='GET' || (!pub && !privateRead)){res.writeHead(403);res.end();return}
    reads++;
    const data=pub?town:{...me(),firstSignEligible:false,newcomer:false,availableVoucher:null,
      honorsReceived:[{id:'h'+member,badgeLabel:'街坊纪念',createdAtMs:T-HOUR,citation:'私有-'+member+'号'}]};
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({ok:true,data}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close()});
  const run=async index=>{
    const {w,auth,calls}=fixture(t,'taste','http://127.0.0.1:'+server.address().port);
    auth.petId='resident'+index;auth.token='test-'+index;
    delete w.state.mayorFeed;
    await w.syncMayor(auth);
    const view=mayorView(w.state.mayorFeed,T,'');
    const {personal,...publicPart}=view.panel;
    assert.equal(view.panel.reason,'');
    assert.match(personal.join(' '),new RegExp('私有-'+index+'号'));
    assert.doesNotMatch(JSON.stringify([publicPart,view.card,view.boardNotices]),/私有-|resident|test-/);
    assert.equal(calls.length,1);
    assert.match(calls[0].render().text,new RegExp('私有-'+index+'号'));
    w.onEventsSettled(calls,'delivered');
    assert.equal(w.state.mayorFeed.ambientDays.length,0);
    return publicPart;
  };
  const low=await run(0);
  assert.equal(low.active.mode,'免费文化场');
  assert.match(low.recaps[0].summary,/未知/);
  town=board('seasonal');
  town.recaps[0].summary='全城有 100 位居民到访，手作摊成交 28 单。';
  const results=await Promise.all(Array.from({length:100},(_,i)=>run(i+1)));
  assert.equal(reads,202);
  assert.equal(new Set(results.map(r=>JSON.stringify(r))).size,1);
  assert.match(results[0].recaps[0].summary,/100 位/);
});

test('MY-13 无鲸居家可通过现有爱好工具触发灯下共读，重开不重复',async t=>{
  const {w,call,create}=fixture(t,'reading');
  t.mock.method(Math,'random',()=>0.18);
  const before=w.state.moodFacets.focus;
  const r=await call('life_hobby_act',{action:'practice',hobbyId:'reading_journal'});
  assert.match(r.text,/灯下共读/,r.text);
  assert.equal(w.state.moodFacets.focus,before+2);
  const other=create();
  assert.equal(other.mayorEncounter('study'),'');
  assert.equal(other.state.mayorFeed.lastEncounter.direction,'reading');
});
