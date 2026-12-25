import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  JOBS,
  CERTS,
  findJob,
  checkCertRequirement,
  evaluateJobEligibility,
  jobAllowedAt,
} from '../src/jobs.ts';
import { freshState, applyWork, jobGate, buildCareerOverview } from '../src/state.ts';

const NOW = new Date('2026-12-22T10:00:00+08:00');

function baseState(certs = [], days = 0, gear = []) {
  const s = freshState(NOW);
  s.home.monthly = 0;
  s.money.cash = 2000;
  s.money.ownCash = 2000;
  s.vitals = { food: 95, energy: 95, clean: 95, fun: 95, social: 95 };
  s.job.certs = [...certs];
  s.job.days = days;
  s.gear = [...gear];
  return s;
}

test('总量与禁鱼肉口径：JOBS=121, CERTS=18，新增岗位均无鱼肉屠宰表述', () => {
  assert.equal(JOBS.length, 121);
  assert.equal(CERTS.length, 18);
  for (const id of [
    'chef_helper',
    'lz_lamb_skewer',
    'social_service_clerk',
    'afterschool_tutor',
    'clinic_infusion_nurse',
    'smb_bookkeeper',
    'clinic_duty_doctor',
  ]) {
    const j = findJob(id);
    assert.ok(j, `缺少新岗位 ${id}`);
    assert.doesNotMatch(j.name, /鱼肉|生鱼|鱼排|鱼丸|烤鱼|鱼汤|水煮鱼|刺身|屠宰/);
    assert.equal(j.tier, 'certified');
    assert.ok(!j.days, `${id} 不应要求工龄`);
    assert.ok(!j.equip, `${id} 不应要求装备`);
  }
});

test('厨师证：0 工龄解锁厨房帮工、烤羊肉串师傅（兰州限定）与厨师（随地可接），且不与后厨帮工冲突', () => {
  assert.equal(findJob('厨房帮工')?.id, 'chef_helper');
  assert.equal(findJob('后厨帮工')?.id, 'kitchen');

  const s = baseState(['厨师证'], 0);
  const helper = findJob('chef_helper');
  const skewer = findJob('lz_lamb_skewer');
  const cook = findJob('cook');
  assert.ok(helper && skewer && cook);

  assert.equal(evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, helper, NOW.getTime()).eligible, true);
  assert.equal(jobGate(s, helper, 'home', '兰州'), null);
  assert.equal(applyWork(baseState(['厨师证'], 0), 'chef_helper', NOW, 'home', undefined, '兰州').ok, true);

  // 烤羊肉串师傅：兰州在家与兰州旅居可接，北京/成都在家/旅居或在途均拦下
  assert.equal(jobAllowedAt(skewer, 'home', '兰州'), true);
  assert.equal(jobAllowedAt(skewer, 'staying', '兰州市'), true);
  assert.equal(jobAllowedAt(skewer, 'home', '成都'), false);
  assert.equal(jobAllowedAt(skewer, 'staying', '北京'), false);
  assert.equal(jobAllowedAt(skewer, 'traveling', '兰州'), false);
  assert.equal(applyWork(baseState(['厨师证'], 0), 'lz_lamb_skewer', NOW, 'home', undefined, '兰州').ok, true);
  assert.equal(applyWork(baseState(['厨师证'], 0), 'lz_lamb_skewer', NOW, 'staying', undefined, '北京').ok, false);

  // 厨师：在家与外地停驻均可接
  assert.equal(cook.place, 'anywhere');
  assert.equal(jobAllowedAt(cook, 'home', '兰州'), true);
  assert.equal(jobAllowedAt(cook, 'staying', '成都'), true);
  assert.equal(applyWork(baseState(['厨师证'], 0), 'cook', NOW, 'home', undefined, '兰州').ok, true);
});

test('A 类 5 证：0 工龄无装备在家均有立即可接岗位，原 professional 岗位仍保持 days=30', () => {
  const pairs = [
    ['社工证', 'social_service_clerk', 'socialworker'],
    ['教师资格证', 'afterschool_tutor', 'teacher'],
    ['护士执业证', 'clinic_infusion_nurse', 'nurse'],
    ['会计证', 'smb_bookkeeper', 'accountant'],
    ['执业医师证', 'clinic_duty_doctor', 'community_doctor'],
  ];

  for (const [certName, entryId, proId] of pairs) {
    const entryJob = findJob(entryId);
    const proJob = findJob(proId);
    assert.ok(entryJob && proJob);
    assert.equal(proJob.days, 30, `${proId} 仍应要求 30 天工龄`);

    const s = baseState([certName], 0);
    const ev = evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, entryJob, NOW.getTime());
    assert.equal(ev.eligible, true, `${certName} -> ${entryId} 应在 0 工龄可接: ${ev.blockReasons.join(',')}`);

    const ov = buildCareerOverview(s, NOW, { currentCity: '兰州', phase: 'home' });
    const card = ov.jobs.find((j) => j.id === entryId);
    assert.equal(card?.qualified, true, `career 概览中 ${entryId} 应 qualified`);

    const wr = applyWork(baseState([certName], 0), entryId, NOW, 'home', undefined, '兰州');
    assert.equal(wr.ok, true, `${entryId} applyWork 应放行: ${wr.reason}`);
  }
});

test('商用飞行执照向下兼容私用飞行执照：四处统一放行、过期语义准确、不向上兼容', () => {
  const light = findJob('light_plane_pilot');
  const sight = findJob('sightseeing_pilot');
  const agri = findJob('agri_crop_pilot');
  const airline = findJob('airline_pilot');
  assert.ok(light && sight && agri && airline);

  // 1) 仅持商照 0 工龄：light 在家与 sight 停驻均放行，agri 仍受 days=15 约束
  const sCpl = baseState(['商用飞行执照'], 0);
  assert.equal(evaluateJobEligibility(sCpl, { phase: 'home', city: '兰州' }, light, NOW.getTime()).eligible, true);
  assert.equal(evaluateJobEligibility(sCpl, { phase: 'staying', city: '成都' }, sight, NOW.getTime()).eligible, true);
  assert.equal(jobGate(sCpl, light, 'home', '兰州'), null);
  assert.equal(jobGate(sCpl, sight, 'staying', '成都'), null);
  assert.equal(applyWork(baseState(['商用飞行执照'], 0), 'light_plane_pilot', NOW, 'home', undefined, '兰州').ok, true);
  assert.equal(applyWork(baseState(['商用飞行执照'], 0), 'sightseeing_pilot', NOW, 'staying', undefined, '成都').ok, true);
  assert.equal(evaluateJobEligibility(sCpl, { phase: 'home', city: '兰州' }, agri, NOW.getTime()).eligible, false);
  assert.match(jobGate(sCpl, agri, 'home', '兰州') ?? '', /15 天/);

  const ovCpl = buildCareerOverview(sCpl, NOW, { currentCity: '兰州', phase: 'home' });
  assert.equal(ovCpl.jobs.find((j) => j.id === 'light_plane_pilot')?.qualified, true);
  const cplMeta = ovCpl.certs.find((c) => c.name === '商用飞行执照');
  assert.ok(cplMeta);
  assert.deepEqual(cplMeta.unlockJobs.slice(0, 2), ['民航飞行员', '国际货运航线机长']);
  assert.ok(cplMeta.unlockJobs.includes('小飞机驾驶员'));
  assert.ok(cplMeta.unlockJobs.includes('低空观光飞行员'));
  assert.ok(cplMeta.unlockJobs.includes('通航农林植保飞行员'));

  // 2) 同时持「过期私照 + 有效商照」仍放行
  const sBoth = baseState(['私用飞行执照', '商用飞行执照'], 0);
  sBoth.certExpiredPendingRenew = { '私用飞行执照': { expiredAt: NOW.toISOString(), fee: 120 } };
  assert.deepEqual(checkCertRequirement(sBoth.job.certs, '私用飞行执照', sBoth.certExpiredPendingRenew), {
    ok: true,
    certUsed: '商用飞行执照',
  });
  assert.equal(jobGate(sBoth, light, 'home', '兰州'), null);
  assert.equal(evaluateJobEligibility(sBoth, { phase: 'home', city: '兰州' }, light, NOW.getTime()).eligible, true);
  assert.equal(buildCareerOverview(sBoth, NOW, { currentCity: '兰州', phase: 'home' }).jobs.find((j) => j.id === 'light_plane_pilot')?.qualified, true);

  // 3) 仅持过期商照：拦下并指向商照待续期，不误记考私照待办
  const sExpCpl = baseState(['商用飞行执照'], 0);
  sExpCpl.certExpiredPendingRenew = { '商用飞行执照': { expiredAt: NOW.toISOString(), fee: 180 } };
  const wrExp = applyWork(sExpCpl, 'light_plane_pilot', NOW, 'home', undefined, '兰州');
  assert.equal(wrExp.ok, false);
  assert.match(wrExp.reason ?? '', /商用飞行执照.*待续期/);
  assert.ok(!(sExpCpl.pending ?? []).some((p) => p.what.includes('考私用飞行执照')));
  const ovExp = buildCareerOverview(sExpCpl, NOW, { currentCity: '兰州', phase: 'home' });
  const lightExpCard = ovExp.jobs.find((j) => j.id === 'light_plane_pilot');
  assert.equal(lightExpCard?.qualified, false);
  assert.match(lightExpCard?.missing.join(';') ?? '', /商用飞行执照待续期/);

  // 4) 仅持私照不能接商照岗位（不向上兼容）
  const sPpl = baseState(['私用飞行执照'], 40);
  assert.equal(evaluateJobEligibility(sPpl, { phase: 'home', city: '兰州' }, airline, NOW.getTime()).eligible, false);
  assert.match(jobGate(sPpl, airline, 'home', '兰州') ?? '', /商用飞行执照/);
});

test('导游证：0 工龄在非兰州/北京常驻城（成都）在家可接城市文化讲解导游', () => {
  const guide = findJob('local_guide');
  assert.ok(guide);
  assert.equal(guide.place, 'anywhere');
  const s = baseState(['导游证'], 0);
  assert.equal(evaluateJobEligibility(s, { phase: 'home', city: '成都' }, guide, NOW.getTime()).eligible, true);
  assert.equal(jobGate(s, guide, 'home', '成都'), null);
  assert.equal(applyWork(baseState(['导游证'], 0), 'local_guide', NOW, 'home', undefined, '成都').ok, true);
});

test('音乐与美术执业证：8 项三档岗位 0 工龄持装备可接，8 项四档岗位仍要求 25 天', () => {
  const tier3Ids = [
    ['arts_singer_3', '音乐执业证', 'vocal_rig'],
    ['arts_piano_3', '音乐执业证', 'piano_stage'],
    ['arts_guitar_3', '音乐执业证', 'guitar_amp'],
    ['arts_percussion_3', '音乐执业证', 'percussion_strings'],
    ['arts_comic_3', '美术执业证', 'drawing_tablet'],
    ['arts_oil_3', '美术执业证', 'easel_oil'],
    ['arts_ink_3', '美术执业证', 'calligraphy_desk'],
    ['arts_digital_3', '美术执业证', 'drawing_tablet'],
  ];
  for (const [id, certName, equip] of tier3Ids) {
    const j3 = findJob(id);
    assert.ok(j3, `缺少 ${id}`);
    assert.ok(!j3.days, `${id} 不应再要求 days: 10`);
    const s = baseState([certName], 0, [equip]);
    assert.equal(evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, j3, NOW.getTime()).eligible, true, `${id} 应在 0 工龄可接`);
    assert.equal(applyWork(baseState([certName], 0, [equip]), id, NOW, 'home', undefined, '兰州').ok, true);

    const id4 = id.replace(/_3$/, '_4');
    const j4 = findJob(id4);
    assert.ok(j4, `缺少 ${id4}`);
    assert.equal(j4.days, 25, `${id4} 仍应要求 days: 25`);
  }
});
