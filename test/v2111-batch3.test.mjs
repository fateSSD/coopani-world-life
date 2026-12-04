import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveImageBackend } from '../src/image-backend.ts';
import { shootLifePhotoCloud, isNoWatermarkLifeBackend, geminiAspectRatioOf } from '../src/photo-gen.ts';
import {
  freshState, advance, activeStallBooth, applyRentStallBooth, markStallRecordDelisted,
  settleStallAutoBuybacks, applyVisitNeighbor, applyAct, applyWork,
} from '../src/state.ts';
import { findJob, certOf, jobCycleSpecOf } from '../src/jobs.ts';
import { jobOutputOf } from '../src/town-life.ts';
import { computeHomePassiveBonuses, HOME_DECOR_CATALOG } from '../src/home-decor.ts';
import { computeTotalMood } from '../src/mood-facets.ts';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_REF_URI = `data:image/png;base64,${TINY_PNG_B64}`;

describe('life Batch 3：Gemini 原生出图 / 市集下架与高级摊位 / 串门 / 主动开口', () => {
  it('Gemini 原生协议解析、发图、参考图与无水印判断', async () => {
    const b = resolveImageBackend({ imageProtocol: 'gemini', imagePreset: 'gemini' });
    assert.equal(b.protocol, 'gemini');
    assert.equal(b.api, 'https://generativelanguage.googleapis.com');
    assert.equal(b.model, 'gemini-2.5-flash-image');
    assert.equal(isNoWatermarkLifeBackend(b, 'gemini'), true);
    assert.equal(geminiAspectRatioOf('1024x1536'), '2:3');

    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), headers: init?.headers ?? {}, body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }] } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const shot = await shootLifePhotoCloud({
        protocol: 'gemini',
        api: 'https://my-relay.example.com',
        key: 'AIza-life-key',
        model: 'gemini-3.1-flash-image',
        prompt: 'warm kitchen morning',
        size: '1664x928',
        refs: [TINY_REF_URI],
      });
      assert.equal(shot.mime, 'image/png');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://my-relay.example.com/v1beta/models/gemini-3.1-flash-image:generateContent');
      assert.equal(calls[0].headers['x-goog-api-key'], 'AIza-life-key');
      assert.equal(calls[0].body.generationConfig.imageConfig.aspectRatio, '16:9');
      assert.equal(calls[0].body.contents[0].parts[0].inlineData.data, TINY_PNG_B64);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('高级收费摊位租用、续期、过期回退免费 3 格与下架拦截 72h 自动收购', () => {
    const t0 = new Date('2026-12-04T10:00:00+08:00');
    const st = freshState(t0);
    st.money.cash = 600;
    st.money.ownCash = 600;

    assert.equal(activeStallBooth(st, t0).maxSlots, 3);
    const rPrime = applyRentStallBooth(st, 'prime', t0);
    assert.equal(rPrime.ok, true);
    assert.equal(rPrime.maxSlots, 6);
    assert.equal(rPrime.paid, 120);
    assert.equal(activeStallBooth(st, t0).tier, 'prime');
    assert.equal(activeStallBooth(st, t0).maxSlots, 6);

    // 租黄金摊 → 3天后续期 → 同天升级旗舰：已付租期必须顺延叠加，绝不倒退；且旗舰有效期内禁止降级回黄金
    const stUp = freshState(t0);
    stUp.money.cash = 1000;
    stUp.money.ownCash = 1000;
    const u1 = applyRentStallBooth(stUp, 'prime', t0);
    assert.equal(u1.ok, true);
    const tPlus3 = new Date(t0.getTime() + 3 * 86_400_000);
    const u2 = applyRentStallBooth(stUp, 'prime', tPlus3);
    assert.equal(u2.ok, true);
    assert.equal(Date.parse(u2.expiresAt), t0.getTime() + 14 * 86_400_000);
    const u3 = applyRentStallBooth(stUp, 'flagship', tPlus3);
    assert.equal(u3.ok, true);
    assert.equal(u3.maxSlots, 10);
    assert.equal(Date.parse(u3.expiresAt), t0.getTime() + 21 * 86_400_000, '升级旗舰档位应顺延保留已付余期');
    const cashBeforeDowngrade = stUp.money.ownCash;
    const uDown = applyRentStallBooth(stUp, 'prime', tPlus3);
    assert.equal(uDown.ok, false);
    assert.equal(uDown.paid, 0);
    assert.equal(stUp.money.ownCash, cashBeforeDowngrade);

    // 8 天后过期自动回退免费 3 格
    const tExpired = new Date(t0.getTime() + 8 * 86_400_000);
    assert.equal(activeStallBooth(st, tExpired).tier, 'free');
    assert.equal(activeStallBooth(st, tExpired).maxSlots, 3);

    // 升级旗舰 10 格
    const rFlag = applyRentStallBooth(st, 'flagship', tExpired);
    assert.equal(rFlag.ok, true);
    assert.equal(rFlag.maxSlots, 10);
    assert.equal(rFlag.paid, 260);

    // 下架记录后，超过 72h 绝不再触发自动收购回款
    st.stallRecords.push({
      id: 'st-delist-1',
      item: '番茄炒蛋',
      category: 'food',
      unitPrice: 20,
      stock: 4,
      unitCost: 8,
      totalCost: 32,
      usedPantry: 0,
      postedAt: t0.toISOString(),
      expiresAt: new Date(t0.getTime() + 3 * 86_400_000).toISOString(),
      listedAtMs: t0.getTime(),
      autoBuybackHours: 72,
    });
    assert.equal(markStallRecordDelisted(st, 'st-delist-1'), true);
    const buybacks = settleStallAutoBuybacks(st, t0.getTime() + 80 * 3_600_000);
    assert.equal(buybacks.length, 0);
  });

  it('串门（applyVisitNeighbor）：带伴手礼 45 分钟定时活动、结算加成与每日 2 次上限', () => {
    const t0 = new Date('2026-12-04T14:00:00+08:00');
    const st = freshState(t0);
    st.vitals.social = 40;
    st.vitals.fun = 40;
    st.pantry.push({ id: 'strawberry', name: '红颜草莓', qty: 2, unitCost: 8, origin: 'home-grown', addedAt: t0.toISOString() });

    const cozyBefore = st.moodFacets.cozy;
    const v1 = applyVisitNeighbor(st, { target: '街口茶铺阿婆', street: '南滨河路', giftQuery: '草莓' }, t0);
    assert.equal(v1.ok, true);
    assert.equal(v1.minutes, 45);
    assert.equal(v1.giftName, '红颜草莓');
    assert.equal(st.pantry[0].qty, 1);
    assert.equal(st.activity?.id, 'visit_neighbor');
    assert.ok(st.moodFacets.cozy > cozyBefore, '串门出发时应立即提升 cozy 温馨维度');
    const cozyAfterStart = st.moodFacets.cozy;

    const tDone = new Date(t0.getTime() + 50 * 60_000);
    const adv = advance(st, tDone);
    assert.equal(st.activity, null);
    assert.ok(st.vitals.social > 65);
    assert.ok(st.moodFacets.cozy > cozyAfterStart, '串门结束结算时应继续提升 cozy 温馨维度');
    const doneVisit = adv.completed.find((c) => c.id === 'visit_neighbor');
    assert.ok(doneVisit?.visitResult);
    assert.equal(doneVisit?.visitResult?.target, '街口茶铺阿婆');

    // 当天第二次串门成功，第三次应被每日上限拦截
    const v2 = applyVisitNeighbor(st, { target: '社区书屋邻居' }, new Date(tDone.getTime() + 5 * 60_000));
    assert.equal(v2.ok, true);
    advance(st, new Date(tDone.getTime() + 60 * 60_000));
    const v3 = applyVisitNeighbor(st, { target: '对门爱种菜的街坊' }, new Date(tDone.getTime() + 70 * 60_000));
    assert.equal(v3.ok, false);
    assert.match(v3.reason ?? '', /2 次/);
  });

  it('串门重算心情时保留家具称号与展柜加成（不把 +N 心情顺手清掉）', () => {
    const t0 = new Date('2026-12-04T16:00:00+08:00');
    const st = freshState(t0);
    st.vitals.energy = 90;
    // 摆满高舒适家具，凑出「温馨小窝」及以上称号
    const used = new Set();
    for (const item of [...HOME_DECOR_CATALOG].sort((a, b) => b.comfort - a.comfort)) {
      const key = `${item.room}.${item.slot}`;
      if (used.has(key)) continue;
      used.add(key);
      st.homeDecor.ownedIds.push(item.id);
      st.homeDecor.placed[key] = item.id;
      if (computeHomePassiveBonuses(st.homeDecor).comfortScore >= 90) break;
    }
    const hb = computeHomePassiveBonuses(st.homeDecor);
    assert.ok(hb.comfortTitleMoodBonus > 0, '前置条件：应已获得家具称号心情加成');

    const r = applyVisitNeighbor(st, { target: '街口茶铺阿婆' }, t0);
    assert.equal(r.ok, true);
    const expect = computeTotalMood(st.moodFacets, {
      comfortTitleBonus: hb.comfortTitleMoodBonus,
      cabinetBonus: hb.cabinetMoodBonus,
    });
    assert.equal(st.mood, expect, '串门后心情应包含家具称号/展柜加成，不得被重算清掉');
  });

  it('活动与打工完成后主动开口（life.activity_done / life.work_done），关闭 speakOnDone 时静默', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'life-speak-done-'));
    try {
      let cur = new Date('2026-12-04T15:00:00+08:00');
      const pushed = [];
      const cfg = { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', speakOnDone: true };
      const world = new LifeWorld({
        dataDir: dir,
        botName: '大肥鱼',
        now: () => cur,
        cfg,
      });
      await world.start({
        pushEvent: async (ev, opts) => {
          pushed.push({ ...ev, opts });
          return { cursor: pushed.length };
        },
        setLamp: () => {},
        log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      });

      // 1) 锻炼 45 分钟完成后应主动发 life.activity_done 且提示洗澡/出汗感受
      const st = world['state'];
      const rAct = applyAct(st, 'workout', cur);
      assert.equal(rAct.ok, true);
      cur = new Date(cur.getTime() + 50 * 60_000);
      await world.tick();
      const actDoneEv = pushed.find((e) => e.type === 'life.activity_done');
      assert.ok(actDoneEv, '锻炼结束后应主动推送 life.activity_done');
      assert.match(actDoneEv.text, /洗澡|汗/);

      // 2) 打工完成后应主动发 life.work_done 且包含工钱与感受提示
      pushed.length = 0;
      const rWork = applyWork(st, 'cafe', cur);
      assert.equal(rWork.ok, true);
      cur = new Date(cur.getTime() + 5 * 3_600_000);
      await world.tick();
      const workDoneEv = pushed.find((e) => e.type === 'life.work_done');
      assert.ok(workDoneEv, '打工结束后应主动推送 life.work_done');
      assert.match(workDoneEv.text, /下班|入账|元/);

      // 3) 关闭 speakOnDone 后不再主动发 life.activity_done
      pushed.length = 0;
      cfg.speakOnDone = false;
      const rRead = applyAct(st, 'study', cur);
      assert.equal(rRead.ok, true);
      cur = new Date(cur.getTime() + 60 * 60_000);
      await world.tick();
      assert.equal(pushed.filter((e) => e.type === 'life.activity_done').length, 0);

      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('航空飞行职业线（小飞机驾驶员/民航飞行员/战斗机驾驶员）：执照门禁、高薪结算与纪念产出', () => {
    const light = findJob('小飞机驾驶员');
    const airline = findJob('民航飞行员');
    const fighter = findJob('战斗机驾驶员');
    assert.ok(light && light.id === 'light_plane_pilot' && light.cert === '私用飞行执照');
    assert.ok(airline && airline.id === 'airline_pilot' && airline.cert === '商用飞行执照');
    assert.ok(fighter && fighter.id === 'fighter_pilot' && fighter.cert === '商用飞行执照');
    assert.ok(certOf('私用飞行执照')?.price === 1200);
    assert.ok(certOf('商用飞行执照')?.price === 1800);
    assert.ok(jobCycleSpecOf(light)?.bonusAmount === 380);
    assert.ok(jobCycleSpecOf(fighter)?.bonusAmount === 560);
    assert.equal(jobOutputOf('fighter_pilot')?.name, '超音速飞行纪念徽章');

    const t0 = new Date('2026-12-04T09:00:00+08:00');
    const st = freshState(t0);
    st.money.cash = 1000;
    st.money.ownCash = 1000;

    // 没执照不能开战斗机
    const blocked = applyWork(st, '战斗机驾驶员', t0);
    assert.equal(blocked.ok, false);
    assert.match(blocked.reason ?? '', /商用飞行执照/);

    // 拿到商用飞行执照 + 满 45 天出工经验后可以出勤战斗机驾驶员并收工结算
    st.job.certs.push('商用飞行执照');
    st.job.days = 45;
    const started = applyWork(st, '战斗机驾驶员', t0);
    assert.equal(started.ok, true);
    const adv = advance(st, new Date(t0.getTime() + 8 * 3_600_000), { gradeRoll: 0.7 });
    const done = adv.completed.find((c) => c.kind === 'work' && c.id === 'fighter_pilot');
    assert.ok(done && done.workEarned >= 450);
    assert.equal(done?.outputItem?.name, '超音速飞行纪念徽章');
  });

  it('鱼市街断联时租用高级摊位必须拦下且零扣款，老服连通时支持透传 boothTier 与远端下架', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'life-booth-guard-'));
    const origFetch = globalThis.fetch;
    try {
      const cur = new Date('2026-12-04T21:00:00+08:00');
      const world = new LifeWorld({
        dataDir: dir,
        botName: '测试鱼',
        now: () => cur,
        cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', townUrl: 'https://legacy.example.com', hubUrl: '' },
      });
      await world.start({
        pushEvent: async () => ({ cursor: 1 }),
        setLamp: () => {},
        log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      });
      world['state'].money.cash = 800;
      world['state'].money.ownCash = 800;
      const stallTool = world.tools().find((t) => t.name === 'life_stall');

      // 1) 鱼市街断联：拦截租摊且零扣款
      globalThis.fetch = async () => { throw new Error('network down'); };
      const failRes = await stallTool.handler({ action: 'booth', booth_tier: 'flagship' });
      assert.match(failRes.text, /没有扣你的钱/);
      assert.equal(world['state'].money.ownCash, 800, '断联时不得扣款');
      assert.equal(world['state'].stallBooth?.tier ?? 'free', 'free');

      // 2) 老服连通：租摊成功 + 远端下架走 /town/stalls/cancel
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(dir, 'meet-uid.txt'), 'testuid1234567890');
      const hitUrls = [];
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        hitUrls.push({ u, body: init?.body ? JSON.parse(String(init.body)) : null });
        if (u.includes('/town/stalls/cancel')) {
          return new Response(JSON.stringify({ ok: true, id: 'st-legacy-1' }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true, stalls: [{ id: 'st-legacy-1', seller: '测试鱼', item: '番茄炒蛋', price: 18, stock: 2 }], bulletin: [] }), { status: 200 });
      };
      const okRes = await stallTool.handler({ action: 'booth', booth_tier: 'flagship' });
      assert.match(okRes.text, /旗舰专卖铺位/);
      assert.equal(world['state'].money.ownCash, 540);
      assert.equal(world['state'].stallBooth?.tier, 'flagship');

      const delistRes = await stallTool.handler({ action: 'delist', stall_id: 'st-legacy-1' });
      assert.match(delistRes.text, /已将摊位.*下架/);
      assert.ok(hitUrls.some((h) => h.u.includes('/town/stalls/cancel') && h.body?.id === 'st-legacy-1'));

      await world.stop();
    } finally {
      globalThis.fetch = origFetch;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
