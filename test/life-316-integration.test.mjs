import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import life from 'coopani-world-life';
import pkg from '../package.json' with { type: 'json' };
import { png } from './life-243-fixture.mjs';

test('包入口共用换装、图纸和学院快照，开关、节律与重启互不覆盖', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-15T10:00:00+08:00') });
  const dataDir = mkdtempSync(join(tmpdir(), 'life-316-'));
  const cfg = { ...life.defaults(), enabled: true, weatherMode: 'builtin', hubUrl: '', townUrl: '' };
  const create = () => life.create({ cfg, dataDir, botName: '小鱼' });
  let world = create();
  t.after(async () => {
    await world.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, store: {},
    drainPendingEvents: async () => [], pushEvent: async e => e,
  };
  const panel = (method, args, id = 'extensions') => world.webUi().invoke(id, method, args ? [args] : []);
  const tool = (name, args) => world.tools().find(x => x.name === name).handler(args);
  assert.equal(pkg.main, pkg.exports['.']);
  assert.equal(pkg.cortico.webUiClient, `web/panel-${pkg.version}-95b4b7d1fc59.js`);
  const { default: ui } = await import(new URL('../' + pkg.cortico.webUiClient, import.meta.url));
  for (const { id } of world.webUi().panels) assert.equal(typeof ui.panels[id].mount, 'function', id);
  await world.start(host);
  assert.equal(cfg.dlcCareerAcademyEnabled, false);
  const character = { category: 'characters', id: 'blue', name: '海蓝', imageDataUrls: [png] };
  const ref = await panel('upsert', character, 'library');
  const { category, id, name, version } = ref.entries.find(e => e.id === character.id);
  const look = await panel('saveDressingSet', { name: '海风', items: [{ category, id, name, version }], omitted: [] });
  assert.ok(look.ok, look.reason);
  const design = {
    name: '稻香饭', note: '清爽', track: 'kitchen', station: 'kitchen', subCategory: 'main_meal',
    mainMaterial: { itemId: 'rice', minQuality: 'common' }, subMaterials: [],
    craftTier: 'plain', portable: false, allocations: { decay_resist: 2 },
  };
  const saved = await panel('blueprintSave', design, 'workshop');
  assert.ok(saved.ok, saved.reason);
  const check = (snap, enabled) => {
    assert.equal(snap.version, pkg.version);
    assert.deepEqual(snap.dressingSets.sets, look.sets);
    assert.deepEqual(snap.workshop.blueprints.rows[0].design, saved.blueprints.rows[0].design);
    assert.equal(!!snap.careerAcademySnapshot?.enabled, enabled);
    assert.equal(world.tools().length, enabled ? 22 : 20);
  };
  check(await panel('setRhythmMode', { mode: 'off' }), false);
  check(await panel('toggleDlcCareerAcademy', { enabled: true }), true);
  assert.match((await tool('life_cook', { action: 'menu', recipe: '自创图纸' })).text, /稻香饭/);
  const buy = () => tool('life_career', { action: 'equip_tools', major: 'craft', tools: ['tool-craft-effort-t1'] });
  assert.match((await buy()).text, /实付 ¥90/);
  const own = world.state.money.ownCash;
  check(await panel('toggleDlcCareerAcademy', { enabled: false }), false);
  await world.stop();
  world = create();
  await world.start(host);
  check(await panel('snapshot'), false);
  check(await panel('toggleDlcCareerAcademy', { enabled: true }), true);
  assert.ok((await buy()).ok);
  assert.equal(world.state.money.ownCash, own);
});
