import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { defaultLifeModuleDocument } from '../src/prompt-modules.ts';
import { dressingFixture, png, second } from './life-243-fixture.mjs';

async function setup(t) {
  const f = await dressingFixture();
  t.after(() => f.close());
  f.add('characters', 'alice', '圆圆', undefined, second, '错误同名');
  f.add('characters', 'watch', '圆圆', undefined, png, '青绿短发');
  f.add('outfits', 'watch', '波光', 'wrist', second, '青花瓷表盘');
  f.add('outfits', 'aaa', '波光', 'wrist', png, '错误的银表');
  f.add('outfits', 'sun', '太阳镜', 'glasses', png);
  const partner = f.item('characters', 'watch');
  const watch = f.item('outfits', 'watch');
  const items = [partner, watch];
  const shoot = (extra = {}) => f.invoke('dressingShoot', { requestId: randomUUID(), items, ...extra });
  return Object.assign(f, { items, partner, watch, shoot });
}

test('同名不串、同 ID 跨分类、重复提交、套装重启、自动穿搭隔离、相册重拍与改图拒拍', async t => {
  const f = await setup(t);
  const { world, items, shoot, invoke, calls, events, control } = f;
  assert.equal(world.tools().some(x => x.name === 'life_library'), false);
  const requestId = randomUUID();
  const omitted = ['headwear', 'glasses'];
  const name = '海 <边> & "晚风"';
  const saved = await invoke('saveDressingSet', { name, items, omitted });
  assert.ok(saved.ok);
  assert.equal((await invoke('saveDressingSet', { name, items })).ok, false);
  await f.reload();
  const loaded = (await invoke('snapshot')).dressingSets.sets[0];
  assert.deepEqual(loaded, { name, id: saved.sets[0].id, items, omitted });
  f.world.state.currentOutfit = { hint: '居家服', text: '米白针织开衫', dateKey: '2026-12-28', updatedAt: f.now.toISOString() };
  const daily = structuredClone(f.world.state.currentOutfit);
  const style = structuredClone(f.world.state.styleProfile);
  control.wait = new Promise(r => { control.release = r; });
  const shot = shoot({ requestId, omitted, force: true, outfit: '错衣服', pinToWall: true });
  items[1].name = '提交以后改名';
  assert.match((await shoot({ requestId, omitted })).reason, /冲印/);
  control.release();
  const result = await shot;
  assert.ok(result.ok, result.reason);
  assert.deepEqual(result.photo.promptMeta.dressing, loaded.items);
  assert.deepEqual(result.photo.promptMeta.dressingOmitted, omitted);
  assert.deepEqual(result.photo.promptMeta.referenceIds, ['characters/watch/ref-1.png', 'outfits/watch/ref-1.png']);
  assert.equal(result.photo.pinnedToWall, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].image, [png, second]);
  assert.equal(calls[0].prompt, result.photo.prompt);
  assert.match(calls[0].prompt, /参考图1 · 出镜伙伴.*青绿短发.*参考图2 · 腕饰.*青花瓷表盘.*明确不戴：发饰\/帽子、眼镜/);
  assert.doesNotMatch(calls[0].prompt, /错误|居家服|针织开衫|错衣服|提交以后/);
  assert.equal(events.filter(e => e.type === 'life.photo').length, 1);
  assert.deepEqual(f.world.state.currentOutfit, daily);
  assert.deepEqual(f.world.state.styleProfile, style);
  assert.equal(f.world.library.getSettings().policy, 'off');
  assert.match((await shoot({ requestId })).reason, /已入册/);
  const id = result.photo.id;
  await invoke('photoPin', { id, pinned: true });
  assert.equal((await invoke('photoRegen', { id, mode: 'recorded' })).ok, true);
  assert.equal(calls[1].prompt, calls[0].prompt);
  assert.deepEqual(calls[1].image, calls[0].image);
  const after = f.world.photoBook.get(id);
  assert.equal(after.pinnedToWall, true);
  assert.deepEqual(after.generations[0].promptMeta.dressing, loaded.items);
  assert.equal(f.world.photoBook.list().length, 1);
  assert.equal((await invoke('deleteDressingSet', { id: loaded.id })).ok, true);
  writeFileSync(join(f.world.library.rootDir, 'outfits', 'watch', 'ref-1.png'), Buffer.from(png.split(',')[1], 'base64'));
  assert.match((await invoke('photoRegen', { id, mode: 'current' })).reason, /变更/);
  assert.match((await shoot({ items: loaded.items })).reason, /变更/);
  assert.equal(calls.length, 2);
  assert.deepEqual(f.world.photoBook.get(id), after);
});

test('直调不戴按首次顺序去重，旧套装和照片读回不改原档，记录重拍沿用同一搭配', async t => {
  const f = await setup(t);
  const { items, invoke, shoot, calls } = f;
  const raw = ['glasses', 'glasses', 'headwear', 'glasses'];
  const expected = ['glasses', 'headwear'];
  const save = omitted => invoke('saveDressingSet', { name: '海边', items, omitted });
  for (const omitted of [['glasses', 'top'], ['x', 'x'], 'glasses', null, Array(8).fill('glasses'), Array(1)]) {
    assert.equal((await save(omitted)).ok, false);
    assert.match((await shoot({ omitted })).reason, /不佩戴/);
  }
  assert.equal(calls.length, 0);
  const setFile = join(f.world.library.rootDir, 'life-dressing-sets.json');
  const albumFile = join(f.world.photoBook.rootDir, 'index.json');
  const saved = await save(raw);
  assert.deepEqual(saved.sets[0].omitted, expected);
  const sets = JSON.parse(readFileSync(setFile, 'utf8'));
  assert.deepEqual(sets[0].omitted, expected);
  const shot = await shoot({ omitted: raw });
  assert.ok(shot.ok, shot.reason);
  assert.deepEqual(shot.photo.promptMeta.dressingOmitted, expected);
  assert.deepEqual(shot.photos[0].promptMeta.dressingOmitted, expected);
  assert.deepEqual(raw, ['glasses', 'glasses', 'headwear', 'glasses']);
  const hint = '明确不戴：眼镜、发饰/帽子';
  const prompt = calls[0].prompt;
  assert.ok(prompt.includes(hint));
  assert.doesNotMatch(prompt, /眼镜、眼镜|发饰\/帽子、眼镜/);

  const album = JSON.parse(readFileSync(albumFile, 'utf8'));
  const old = album.items[0];
  assert.deepEqual(old.promptMeta.dressingOmitted, expected);
  old.promptMeta.dressingOmitted = sets[0].omitted = raw;
  const repeated = '明确不戴：眼镜、眼镜、发饰/帽子、眼镜';
  const extra = '保留这段原文。' + repeated;
  old.prompt = old.promptMeta.positive = prompt.replace(hint, repeated) + extra;
  writeFileSync(setFile, JSON.stringify(sets));
  writeFileSync(albumFile, JSON.stringify(album));
  await f.reload();
  const snap = await invoke('snapshot');
  assert.deepEqual(snap.dressingSets.sets[0].omitted, expected);
  assert.deepEqual(snap.photos[0].promptMeta.dressingOmitted, expected);
  assert.equal(readFileSync(setFile, 'utf8'), JSON.stringify(sets));
  assert.equal(readFileSync(albumFile, 'utf8'), JSON.stringify(album));
  const result = await invoke('photoRegen', { id: old.id, mode: 'recorded' });
  assert.ok(result.ok, result.reason);
  assert.equal(calls[1].prompt, prompt + extra);
  assert.deepEqual(calls[1].image, calls[0].image);
  const again = (await invoke('snapshot')).photos[0];
  assert.deepEqual(again.promptMeta.dressingOmitted, expected);
  assert.deepEqual(again.generations[0].promptMeta.dressingOmitted, expected);
  assert.equal(again.generations[0].prompt, old.prompt);
});

test('面板不能绕开开关、旅途、冷却、后端、数量与素材有效性校验，原套装文件损坏不覆盖', async t => {
  const { dir, world, items, partner, watch, shoot, invoke, calls, item, add, now } = await setup(t);
  const fail = async (pattern, data = {}) => {
    const result = await shoot({ ...data, force: true, externalPhotoLock: true });
    assert.equal(result.ok, false);
    assert.match(result.reason, pattern);
    assert.equal(calls.length, 0);
  };
  const cfg = world.cfg;
  cfg.imageEnabled = false;
  await fail(/开启生活留影/);
  cfg.imageEnabled = true;
  cfg.imageUseRefs = false;
  await fail(/携带参考图/);
  cfg.imageUseRefs = true;
  const journey = join(dir, 'journey-public.json');
  for (const phase of ['traveling', 'staying']) {
    writeFileSync(journey, JSON.stringify({ schemaVersion: 1, updatedAt: now.toISOString(), phase,
      home: { id: 'lanzhou', name: '兰州' }, city: { id: 'beijing', name: '北京', timezone: 'Asia/Shanghai' },
      leg: { toName: '北京' }, clock: { worldNow: now.toISOString(), speed: 1 } }));
    await fail(/旅途中/);
  }
  writeFileSync(journey, JSON.stringify({ phase: 'home', updatedAt: now.toISOString() }));
  cfg.imageProtocol = 'comfyui';
  await fail(/不支持搭配/);
  cfg.imageProtocol = 'openai';
  cfg.imageModel = 'dall-e-3';
  await fail(/不支持搭配/);
  cfg.imageModel = 'gpt-image-1';
  const glasses = item('outfits', 'sun');
  await fail(/冲突/, { items: [...items, item('outfits', 'aaa')] });
  await fail(/冲突/, { items: [...items, glasses], omitted: ['glasses'] });
  await fail(/冲突/, { items: [...items, partner] });
  await fail(/伙伴/, { items: [watch] });
  await fail(/变更/, { items: [partner, { ...watch, id: '../watch' }] });
  await fail(/变更/, { items: [partner, { ...watch, category: 'props' }] });
  await fail(/变更/, { items: [partner, { ...watch, version: 'lost' }] });
  add('outfits', 'full', '连衣裙', 'set');
  add('outfits', 'top', '针织衫', 'top');
  await fail(/冲突/, { items: [partner, item('outfits', 'top'), item('outfits', 'full')] });
  await fail(/设置穿戴部位/, { items: [partner, item('outfits', 'home-knit')] });
  await fail(/缺少参考图/, { items: [partner, item('props', 'coffee-book')] });
  add('props', 'bad', '损坏', undefined, 'data:image/png;base64,AAAA');
  await fail(/无法识别/, { items: [partner, item('props', 'bad')] });
  cfg.imageProtocol = 'qwen';
  await fail(/最多 3 张/, { items: [...items, glasses, item('outfits', 'full')] });
  world.library.saveSettings({ cooldownMin: 5, lastShotAt: now.toISOString() });
  await fail(/冷却/);
  assert.deepEqual(world.photoBook.list(), []);
  const file = join(world.library.rootDir, 'life-dressing-sets.json');
  writeFileSync(file, 'broken');
  assert.equal((await invoke('saveDressingSet', { name: '新', items })).ok, false);
  assert.equal(readFileSync(file, 'utf8'), 'broken');
  now.setMinutes(now.getMinutes() + 6);
  const result = await shoot();
  assert.ok(result.ok, result.reason);
  assert.deepEqual(calls[0].input.messages[0].content, [{ image: png }, { image: second }, { text: result.photo.prompt }]);
  assert.match((await invoke('photoRegen', { id: result.photo.id })).reason, /冷却/);
  assert.equal(calls.length, 1);
});

test('整理时写入中断保留旧档，第一张丢失不冒用第二张，新增同名素材互不覆盖', async t => {
  const { world, invoke, item, partner, shoot, calls } = await setup(t);
  const args = { category: 'outfits', slot: 'glasses', name: 'Glasses', appearance: '黑色镜架', imageDataUrls: [png, second] };
  const old = (await invoke('upsert', args)).entry;
  const next = (await invoke('upsert', args)).entry;
  assert.notEqual(old.id, next.id);
  const before = world.library.getForDressing(old.category, old.id);
  assert.throws(() => world.library.upsert({ ...args, id: old.id, imageDataUrls: [second, 'broken'] }));
  assert.deepEqual(world.library.getForDressing(old.category, old.id), before);
  const path = join(world.library.rootDir, old.category, old.id, old.images[0]);
  unlinkSync(path);
  const missing = item(old.category, old.id);
  assert.match((await shoot({ items: [partner, missing] })).reason, /缺少参考图/);
  assert.equal((await invoke('delete', { category: old.category, id: old.id, version: before.version })).ok, false);
  assert.equal(calls.length, 0);
});

test('多图编辑与内置组合模块，后端拒图绝不降级或重试', async t => {
  const { dir, world, shoot, control, calls } = await setup(t);
  world.cfg.imageModel = 'gpt-image-1';
  world.cfg.imageCast = '错误同名身份';
  writeFileSync(join(dir, 'life-prompt-modules.json'), JSON.stringify({
    ...defaultLifeModuleDocument(), enabled: true, strategy: 'combined',
  }));
  for (const status of [400, 404, 500, 200]) {
    control.status = status;
    const requestId = randomUUID();
    const result = await shoot({ requestId });
    assert.equal(result.ok, status === 200);
    if (status !== 200) {
      assert.match(result.reason, /未自动重试/);
      assert.match((await shoot({ requestId })).reason, /已提交/);
    }
    else assert.ok(result.photo.promptMeta.usedModuleIds.includes('identityCore'));
  }
  assert.equal(calls.length, 4);
  for (const req of calls) {
    assert.equal(req.path, '/images/edits');
    assert.deepEqual(req.image, [png, second]);
    assert.match(req.prompt, /参考图2 · 腕饰.*青花瓷表盘/);
    assert.doesNotMatch(req.prompt, /错误同名身份|居家服|错误的银表/);
  }
  assert.equal(world.photoBook.list().length, 1);
});

test('外部中心按真实发布策略约束，模板遗漏参考说明必须拍前拦截', async t => {
  const { dir, world, shoot, calls } = await setup(t);
  const root = join(dir, 'journey-prompt-editor', 'v2');
  const pointer = JSON.parse(readFileSync(new URL('./fixtures/ipc1/active.json', import.meta.url)));
  const doc = JSON.parse(readFileSync(new URL('./fixtures/ipc1/' + pointer.file, import.meta.url)));
  const profile = doc.document.profiles.find(p => p.id === 'life-photo');
  const publish = () => {
    const bytes = JSON.stringify(doc);
    writeFileSync(join(root, pointer.file), bytes);
    writeFileSync(join(root, 'active.json'), JSON.stringify({
      ...pointer, sha256: createHash('sha256').update(bytes).digest('hex'),
    }));
  };
  mkdirSync(join(root, 'published'), { recursive: true });
  world.cfg.imagePromptSource = 'center';
  publish();
  assert.match((await shoot()).reason, /正向模板/);
  profile.modules.find(m => m.id === 'scene').prompt = 'Room: {{life.room}}. {{reference.notes}}';
  profile.referencePolicy.outfit = 'none';
  publish();
  assert.match((await shoot()).reason, /禁止携带服饰/);
  profile.referencePolicy.outfit = 'auto';
  profile.referencePolicy.maxImages = 1;
  publish();
  assert.match((await shoot()).reason, /最多 1 张/);
  profile.referencePolicy.maxImages = 2;
  publish();
  assert.equal(calls.length, 0);
  const shot = await shoot();
  assert.ok(shot.ok, shot.reason);
  assert.equal(calls.length, 1);
  assert.equal(shot.photo.promptMeta.mode, 'center');
  assert.equal(calls[0].prompt, shot.photo.prompt);
  assert.match(calls[0].prompt, /Room:.*参考图2 · 腕饰.*青花瓷表盘/);
  assert.deepEqual(calls[0].image, [png, second]);
  profile.referencePolicy.character = 'none';
  publish();
  assert.equal((await world.regenLifePhoto(shot.photo.id, 'recorded')).ok, false);
  assert.equal(calls.length, 1);
});
