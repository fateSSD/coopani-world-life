import {T,board,me,fixture,townId} from './mayor-v1.mjs'
import heritage from './heritage-v1.json' with {type:'json'}
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'

export const day=86400000
export const uuid=n=>'76000000-0000-8000-8080-'+String(n).padStart(12,'0')
export const cd={townId,townName:'成都',townInstanceId:uuid(1),journeyCityId:'chengdu',townMetaVersion:1}
export const gz={townId:'port',townName:'广州',townInstanceId:uuid(2),journeyCityId:'guangzhou',townMetaVersion:2}
export const dir=t=>({id:t.townId,name:t.townName,townInstanceId:t.townInstanceId,journeyCityId:t.journeyCityId,metaVersion:t.townMetaVersion})
export function head(t=cd,ms=T) {
  return {...structuredClone(heritage[0]),...t,serverNowMs:ms,
    facilities:[{facilityId:'library',status:'completed',startedAtMs:T-4*day,completesAtMs:T-3*day}]}
}
const shelf={kind:'facility',facilityId:'library',title:'公共书屋',atMs:T-3*day,sourceId:uuid(11),clue:'读书或写作时，多一张窗边的桌子。'}
const market={kind:'festival',themeId:'book_stroll',title:'书香慢游开场',atMs:T-4*day,sourceId:uuid(12),clue:'大事记中的这场活动以「街巷漫游」为题。'}
const dish=(n,itemCode,title,clue)=>({sourceId:uuid(n),kind:'specialty',itemCode,itemKind:'dish',catalogVersion:3,title,clue})
const dishes=[dish(13,'dish:cd_dandan_noodle','红油担担面','肉臊脆香，红油麻辣鲜亮。'),dish(14,'dish:gz_shrimp_dumpling','西关晶莹虾饺','透过薄皮能看见虾仁。')]
export const catalog=dishes.map((s,i)=>({extId:'life',isSpecialty:true,code:s.itemCode,kind:'dish',name:s.title,catalogVer:3,townId:[cd,gz][i].townId}))
export function exchange(now=T,rev=1,start=T){
  const programs=['tour','travel','specialty'].map((kind,i)=>{
    const stationIndex=kind!=='tour'||now<start?null:now<start+day?0:1
    const stops=[cd,gz].map((town,n)=>({town,source:(i===2?dishes:[shelf,market])[n]}))
    return {kind,exchangeId:uuid(20+i),status:now<start?'scheduled':'active',statusVersion:now<start?1:stationIndex===1?3:2,
      startAtMs:start,switchAtMs:i===0?start+day:null,endAtMs:start+2*day,stationIndex,stops:i===2?stops.reverse():stops}
  })
  return structuredClone({version:1,serverNowMs:now,revision:rev,town:cd,friendships:[
    {friendshipId:uuid(30),sinceMs:T-2*day,peer:gz,programs:now>=start+2*day?[]:programs},
  ]})
}
export function setup(t) {
  const a=fixture(t),{w,clock,auth,dataDir}=a
  const seen=[],mock={board:board(),rights:me(),dir:[dir(cd),dir(gz)],head:head(),exchange:exchange(),catalog:{items:catalog}}
  const snapshot=()=>w.panelSnapshot(new Date(clock.at))
  const publish=(town=gz,extra={})=>writeFileSync(join(dataDir,'journey-public.json'),JSON.stringify({
    phase:'staying',home:{id:'chengdu',name:'成都'},city:{id:town.journeyCityId,name:town.townName,tz:'Asia/Shanghai',country:'中国',tags:[]},
    updatedAt:new Date(clock.at).toISOString(),tripId:'trip-private',...extra}))
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const u=new URL(url),key={'public-board':'board','mayor-me':'rights','towns':'dir','heritage':'head','exchanges':'exchange','snapshot':'catalog'}[u.pathname.split('/').at(-1)]
    seen.push({key,url:u.pathname+u.search,method:opts.method,body:opts.body,auth:new Headers(opts.headers).get('authorization')})
    if(!key)return new Response('',{status:404})
    const res=typeof mock[key]==='function'?await mock[key](u):mock[key]
    if(res instanceof Response)return res
    return Response.json({ok:true,data:key==='dir'?{towns:res}:res})
  })
  const hold=key=>{
    const gate=Promise.withResolvers(),started=Promise.withResolvers(),value=structuredClone(mock[key])
    mock[key]=()=>{started.resolve();return gate.promise}
    return {started:started.promise,release:()=>gate.resolve(value)}
  }
  return {...a,mock,snapshot,seen,publish,hold,sync:(force=true)=>w.syncMayor(auth,force),view:()=>snapshot().heritage?.exchange}
}
