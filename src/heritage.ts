/** 只接收城服的公共史实。首页只在内存中有效，翻页只消费游标和史实。 */
import { MAYOR_SCENES, mayorText } from './mayor.ts';
import { normalizeCityName } from './jobs.ts';

export const facilities = {
  bench: ['街角长椅','散步时歇脚'],
  library: ['公共书屋','读书或写作'],
  arcade: ['风雨长廊','雨天避雨'],
  stage: ['百姓戏台','歌唱或街坊聚会'],
  museum: ['城镇展览馆','城镇公共史料'],
  lantern_street: ['节庆灯街','节日夜景与取景线索'],
} as const;
type Facility = keyof typeof facilities;
type Project = {facilityId:Facility; status:'completed'|'building'; startedAtMs:number; completesAtMs:number};
type Entry = {id:string; atMs:number|null; title:string};
type Culture = {status:'empty'|'quiet'|'sparse'|'tied'|'formed'; themeId:string|null; label:string; basis:string};
export interface Heritage {
  townId:string; serverNowMs:number; currentTermNo:number|null; facilities:Project[];
  exhibits:string[]; history:Entry[]; nextBefore:string|null; culture:Culture;
  townName?:string; townMetaVersion?:number; journeyCityId?:string|null; townInstanceId?:string;
}
const known = (id: unknown): id is Facility => typeof id === 'string' && Object.hasOwn(facilities,id);
const validTime = (v:number) => Number.isSafeInteger(v) && v>0 && v<8.64e15;
const term = (v:number) => Number.isSafeInteger(v) && v>0;
const placeId = (id:unknown) => typeof id==='string' && /^[\w~-][\w.~-]{0,159}$/.test(id);
export type Visit = {cityId:string; cityName:string; homeId?:string};
export type PublicTown = {id:string; name:string; metaVersion:number; journeyCityId?:string|null; townInstanceId?:string};
export const publicId = (id:unknown): id is string => typeof id==='string' && uuid.test(id);

/** Journey ID 只与官方映射比对。旧端仅允许明确标注的同名查询，近似名只用于排除歧义。 */
export function validDirectory(rows:PublicTown[], requireInstances=false) {
  if (!Array.isArray(rows)) return false;
  const ids=new Set<string>(), mapped=new Set<string>(), instances=new Set<string>();
  for (const row of rows) {
    if (!row || !placeId(row.id) || ids.has(row.id) || !term(row.metaVersion)
      || !row.name || mayorText(row.name,48)!==row.name) return false;
    ids.add(row.id);
    if (requireInstances || row.townInstanceId!==undefined) {
      if (!publicId(row.townInstanceId) || instances.has(row.townInstanceId) || row.journeyCityId===undefined) return false;
      instances.add(row.townInstanceId);
    }
    if (row.journeyCityId!=null) {
      if (!placeId(row.journeyCityId) || mapped.has(row.journeyCityId)) return false;
      mapped.add(row.journeyCityId);
    }
  }
  return true;
}

export function findPublicTown(rows:PublicTown[], visit:Visit): PublicTown|undefined {
  if (!validDirectory(rows)) return;
  const official=rows.find(row=>row.journeyCityId===visit.cityId);
  if (official) return placeId(visit.homeId) && visit.cityId!==visit.homeId ? official : undefined;
  const name=normalizeCityName(visit.cityName);
  const matches=rows.filter(row=>name && normalizeCityName(row.name)===name);
  const sole=matches[0];
  if (matches.length===1 && sole.name===visit.cityName && sole.journeyCityId==null) return sole;
}

export function samePublicTown(a:PublicTown|undefined,b:PublicTown|undefined) {
  return !!a && !!b && a.id===b.id && a.name===b.name && a.metaVersion===b.metaVersion
    && a.journeyCityId===b.journeyCityId && a.townInstanceId===b.townInstanceId;
}

export function confirmsPublicTown(t:PublicTown,h:Heritage) {
  if (h.townId!==t.id || h.journeyCityId!==t.journeyCityId || h.townInstanceId!==t.townInstanceId) return false;
  if (h.journeyCityId===undefined && h.townMetaVersion===undefined && h.townName===undefined) return true;
  return h.townMetaVersion===t.metaVersion && h.townName===t.name;
}
const themes = Object.values(MAYOR_SCENES);
export const themeName = (id:string) => themes.find(s=>s[0]===id)?.[1];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// 不透传标题、昵称或展品正文。系统展品仅允许两种，首场可早于建馆。
function factTitle(row:any) {
  switch (row.kind) {
    case 'term_start': case 'term_end': case 'handover':
      if (!term(row.termNo)) return;
      return '第 '+row.termNo+' 届城主'+(row.kind==='term_end'?'卸任':row.kind==='handover'?'接任':row.atMs===null?'任期在册':'就任');
    case 'facility_complete': {
      const id:unknown=row.facilityId;
      if (known(id)) return facilities[id][0]+'竣工';
      return;
    }
    case 'festival_open': case 'festival_end': case 'festival_abort': {
      const name=themeName(row.themeId);
      if (!name || !['paid','free'].includes(row.mode) || (row.first!==undefined && (row.kind!=='festival_open'||row.first!==true))) return;
      return (row.first?'首场 · ':'')+name+(row.mode==='free'?'文化场':'')+
        (row.kind==='festival_open'?'开场':row.kind==='festival_end'?'收场':'中止');
    }
  }
}

export function parseHeritage(raw:any, townId:string): Heritage | undefined {
  const t=raw?.serverNowMs, c=raw?.culture;
  if (raw?.version!==1 || !townId || raw.townId!==townId || !validTime(t)
    || !(raw.currentTermNo===null || term(raw.currentTermNo)) || !Array.isArray(raw.facilities) || raw.facilities.length>3
    || !Array.isArray(raw.history) || raw.history.length>10 || !Array.isArray(raw.exhibits) || raw.exhibits.length>2
    || !c || !['empty','quiet','sparse','tied','formed'].includes(c.status) || !mayorText(c.label,20) || !mayorText(c.basis,120)
    || (c.status==='formed' ? c.label!==themeName(c.themeId) : c.themeId!==null)) return;
  const projects:Project[]=[];
  for (const row of raw.facilities) {
    if (!row || !known(row.facilityId) || projects.some(p=>p.facilityId===row.facilityId)
      || !validTime(row.startedAtMs) || row.startedAtMs>t || !validTime(row.completesAtMs)
      || row.completesAtMs-row.startedAtMs!==86_400_000
      || (row.status==='building' ? projects.some(p=>p.status==='building') : row.status!=='completed'||row.completesAtMs>t)) return;
    const {facilityId,status,startedAtMs,completesAtMs}=row;
    projects.push({facilityId,status,startedAtMs,completesAtMs});
  }
  const museum=projects.find(p=>p.facilityId==='museum' && p.status==='completed');
  const exhibits:string[]=[];
  const kinds=new Set<string>();
  for (const item of raw.exhibits) {
    if (!museum || !item || kinds.has(item.kind) || !validTime(item.atMs) || item.atMs>t) return;
    if (item.kind==='museum_plaque') {
      if (item.title!=='城镇展览馆建馆纪念牌' || item.atMs!==museum.completesAtMs) return;
    } else if (item.kind!=='first_program' || !themes.some(s=>item.title==='首场节目单 · '+s[1])) return;
    kinds.add(item.kind);
    exhibits.push(item.title);
  }
  const history:Entry[]=[];
  let last=t;
  for (const row of raw.history) {
    if (!row || typeof row.id!=='string' || !uuid.test(row.id) || !mayorText(row.title,60)
      || (row.atMs===null ? !['term_start','term_end','handover'].includes(row.kind) : !validTime(row.atMs) || row.atMs>last)) return;
    const title=factTitle(row);
    if (!title) return;
    last=row.atMs??0;
    if (!history.some(h=>h.id===row.id)) history.push({id:row.id,atMs:row.atMs,title});
  }
  if (raw.nextBefore!==null && (!raw.nextBefore || raw.nextBefore!==history.at(-1)?.id)) return;
  const {status,themeId,label,basis}=c;
  const {townName,townMetaVersion,journeyCityId}=raw;
  if ((journeyCityId!=null && !placeId(journeyCityId)) ||
    (townMetaVersion!==undefined && !term(townMetaVersion)) ||
    (townName!==undefined && (!townName || mayorText(townName,48)!==townName))) return;
  return {townId,serverNowMs:t,currentTermNo:raw.currentTermNo,facilities:projects,exhibits,
    townName,townMetaVersion,journeyCityId,
    ...(publicId(raw.townInstanceId) ? {townInstanceId:raw.townInstanceId} : {}),
    culture:{status,themeId,label,basis},history,nextBefore:raw.nextBefore};
}

export const when = (t:number) => new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,
  year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
export function historyPage(h:Heritage) {
  return {history:h.history.map(row=>({id:row.id,title:row.title,date:row.atMs===null?'日期不明':when(row.atMs)})),nextBefore:h.nextBefore};
}

export function heritageView(h:Heritage) {
  const c=h.culture;
  return {...historyPage(h),synced:when(h.serverNowMs),exhibits:h.exhibits,
    term:h.currentTermNo===null?'暂无在任城主':'现任 · 第 '+h.currentTermNo+' 届',
    culture:c.status==='formed'?'近来常见 · '+c.label:({empty:'还没有收场记录',sparse:'还在积累样本',quiet:'近期安静',tied:'几个主题并列'} as const)[c.status],
    basis:c.basis,
    projects:h.facilities.map(p=>({name:facilities[p.facilityId][0],use:facilities[p.facilityId][1],
      completed:p.status==='completed',date:when(p.completesAtMs)}))};
}

export function facilityScene(h:Heritage, action:string, facts:{rain?:boolean;festivalNight?:string}) {
  const open=(id:Facility)=>h.facilities.some(p=>p.status==='completed' && p.facilityId===id);
  const lines:string[]=[];
  if (action==='pond') {
    if (open('bench')) lines.push('街角长椅可供散步途中歇脚，也给路过的街坊留了会面的地方。');
    if (facts.rain && open('arcade')) lines.push('现在有雨，风雨长廊的檐下能避雨，也可能有人在那里等雨停。');
    if (facts.festivalNight && open('lantern_street')) lines.push('节庆灯街 · '+facts.festivalNight+'夜景，沿街灯影可以作取景线索。');
  }
  if (open('library')) {
    if (action==='study') lines.push('公共书屋有窗边的读书位，适合翻几页书。');
    if (action==='write') lines.push('公共书屋的长桌也可用来摊开纸笔，整理手记。');
  }
  if (open('stage')) {
    if (action==='karaoke') lines.push('百姓戏台也能唱歌，露天的场地适合试试合唱。');
    if (action==='party') lines.push('百姓戏台也向街坊聚会开放，台前可围坐听歌。');
  }
  if (action==='museum' && open('museum') && h.exhibits.length) lines.push('城镇展览馆的公开展品有「'+h.exhibits.join('」、「')+'」。');
  return lines.length?'\n【本城风物】'+lines.join(''):'';
}

export function heritageNews(h:Heritage, previous:Heritage|undefined) {
  const news:{key:string;text:string;expiresAtMs:number}[]=[];
  for (const p of h.facilities) {
    if (p.status==='completed' && h.serverNowMs-p.completesAtMs<86_400_000) {
      news.push({key:'built:'+p.facilityId+':'+p.completesAtMs,text:facilities[p.facilityId][0]+'已经竣工。',expiresAtMs:p.completesAtMs+86_400_000});
    }
  }
  const c=h.culture;
  if (previous && (c.status!==previous.culture.status || c.themeId!==previous.culture.themeId)) {
    news.push({key:'culture:'+c.status+':'+(c.themeId??''),text:'近 90 天城镇记录更新，'+heritageView(h).culture+'。',expiresAtMs:h.serverNowMs+86_400_000});
  }
  return news;
}
