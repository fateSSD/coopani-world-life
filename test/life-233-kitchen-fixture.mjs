import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

export const DRINK = 'fest_nye_twelve_grapes';
export const SOBA = 'fest_nye_toshikoshi_soba';

export function pantryForDrink() {
  return [
    ['grape', '巨峰紫葡萄', 'fruit', 5, 'home-grown'],
    ['mint', '清凉薄荷', 'herb', 4, 'home-grown', 'fine', '精品'],
    ['honey', '百花蜜', 'herb', 2, 'town-buy', 'common', '普通'],
  ].map(([itemId, name, kind, unitCost, origin, quality, qualityLabel]) => ({
    id: 'batch-' + itemId, itemId, name, kind, unitCost, origin, qty: 1,
    ...(quality ? { quality, qualityLabel } : {}), acquiredAt: '2026-12-26T02:00:00Z',
  }));
}

// 每个实例有独立上级目录，连同宿主会话探测路径一并隔离。
export async function openKitchen(day, { stocked = false, timezone = 'Asia/Shanghai', cfg = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'life-233-'));
  const dataDir = join(root, 'data');
  mkdirSync(dataDir);
  const now = new Date(day.includes('T') ? day : day + 'T12:00:00+08:00');
  writeFileSync(join(dataDir, 'journey-public.json'), JSON.stringify({
    phase: 'home', updatedAt: now.toISOString(), clock: { worldNow: now.toISOString(), speed: 1 },
    city: { name: '兰州', id: 'lanzhou', timezone },
  }));
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, hubUrl: '', townUrl: '', weatherMode: 'builtin',
      updateNoticeEnabled: false, dlcEstateEnabled: false, ...cfg,
    },
    dataDir, botName: '测试鱼', now: () => new Date(now), rnd: () => 0.25,
  });
  const deferred = [];
  const close = async () => {
    try { await world.stop(); } finally { rmSync(root, { recursive: true, force: true }); }
  };
  try {
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {}, drainPendingEvents: async () => [], pushEvent: async (e) => e,
      pushDeferred(item) { deferred.push(item); },
    });
    Object.assign(world.state.money, { cash: 900, ownCash: 400, allowanceCash: 500 });
    Object.assign(world.state.vitals, { food: 45, energy: 90, fun: 60, clean: 80, social: 70 });
    world.state.pantry = stocked ? pantryForDrink() : [];
    const snapshot = (panel = 'career', args = []) => world.webUi().invoke(panel, 'snapshot', args);
    const call = async (args) => (await world.tools().find((t) => t.name === 'life_cook').handler(args)).text;
    return { world, now, deferred, snapshot, call, close };
  } catch (e) {
    await close();
    throw e;
  }
}
