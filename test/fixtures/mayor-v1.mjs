import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LifeWorld } from '../../src/world.ts';
import { LIFE_DEFAULTS } from '../../src/config.ts';
import { normMayorFeed, MAYOR_SCENES } from '../../src/mayor.ts';

export const T = Date.parse('2026-12-29T03:00:00.000Z');
export const HOUR = 3600000;
export const townId = 'demo';
export const townName = '成都';
export function event(direction = 'taste', shift = 0, mode = 'paid') {
  const startAtMs = T - HOUR + shift;
  return {id:'ev'+startAtMs,themeId:MAYOR_SCENES[direction][0],direction,mode,customSubtitle:'一条街的故事',
    startAtMs,endAtMs:startAtMs+24*HOUR,rebatePoolRemaining:mode === 'paid' ? 5 : 0};
}
export function board(direction='taste') {
  return {version:1,serverNowMs:T,townId,townName,activeTheme:event(direction),scheduledTheme:event('reading',168*HOUR,'free'),
    treasury:{presetId:'light',treasuryTotal:25,escrowBalance:15,availableBalance:10,status:'yellow'},
    notices:[{id:'n1',title:'街口的小黑板',body:'菜摊沿河排开，老街转角有试吃小碟。',createdAtMs:T-HOUR,expiresAtMs:T+HOUR,pinned:true}],
    ledger:[{id:'l1',summary:'烟火食集筹办冻结',createdAtMs:T-HOUR,deltaTotal:0,deltaEscrow:10},
      {id:'l2',summary:'活动池冻结',createdAtMs:T-HOUR,deltaTotal:0,deltaEscrow:5}],
    honors:[{id:'h1',badgeLabel:townName+'热心街坊',createdAtMs:T-HOUR}],
    recaps:[{...event('exhibit',-168*HOUR),summary:'全城成交 28 单，手作摊有 12 单。'}]};
}
export function me() {
  return {version:1,serverNowMs:T,townId,townName,newcomer:true,firstSignEligible:true,
    firstOrderCard:{id:'card1',townName,createdAtMs:T-HOUR,nonResellable:true},firstSign:null,
    availableVoucher:{id:'v1',expiresAtMs:T+72*HOUR,amount:5,maxMarkupPct:15},honorsReceived:[],
    rebateOrdersUsed:0,rebateOrdersMax:2};
}
export function fixture(t, direction='taste', hubUrl='http://127.0.0.1:1') {
  const dataDir = mkdtempSync(join(tmpdir(),'mayor-life-'));
  t.after(() => rmSync(dataDir,{recursive:true,force:true}));
  const clock={at:T};
  const auth={hubUrl,petId:'pet_demo',token:'synthetic',displayName:'合成鱼',schema:1,updatedAt:new Date(T).toISOString()};
  const create=()=> {
    const w=new LifeWorld({dataDir,cfg:{...LIFE_DEFAULTS(),enabled:true,weatherMode:'builtin',hubUrl,hubTownId:townId},botName:'合成鱼',now:()=>new Date(clock.at)});
    w.hubAuth=auth;
    w.hubTownId=townId;
    w.town={...w.town,id:townId,name:townName};
    w.state.hubTownId=townId;
    w.state.hubTownName=townName;
    w.state.mayorFeed ??= normMayorFeed({owner:w.mayorOwner(),townId,board:board(direction),me:me(),lastSyncedAtMs:T});
    return w;
  };
  const w=create();
  const calls=[];
  w.host={pushDeferred(e,opts){calls.push({...e,trigger:opts.trigger})},async pushEvent(e){calls.push(e); return {cursor:calls.length}}};
  const tool=(world,name,args)=>world.tools().find(x=>x.name===name).handler(args);
  return {w,clock,auth,create,calls,dataDir,tool,call:(name,args)=>tool(w,name,args)};
}

