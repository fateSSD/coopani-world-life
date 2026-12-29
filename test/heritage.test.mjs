import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import examples from './fixtures/heritage-v1.json' with {type:'json'};
import { fixture, T, HOUR, townId, board, me } from './fixtures/mayor-v1.mjs';

const [empty, building, completed] = examples;
const day = 24*HOUR;
const site = (facilityId, status='completed') => {
  const startedAtMs = T - (status === 'completed' ? day : 0);
  return {facilityId,status,startedAtMs,completesAtMs:startedAtMs+day};
};
const town = (...ids) => ({...empty,townId,serverNowMs:T,facilities:ids.map(id=>site(id))});
const museum = {...completed, townId};

function fakeHub(t, data=town('bench')){
  const app=fixture(t), requests=[];
  const source={data};
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const path=new URL(url).pathname, headers=new Headers(opts.headers);
    let result;
    if(path.endsWith('/public-board')) result=board();
    else if(path.endsWith('/mayor-me')) result=me();
    else if(path==='/v1/towns') result={towns:app.w.hubTownsCache};
    else {
      requests.push({url:String(url),auth:headers.get('authorization'),method:opts.method,body:opts.body});
      result=typeof source.data==='function'?await source.data(String(url)):source.data;
    }
    return result ? Response.json({ok:true,data:result}):Response.json({ok:false},{status:404});
  });
  const sync=async next=>{
    if(next!==undefined)source.data=next;
    await app.w.syncMayor(app.auth,true);
  };
  const view=()=>app.w.panelSnapshot(new Date(app.clock.at)).heritage;
  return {...app,source,sync,view,requests};
}

test('匿名端点与 P0 独立，停用、换授权、超时、断线、未知版、旧端、重启不复活',async t=>{
  const {w,auth,sync,view,requests,clock,create}=fakeHub(t);
  await sync();
  assert.match(JSON.stringify(view()),/街角长椅/);
  assert.deepEqual(requests,[{url:auth.hubUrl+'/v1/towns/demo/heritage',auth:null,method:'GET',body:undefined}]);
  assert.doesNotMatch(JSON.stringify(w.state),/街角长椅/);
  assert.equal(create().panelSnapshot(new Date(T)).heritage,undefined);
  for(const invalid of [null,{...town('bench'),version:9},()=>{throw new Error('offline')}]){
    await sync(invalid);
    assert.equal(view(),undefined);
    assert.match(w.mayorDigest(new Date(T)),/首贴券/);
    await sync(town('bench'));
  }
  auth.token='changed';
  assert.equal(view(),undefined);
  await sync();
  clock.at+=361000;
  assert.equal(view(),undefined);
  clock.at=T;
  await sync();
  w.cfg.enabled=false;
  assert.equal(view(),undefined);
  w.cfg.enabled=true;
  assert.equal(view(),undefined);
  await sync();
  await w.stop();
  assert.equal(view(),undefined);
});

test('在途不读出发城，停驻只读当地，失鲜、关停、迁居即撤回，Journey 文件不写回',async t=>{
  const {w,auth,sync,view,dataDir,requests}=fakeHub(t);
  const file=join(dataDir,'journey-public.json');
  const put=raw=>writeFileSync(file,JSON.stringify({updatedAt:new Date(T).toISOString(),phase:'staying',city:{name:'上海'},...raw}));
  w.hubTownsCache=[{id:'away',name:'上海',metaVersion:1}];
  await sync();
  put({phase:'traveling',city:{name:'成都'}});
  assert.equal(view(),undefined);
  await sync();
  assert.equal(requests.length,1);
  put({});
  const saved=readFileSync(file,'utf8');
  await sync({...town('library'),townId:'away'});
  assert.match(requests.at(-1).url,/away\/heritage$/);
  assert.match(JSON.stringify(view()),/上海.*公共书屋/);
  assert.match(w.mayorDigest(new Date(T)),/权益暂停/);
  assert.equal(w.localFacilityScene('study'),'');
  assert.equal(w.mayorEncounter('taste'),'');
  assert.equal(readFileSync(file,'utf8'),saved);
  for(const bad of [{enabled:false},{travelEnabled:false},{updatedAt:new Date(T-25*HOUR).toISOString()},{city:{name:'无匹配'}}]){
    put(bad);assert.equal(view(),undefined);
    put({});assert.equal(view(),undefined);
    await sync();
  }
  w.state.hubTownId=w.hubTownId='other';
  assert.equal(view(),undefined);
  assert.ok(auth.token);
});

test('在建到点只再读，服务端仍未竣工或撤销都没有场景',async t=>{
  const {w,auth,sync,view,clock,requests,source}=fakeHub(t);
  const end=T+1000;
  const data={...town(),facilities:[{...building.facilities[0],startedAtMs:end-day,completesAtMs:end}]};
  await sync(data);
  assert.equal(view().projects[0].completed,false);
  clock.at=end;
  source.data={...data,serverNowMs:end};
  await w.syncMayor(auth);
  assert.equal(requests.length,2);
  assert.equal(w.localFacilityScene('museum'),'');
  assert.equal(view().projects[0].completed,false);
  await sync({...town(),serverNowMs:end});
  assert.deepEqual(view().projects,[]);
  assert.doesNotMatch(JSON.stringify(view()),/展览馆/);
});

test('首页乱序、服务端时钟回拨、翻页与更新并发、过期游标、同城新摘要一定重新读首页',async t=>{
  const {w,sync,source,requests,view}=fakeHub(t);
  const slow=async(cb)=>{
    const gate=Promise.withResolvers(), started=Promise.withResolvers();
    source.data=()=>{started.resolve();return gate.promise};
    const work=cb();
    await started.promise;
    return async(data)=>{gate.resolve(data);return work};
  };
  const release=await slow(()=>sync());
  await sync(museum);
  await release(town('bench'));
  assert.equal(view().projects[0].name,'城镇展览馆');
  await sync(town('bench'));
  assert.equal(view().projects[0].name,'城镇展览馆');
  const older=(h=view())=>w.webUi().invoke('now','heritageHistory',[{before:h.nextBefore,revision:h.revision}]);
  const prev=view(), done=await slow(()=>older());
  await sync({...museum,serverNowMs:museum.serverNowMs+1});
  assert.equal((await done({...town(),serverNowMs:museum.serverNowMs+2})).ok,false);
  assert.ok(view().exhibits.length);
  assert.equal(view().revision,prev.revision,'只有时钟前进时保留已读历史位置');
  const nextTerm={...museum,currentTermNo:2,serverNowMs:museum.serverNowMs+2};
  await sync(nextTerm);
  assert.notEqual(view().revision,prev.revision,'换届后旧游标失效');
  const count=requests.length;
  assert.equal((await older(prev)).ok,false);
  assert.equal(requests.length,count);
  const term={id:'b8eac0bb-c13b-4ef8-ad2a-b8dc4ed383ca',kind:'term_start',atMs:null,termNo:1,title:'匿名'};
  const handover={...term,id:'22933509-4a04-4a28-b70e-45aee881378c',termNo:2,kind:'handover',atMs:T};
  source.data={...nextTerm,history:[handover,handover,term],nextBefore:null};
  const page=await older();
  assert.deepEqual(page.history.map(x=>x.title),['第 2 届城主接任','第 1 届城主任期在册']);
  assert.equal(page.history[1].date,'日期不明');
  assert.equal(page.exhibits,undefined);
  assert.equal(view().history.length,10);
  assert.equal(view().history[0].title,prev.history[0].title);
  assert.ok(requests.at(-1).url.endsWith('?before='+prev.nextBefore));
  source.data=url=>({...town(url.includes('?')?'stage':'library'),serverNowMs:museum.serverNowMs+3});
  assert.equal((await older()).ok,false);
  assert.match(requests.at(-1).url,/heritage$/);
  assert.deepEqual(view().projects.map(p=>p.name),['公共书屋']);
  assert.deepEqual(view().exhibits,[]);
  await sync(museum);
  assert.deepEqual(view().projects.map(p=>p.name),['公共书屋']);
});

test('历史页报出新摘要后，旧时间的首页重试不能复活已撤回内容',async t=>{
  const {w,sync,source,view}=fakeHub(t);
  await sync(museum);
  const {revision,nextBefore:before}=view();
  const newer={...town(),serverNowMs:museum.serverNowMs+2};
  source.data=url=>url.includes('?')?newer:{...museum,serverNowMs:newer.serverNowMs-1};
  assert.equal((await w.olderHeritage({revision,before})).ok,false);
  assert.equal(view(),undefined);
  assert.equal(w.localFacilityScene('museum'),'');
  await sync(newer);
  assert.deepEqual(view().projects,[]);
});

test('晚到页遇到换城、换证及断开均清空，旧城内容不能再渲染',async t=>{
  const {w,sync,source,auth,view}=fakeHub(t);
  for(const invalidate of [
    ()=>{auth.token+='-new'},
    ()=>{w.hubTownId=w.state.hubTownId='other'},
    ()=>{w.hubAuthError='expired'},
    ()=>{w.stateGeneration++},
  ]){
    w.hubAuthError=''; w.hubTownId=w.state.hubTownId=townId;
    await sync(museum);
    const {nextBefore:before,revision}=view();
    const gate=Promise.withResolvers();
    source.data=()=>gate.promise;
    const pending=w.olderHeritage({before,revision});
    invalidate();
    gate.resolve(museum);
    assert.equal((await pending).ok,false);
    assert.equal(view(),undefined);
  }
  await sync(museum);
  const {nextBefore:before,revision}=view();
  source.data=null;
  assert.equal((await w.olderHeritage({before,revision})).ok,false);
  assert.equal(view(),undefined);
});

test('文化只按服务端状态与依据交替，工具主动查不计送达，不污染静态前缀',async t=>{
  const {w,sync,view,call}=fakeHub(t);
  const prefix=w.envPromptVars();
  for(const [status,expected] of [['empty','还没有收场'],['sparse','积累'],['formed','烟火食集'],['tied','并列'],['quiet','安静']]){
    const culture=status==='formed'?completed.culture:{...empty.culture,status,basis:'公开依据'+status};
    await sync({...town(),culture});
    assert.ok(view().culture.includes(expected));
    assert.equal(view().basis,culture.basis);
    const statusText=(await call('life_status',{})).text;
    assert.ok(statusText.includes(culture.basis));
    if (status!=='formed') assert.doesNotMatch(JSON.stringify(view()),/烟火食集/);
    assert.equal(w.state.mayorFeed.ambientDays.length,0);
  }
  assert.equal(w.envPromptVars()['life.weather'],prefix['life.weather']);
  assert.doesNotMatch(JSON.stringify(w.envPromptVars()),/公开依据/);
});

test('建设、文化与 P0 同条投递，睡眠及撤回重验，丢弃和补投不重计，合计每日两条',async t=>{
  const {w,calls,clock,sync,create}=fakeHub(t);
  const f=w.state.mayorFeed;
  f.board.recaps=[];f.board.notices=[];
  const install=async data=>{
    w.cfg.notify='off';
    await sync(data);
    w.cfg.notify='all';
    f.board.recaps=[]; f.board.scheduledTheme=null; f.board.notices=[]; f.me.newcomer=false;
    f.lastSyncedAtMs=clock.at;
    f.lastTickAtMs=data.serverNowMs;
    w.pushMayor();
  };
  await install(town('bench'));
  let ev=calls.pop();
  assert.equal(ev.trigger,'piggyback');
  w.state.asleepFrom=new Date(T).toISOString();
  w.state.asleepUntil=new Date(T+HOUR).toISOString();
  assert.equal(ev.render(),null);
  w.onEventsSettled([ev],'discarded');
  delete w.state.asleepFrom;delete w.state.asleepUntil;
  w.pushMayor();
  ev=calls.pop();
  const text=ev.render().text;
  assert.match(text,/街坊尝鲜.*街角长椅/);
  assert.equal(f.ambientDays.length,0);
  w.onEventsSettled([ev],'discarded');
  w.pushMayor();
  ev=calls.pop();
  assert.equal(ev.render().text,text);
  w.onEventsSettled([ev],'delivered');w.onEventsSettled([ev],'delivered');
  assert.equal(f.ambientDays.length,1);
  clock.at+=16*60000;
  await install({...town('stage'),serverNowMs:clock.at});
  ev=calls.pop();
  await install({...town(),serverNowMs:clock.at});
  assert.equal(ev.render(),null);
  w.onEventsSettled([ev],'discarded');
  await install({...town(),culture:completed.culture,serverNowMs:clock.at});
  ev=calls.pop();
  assert.match(ev.render().text,/记录更新.*烟火食集/);
  w.onEventsSettled([ev],'delivered');
  clock.at+=16*60000;
  await install({...town('library'),serverNowMs:clock.at});
  assert.equal(calls.length,0);
  assert.equal(f.ambientDays.length,2);
  assert.equal(create().state.mayorFeed.ambientDays.length,2);
});

for(const [kind,data,expected] of [
  ['pond',town('bench'),/街角长椅/],
  ['study',town('library'),/公共书屋/],
  ['karaoke',town('stage'),/百姓戏台/],
  ['museum',museum,/建馆纪念牌.*首场节目单/],
]) test('life_act 成功开始 '+kind+' 才有场景，失败、取消无场景，开销与普通动作相同',async t=>{
  const {sync,w,call,tool}=fakeHub(t);
  const {w:normal}=fixture(t);
  await sync(data);
  for (const world of [w,normal]){
    world.state.money.ownCash=800;
    world.state.lastTickAt=new Date(T).toISOString();
  }
  const r=await call('life_act',{kind});
  assert.match(r.text,expected,r.text);
  assert.doesNotMatch(r.text,/你来到|拍好了|遇到了|已经到访/);
  const ordinary=await tool(normal,'life_act',{kind});
  assert.doesNotMatch(ordinary.text,expected);
  assert.deepEqual(w.state.money,normal.state.money);
  assert.deepEqual(w.state.vitals,normal.state.vitals);
  assert.equal(w.state.activity.until,normal.state.activity.until);
  assert.doesNotMatch((await call('life_act',{kind})).text,expected);
  assert.doesNotMatch((await call('life_act',{kind:'cancel'})).text,expected);
});

test('长廊只随同城实况雨，雷、日预报、旧天气、合成天气和异城无效',async t=>{
  const {w,sync,call}=fakeHub(t);
  await sync(town('arcade'));
  const at=Date.now();
  const weather={city:'成都',sky:'小雨',rawWeather:'小雨',source:'实况',fetchedAt:at};
  w.externalWeather=weather;
  assert.equal(w.localFacilityScene('pond'),'');
  w.cfg.weatherMode='auto';
  for(const fields of [{rawWeather:'雷'},{rawWeather:'无雨'},{forecastOnly:true},{fetchedAt:at-3600000},{city:'兰州'}]){
    w.externalWeather={...weather,...fields};
    assert.equal(w.localFacilityScene('pond'),'');
  }
  w.externalWeather=weather;
  assert.match((await call('life_act',{kind:'pond'})).text,/风雨长廊/);
});

test('元宵正日当地夜间散步有灯街取景线索，不拍照，不借预告、白天或其他夜晚点灯',async t=>{
  const {w,sync,call,dataDir}=fakeHub(t);
  await sync(town('lantern_street'));
  const clock=worldNow=>writeFileSync(join(dataDir,'journey-public.json'),JSON.stringify({
    updatedAt:new Date(T).toISOString(),phase:'home',city:{name:'成都',timezone:'Asia/Shanghai'},clock:{worldNow,speed:1}
  }));
  for(const at of ['2027-02-19T13:00:00Z','2027-02-20T03:00:00Z','2027-02-21T13:00:00Z']){
    clock(at);assert.equal(w.localFacilityScene('pond'),'');
  }
  clock('2027-02-20T13:00:00Z');
  assert.match((await call('life_act',{kind:'pond'})).text,/节庆灯街.*元宵节.*取景/);
});

test('读书练习与写日记各有书屋线索，不把线索写成她的经历',async t=>{
  const {w,sync,call}=fakeHub(t);
  await sync(town('library'));
  assert.match((await call('life_hobby_act',{action:'practice',hobbyId:'reading_journal'})).text,/公共书屋.*读书/);
  const body='记下几笔。';
  assert.match((await call('life_diary',{action:'write',body})).text,/公共书屋.*纸笔/);
  assert.equal(w.diary.read('2026-12-29').body,body);
});

test('同城实结聚会才给戏台线索，重放与外城无效',async t=>{
  const {w,call,sync,auth}=fakeHub(t);
  await sync(town('stage'));
  let raw;
  t.mock.method(globalThis,'fetch',async url=>{
    assert.ok(String(url).endsWith('/v1/party/settle'));
    return Response.json({ok:true,data:{status:'settled',partyId:raw.id,replayed:raw.replay,summary:{
      scope:'same_town',hostPetId:auth.petId,hostName:'合成',partyId:raw.id,townId:raw.city,theme:'午间茶会',
      settledAt:new Date(T).toISOString(),guestCount:1,maxGuests:3,settleReason:'early',
      guests:[{guestPetId:'guest',displayName:'街坊',giftName:'豆糕',eggType:'tea_toast'}]
    }}});
  });
  for(const [id,city,replay,show] of [['p1',townId,false,true],['p1',townId,true,false],['p2','other',false,false]]){
    raw={id,city,replay};
    const {text}=await call('life_social',{kind:'party',action:'settle',party_id:id});
    assert.equal(text.includes('百姓戏台'),show,text);
  }
});

test('合并推送在权限撤回、在途、关通知、过期与旧宿主下不收额度',async t=>{
  const {w,auth,calls,clock,dataDir,source}=fakeHub(t);
  const f=w.state.mayorFeed;
  f.board.recaps=[];f.me.newcomer=false;f.board.activeTheme=null;f.board.scheduledTheme=null;f.board.notices=[];
  const file=join(dataDir,'journey-public.json');
  const locate=phase=>writeFileSync(file,JSON.stringify({updatedAt:new Date(T).toISOString(),phase,city:{name:'成都'}}));
  for(const invalidate of [()=>{auth.token+='x'},()=>locate('traveling'),()=>{w.cfg.notify='off'},()=>{clock.at+=360001},
    async()=>{source.data=null;await w.syncHeritage(true)}]){
    clock.at=T;w.cfg.notify='all';locate('home');source.data=town('bench');
    await w.syncHeritage(true);
    w.pushMayor();
    const ev=calls.pop();
    assert.ok(ev);
    await invalidate();
    assert.equal(ev.render(),null);
    w.onEventsSettled([ev],'discarded');
  }
  w.host.pushDeferred=undefined;
  source.data=town('bench');await w.syncHeritage(true);
  w.pushMayor();
  assert.equal(calls.length,0);
  assert.equal(f.ambientDays.length,0);
});

test('三种建设流水只解释 delta，不反推余额，旧服无类及无数据照旧',async t=>{
  const {w}=fixture(t);
  const {parseBoard,mayorView}=await import('../src/mayor.ts');
  const f=w.state.mayorFeed;
  const lines=[['facility_escrow',0,10],['facility_settle',-10,-10],['facility_refund',0,-8]];
  const view=ledger=>{
    f.board=parseBoard({...board(),ledger},townId);
    return mayorView(f,T,'').card.blocks.map(x=>x.text).join(' ');
  };
  const b=view(lines.map(([type,deltaTotal,deltaEscrow],i)=>({type,id:'e'+i,summary:'建设',createdAtMs:T,deltaTotal,deltaEscrow})));
  for(const term of ['可用 10 鲸','建设预留','竣工实扣','建设撤回','托管变化 -8']) assert.ok(b.includes(term));
  assert.match(view(board().ledger),/活动池冻结/);
  assert.match(view([]),/可用 10 鲸.*没有可展示/);
});
