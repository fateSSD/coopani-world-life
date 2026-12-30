/**
 * 三期职业拓展 DLC · 阶段 3 回归：UI V2 只读卡片 + 12 组纯中文词典 + 4 个「？」帮助 + 官方区开关。
 */
import test from 'node:test';
import { assertScheduleSnapshot } from './fixtures/schedule-contract.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { freshDlcCareerState } from '../src/dlc-career-types.ts';
import { startCareerShift } from '../src/dlc-career-engine.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = new Date(2026, 11, 25, 10, 0, 0);
const FORBIDDEN = /她|\b(she|her|hers)\b|芦花塘|🪙/i;
/** 裸英文枚举 / id：卡片文案只允许纯中文与数字符号 */
const ASCII_WORD = /[A-Za-z]/;
/** 生活决策遥控 RPC（面板绝不允许出现） */
const REMOTE_RPC = /ctx\.invoke\(\s*['"](?!snapshot|toggleDlc)[a-z_]*(enroll|exam|shift|overtime|leave|equip|part_time|partTime|buy_supply|self_study|selfStudy)[a-z_]*['"]/i;
const DLC3_IDS = ['dlc_career_school', 'dlc_career_tools_leave', 'dlc_career_shift'];
const panelUrl = (tag) => `../web/panel-3.17.1-cdcaefce3fb7.js?dlc3s3=${tag}=${Date.now()}`;
const sha1 = (s) => createHash('sha1').update(s).digest('hex');

const lf = (s) => s.replace(/\r\n/g, '\n');
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const textOf = (v) => JSON.stringify(v);

async function mkWorld(enabled) {
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc3-s3-'));
  const host = {
    pushed: [], deferred: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e, opts) => { const env = { ...e, opts }; host.pushed.push(env); return env; },
    pushDeferred: (e, opts) => { host.deferred.push({ ...e, opts }); },
  };
  let clock = T0;
  const persisted = [];
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', dlcCareerAcademyEnabled: enabled },
    dataDir: dir, botName: '大肥鱼', now: () => clock,
    persist: (patch) => { persisted.push(patch); },
  });
  await world.start(host);
  return { world, host, dir, persisted, setClock: (d) => { clock = d; } };
}

/** 富档案：在读 1 门、毕业证 2 张、1 项宽限资格、已购工具、2 条结算、今日兼职完成 1 单。 */
function seedRichState(world) {
  const nowMs = T0.getTime();
  const s = world.state;
  s.money.ownCash = 5000;
  s.money.cash = 5000;
  s.vitals.energy = 100;
  s.job.days = 40.25;
  const c = s.dlcCareer = freshDlcCareerState(nowMs);
  c.school.enrollments.push({ enrollmentId: 'e1', major: 'craft', tier: 'research', lessonsDone: 1, enrolledAtMs: nowMs - DAY, expiresAtMs: nowMs + 10 * DAY, viaPlacement: true });
  c.school.diplomas = { cooking: ['basic', 'professional'] };
  c.certs = {
    craft: { status: 'formal', level: 'mid', obtainedAtMs: nowMs - 5 * DAY, expiresAtMs: nowMs + 20 * DAY, retakesLeft: 0 },
    photo: { status: 'grace', level: 'senior', obtainedAtMs: nowMs - 40 * DAY, expiresAtMs: nowMs + 3 * DAY, retakesLeft: 2 },
  };
  c.domainWorkdays.craft = 12.34;
  c.partTimeWorkdays = 3.5;
  c.fatigue.byMajor.craft = 45.6;
  c.tools = { bridgeOwned: true, ownedIds: ['tool-photo-time-t2', 'tool-craft-quality-t1'], equippedByMajor: { photo: ['tool-photo-time-t2'] } };
  c.partTime = { dateKey: '2026-12-25', completedIds: ['pt-photo-id'], activeOffer: null };
  c.history = [
    { id: 'h1', dateKey: '2026-12-24', major: 'craft', shiftId: 'craft-typical-normal', shiftName: '独立改衣与日常定制修补', mode: 'normal', endMode: 'finish', grade: 'masterpiece', basePay: 330, extraBonus: 10, allowance: 35, overtimePay: 0, cycleBonus: 0, materialCost: 16, netPay: 359.4, settledAtMs: nowMs - DAY },
    { id: 'h2', dateKey: '2026-12-25', major: 'craft', shiftId: 'craft-core-duty', shiftName: '定制工坊交付驻点值守', mode: 'duty', endMode: 'cancel', grade: 'defect', basePay: 455, extraBonus: 0, allowance: 0, overtimePay: 0, cycleBonus: 0, materialCost: 24, netPay: 40.5, settledAtMs: nowMs - MIN },
  ];
  const started = startCareerShift(s, 'craft', 'craft-typical-duty', T0);
  assert.equal(started.ok, true, started.reason);
  return c;
}

/** 只取上屏文案（标签 / 值 / 标题 / 说明），不含 JSON 键名；空白压成单个空格 */
const visibleText = (v) => {
  const walk = (x) => {
    if (typeof x === 'string') return x;
    if (Array.isArray(x)) return x.map(walk).join(' ');
    if (x && typeof x === 'object') return ['title', 'badgeText', 'label', 'value', 'text', 'hint', 'what', 'how', 'blocks', 'items'].map((k) => walk(x[k])).join(' ');
    return '';
  };
  return walk(v).split(/\s+/).join(' ').trim();
};
const cardsOf = (snap, slot) => (snap.uiV2.modSlotCards || []).filter((c) => c.slot === slot);

/* --------------------------------------------------------------- 极简 DOM（面板渲染用） --------------------------------------------------------------- */

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {};
      this.style = { cssText: '' }; this.className = ''; this.id = ''; this.hidden = false; this.disabled = false;
      this._text = ''; this.listeners = {}; this.ownerDocument = null;
      this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') { const t = new Node('#text'); t._text = String(n); this.children.push(t); }
        else { n.parentNode = this; this.children.push(n); }
      }
    }
    prepend(...nodes) { this.children.unshift(...nodes); }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    removeEventListener(ev, fn) { this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    fire(ev, e) { for (const fn of this.listeners[ev] || []) fn(e); }
    focus() {}
    querySelector() { return null; }
    querySelectorAll() { return []; }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const docListeners = {};
  const doc = {
    head: new Node('head'), body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById(id) { return findOne(doc.body, (x) => x.id === id) || findOne(doc.head, (x) => x.id === id); },
    addEventListener(ev, fn) { (docListeners[ev] ??= []).push(fn); },
    removeEventListener(ev, fn) { docListeners[ev] = (docListeners[ev] || []).filter((f) => f !== fn); },
    fire(ev, e) { for (const fn of [...(docListeners[ev] || [])]) fn(e); },
    execCommand() { return true; },
  };
  return { doc, Node };
}

function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) { const hit = findOne(ch, pred); if (hit) return hit; }
  return null;
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

const RESTORES = [];
const restoreAll = () => { while (RESTORES.length) RESTORES.pop()(); };

async function mountPanel(panel, snapshot, world, panelName, extra = {}) {
  const { doc } = makeDom();
  const calls = [];
  const root = doc.createElement('div');
  const panelMod = await import(panelUrl(panelName));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    await panelMod.default.panels[panel].mount({
      root, language: 'zh', timeout: () => 0,
      invoke: (method, args) => {
        calls.push([method, args]);
        return method === 'snapshot' ? Promise.resolve(snapshot) : world.panelInvoke(panelName, method, args ?? []);
      },
      ...extra,
    });
    await new Promise((r) => setTimeout(r, 15));
  } catch (e) {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    throw e;
  }
  const restore = () => { globalThis.document = prevDoc; globalThis.window = prevWin; };
  RESTORES.push(restore);
  return { root, doc, calls };
}

/* --------------------------------------------------------------- 1. 红线与结构 --------------------------------------------------------------- */

test('DLC3-3.1 红线：ENV_PROMPT 和 describe.json 冻结城镇版，token-budget 冻结 26 档摘要，顶导零新增', () => {
  assert.equal(sha1(lf(read('ENV_PROMPT.md'))), /* 254 只加城镇静态原则 */ 'b2c06a1193a3319a761e36b8ed9a9a04c3c1d510', 'ENV_PROMPT.md 须与城镇版一致');
  const frozen = assertScheduleSnapshot('describe.json', Buffer.from(read('describe.json')));
  assert.equal(sha1(lf(frozen.toString('utf8'))), 'b6366bcb26e82aeffb32a7f83b3fbb9fd5ecd5f6', '除赠礼照说明外须与城镇版一致');
  const previousPanel = readFileSync(new URL('../web/panel-3.16.0.js', import.meta.url));
  assert.equal(createHash('sha256').update(previousPanel).digest('hex'), previousPanel.includes(13)
    ? 'ba319a7131649d64adaf2129e121b66188eda1fd49449e70c7c382520d7ef167'
    : '6683e81b3de42dbdfb6034a5314d5e3d9635feb491ffbc07ba2dcb7147a7db01');
  const stablePanel = readFileSync(new URL('../web/panel-3.16.1.js', import.meta.url));
  assert.equal(createHash('sha256').update(stablePanel).digest('hex'), stablePanel.includes(13)
    ? 'c1090b457c306b9f62e0a621f4b1f5c82ce5940baaf2e27448f8b5a2c13d8cb6'
    : '6b70f9552658406b3ef8d9b0c98150cb5009cf01d25ab02950b016bc02d39c91');
  assert.equal(sha1(lf(read('test/token-budget.test.mjs'))), '355c0d0c718a379dc21535e4a31cfb1a4fc1acf9', 'token-budget.test.mjs 须与 26 档冻结摘要一致');
  // UiTabId 仍为 7 项；UiModSlotPoint 仅追加 career_academy_extra
  const ui = read('src/ui-v2.ts');
  const tabs = ui.match(/export type UiTabId = ([^;]+);/)[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1));
  assert.deepEqual(tabs, ['now', 'home', 'career', 'growth', 'mail', 'extensions']);
  const slots = ui.match(/export type UiModSlotPoint =([^;]+);/)[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1));
  assert.deepEqual(slots, ['overview_widgets', 'home_room_extra', 'extensions_official', 'ledger_asset_extra', 'career_academy_extra']);
});

test('DLC3-3.2 关闭态：career_academy_extra 0 占位、官方区无摘要卡、快照仅回报开关', async () => {
  const { world, dir } = await mkWorld(false);
  try {
    const snap = await world.panelInvoke('career', 'snapshot', []);
    assert.deepEqual(cardsOf(snap, 'career_academy_extra'), []);
    assert.equal(cardsOf(snap, 'extensions_official').some((c) => c.modId === 'dlc_career_official_summary'), false);
    assert.deepEqual(snap.careerAcademySnapshot, { enabled: false });
    // 面板关闭态渲染：职业页 0 个 career_academy_extra 节点，官方区只有未启用开关卡
    const career = await mountPanel('career', snap, world, 'career');
    assert.equal(findAll(career.root, (n) => n.attrs['data-mod-slot'] === 'career_academy_extra').length, 0);
    const ext = await mountPanel('extensions', snap, world, 'extensions', { initialSubTab: 'official' });
    const card = findOne(ext.root, (n) => n.attrs['data-dlc3-career-card'] === '1');
    assert.ok(card, '官方区必须始终展示三期开关卡');
    assert.match(card.textContent, /三期职业学院扩展包（官方生态包）/);
    assert.match(card.textContent, /未启用/);
    assert.equal(findAll(card, (n) => n.tagName === 'BUTTON').length, 1, '开关卡只有 1 枚可点按钮');
    assert.equal(findAll(ext.root, (n) => n.attrs['data-mod-slot'] === 'extensions_official').length, 0);
  } finally {
    restoreAll();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DLC3-3.3 开启态：3 + 1 张卡片齐全、全部 readOnly、纯中文零禁词', async () => {
  const { world, dir } = await mkWorld(true);
  try {
    seedRichState(world);
    const snap = await world.panelInvoke('career', 'snapshot', []);
    const extra = cardsOf(snap, 'career_academy_extra');
    assert.deepEqual(extra.map((c) => c.modId), DLC3_IDS);
    assert.deepEqual(extra.map((c) => c.order), [1, 2, 3]);
    const official = cardsOf(snap, 'extensions_official');
    assert.deepEqual(official.map((c) => c.modId), ['dlc_career_official_summary']);
    for (const card of [...extra, ...official]) assert.equal(card.readOnly, true, `${card.modId} 必须 readOnly`);
    const all = visibleText([...extra, ...official]);
    assert.doesNotMatch(all, ASCII_WORD, '卡片文案不得出现任何英文');
    assert.doesNotMatch(all, FORBIDDEN);
    // 内容抽查：阶梯 / 资格 / 品质 / 结清方式全部走中文
    const school = visibleText(extra[0]);
    assert.match(school, /手作高级研修院 · 已修 1\/2 课时/);
    assert.match(school, /手作资格 中级正式有效/);
    assert.match(school, /影像资格 高级复核宽限期/);
    assert.match(school, /烹饪启蒙级、烹饪专业级/);
    assert.match(school, /今天：/);
    const tools = visibleText(extra[1]);
    assert.match(tools, /通用工龄 40\.3 天/);
    assert.match(tools, /已拥有（全专业双槽）/);
    assert.match(tools, /影像启用工具 双卡高速联机导入盒/);
    assert.match(tools, /本月带薪休整/);
    const shift = visibleText(extra[2]);
    assert.match(shift, /街坊缝补服务点值守/);
    assert.match(shift, /值守班 · 进行中/);
    assert.match(shift, /独立改衣与日常定制修补 · 一般班 · 正常结清 · 臻品 底薪 ¥330/);
    assert.match(shift, /定制工坊交付驻点值守 · 值守班 · 取消早退 · 次品/);
    assert.match(shift, /今日已完成兼职 1 单/);
    assert.match(shift, /今日出工 已出工/);
    assert.match(visibleText(official[0]), /在读课程 1 门/);
    assert.match(visibleText(official[0]), /有效执业资格 2 项/);
    // 只读快照只含展示数据
    const cs = snap.careerAcademySnapshot;
    assert.equal(cs.enabled, true);
    assert.equal(cs.enrollments, 1);
    assert.equal(cs.certs, 2);
    assert.ok(cs.recommendedActions.length >= 1 && cs.recommendedActions.length <= 2);
    assert.doesNotMatch(textOf(cs), FORBIDDEN);
    assert.doesNotMatch(visibleText(cs), ASCII_WORD);
  } finally {
    restoreAll();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DLC3-3.4 开启但空档案：卡片齐全且不出现 NaN / undefined', async () => {
  const { world, dir } = await mkWorld(true);
  try {
    const snap = await world.panelInvoke('career', 'snapshot', []);
    const dlcCards = snap.uiV2.modSlotCards.filter((c) => c.modId.startsWith('dlc_career_'));
    assert.equal(dlcCards.length, 4);
    const all = visibleText(dlcCards);
    assert.doesNotMatch(all, /NaN|undefined|null/);
    assert.doesNotMatch(all, ASCII_WORD);
  } finally {
    restoreAll();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* --------------------------------------------------------------- 2. 开关热切与停表顺延 --------------------------------------------------------------- */

test('DLC3-3.5 toggleDlcCareerAcademy 热开热关：停表释放租约 / 重开顺延并恢复租约；持久化配置并推送摘要', async () => {
  const { world, dir, host, persisted, setClock } = await mkWorld(true);
  try {
    const c = seedRichState(world);
    const enrollExp = c.school.enrollments[0].expiresAtMs;
    const certExp = c.certs.photo.expiresAtMs;
    const shiftEnd = c.activeShift.baseEndsAtMs;
    assert.equal(world.state.busyLease?.kind, 'dlc_career_shift');

    const deferredBase = host.deferred.length;
    // 关闭：停表、释放三期租约、关闭态零卡片
    const off = await world.panelInvoke('extensions', 'toggleDlcCareerAcademy', [{ enabled: false }]);
    assert.equal(off.ok, true);
    assert.equal(off.enabled, false);
    assert.equal(world.cfg.dlcCareerAcademyEnabled, false);
    assert.deepEqual(persisted.at(-1), { dlcCareerAcademyEnabled: false });
    const pausedMs = world.state.dlcCareer.pausedAtMs;
    assert.equal(pausedMs, T0.getTime());
    assert.equal(world.state.busyLease ?? null, null, '关闭即释放三期忙占租约');
    assert.deepEqual(off.uiV2.modSlotCards.filter((x) => x.slot === 'career_academy_extra'), []);
    assert.deepEqual(off.careerAcademySnapshot, { enabled: false });
    assert.equal(host.deferred.length, deferredBase, '关闭态不推送摘要');

    // 停机 30 分钟后重开：学籍 / 证书 / 当班整体顺延，当班租约补回
    setClock(new Date(T0.getTime() + 30 * MIN));
    const on = await world.panelInvoke('extensions', 'toggleDlcCareerAcademy', [{ enabled: true }]);
    assert.equal(on.ok, true);
    assert.equal(on.enabled, true);
    assert.equal(world.cfg.dlcCareerAcademyEnabled, true);
    assert.deepEqual(persisted.at(-1), { dlcCareerAcademyEnabled: true });
    assert.equal(world.state.dlcCareer.pausedAtMs, null);
    assert.equal(c.school.enrollments[0].expiresAtMs, enrollExp + 30 * MIN);
    assert.equal(c.certs.photo.expiresAtMs, certExp + 30 * MIN);
    assert.equal(c.activeShift.baseEndsAtMs, shiftEnd + 30 * MIN);
    assert.equal(world.state.busyLease?.kind, 'dlc_career_shift', '重开补回进行中的正式班租约');
    assert.equal(host.deferred.length, deferredBase + 1, '重开推送 1 条三期摘要');
    assert.equal(host.deferred.at(-1).opts?.trigger ?? host.deferred.at(-1).trigger, 'piggyback');
    assert.equal(cardsOf(on, 'career_academy_extra').length, 3);
    // 资产不清空
    assert.equal(c.tools.ownedIds.length, 2);
    assert.equal(c.school.diplomas.cooking.length, 2);
  } finally {
    restoreAll();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* --------------------------------------------------------------- 3. 面板：词典 / 帮助 / 零遥控 --------------------------------------------------------------- */

test('DLC3-3.6 12 组词典冻结且纯中文、覆盖引擎全部枚举；4 个帮助主题纯中文零「她」', async () => {
  const panelMod = await import(panelUrl('dict'));
  const maps = {
    DLC3_SCHOOL_TIER_LABEL_MAP: ['basic', 'hobby', 'professional', 'research'],
    DLC3_CERT_STATUS_LABEL_MAP: ['formal', 'grace', 'unlicensed'],
    DLC3_CERT_LEVEL_LABEL_MAP: ['junior', 'mid', 'senior'],
    DLC3_SHIFT_TIER_LABEL_MAP: ['unlicensed_odd', 'unlicensed_skilled', 'assist', 'typical', 'core'],
    DLC3_SHIFT_MODE_LABEL_MAP: ['normal', 'duty', 'intense'],
    DLC3_LEASE_MODE_LABEL_MAP: ['exclusive', 'duty-break'],
    DLC3_WORKDAY_LEDGER_LABEL_MAP: ['general', 'domain', 'partTime'],
    DLC3_QUALITY_LABEL_MAP: ['defect', 'qualified', 'good', 'fine', 'masterpiece'],
    DLC3_TOOL_AXIS_LABEL_MAP: ['time', 'effort', 'quality', 'stability'],
    DLC3_TOOL_TIER_LABEL_MAP: ['t1', 't2', 'bridge'],
    DLC3_SHIFT_END_LABEL_MAP: ['finish', 'cancel'],
    DLC3_MAJOR_LABEL_MAP: ['craft', 'cooking', 'writing', 'photo', 'arts', 'social', 'admin', 'labor', 'driving', 'coding'],
  };
  assert.equal(Object.keys(maps).length, 12);
  for (const [name, keys] of Object.entries(maps)) {
    const map = panelMod[name];
    assert.ok(map, `${name} 必须导出`);
    assert.equal(Object.isFrozen(map), true, `${name} 必须冻结`);
    assert.deepEqual(Object.keys(map), keys, `${name} 键集`);
    for (const v of Object.values(map)) {
      assert.doesNotMatch(v, ASCII_WORD, `${name}: ${v}`);
      assert.doesNotMatch(v, FORBIDDEN, `${name}: ${v}`);
    }
  }
  const { MOD_SLOT_HELP_KEY, HELP_TOPICS } = panelMod;
  assert.deepEqual(DLC3_IDS.map((id) => MOD_SLOT_HELP_KEY[id]), ['career_academy_school', 'career_academy_tools_leave', 'career_academy_shift']);
  assert.equal(MOD_SLOT_HELP_KEY.dlc_career_official_summary, 'dlc3_career_official');
  for (const key of ['career_academy_school', 'career_academy_tools_leave', 'career_academy_shift', 'dlc3_career_official']) {
    const topic = HELP_TOPICS[key];
    assert.ok(topic && topic.title && topic.what && topic.how.length >= 3, `${key} 帮助主题`);
    assert.doesNotMatch(textOf(topic), FORBIDDEN, `${key} 帮助全文零禁词`);
    assert.doesNotMatch(visibleText(topic), ASCII_WORD, `${key} 帮助全文纯中文`);
  }
});

test('DLC3-3.7 面板渲染：3 张卡片带「？」帮助、零业务按钮；官方区仅 1 枚开关；帮助弹窗可经遮罩 / 关闭 / Esc 关闭', async () => {
  const { world, dir } = await mkWorld(true);
  try {
    seedRichState(world);
    const snap = await world.panelInvoke('career', 'snapshot', []);

    // 职业页：三期卡片本身零业务按钮，右上角汇总 ? 抽屉保留 3 词条可查
    const career = await mountPanel('career', snap, world, 'career');
    const nodes = findAll(career.root, (n) => n.attrs['data-mod-slot'] === 'career_academy_extra');
    assert.equal(nodes.length, 3, '开启态渲染 3 张三期卡片');
    const slotWrap = nodes[0].parentNode;
    assert.equal(findAll(slotWrap, (n) => n.tagName === 'BUTTON').length, 0, '三期卡片区零业务按钮');
    assert.equal(findAll(slotWrap, node => node.attrs['data-shift-group'] !== undefined).length, 4);
    assert.equal(findAll(slotWrap, node => node.attrs['data-risk'] !== undefined).length, 32);
    assert.match(slotWrap.textContent, /预计净得/);
    assert.match(slotWrap.textContent, /优惠已结束/);
    const visible = slotWrap.textContent;
    assert.match(visible, /专业学院与执业考场/);
    assert.doesNotMatch(visible, ASCII_WORD, '上屏文本零裸英文枚举');
    assert.doesNotMatch(visible, FORBIDDEN);

    const careerDrawerTrigger = findOne(career.root, (n) => n.attrs['data-help-drawer-trigger'] === 'career_jobs');
    assert.ok(careerDrawerTrigger, '职业页右上角应有 1 个汇总 ? 抽屉按钮');
    careerDrawerTrigger.click();
    const modal = findOne(career.root, (n) => n.attrs['data-modal-viewer'] === '1');
    assert.equal(modal.hidden, false, '汇总 ? 抽屉应打开');
    assert.equal(modal.attrs['data-help-drawer'], 'career_jobs');
    // 逐一点开目录项：展示纯中文 title + what + how
    for (const key of ['career_academy_school', 'career_academy_tools_leave', 'career_academy_shift']) {
      const dirItem = findOne(modal, (n) => n.attrs['data-help-dir-item'] === key);
      assert.ok(dirItem, `抽屉目录应包含 ${key}`);
      dirItem.click();
      const topic = (await import(panelUrl('topic'))).HELP_TOPICS[key];
      assert.ok(modal.textContent.includes(topic.title));
      assert.ok(modal.textContent.includes(topic.what));
      for (const line of topic.how) assert.ok(modal.textContent.includes(line), `${key} 缺少说明行`);
      const detailNode = findOne(modal, (n) => n.attrs['data-help-modal-key'] === key);
      assert.ok(detailNode);
      assert.doesNotMatch(detailNode.textContent, FORBIDDEN);
    }
    // 关闭方式 1：Esc；关闭方式 2：点遮罩；关闭方式 3：关闭按钮
    career.doc.fire('keydown', { key: 'Escape', preventDefault() {} });
    assert.equal(modal.hidden, true, 'Esc 应关闭');
    careerDrawerTrigger.click();
    assert.equal(modal.hidden, false);
    modal.click();
    assert.equal(modal.hidden, true, '点遮罩应关闭');
    careerDrawerTrigger.click();
    assert.equal(modal.hidden, false);
    findAll(modal, (n) => n.tagName === 'BUTTON' && n.textContent.includes('关闭'))[0].click();
    assert.equal(modal.hidden, true, '关闭按钮应关闭');

    // 官方生态区
    const ext = await mountPanel('extensions', snap, world, 'extensions', { initialSubTab: 'official' });
    const card = findOne(ext.root, (n) => n.attrs['data-dlc3-career-card'] === '1');
    assert.ok(card);
    assert.match(card.textContent, /已启用/);
    assert.match(card.textContent, /在读课程 1 门/);
    assert.equal(findAll(card, (n) => n.tagName === 'BUTTON').length, 1, '官方区三期卡仅 1 枚开关按钮');
    const extDrawerTrigger = findOne(ext.root, (n) => n.attrs['data-help-drawer-trigger'] === 'ext_official');
    assert.ok(extDrawerTrigger, '官方生态区右上角应有汇总 ? 抽屉按钮');
    extDrawerTrigger.click();
    const extModal = findOne(ext.root, (n) => n.attrs['data-modal-viewer'] === '1');
    assert.ok(findOne(extModal, (n) => n.attrs['data-help-dir-item'] === 'dlc3_career_official'), '抽屉目录包含 dlc3_career_official');
    extModal.click();
    const summary = findAll(ext.root, (n) => n.attrs['data-mod-slot'] === 'extensions_official');
    assert.equal(summary.length, 1, '保留 extensions_official 插槽并渲染 1 张摘要卡');
    assert.equal(findAll(summary[0].parentNode, (n) => n.tagName === 'BUTTON').length, 0, '摘要卡零按钮');
    assert.doesNotMatch(card.textContent, FORBIDDEN);
    // 点开关 → 调 toggleDlcCareerAcademy
    const before = ext.calls.length;
    findAll(card, (n) => n.tagName === 'BUTTON')[0].click();
    await new Promise((r) => setTimeout(r, 15));
    const toggleCalls = ext.calls.slice(before).filter(([m]) => m !== 'snapshot');
    assert.deepEqual(toggleCalls, [['toggleDlcCareerAcademy', [{ enabled: false }]]]);
    assert.equal(world.cfg.dlcCareerAcademyEnabled, false);
    assert.match(findOne(ext.root, (n) => n.attrs['data-dlc3-career-card'] === '1').textContent, /未启用/);
  } finally {
    restoreAll();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DLC3-3.8 零生活决策遥控：面板与服务端都不存在报名 / 报考 / 开班 / 续班 / 早退 / 休假 / 购工具 RPC', async () => {
  const panelSrc = read('web/panel-3.17.1-cdcaefce3fb7.js');
  assert.doesNotMatch(panelSrc, REMOTE_RPC);
  assert.deepEqual([...panelSrc.matchAll(/ctx\.invoke\(\s*'([A-Za-z]+)'/g)].map((m) => m[1]).filter((m) => /career/i.test(m)), ['toggleDlcCareerAcademy']);
  const worldSrc = read('src/world.ts');
  // 三期面板入口只有两处：官方区开关 + 只读快照；只读快照与卡片只读状态，不调用任何写引擎
  assert.deepEqual([...worldSrc.matchAll(/method === '((?:toggle|career)[A-Za-z]*Career[A-Za-z]*)'/g)].map((m) => m[1]), ['toggleDlcCareerAcademy']);
  const readBlock = worldSrc.slice(worldSrc.indexOf('private careerAcademySnapshot('), worldSrc.indexOf('private runStateMutation'));
  assert.doesNotMatch(readBlock, /startCareer|enrollCareer|takeCareerLeave|equipCareerTools|endCareerShift|buyCareerSupply|studyCareerBook|debitWallet|creditWallet/);
  assert.equal(worldSrc.includes("'career_academy_extra'"), true);
});

/* --------------------------------------------------------------- 4. 发布前打磨 --------------------------------------------------------------- */

test('DLC3-3.9 打磨回归：多行说明保留换行、结算逐项拆列、休整日文案、无在读课程零空占位、开关严格布尔', async () => {
  const { world, dir, persisted } = await mkWorld(true);
  try {
    // 结算明细拆列：底薪 / 城邦与毕业证加成 / 津贴 / 加班 / 材料垫资 / 净得，与帮助文案口径一致
    seedRichState(world);
    const snap = await world.panelInvoke('career', 'snapshot', []);
    const shiftCard = cardsOf(snap, 'career_academy_extra')[2];
    assert.match(visibleText(shiftCard), /城邦与毕业证加成 ¥10 · 津贴 ¥35 · 加班 ¥0 · 材料垫资 ¥16 · 净得 ¥359/);
    assert.doesNotMatch(visibleText(shiftCard), ASCII_WORD);

    // 多行说明保留换行；单行说明不加样式
    const career = await mountPanel('career', snap, world, 'career');
    const historyNotes = findAll(career.root, (n) => n.tagName === 'P' && n.textContent.includes('底薪 ¥'));
    assert.equal(historyNotes.length, 1, '结算明细是 1 段多行说明');
    assert.equal(historyNotes[0].style.whiteSpace, 'pre-line');
    const boardNotes = findAll(career.root, (n) => n.tagName === 'P' && n.textContent.includes('今日考场'));
    assert.equal(boardNotes.length, 1);
    const futureFold = findAll(career.root, (n) => n.tagName === 'DETAILS' && n.textContent.includes('查看明后日排期'));
    assert.equal(futureFold.length, 1, '明后日考场应折叠');
    assert.equal(findAll(career.root, (n) => n.tagName === 'P' && n.textContent.includes('只读展示：开班')).length, 0, '重复免责声明已移除');

    // 休整日文案
    world.state.busyLease = null;
    world.state.dlcCareer.activeShift = null;
    world.state.dlcCareer.leave.leaveDays.push('2026-12-25');
    const leaveText = visibleText(cardsOf(await world.panelInvoke('career', 'snapshot', []), 'career_academy_extra')[2]);
    assert.match(leaveText, /今日出工 今日带薪休整/);
    world.state.dlcCareer.leave.leaveDays = [];
    world.state.job.lastAt = '2026-12-25';
    assert.match(visibleText(cardsOf(await world.panelInvoke('career', 'snapshot', []), 'career_academy_extra')[2]), /今日出工 已出工/);

    // 无在读课程时不产空 kv
    world.state.dlcCareer.school.enrollments = [];
    for (const card of cardsOf(await world.panelInvoke('career', 'snapshot', []), 'career_academy_extra')) {
      assert.equal((card.blocks || []).some((b) => b.type === 'kv' && b.items.length === 0), false, `${card.modId} 不应有空 kv`);
    }
    assert.match(visibleText(cardsOf(snap, 'career_academy_extra')[0]), /手作在读课程/);

    // 开关严格布尔：缺参与非布尔都拒绝且不改状态
    const persistBase = persisted.length;
    for (const args of [[{}], [null], [{ enabled: 'true' }], [{ enabled: 1 }], []]) {
      const bad = await world.panelInvoke('extensions', 'toggleDlcCareerAcademy', args);
      assert.equal(bad.ok, false);
      assert.equal(bad.reason, '缺少有效的开关布尔参数');
    }
    assert.equal(persisted.length, persistBase, '拒绝的请求不落配置');
    assert.equal(world.cfg.dlcCareerAcademyEnabled, true);
    assert.equal(world.state.dlcCareer.pausedAtMs, null);
  } finally {
    restoreAll();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
