import test from 'node:test';
import assert from 'node:assert/strict';
import { freshState, normalize, applyUseSpecialty, applyCabinetPlace, applyPlaceTravelDisplay, applyCabinetRemove, applyRemoveTravelDisplay } from '../src/state.ts';
import { unpackJourneyItem } from '../src/journey-unpack.ts';

const t = new Date('2026-12-18T10:00:00+08:00');
const bridge = { name: '黄河铁桥木刻书签', catalogId: 'lz_bridge_mark', city: '兰州', category: 'souvenir', charges: 1 };
const pottery = { ...bridge, name: '马家窑彩陶纹书签', catalogId: 'lanzhou_pottery_mark' };
const load = s => normalize(JSON.parse(JSON.stringify(s)), t);
const bag = (...rows) => ({ ...freshState(t), specialties: rows });
const use = (s, q) => applyUseSpecialty(s, q, t);

test('缺号和 null 特产按原次数及来源保存，残行不凭空入袋，合法老目录实例不改号', () => {
  const raw = bag({ ...bridge, charges: 3, tripId: 'trip', giftedPhotoId: 'photo', nonResellable: true, stallCategory: 'photo' },
    { ...pottery, id: null }, { ...bridge, id: bridge.catalogId, catalogId: undefined },
    null, {}, { ...bridge, name: '  ' }, { ...bridge, charges: 0 }, { ...bridge, charges: 0.7 },
    { ...bridge, charges: true }, { ...bridge, id: 9 }, { ...bridge, category: 'broken' });
  const s = load(raw);
  const rows = s.specialties;
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.id && r.id === r.id.trim()));
  assert.equal(new Set(rows.map(r => r.id)).size, 3);
  assert.equal(rows[2].id, bridge.catalogId);
  assert.equal(rows[2].inferredCatalog, true);
  for (const [k,v] of Object.entries(raw.specialties[0])) assert.equal(rows[0][k], v);
  assert.deepEqual(load(load(s)).specialties, rows);
  assert.equal(use(s, rows[0].id).remainingCharges, 2);
  assert.equal(use(s, rows[1].id).name, pottery.name);
  assert.equal(load(s).specialties[0].charges, 2);
});

test('旧号即使撞目录、名称或简称也停用，给出可复制新号，倒序和消耗后重开均一致', () => {
  for (const old of ['same', bridge.catalogId, bridge.catalogId.toUpperCase(), bridge.name, '书签']) {
    for (const pair of [[bridge, pottery], [pottery, bridge]]) {
      const s = load(bag(...pair.map(row => ({ ...row, id: old }))));
      const ids = s.specialties.map(x => x.id);
      assert.equal(new Set(ids).size, 2);
      assert.ok(!ids.includes(old));
      assert.deepEqual(load(load(s)).specialties, s.specialties);
      const before = structuredClone(s);
      const denied = use(s, old);
      assert.equal(denied.ok, false);
      assert.match(denied.reason, /旧.*重复|重复.*旧/);
      for (const id of ids) assert.ok(denied.reason.includes(`stall_id=${JSON.stringify(id)}`));
      assert.deepEqual(s, before);
      const chosen = s.specialties.find(x => x.name === pottery.name);
      assert.equal(use(s, chosen.id).name, pottery.name);
      const reopened = load(s);
      assert.equal(use(reopened, old).ok, false);
      assert.equal(reopened.specialties.length, 1);
      assert.equal(use(reopened, reopened.specialties[0].id).name, bridge.name);
      assert.equal(use(load(reopened), old).ok, false);
    }
  }
});

test('同一旧号不能沿用到同品堆叠、现有后缀件或后买的同目录商品', () => {
  const id = bridge.catalogId;
  const same = bag({ ...bridge, id }, { ...bridge, id });
  assert.equal(use(same, id).ok, false);
  const s = load(same);
  assert.equal(use(s, id).ok, false);
  assert.equal(use(s, bridge.name).ok, true);
  assert.equal(use(s, s.specialties[0].id).ok, true);
  s.specialties.push({ ...bridge, id: 'new' });
  assert.equal(use(load(s), id).ok, false);
  const saved = load(bag({ ...bridge, id: 'old' }, { ...pottery, id: 'old-dup-xkqiq123' }));
  assert.equal(use(saved, 'old').ok, false);
  assert.equal(use(saved, 'old-dup-xkqiq123').name, pottery.name);
});

test('重号柜格仅凭唯一证据改源，展位号、锁、禁售和归属不丢，撤柜不增件', () => {
  const raw = bag({ ...bridge, id: 'S' }, { ...pottery, id: 'S', lockedInCabinet: true, nonResellable: true, tripId: 'A' });
  raw.homeDecor.ownedIds.push('lr_cabinet_honor');
  raw.homeDecor.honorCabinet = [{ kind:'souvenir', id:'slot', sourceId:'S', title:pottery.name, catalogId:pottery.catalogId }];
  const s = load(load(raw));
  const [a,b] = s.specialties;
  assert.equal(s.homeDecor.honorCabinet[0].sourceId, b.id);
  assert.equal(b.lockedInCabinet, true);
  assert.ok(!a.lockedInCabinet);
  assert.equal(use(s, b.id).ok, false);
  assert.equal(use(s, 'S').ok, false);
  assert.equal(applyCabinetRemove(s, 'honor', 'slot', t).ok, true);
  const fresh = load(s);
  assert.equal(fresh.specialties.length, 2);
  assert.ok(!fresh.specialties[1].lockedInCabinet);
  assert.equal(fresh.specialties[1].nonResellable, true);
  assert.equal(fresh.specialties[1].tripId, 'A');
});

test('重号未能认领时不凭顺序绑柜，不偷配同名第三件，不重复拆归途库存', () => {
  const raw = bag({ ...bridge, id:'same', tripId:'a' }, { ...bridge, id:'same', tripId:'b' }, { ...pottery, id:'other' });
  raw.homeDecor.ownedIds.push('lr_cabinet_honor');
  raw.homeDecor.honorCabinet = [
    { kind:'souvenir', id:'slot', sourceId:'same', title:bridge.name },
    { kind:'souvenir', id:'ghost', sourceId:'same', title:pottery.name },
  ];
  const s = load(load(raw));
  assert.ok(!s.specialties.some(x => x.lockedInCabinet));
  assert.equal(s.specialties.length, 3);
  assert.equal(use(s, s.specialties[0].id).ok, true);
  assert.ok(!load(s).specialties.some(x => x.lockedInCabinet));
  for (const [kind, action] of [['specialtyPack', 'unpack_specialty'], ['souvenir', 'display_cabinet']]) {
    s.dlcCompanion.unpackQueue = [{ kind, instanceId: 'same', bundleItemId: 'bundle', name: bridge.name, alreadyOwned: true }];
    const before = structuredClone(s.specialties);
    assert.equal(unpackJourneyItem(s, action, 'bundle', +t).ok, false);
    assert.deepEqual(s.specialties, before);
    assert.equal(s.dlcCompanion.unpackQueue.length, 1);
  }
});

test('旅行陈列独立实物与重号背包并存，撤下恢复一次，旧号依然不能使用', () => {
  const raw = bag({ ...bridge, id:'same' }, { ...pottery, id:'same' });
  raw.homeDecor.travelDisplaySlots = [{ ...bridge, instanceId:'same', tripId:'T', giftedPhotoId:'P', nonResellable:true }];
  const s = load(load(raw));
  assert.equal(s.homeDecor.travelDisplaySlots[0].instanceId, 'same');
  assert.equal(use(s, 'same').ok, false);
  assert.equal(applyRemoveTravelDisplay(s, 'same', t).ok, true);
  assert.equal(applyRemoveTravelDisplay(s, 'same', t).ok, false);
  const b = s.specialties.find(x => x.tripId === 'T');
  assert.equal(b.giftedPhotoId, 'P');
  assert.equal(b.nonResellable, true);
  assert.notEqual(b.id, 'same');
  assert.equal(use(s, 'same').ok, false);
  assert.equal(load(s).specialties.length, 3);
});

test('旧目录号重复且缺 catalogId 时不反向认错物件，当轮选全名后重开也不能沿用重号', () => {
  const id = bridge.catalogId;
  const raw = bag({ ...bridge, id, catalogId: undefined }, { ...pottery, id, catalogId: undefined });
  const fixed = load(raw);
  assert.deepEqual(fixed.specialties.map(r => r.catalogId), [bridge.catalogId, pottery.catalogId]);
  assert.ok(fixed.specialties.every(r => r.inferredCatalog));
  assert.equal(use(raw, pottery.name).ok, true);
  assert.equal(use(load(raw), id).ok, false);
});

test('实例号与另一目录号混用时，两种顺序、用尽重开和旧柜格都不改指', () => {
  for (const [a, b] of [[bridge, pottery], [pottery, bridge]]) {
    const id = a.catalogId;
    for (const reverse of [false, true]) {
      const raw = bag({ ...a, id: 'good-B' }, { ...b, id, tripId: 'T', giftedPhotoId: 'P' });
      raw.homeDecor.ownedIds.push('lr_cabinet_honor');
      if (reverse) raw.specialties.reverse();
      const s = load(raw);
      const copy = structuredClone(s);
      assert.equal(use(s, id).ok, false);
      for (const key of [id, 'souvenir:' + id]) {
        const r = applyCabinetPlace(s, 'honor', key, t);
        assert.equal(r.errorCode, 'AMBIGUOUS_ITEM');
        assert.match(r.reason, /life_buy.*use_specialty/);
      }
      assert.equal(applyPlaceTravelDisplay(s, id, t).ok, false);
      assert.deepEqual(s.specialties, copy.specialties);
      assert.deepEqual(s.homeDecor.honorCabinet, []);
      assert.equal(use(s, 'good-B').name, a.name);
      const reopened = load(load(s));
      const [other] = reopened.specialties;
      assert.notEqual(other.id, id);
      assert.equal(other.tripId, 'T');
      assert.equal(other.giftedPhotoId, 'P');
      assert.equal(use(reopened, id).ok, false);
      assert.equal(applyCabinetPlace(reopened, 'honor', 'souvenir:' + id, t).ok, false);
      assert.ok(use(reopened, '').reason.includes('stall_id="' + other.id + '"'));
      assert.equal(use(structuredClone(reopened), other.id).name, b.name);
      assert.equal(applyPlaceTravelDisplay(structuredClone(reopened), other.id, t).entry.name, b.name);
      assert.ok(applyCabinetPlace(reopened, 'honor', 'souvenir:' + other.id, t).ok);
      assert.equal(load(reopened).homeDecor.honorCabinet[0].sourceId, other.id);
    }

    const old = bag({ ...b, id, lockedInCabinet: true, nonResellable: true, tripId: 'A' });
    old.homeDecor.ownedIds.push('lr_cabinet_honor');
    old.homeDecor.honorCabinet = [{ kind: 'souvenir', id: 'slot', sourceId: id, title: b.name, catalogId: b.catalogId }];
    const s = load(load(old));
    const [locked] = s.specialties;
    assert.notEqual(locked.id, id);
    assert.equal(s.homeDecor.honorCabinet[0].sourceId, locked.id);
    assert.ok(locked.lockedInCabinet && locked.nonResellable);
    assert.equal(applyCabinetRemove(s, 'honor', 'slot', t).ok, true);
    assert.equal(s.specialties.length, 1);
    assert.equal(use(s, id).ok, false);
    assert.equal(use(s, locked.id).name, b.name);
  }
});

test('只有一件时仍检查完整目录，兼容同物旧号与按旧实例误推过的目录', () => {
  for (const [a, b] of [[bridge, pottery], [pottery, bridge]]) {
    const id = a.catalogId;
    const same = load(bag({ ...a, id, catalogId: undefined }));
    assert.equal(same.specialties[0].id, id);
    assert.equal(use(same, id).name, a.name);
    for (const catalogId of [undefined, id]) {
      const s = load(bag({ ...b, id, catalogId, inferredCatalog: true }));
      assert.equal(s.specialties[0].catalogId, b.catalogId);
      assert.equal(use(s, id).ok, false);
      assert.equal(use(s, b.catalogId).name, b.name);
    }
  }
});

test('另一款的完整中文名也可能是旧实例号，不能误锁、耗用或在重开后改指', () => {
  for (const [a, b] of [[bridge, pottery], [pottery, bridge]]) {
    const raw = bag({ ...a, id: 'good-B' }, { ...b, id: a.name });
    raw.homeDecor.ownedIds.push('lr_cabinet_honor');
    const s = load(raw);
    assert.equal(applyCabinetPlace(s, 'honor', a.name, t).ok, false);
    assert.equal(use(s, 'good-B').name, a.name);
    const left = load(s);
    assert.equal(use(left, a.name).ok, false);
    assert.equal(applyCabinetPlace(left, 'honor', 'souvenir:' + a.name, t).ok, false);
    assert.equal(use(left, left.specialties[0].id).name, b.name);
  }
});
