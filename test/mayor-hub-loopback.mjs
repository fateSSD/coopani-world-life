// 仅显式连接本任务的合成 /fixture，不使用真实 dataDir 或登录凭据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/mayor-v1.mjs';
import { readWhaleLedger } from '../src/ledger.ts';

const port = process.env.LIFE_MAYOR_FIXTURE_PORT;
for (const drop of [false,true]) test('254 · Life 工具 ↔ 临时 Hub · 公开板、首贴、直减、两类原键查单和本人权益 · '+(drop?'丢弃首次回包':'正常'), {skip:!port}, async t => {
  assert.match(port,/^\d{2,5}$/);
  const url = 'http://127.0.0.1:'+port;
  const response = await fetch(url+'/fixture',{method:'POST',redirect:'error'});
  assert.equal(response.status,200);
  const {townId,petId,token,listingId,ownListingId} = await response.json();
  assert.ok(townId && petId && token && listingId && ownListingId);
  const {w,auth,clock,call,dataDir} = fixture(t,'taste',url);
  Object.assign(auth,{petId,token});
  clock.at = Date.now();
  w.hubTownId = w.state.hubTownId = w.cfg.hubTownId = w.town.id = townId;
  delete w.state.mayorFeed;
  const base = url+'/v1/towns/'+encodeURIComponent(townId)+'/';
  await w.syncMayor(auth,true);
  const feed = w.state.mayorFeed;
  assert.ok(feed?.board?.activeTheme && feed.me?.availableVoucher,feed?.failure);
  w.state.hubTownName = w.town.name = feed.board.townName;
  if (process.env.EXPECT_HUB_SHA==='25af7e16e849954a8a117733661444b3ed66b9e7') {
    const legacy=await fetch(base+'heritage',{redirect:'error'});
    assert.equal(legacy.status,404);
    const snap=w.panelSnapshot(new Date(clock.at));
    assert.equal(snap.heritage,undefined);
    assert.match(snap.mayor.voucher,/最高抵/);
    const ledger=snap.uiV2.modSlotCards.find(c=>c.modId==='life.mayor').blocks.map(b=>b.text).join(' ');
    assert.doesNotMatch(ledger,/建设预留|竣工实扣|建设撤回/);
    assert.ok(ledger.includes('可用 '+feed.board.treasury.availableBalance+' 鲸'));
    t.diagnostic('旧 Hub heritage 404，保留本人券和公开账 · '+ledger);
  }
  const yuan = structuredClone(w.state.money);
  const commits = [];
  const network = globalThis.fetch;
  t.after(()=>{ globalThis.fetch = network; });
  globalThis.fetch = async (input,opts)=>{
    if(String(input).endsWith('-mayor')) commits.push(new Headers(opts.headers).get('Idempotency-Key') || JSON.parse(opts.body).clientRequestId);
    const res = await network(input,opts);
    if(drop && String(input).endsWith('-mayor') && res.ok) {
      await res.arrayBuffer();
      throw new Error('测试断线');
    }
    return res;
  };
  for (const [kind,name,args,paid] of [
    ['ad','life_stall',{action:'ad_post',tier:'chalkboard',target_kind:'listing',stall_id:ownListingId,slogan:'今日新鲜',mayor:'voucher'},0],
    ['listing','life_buy',{source:'stall',stall_id:listingId,quantity:1,mayor:'rebate'},18],
  ]) {
    clock.at = Date.now();
    const preview = await call(name,args);
    const key = /mayor 改为 "(m-[a-z0-9-]+)"/.exec(preview.text)?.[1];
    assert.ok(key,preview.text);
    assert.match(preview.text,new RegExp('实付 '+paid+' 鲸'));
    const r = await call(name,{...args,mayor:key});
    if(drop && kind==='ad') {
      assert.equal(w.state.pendingAdPosts.length,1);
      await w.reconcilePendingAdPosts(url,auth,w.stateGeneration);
      assert.equal(w.state.pendingAdPosts.length,0);
    } else {
      const result = drop ? await call(name,args) : r;
      assert.match(result.text,new RegExp('实付 '+paid+' 鲸'));
    }
    const lookup = await fetch(base+'mayor-receipt?kind='+kind,{redirect:'error',headers:{Authorization:'Bearer '+token,'Idempotency-Key':commits.at(-1)}});
    const data = (await lookup.json()).data;
    assert.equal(data?.status,'committed');
    assert.equal(data.receipt?.paidAmount,paid);
    t.diagnostic(kind+' 实付 '+paid+' 鲸，原键查单一致');
  }
  assert.deepEqual(w.state.money,yuan);
  assert.deepEqual(readWhaleLedger(dataDir).map(x=>x.amount),[18]);
  assert.equal(commits.length,2);
  assert.equal(w.state.mayorFeed.receipts.length,2);
  await w.syncMayor(auth,true);
  const me = w.state.mayorFeed.me;
  assert.ok(me.firstSign);
  assert.equal(me.availableVoucher,null);
  assert.equal(me.firstOrderCard?.nonResellable,true);
  assert.equal(me.rebateOrdersUsed,1);
});
