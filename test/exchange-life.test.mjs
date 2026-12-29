import test from 'node:test'
import assert from 'node:assert/strict'
import {T} from './fixtures/mayor-v1.mjs'
import {cd,gz,day,dir,uuid,head,exchange,setup} from './fixtures/exchanges-v1.mjs'

function visit(mock) {
  mock.head=head(gz)
  mock.exchange=exchange()
  mock.exchange.town=gz
  mock.exchange.friendships[0].peer=cd
}
const error=(code,after=1)=>Response.json({ok:false,error:{code:'MISSING',message:'合成错误'}},{status:code,headers:{'Retry-After':String(after)}})
const count=(seen,key='exchange')=>seen.filter(x=>x.key===key).length
const clear=x=>({...x,revision:x.revision+1,friendships:[]})
const dish={id:'batch',catalogId:'gz_shrimp_dumpling',name:'西关晶莹虾饺',city:'广州',category:'snack',charges:2}

test('常住生活状态展示双方出处，匿名读取，无额外账变与自动消息，短期复用和并读限次',async t=>{
  const {w,view,sync,seen,call,calls,hold}=setup(t)
  const before=structuredClone(w.state.money)
  await sync()
  assert.equal(view().friends[0].programs.length,3)
  const text=(await call('life_status',{})).text
  assert.match(text,/友好城邦.*广州/)
  assert.match(text,/巡回展览.*正在本地.*公共书屋.*书香慢游/)
  assert.match(text,/特产交流.*两城同步开展.*虾饺.*担担面/)
  assert.doesNotMatch(text,/已经到访|已经品尝|刚买到/)
  for(const c of seen.filter(c=>['exchange','dir','head'].includes(c.key))) {
    assert.equal(c.auth,null);assert.equal(c.body,undefined);assert.equal(c.method??'GET','GET')
    assert.doesNotMatch(c.url,/trip|chengdu|guangzhou|\?/)
  }
  assert.deepEqual(w.state.money,before)
  assert.ok(!calls.some(c=>JSON.stringify(c).includes('友好城邦')))
  const n=count(seen)
  await Promise.all([sync(false),sync(false),w.syncExchanges()])
  assert.equal(count(seen),n)
  const gate=hold('exchange'),one=w.syncExchanges(true)
  await gate.started
  const two=w.syncExchanges(true)
  assert.equal(view(),undefined)
  gate.release();await Promise.all([one,two])
  assert.equal(count(seen),n+1)
})
for(const [kind,expect] of [['study',/旅行节.*公共书屋.*书香慢游/],['museum',/巡展本站.*公共书屋.*书香慢游/],['karaoke',null]]) {
  test('成功开始真实动作 '+kind+' 有匹配才给线索，拒绝与取消无联动',async t=>{
    const {w,call,sync}=setup(t)
    w.state.money.ownCash=800
    w.state.lastTickAt=new Date(T).toISOString()
    await sync()
    const {text}=await call('life_act',{kind})
    assert.match(text,/开始「/,text)
    if(expect) assert.match(text,expect,text)
    else assert.doesNotMatch(text,/旅行节|巡展本站/)
    for(const k of [kind,'cancel']) assert.doesNotMatch((await call('life_act',{kind:k})).text,/旅行节|巡展本站/)
  })
}
for(const mode of ['exact','mismatch','withdrawn','replaced','inferred','absent']) test('使用背包批次 '+mode,async t=>{
  const {w,mock,call,sync,seen}=setup(t)
  w.state.vitals.food=45
  w.state.lastTickAt=new Date(T).toISOString()
  w.state.specialties=mode==='absent'?[]:[{...dish,inferredCatalog:mode==='inferred'}]
  await sync()
  if(mode==='mismatch')mock.catalog={items:mock.catalog.items.map(i=>({...i,catalogVer:4}))}
  if(mode==='withdrawn')mock.exchange=clear(mock.exchange)
  if(mode==='replaced'){
    mock.exchange.revision++
    mock.exchange.friendships[0].programs[2].exchangeId=uuid(91)
  }
  const {text}=await call('life_buy',{action:'use_specialty',stall_id:dish.id})
  if(mode!=='absent')assert.equal(w.state.specialties[0].charges,1,text)
  if(mode==='exact') {
    assert.match(text,/特产交流.*西关晶莹虾饺.*广州.*红油担担面/,text)
    const request=seen.find(c=>c.key==='catalog')
    assert.equal(request.url,'/v1/core/catalog/snapshot?ext=life');assert.equal(request.auth,null)
  }else assert.doesNotMatch(text,/特产交流/)
})
test('访客只看唯一公开映射，改名不换站；同主键重建在连续停留中不改挂，换地重验',async t=>{
  const {w,publish,mock,sync,view,snapshot,seen}=setup(t)
  publish();visit(mock);await sync()
  assert.equal(view().friends[0].programs[0].phase,'正在友城 · 第一站')
  assert.equal(w.localFacilityScene('museum',true),'')
  assert.ok(snapshot().heritage.visitor)
  assert.ok(seen.every(x=>!x.url.includes('trip-private')))
  const rename=(name,instance,v)=>{
    const a={...gz,townName:name,townMetaVersion:v,townInstanceId:instance}
    mock.dir=[dir(cd),dir(a),{...dir(gz),id:'namesake',townInstanceId:uuid(39),journeyCityId:null}]
    mock.head=head(a)
    mock.exchange.town=a;mock.exchange.revision++
    for(const p of mock.exchange.friendships[0].programs)for(const s of p.stops)if(s.town.townId===gz.townId)s.town=a
  }
  rename('花城',gz.townInstanceId,3);await sync()
  assert.match(snapshot().heritage.visitLabel,/广州.*花城/);assert.ok(view())
  rename('花城',uuid(9),4);await sync();await sync()
  assert.equal(snapshot().heritage,undefined)
  publish(gz,{phase:'traveling'});assert.equal(view(),undefined)
  publish();await sync();assert.ok(view())
  publish(cd);assert.equal(view(),undefined);await sync();assert.equal(view(),undefined)
})
test('未确认同名只能读带标识的旧公开城史；不能用家乡回退、陈旧或重名信息关联',async t=>{
  const {mock,sync,view,snapshot,seen,publish}=setup(t)
  publish();visit(mock)
  mock.dir[1].journeyCityId=null;mock.head.journeyCityId=null
  await sync()
  assert.match(snapshot().heritage.visitLabel,/仅同名，未确认停驻地/)
  assert.equal(count(seen),0)
  mock.dir.push({...mock.dir[1],id:'other',townInstanceId:uuid(9)})
  await sync()
  assert.equal(snapshot().heritage,undefined)
  for(const extra of [{phase:'traveling'},{updatedAt:new Date(T-2*day).toISOString()},{home:{id:'guangzhou',name:'广州'}}]) {
    publish(gz,extra);await sync();assert.equal(view(),undefined)
  }
  assert.equal(count(seen),0)
})
test('未映射的常住城有确认合作；旧端、404、目录缺页和混版仅收回交流',async t=>{
  const {mock,view,snapshot,sync,seen}=setup(t)
  mock.head.journeyCityId=mock.dir[0].journeyCityId=mock.exchange.town.journeyCityId=null
  for(const p of mock.exchange.friendships[0].programs)for(const s of p.stops)if(s.town.townId===cd.townId)s.town.journeyCityId=null
  await sync();assert.ok(view())
  mock.dir.pop();await sync();assert.equal(view(),undefined);assert.ok(snapshot().heritage)
  mock.exchange=error(404);await sync();assert.ok(snapshot().heritage);assert.equal(view(),undefined)
  const n=count(seen)
  delete mock.head.townInstanceId
  await sync();assert.equal(count(seen),n);assert.ok(snapshot().heritage)
  mock.head=error(404);await sync();assert.equal(snapshot().heritage,undefined);assert.ok(snapshot().mayor)
})
test('同毫秒投影整集替换、撤回、旧修订与同版矛盾不恢复；重启缓存为空',async t=>{
  const {mock,view,sync,create}=setup(t)
  await sync()
  const x=exchange(T,2)
  x.friendships[0].programs.shift()
  mock.exchange=x;await sync();assert.equal(view().friends[0].programs.length,2)
  mock.exchange=clear(x);await sync();assert.equal(view(),undefined)
  for(const rev of [1,2,3]){mock.exchange=exchange(T,rev);await sync();assert.equal(view(),undefined)}
  mock.exchange=exchange(T,4);await sync();assert.ok(view())
  assert.equal(create().panelSnapshot(new Date(T)).heritage,undefined)
})
test('空集无需在每次查看状态和短期被动刷新时重试',async t=>{
  const {mock,sync,view,call,seen}=setup(t)
  mock.exchange=clear(mock.exchange)
  await sync()
  for(let i=0;i<3;i++){
    await sync(false)
    assert.doesNotMatch((await call('life_status',{})).text,/友好城邦|已经解约/)
  }
  assert.equal(count(seen),1)
  assert.equal(view(),undefined)
})
test('节点前失效，不能本地开启；429 退避、超时、断线恢复，限时迟到不生效',async t=>{
  const {w,clock,view,seen,sync,mock,hold}=setup(t)
  mock.exchange=exchange(T,1,T+1)
  await sync();assert.equal(view().validForMs,1)
  clock.at++;assert.equal(view(),undefined)
  await w.syncExchanges();assert.equal(view(),undefined)
  mock.exchange=error(429,5);await w.syncExchanges(true)
  const n=count(seen)
  mock.exchange=exchange(clock.at,2,T+1);await sync();assert.equal(count(seen),n)
  clock.at+=5000;await w.syncExchanges(true);assert.ok(view())
  for(const fail of [()=>{throw new DOMException('timeout','TimeoutError')},()=>error(503)]){
    mock.exchange=fail;await w.syncExchanges(true);assert.equal(view(),undefined)
  }
  mock.exchange=exchange(clock.at,3,T+1)
  const gate=hold('exchange'),slow=w.syncExchanges(true)
  await gate.started;clock.at+=60_000;gate.release();await slow
  assert.equal(view(),undefined)
  mock.exchange=exchange(clock.at,4,T+1);await sync();assert.ok(view())
})
test('切站与闭展前 1 毫秒只按服务端确认显示；同一旧开场即使强刷也不续期',async t=>{
  const {clock,sync,view,mock}=setup(t)
  const move=async(ms,rev)=>{
    clock.at=ms
    mock.head=head(cd,ms);mock.exchange=exchange(ms,rev)
    await sync()
  }
  await move(T+day-1,1);assert.equal(view().validForMs,1)
  clock.at++;await sync();assert.equal(view(),undefined)
  await move(T+day,2);assert.match(view().friends[0].programs[0].phase,/友城.*第二站/)
  await move(T+2*day-1,2);assert.equal(view().validForMs,1)
  clock.at++;assert.equal(view(),undefined)
  await move(T+2*day,3);assert.deepEqual(view().friends[0].programs,[])
})
test('两端 403、目录晚改、住地变动、跨实例混合均不得保留已开旧卡',async t=>{
  const {w,mock,sync,view,hold,snapshot}=setup(t)
  await sync()
  const gate=hold('exchange'),wait=w.syncExchanges(true)
  await gate.started; mock.dir[1].name='另城';gate.release();await wait
  assert.equal(view(),undefined)
  mock.exchange=exchange();mock.dir[1]=dir(gz)
  mock.head.townInstanceId=uuid(77);await sync();assert.equal(view(),undefined)
  mock.head=head();await sync();assert.ok(view())
  mock.exchange=error(403);await sync();assert.equal(view(),undefined);assert.ok(snapshot().heritage)
  mock.exchange=exchange();mock.rights=error(403);await sync();assert.equal(view(),undefined)
  w.hubTownId='elsewhere';assert.equal(view(),undefined)
})
test('慢请求晚于新首页、离境、授权失效、开关关闭都不能复活；目录晚回同样隔离',async t=>{
  const {w,view,sync,mock,hold,publish,auth}=setup(t)
  await sync()
  for(const op of ['replace','token','disabled','journey']){
    const gate=hold(op==='journey'?'dir':'exchange'),slow=w.syncExchanges(true)
    await gate.started
    if(op==='replace'){mock.exchange=clear(exchange());await sync()}
    if(op==='token')auth.token='other'
    if(op==='disabled')w.cfg.enabled=false
    if(op==='journey')publish()
    gate.release();await slow;assert.equal(view(),undefined,op)
    if(op==='journey')break
    w.cfg.enabled=true
    mock.exchange=exchange(T,op==='replace'?3:4);await sync();assert.ok(view(),op)
  }
})
