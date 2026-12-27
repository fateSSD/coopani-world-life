import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import {
  computeHomePassiveBonuses, freshHomeDecor, SHARED_COMFORT_CAP, HOME_DECOR_CATALOG, HOME_ITEM_TIER_LABEL,
} from '../src/home-decor.ts';
import { validatePartnerPublicDecorSnapshot, emptySharedLeaseState } from '../src/duo-lease.ts';

const NOW = new Date('2026-12-27T12:00:00+08:00');

test('需求3A：公共 12 槽舒适度/软被动双轨独立取优，封顶 261 不削自家，卧室隔离且结构槽只认自家', () => {
  // 同一客厅家具槽：自家荣誉柜 comfort25/passive0，室友书架 comfort15/passive0.08
  const d = freshHomeDecor();
  d.ownedIds.push('lr_cabinet_honor', 'lr_lamp_floor');
  d.placed['living_room.furniture'] = 'lr_cabinet_honor';
  d.placed['living_room.appliance'] = 'lr_lamp_floor';
  d.sharedPublicItemIds = ['lr_bookshelf_oak', 'bd_ac_sleep'];
  const hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(hb.comfortScore, 30, '舒适轨逐槽取高（平手自有），不削自家 25+5');
  assert.equal(hb.sharedComfortScore, 0);
  assert.ok(hb.knowledgeEfficiency >= 0.08, '软被动轨独立按 passiveScore 选书架 +8% 学识');
  assert.ok(hb.sharedPassiveItemIds.includes('lr_bookshelf_oak'), '应分列室友共享被动来源');
  assert.ok(hb.selfPassiveItemIds.includes('lr_lamp_floor'), '应分列自有被动来源（未让位槽位）');
  assert.equal(hb.honorSlotsUnlocked, 6, '结构槽荣誉柜只认自家摆放');
  assert.equal(hb.placedItems.length, 2, '返回 placedItems 仍仅自家');
  assert.equal(hb.placedItems.some((x) => x.id === 'bd_ac_sleep'), false, '卧室共享家具严格隔离');
});

test('需求3A：全部公共 12 槽室友典藏共享舒适度封顶 261，零家具房客最高雅致居所（不白拿梦想之家 +3）', () => {
  const d = freshHomeDecor();
  const publicSlots = [
    'living_room.furniture', 'living_room.appliance', 'living_room.decor',
    'kitchen.furniture', 'kitchen.appliance', 'kitchen.decor',
    'bathroom.furniture', 'bathroom.appliance', 'bathroom.decor',
    'balcony.furniture', 'balcony.appliance', 'balcony.decor',
  ];
  const publicItems = HOME_DECOR_CATALOG.filter((x) => publicSlots.includes(`${x.room}.${x.slot}`));
  // 取每槽最高舒适度（典藏）作为室友共享
  const sharedIds = [];
  let total = 0;
  for (const key of publicSlots) {
    const cands = publicItems.filter((x) => `${x.room}.${x.slot}` === key);
    const best = cands.sort((a, b) => b.comfort - a.comfort)[0];
    sharedIds.push(best.id);
    total += best.comfort;
  }
  assert.equal(total, SHARED_COMFORT_CAP, '公共 12 槽典藏舒适度合计应恰为内置上限 261');
  d.sharedPublicItemIds = sharedIds;
  const hb = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(hb.comfortScore, 261);
  assert.equal(hb.sharedComfortScore, 261);
  assert.equal(hb.comfortTitle, '雅致居所', '261 < 320，不白拿梦想之家');
  assert.equal(hb.comfortTitleMoodBonus, 2);
  // 离家归零
  const away = computeHomePassiveBonuses(d, undefined, { atHome: false });
  assert.equal(away.comfortScore, 0);
  assert.equal(away.sharedComfortScore, 0);
  assert.equal(away.sharedPassiveItemIds.length, 0);
  assert.equal(away.decayRelief, 0);
  // 加自家卧室典藏仍另计
  d.ownedIds.push('bd_bed_whale');
  d.placed['bedroom.furniture'] = 'bd_bed_whale';
  const hb2 = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(hb2.comfortScore, 261 + 32);
  assert.equal(hb2.comfortTitle, '雅致居所', '卧室 32 另计为 293，仍未到 320 梦想之家');
  // 再把卧室三槽典藏放齐（32+24+16=72）→ 261+72=333 才达梦想之家
  d.ownedIds.push('bd_ac_sleep', 'bd_dreamcatcher');
  d.placed['bedroom.appliance'] = 'bd_ac_sleep';
  d.placed['bedroom.decor'] = 'bd_dreamcatcher';
  const hb3 = computeHomePassiveBonuses(d, undefined, { atHome: true });
  assert.equal(hb3.comfortScore, 261 + 72);
  assert.equal(hb3.comfortTitle, '芦花塘梦想之家');
});

test('需求3A：严格校验 decorSampledAtMs（未来/缺失/超 24h/关共享/租约不符一律拒，0 秒未来宽限）', () => {
  const base = {
    items: [{ id: 'lr_sofa_fabric', room: 'living_room', slot: 'furniture' }],
    decorSampledAtMs: NOW.getTime(),
    sourceSaveId: 's1', sourceSaveGen: 1, leaseId: 'L1', sharingEnabled: true,
  };
  assert.equal(validatePartnerPublicDecorSnapshot(base, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, true);
  assert.equal(validatePartnerPublicDecorSnapshot({ ...base, decorSampledAtMs: NOW.getTime() + 1 }, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, false, '未来 1ms 也拒（0 秒宽限）');
  assert.equal(validatePartnerPublicDecorSnapshot({ ...base, decorSampledAtMs: NaN }, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, false, '缺失采样拒');
  assert.equal(validatePartnerPublicDecorSnapshot({ ...base, decorSampledAtMs: undefined }, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, false);
  assert.equal(validatePartnerPublicDecorSnapshot({ ...base, decorSampledAtMs: NOW.getTime() - 24 * 3_600_000 }, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, true, '恰 24h 仍有效');
  assert.equal(validatePartnerPublicDecorSnapshot({ ...base, decorSampledAtMs: NOW.getTime() - 24 * 3_600_000 - 1 }, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, false, '超 24h 失鲜');
  assert.equal(validatePartnerPublicDecorSnapshot({ ...base, sharingEnabled: false }, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, false);
  assert.equal(validatePartnerPublicDecorSnapshot({ ...base, leaseId: 'L-old' }, { nowMs: NOW.getTime(), leaseId: 'L1' }).valid, false, '租约不符拒');
  // bedroom 永远被 sanitize 剔除
  const res = validatePartnerPublicDecorSnapshot({ ...base, items: [...base.items, { id: 'bd_bed_whale', room: 'bedroom' }] }, { nowMs: NOW.getTime(), leaseId: 'L1' });
  assert.equal(res.valid, true);
  assert.equal(res.items.some((x) => x.room === 'bedroom'), false);
});

test('需求3A：world 同步严格消费原子快照，缺采样保租约停共享，未来/过期清零，防御初始化 homeDecor', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-decorsync-'));
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', townUrl: '', hubUrl: '' },
      dataDir: dir, botName: '测试鱼', now: () => NOW,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
    });
    const sl = emptySharedLeaseState();
    sl.appliedIds = ['lock:L1'];
    world.state.sharedLease = sl;
    delete world.state.homeDecor; // 防御初始化路径
    const ticketBase = {
      schemaVersion: 1,
      updatedAtMs: NOW.getTime(),
      selfPetId: 'duoA', partnerPetId: 'duoB', partnerName: '室友',
      activeLease: {
        leaseId: 'L1', status: 'ACTIVE', townName: '兰州', street: '望水坡', homeTier: 'old',
        rentMult: 1, fullMonthly: 1200, mySplitRatio: 0.5, myDailyRent: 20,
        myDepositRequired: 1200, allowRentAdvance: true, effectiveAtMs: NOW.getTime(),
      },
    };
    const writeTicket = (obj) => writeFileSync(join(dir, 'duo-shared-lease.json'), JSON.stringify(obj), 'utf8');
    // 1) 新 Duo 有效快照 -> 共享生效
    writeTicket({
      ...ticketBase,
      partnerPublicDecor: [{ id: 'kt_range_hood_pro', room: 'kitchen', slot: 'appliance' }],
      partnerPublicDecorSnapshot: {
        items: [{ id: 'kt_range_hood_pro', room: 'kitchen', slot: 'appliance' }],
        decorSampledAtMs: NOW.getTime() - 1000,
        sourceSaveId: 'saveB', sourceSaveGen: 1, leaseId: 'L1', sharingEnabled: true,
      },
    });
    world.syncSharedLease(NOW);
    assert.ok(world.state.homeDecor, 'world.syncSharedLease 必须防御初始化 homeDecor');
    assert.deepEqual(world.state.homeDecor.sharedPublicItemIds, ['kt_range_hood_pro']);
    assert.equal(world.state.sharedLease.active, true);
    // 2) 旧 Duo 缺快照：保租约停共享加成
    writeTicket({ ...ticketBase, partnerPublicDecor: [{ id: 'kt_range_hood_pro', room: 'kitchen', slot: 'appliance' }] });
    world.syncSharedLease(NOW);
    assert.equal(world.state.sharedLease.active, true, '缺采样仍保租约');
    assert.deepEqual(world.state.homeDecor.sharedPublicItemIds, [], '旧 Duo 缺采样必须停共享加成');
    // 3) 未来采样：拒绝清零
    writeTicket({
      ...ticketBase,
      partnerPublicDecorSnapshot: {
        items: [{ id: 'kt_range_hood_pro', room: 'kitchen', slot: 'appliance' }],
        decorSampledAtMs: NOW.getTime() + 1,
        sourceSaveId: 'saveB', sourceSaveGen: 1, leaseId: 'L1', sharingEnabled: true,
      },
    });
    world.syncSharedLease(NOW);
    assert.deepEqual(world.state.homeDecor.sharedPublicItemIds, [], '未来时间戳必须拒绝');
    // 4) 超过 24h 过期：拒绝清零
    writeTicket({
      ...ticketBase,
      partnerPublicDecorSnapshot: {
        items: [{ id: 'kt_range_hood_pro', room: 'kitchen', slot: 'appliance' }],
        decorSampledAtMs: NOW.getTime() - 24 * 3_600_000 - 1,
        sourceSaveId: 'saveB', sourceSaveGen: 1, leaseId: 'L1', sharingEnabled: true,
      },
    });
    world.syncSharedLease(NOW);
    assert.deepEqual(world.state.homeDecor.sharedPublicItemIds, []);
    // 5) 退租/关共享即清零派生值 + 广播 decorSampledAtMs
    writeTicket({
      ...ticketBase,
      partnerPublicDecorSnapshot: {
        items: [{ id: 'kt_range_hood_pro', room: 'kitchen', slot: 'appliance' }],
        decorSampledAtMs: NOW.getTime() - 1000,
        sourceSaveId: 'saveB', sourceSaveGen: 1, leaseId: 'L1', sharingEnabled: true,
      },
    });
    world.syncSharedLease(NOW);
    assert.equal(world.state.homeDecor.sharedPublicItemIds.length, 1);
    writeTicket({ ...ticketBase, activeLease: { ...ticketBase.activeLease, status: 'DISSOLVED' } });
    world.syncSharedLease(NOW);
    assert.deepEqual(world.state.homeDecor.sharedPublicItemIds, [], '退租清零');
    const hb = computeHomePassiveBonuses(world.state.homeDecor, undefined, { atHome: true });
    assert.equal(hb.sharedComfortScore, 0);
    // 公共广播：decorSampledAtMs 与共享展示字段
    world.broadcastLife?.(NOW);
    const pubPath = join(dir, 'life-public.json');
    const pub = JSON.parse(readFileSync(pubPath, 'utf8'));
    assert.equal(typeof pub.decorSampledAtMs, 'number');
    assert.equal(pub.coopCapabilities?.coopProtocolVersion, 2);
    assert.ok(Array.isArray(pub.cookedDishes) && Array.isArray(pub.giftableSummary?.items));
    assert.equal(HOME_ITEM_TIER_LABEL.collector, '典藏');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
