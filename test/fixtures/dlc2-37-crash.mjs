/**
 * 真实子进程崩溃注入：Life 普通补款 store.save() 成功（含 pendingReceiptRecords）
 * 但 receipts/<pendingId>.json 尚未写出时 process.exit(1)。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../../src/config.ts';
import { LifeWorld } from '../../src/world.ts';

const dir = process.argv[2];
const id = process.argv[3] || 'crash-proc-50';
if (!dir) {
  console.error('usage: dlc2-37-crash.mjs <dataDir> [ticketId]');
  process.exit(2);
}
const now = new Date('2026-12-10T10:00:00+08:00');
const world = new LifeWorld({
  cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
  dataDir: dir,
  botName: '大肥鱼',
  now: () => now,
});
await world.start({
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  pushDeferred: () => {},
  store: {},
  drainPendingEvents: async () => [],
});
world.state.money.ownCash = 1000;
world.state.money.allowanceCash = 0;
world.state.money.cash = 1000;
mkdirSync(join(dir, 'life-pending'), { recursive: true });
writeFileSync(join(dir, 'life-pending', `${id}.json`), JSON.stringify({
  id, source: 'journey', kind: 'travel_basic', scope: 'own_only',
  amount: 50, note: '换房补差 50（真实子进程崩溃注入）',
  stayKey: 'stay-proc', changeVersion: 3, nightDateKeys: ['2026-12-06', '2026-12-07'],
}), 'utf8');

const realSave = world.store.save.bind(world.store);
let armed = true;
world.store.save = (s) => {
  realSave(s);
  if (armed && s.pendingReceiptRecords && s.pendingReceiptRecords[id]) {
    armed = false;
    process.exit(1);
  }
};
const tool = world.tools().find((t) => t.name === 'life_status');
await tool.handler({});
// 若没有触发崩溃，以非 0 退出方便断言
process.exit(3);
