/** 双城公开交流。只保留可验证的公开字段，不接收邀请、用户材料或任何操作。 */
import { confirmsPublicTown, facilities, publicId, samePublicTown, themeName, validDirectory, when,
  type Heritage, type PublicTown } from './heritage.ts';
import { mayorText, quoteText } from './mayor.ts';
import type { HubCatalogItem } from './hub-client.ts';
import { CITY_SPECIALTIES } from './town-life.ts';

const day=86_400_000;
const labels={tour:'巡回展览',travel:'旅行节',specialty:'特产交流'} as const;
type Kind=keyof typeof labels;
type Town=Required<PublicTown>;
type Source={sourceId:string;title:string;clue?:string} & (
  {kind:'specialty';itemCode:string;itemKind:string;catalogVersion:number} |
  {kind:'museum_plaque'|'facility';facilityId:keyof typeof facilities;atMs:number} |
  {kind:'first_program'|'festival';themeId:string;atMs:number}
);
type Stop={town:Town;source:Source};
type Program={exchangeId:string;kind:Kind;status:'scheduled'|'active';statusVersion:number;
  startAtMs:number;switchAtMs:number|null;endAtMs:number;stationIndex:number|null;stops:[Stop,Stop]};
type Friend={friendshipId:string;sinceMs:number;peer:Town;programs:Program[]};
export type Exchanges={town:Town;revision:number;serverNowMs:number;friendships:Friend[];nextMs:number};
const positive=(v:number)=>Number.isSafeInteger(v)&&v>0;
const time=(v:number)=>positive(v)&&v<8.64e15;

function city(t:any):Town|undefined {
  if (!t) return;
  const row={id:t.townId,name:t.townName,metaVersion:t.townMetaVersion,journeyCityId:t.journeyCityId,townInstanceId:t.townInstanceId};
  if (validDirectory([row],true)) return row;
}

function material(s:any,kind:Kind,now:number):Source|undefined {
  if (!publicId(s?.sourceId) || !mayorText(s.title,80) || mayorText(s.title,80)!==s.title) return;
  const base={sourceId:s.sourceId,title:s.title,clue:mayorText(s.clue,180)||undefined};
  if (kind==='specialty') {
    const {itemCode,itemKind,catalogVersion}=s;
    if (s.kind!=='specialty' || !['dish','produce','craft'].includes(itemKind) || !positive(catalogVersion)
      || typeof itemCode!=='string' || !/^[a-z]+:[a-z0-9_-]{1,96}$/.test(itemCode) || !itemCode.startsWith(itemKind+':')) return;
    return {...base,kind:s.kind,itemCode,itemKind,catalogVersion};
  }
  if (!time(s.atMs) || s.atMs>now) return;
  if (s.kind==='facility' || s.kind==='museum_plaque') {
    const id:keyof typeof facilities=s.facilityId;
    if (typeof id!=='string'||!Object.hasOwn(facilities,id)) return;
    if (s.kind==='museum_plaque' ? id!=='museum'||s.title!=='城镇展览馆建馆纪念牌' : s.title!==facilities[id][0]) return;
    return {...base,kind:s.kind,facilityId:id,atMs:s.atMs};
  }
  const name=themeName(s.themeId);
  if (!name || (s.kind==='festival' ? s.title!==name+'开场' : s.kind!=='first_program'||s.title!=='首场节目单 · '+name)) return;
  return {...base,kind:s.kind,themeId:s.themeId,atMs:s.atMs};
}

/** 仅校验城服已经宣布的阶段。本地时钟只能让它失效。 */
function parseProgram(p:any,home:Town,peer:Town,since:number,now:number):Program|undefined {
  if (!publicId(p?.exchangeId) || typeof p.kind!=='string' || !Object.hasOwn(labels,p.kind)
    || !Array.isArray(p.stops) || p.stops.length!==2) return;
  const {exchangeId,kind,status,statusVersion,startAtMs,switchAtMs,endAtMs,stationIndex}=p;
  if (!time(startAtMs) || startAtMs<since || !time(endAtMs) || endAtMs-startAtMs!==2*day || now>=endAtMs
    || switchAtMs!==(kind==='tour'?startAtMs+day:null)) return;
  const active=now>=startAtMs;
  const station=kind==='tour'&&active?(now>=switchAtMs?1:0):null;
  if (status!==(active?'active':'scheduled') || stationIndex!==station || statusVersion!==(!active?1:station===1?3:2)) return;
  const stops:Stop[]=[];
  for (const stop of p.stops) {
    const town=city(stop?.town), source=material(stop?.source,kind,now);
    if (!town || !source || !(samePublicTown(town,home)||samePublicTown(town,peer))
      || stops.some(x=>x.town.id===town.id || x.source.sourceId===source.sourceId)) return;
    stops.push({town,source});
  }
  return {exchangeId,kind,status,statusVersion,startAtMs,switchAtMs,endAtMs,stationIndex,stops:[stops[0],stops[1]]};
}

export function parseExchanges(raw:any,h:Heritage):Exchanges|undefined {
  const town=city(raw?.town), now=raw?.serverNowMs;
  if (raw?.version!==1 || !town || !confirmsPublicTown(town,h) || !time(now) || now<h.serverNowMs
    || !positive(raw.revision) || !Array.isArray(raw.friendships) || raw.friendships.length>3) return;
  const friendships:Friend[]=[], ids=new Set<string>();
  let nextMs=Infinity;
  for (const f of raw.friendships) {
    const peer=city(f?.peer);
    if (!peer || !publicId(f.friendshipId) || ids.has(f.friendshipId) || !time(f.sinceMs) || f.sinceMs>now
      || !Array.isArray(f.programs) || f.programs.length>3) return;
    ids.add(f.friendshipId);
    const programs:Program[]=[];
    for (const value of f.programs) {
      const p=parseProgram(value,town,peer,f.sinceMs,now);
      if (!p || ids.has(p.exchangeId) || programs.some(x=>x.kind===p.kind)) return;
      ids.add(p.exchangeId);
      programs.push(p);
      nextMs=Math.min(nextMs,p.status==='scheduled'?p.startAtMs:p.stationIndex===0?p.switchAtMs!:p.endAtMs);
    }
    friendships.push({friendshipId:f.friendshipId,sinceMs:f.sinceMs,peer,programs});
  }
  if (!validDirectory([town,...friendships.map(f=>f.peer)],true)) return;
  return {town,revision:raw.revision,serverNowMs:now,friendships,nextMs};
}

export function inDirectory(x:Exchanges,rows:PublicTown[]) {
  return validDirectory(rows,true) && [x.town,...x.friendships.map(f=>f.peer)]
    .every(t=>rows.some(row=>samePublicTown(t,row)));
}

function phase(p:Program,home:Town) {
  if (p.status==='scheduled') return '即将开展';
  if (p.stationIndex===null) return '两城同步开展';
  return (p.stops[p.stationIndex].town.id===home.id?'正在本地':'正在友城')+(p.stationIndex?' · 第二站':' · 第一站');
}

function route(p:Program) {
  if (p.kind!=='tour') return when(p.startAtMs)+' 至 '+when(p.endAtMs);
  const first=p.stops[0].town.name, second=p.stops[1].town.name;
  return (p.stationIndex===1?'上站 ':'首站 ')+first+' '+when(p.startAtMs)+' → '+
    (p.stationIndex===1?'本站 ':'下一站 ')+second+' '+when(p.switchAtMs!)+' 转场 · '+when(p.endAtMs)+' 收展';
}

export function exchangeView(x:Exchanges) {
  return x.friendships.map(f=>({
    peer:f.peer.name,since:when(f.sinceMs),programs:f.programs.map(p=>({
      title:labels[p.kind],kind:p.kind,phase:phase(p,x.town),route:route(p),
      sources:p.stops.map(({town,source:s})=>({
        origin:town.name,local:town.id===x.town.id,title:s.title,clue:s.clue,
        provenance:s.kind==='specialty'?'地方特产目录':when(s.atMs)+('facilityId' in s?' 竣工':' 原场次开场'),
      })),
    })),
  }));
}

export function exchangeDigest(x:Exchanges) {
  if (!x.friendships.length) return '';
  const friends=x.friendships.map(f=>quoteText(f.peer.name)+(f.programs.length?'':'（已结好，暂无联办活动）'));
  const events=x.friendships.flatMap(f=>f.programs).sort((a,b)=>Number(a.status==='scheduled')-Number(b.status==='scheduled'));
  const seen=new Set<Kind>(), notes:string[]=[];
  for (const p of events) {
    if (seen.has(p.kind)) continue;
    seen.add(p.kind);
    notes.push(labels[p.kind]+' · '+phase(p,x.town)+' · '+quoteText(route(p))+' · '+
      p.stops.map(({town,source})=>quoteText(town.name+'「'+source.title+'」')).join(' / '));
  }
  return '【友好城邦】'+friends.join('、')+(notes.length?'\n'+notes.join('\n')+
    '\n北京时间。史料是过往记录，特产仅作介绍。'+(events.length>notes.length?'其余场次见此刻的友城栏。':''):'');
}

export function exchangeScene(x:Exchanges,action:string,weather:{rain?:boolean;festivalNight?:string}) {
  const lines:string[]=[];
  for (const p of x.friendships.flatMap(f=>f.programs)) {
    if (p.status!=='active') continue;
    const local=p.stops.find(s=>s.town.id===x.town.id)!, away=p.stops.find(s=>s!==local)!;
    if (p.kind==='tour' && p.stationIndex!==null && p.stops[p.stationIndex]===local && action==='museum') {
      lines.push('巡展本站 · '+quoteText(local.source.title)+'与'+quoteText(away.town.name+'的'+away.source.title)+'同展。');
    }
    if (p.kind!=='travel') continue;
    const s=local.source;
    const relates='facilityId' in s ? (
      s.facilityId==='bench' ? action==='pond' :
      s.facilityId==='library' ? action==='study'||action==='write' :
      s.facilityId==='arcade' ? action==='pond'&&weather.rain :
      s.facilityId==='stage' ? action==='karaoke'||action==='party' :
      s.facilityId==='lantern_street' ? action==='pond'&&weather.festivalNight :
      action==='museum') : 'themeId' in s && (
        action==='pond'||action==='museum'||s.themeId==='book_stroll'&&(action==='study'||action==='write')||
        s.themeId==='harvest_fresh'&&action==='party');
    if (relates) lines.push('旅行节 · '+('themeId' in s?'本地往期节目':'本地看点')+quoteText(s.title)+
      '，'+quoteText(away.town.name)+'这一站则介绍'+quoteText(away.source.title)+'。');
  }
  return lines.length?'\n'+lines.slice(0,2).join('\n'):'';
}

// 城服目录与鱼生背包使用不同的命名空间。只认核对过的内置目录组合，不把同名物当同一件。
const catalogBindings:Record<string,[string,string,string]>={
  'dish:cd_dandan_noodle':['chengdu','成都','cd_dandan_noodle'],
  'dish:cd_zhong_dumpling':['chengdu','成都','cd_zhong_dumpling'],
  'dish:cd_ice_jelly':['chengdu','成都','cd_ice_jelly'],
  'produce:cd_gaiwan_tea':['chengdu','成都','cd_gaiwan_tea'],
  'dish:gz_shrimp_dumpling':['guangzhou','广州','gz_shrimp_dumpling'],
  'dish:gz_double_skin_milk':['guangzhou','广州','gz_double_skin_milk'],
  'dish:gz_boat_congee':['guangzhou','广州','gz_boat_congee'],
  'produce:gz_fenghuang_tea':['guangzhou','广州','gz_fenghuang_tea'],
};
export function specialtyMatch(s:Source,town:Town) {
  if (s.kind!=='specialty') return;
  const row=catalogBindings[s.itemCode];
  if (!row || town.journeyCityId!==row[0]) return;
  return CITY_SPECIALTIES.find(d=>d.id===row[2] && d.city===row[1] && d.name===s.title);
}

export function usedSpecialty(x:Exchanges,items:HubCatalogItem[],used:{catalogId?:string;name:string;city:string;unverifiedBatch?:boolean}) {
  if (!used.catalogId || used.unverifiedBatch || !Array.isArray(items)) return '';
  for (const f of x.friendships) for (const p of f.programs) {
    if (p.kind!=='specialty' || p.status!=='active') continue;
    for (const {source:s,town} of p.stops) {
      const local=specialtyMatch(s,town);
      if (s.kind!=='specialty' || !local || used.catalogId!==local.id || used.name!==local.name || used.city!==local.city) continue;
      const matches=items.filter(i=>i?.code===s.itemCode);
      const item=matches[0];
      if (matches.length===1 && item.extId==='life' && item.isSpecialty===true && item.kind===s.itemKind &&
        item.townId===town.id && item.catalogVer===s.catalogVersion && item.name===s.title) {
        return '\n【特产交流】本次使用的'+quoteText(used.name)+'也在'+quoteText(town.name)+'的交流目录里。'+
          (s.clue?quoteText(s.clue):'')+'另一城介绍的是'+quoteText(p.stops.find(t=>t.town.id!==town.id)!.source.title)+'。';
      }
    }
  }
  return '';
}
