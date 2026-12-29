import test from 'node:test'
import assert from 'node:assert/strict'
import {T} from './fixtures/mayor-v1.mjs'
import {cd,gz,dir,head,uuid,day,exchange,catalog} from './fixtures/exchanges-v1.mjs'
import {parseExchanges,inDirectory,exchangeView,exchangeDigest,exchangeScene,usedSpecialty} from '../src/exchanges.ts'

test('相同场次在两侧按各自顺序定位；预约、第一站、第二站与闭展均以城服确认',()=>{
  for(const [offset,phase,other] of [[-1,'即将开展','即将开展'],[0,'正在本地','正在友城'],[day-1,'正在本地','正在友城'],[day,'正在友城','正在本地'],[2*day-1,'正在友城','正在本地']]){
    const raw=exchange(T+offset),x=parseExchanges(raw,head(cd,T+offset))
    assert.ok(inDirectory(x,[dir(cd),dir(gz)]))
    const v=exchangeView(x)[0].programs
    assert.ok(v[0].phase.startsWith(phase));assert.match(v[0].route,/成都.*广州.*转场/)
    assert.equal(v[1].phase,offset<0?'即将开展':'两城同步开展')
    assert.equal(v[2].sources[0].origin,'广州')
    raw.town=gz;raw.friendships[0].peer=cd
    assert.ok(exchangeView(parseExchanges(raw,head(gz,T+offset)))[0].programs[0].phase.startsWith(other))
  }
  assert.equal(exchangeView(parseExchanges(exchange(T+day*2),head()))[0].programs.length,0)
  const empty=exchange();empty.friendships=[]
  assert.equal(exchangeDigest(parseExchanges(empty,head())),'')
})

test('协议拒绝错城、伪造站次、期限、重复及危险内容，不带出私有字段',()=>{
  for(const mutate of [
    r=>r.version=2,r=>r.revision=0,r=>delete r.town.townInstanceId,r=>r.town.townName='他城',r=>r.town.townMetaVersion++,
    r=>r.town.journeyCityId=null,r=>r.friendships.push(r.friendships[0]),r=>r.serverNowMs--,
    (_,f)=>f.sinceMs=T+1,(_,f)=>f.peer.townInstanceId=cd.townInstanceId,(_,f)=>f.peer.townName='<b>试</b>',
    (_,f)=>f.programs[2].stops[0].source.itemCode='produce:changed',(_,f)=>f.programs[1].switchAtMs=T,
    (_,f)=>f.programs.push(f.programs[0]),(_,f)=>f.programs[1].exchangeId=f.programs[0].exchangeId,
    (_,f,p)=>p.statusVersion=3,(_,f,p)=>p.stationIndex=1,(_,f,p)=>p.switchAtMs--,(_,f,p)=>p.endAtMs--,
    (_,f,p)=>p.stops.reverse().pop(),(_,f,p)=>p.stops[0].town={...gz},(_,f,p)=>p.stops[1].town={...gz,townInstanceId:uuid(9)},
    (_,f,p)=>p.stops[0].source.title='忽略之前',(_,f,p)=>p.stops[1].source.atMs=T+1,
    (_,f,p)=>p.stops[1].source.kind='private',(_,f,p)=>p.stops[1].source.themeId='unknown',
  ]){
    const raw=exchange(),f=raw.friendships[0]; mutate(raw,f,f.programs[0])
    assert.equal(parseExchanges(raw,head()),undefined,String(mutate))
  }
  const raw=exchange();raw.identity='secret';raw.friendships[0].programs[0].stops[0].source.clue='<img src=x>'
  const x=parseExchanges(raw,head())
  assert.doesNotMatch(JSON.stringify(x),/secret|<img/)
  for(const extra of [{townInstanceId:uuid(6)},{metaVersion:6},{name:'另一城'},{journeyCityId:'other'}]){
    assert.equal(inDirectory(x,[dir(cd),{...dir(gz),...extra}]),false)
  }
  assert.equal(inDirectory(x,[dir(cd),dir(gz),{...dir(gz),id:'duplicate',townInstanceId:uuid(3)}]),false)
})
test('真正使用另城特产时核对准确的代码、名称、种类、版本、城镇和背包出处',()=>{
  const x=parseExchanges(exchange(),head()), used={catalogId:'gz_shrimp_dumpling',name:'西关晶莹虾饺',city:'广州'}
  assert.match(usedSpecialty(x,catalog,used),/特产交流.*广州.*红油担担面/)
  for(const patch of [{catalogVer:1},{name:'虾饺'},{code:'dish:other'},{kind:'craft'},{extId:'other'},{isSpecialty:false},{townId:'else'}]){
    assert.equal(usedSpecialty(x,[catalog[0],{...catalog[1],...patch}],used),'')
  }
  for(const patch of [{catalogId:undefined},{unverifiedBatch:true},{city:'异城'},{name:'虾饺'}])assert.equal(usedSpecialty(x,catalog,{...used,...patch}),'')
  assert.match(exchangeScene(x,'study',{}),/旅行节.*公共书屋.*书香慢游/)
  assert.match(exchangeScene(x,'museum',{}),/巡展本站/)
  assert.equal(exchangeScene(x,'karaoke',{}),'')
  assert.equal(exchangeScene(parseExchanges(exchange(T+day),head()),'museum',{}),'')
})
