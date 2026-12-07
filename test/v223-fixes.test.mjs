/**
 * v2.2.3 回归：睡眠前缀开关「关了还照样带前缀」。
 *
 * 用户实测（2026-12-07）：`worlds.life.sleepPrefix` 已关，桌宠仍回
 * `[💤 睡眠中 · 约 06:40 醒] 不知道呀…睡着了谁知道呢`。
 *
 * 根因不是开关没生效，是**模板一直递在她眼前**：
 *   ① `ENV_PROMPT.md` 里写死 `[💤 睡眠中 · 约 HH:mm 醒]`，条件句夹在长句中间；
 *   ② `life.state` 关掉分支还留着一个 `**【睡眠中 · 约 HH:mm 醒…】**` 方头括号成品句；
 *   ③ `life_status` 同样留着 `在睡【睡眠中 · 约 HH:mm 醒】`。
 * 三处一凑，模型抄的是格式，不是条件。**关掉的开关必须连模板一起收走。**
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyAct } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

const PREFIX = /\[💤/;
const SLEEPY_PHRASE = /睡眠中\s*·\s*约/;

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'life-v223-'));
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function bootWorld(sleepPrefix) {
  const dir = mkDir();
  const tSleep = new Date('2026-12-07T23:30:00+08:00');
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, sleepPrefix },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => tSleep,
  });
  await w.start(makeHost());
  assert.equal(applyAct(w.state, 'sleep', tSleep).ok, true, '应当能睡下');
  w.state.money.cash = 2000;
  w.state.money.ownCash = 2000;
  return { w, dir, tSleep };
}

test('v2.2.3 #1：ENV_PROMPT 里不许再写死前缀模板，只留按开关渲染的变量', () => {
  const txt = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.match(txt, /\{\{life\.sleepRule\}\}/, '常驻提示必须靠 {{life.sleepRule}} 按开关渲染');
  assert.doesNotMatch(txt, /💤/, '关掉开关后模板也不能还挂在常驻提示里');
  assert.match(txt, /睡眠/, '睡眠规则本身不能一起删掉');
});

test('v2.2.3 #2：开关开着——前缀在变量、状态、life_status 里都齐', async () => {
  const { w, dir } = await bootWorld(true);
  try {
    const vars = w.envPromptVars();
    assert.match(String(vars['life.sleepRule']), PREFIX);
    assert.match(String(vars['life.sleepRule']), /最开头/);
    assert.match(String(vars['life.state']), PREFIX);
    const st = await w.tools().find((t) => t.name === 'life_status').handler({});
    assert.match(st.text, PREFIX);
    assert.match(st.text, SLEEPY_PHRASE);
  } finally {
    await w.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2.2.3 #3：开关关掉——变量/状态/life_status/拒绝语里一个字都不许露', async () => {
  const { w, dir } = await bootWorld(false);
  try {
    const vars = w.envPromptVars();
    assert.doesNotMatch(String(vars['life.sleepRule']), /💤/);
    assert.doesNotMatch(String(vars['life.sleepRule']), SLEEPY_PHRASE);
    assert.match(String(vars['life.sleepRule']), /不要加任何前缀/);

    assert.doesNotMatch(String(vars['life.state']), /💤/);
    assert.doesNotMatch(String(vars['life.state']), SLEEPY_PHRASE, 'life.state 里不许再摆方头括号成品句');
    assert.match(String(vars['life.state']), /正在睡觉/);

    const st = await w.tools().find((t) => t.name === 'life_status').handler({});
    assert.doesNotMatch(st.text, /💤/);
    assert.doesNotMatch(st.text, SLEEPY_PHRASE, 'life_status 也不许给可照抄的前缀形状');
    assert.match(st.text, /正在睡/);

    // 工具出境口（text / reason 两个字段都要干净）
    const probes = [
      ['life_work', {}],
      ['life_act', { kind: 'cook' }],
      ['life_move', { tier: 'old' }],
      ['life_visit', { who: '小银鱼' }],
      ['life_cook', { action: 'cook', dish: '烤红薯' }],
      ['life_loan', { action: 'borrow', product: 'growth', amount: 100 }],
    ];
    for (const [name, args] of probes) {
      const tool = w.tools().find((t) => t.name === name);
      if (!tool) continue;
      const r = await tool.handler(args);
      const dump = JSON.stringify(r ?? {});
      assert.doesNotMatch(dump, /💤/, `${name} 的输出里还带着前缀模板`);
      assert.doesNotMatch(dump, /状态前缀/, `${name} 的输出里还带着「状态前缀」字样`);
    }
  } finally {
    await w.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
