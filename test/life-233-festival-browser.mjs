/**
 * 真 Chrome，无 ctx.onSelectTab。用本地 playwright-core（可传 PLAYWRIGHT_CORE_ENTRY 入口 URL）
 * 运行本脚本；LIFE_ATLAS_SHOTS 指定留图目录。没有浏览器或依赖时直接报错。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DRINK, openKitchen, pantryForDrink } from './life-233-kitchen-fixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE_ENTRY || 'playwright-core');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const code = readFileSync(new URL('../' + pkg.cortico.webUiClient, import.meta.url), 'utf8');
const shots = process.env.LIFE_ATLAS_SHOTS || mkdtempSync(join(tmpdir(), 'atlas-shots-'));
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  ],
});
let env;
const errors = [];
const calls = [];
const index = '[data-all-fest-recipes]';
const festival = id => '[data-festival-id="' + id + '"]';
const drink = festival('new_years_eve') + ' [data-fest-recipe="' + DRINK + '"]';
async function setDay(day, stocked = false) {
  if (env) await env.close();
  env = await openKitchen(day, { stocked });
}
try {
  await setDay('2026-12-30');
  const page = await browser.newPage({ viewport: { width: 380, height: 800 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') {
      errors.push('非本地请求 ' + url.hostname);
      return route.abort();
    }
    return route.fulfill(url.pathname === '/panel.js'
      ? { contentType: 'text/javascript; charset=utf-8', body: code }
      : { contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;background:var(--paper);font-family:Microsoft YaHei,sans-serif}#host{height:100vh;overflow-y:auto}</style><main id="host"><div id="root"></div></main>' });
  });
  await page.exposeFunction('invokeWorld', async (panel, method, args) => {
    calls.push([panel, method, args]);
    assert.equal(method, 'snapshot');
    return env.snapshot(panel, args);
  });
  await page.goto('http://127.0.0.1/#/provider/world%3Alife/now');
  const mountHost = () => page.evaluate(async () => {
    const { panels } = (await import('/panel.js')).default;
    const root = document.querySelector('#root');
    let dispose;
    let seq = 0;
    const timers = new Map();
    // 按宿主登记的毫秒数推进计时，使用原面板的 20 秒同步及其异步回包路径。
    window.poll = () => {
      const due = [...timers].filter(([, job]) => job.ms === 20000);
      if (due.length !== 1) throw Error('厨房必须恰有一个同步计时器，实际 ' + due.length);
      timers.delete(due[0][0]);
      due[0][1].fn();
    };
    window.mount = async () => {
      const panel = location.hash.split('/')[3].split('?')[0];
      dispose?.();
      root.replaceChildren();
      dispose = await panels[panel].mount({
        root, pageId: 'world:life', panelId: panel, language: 'zh',
        invoke: (method, args) => window.invokeWorld(panel, method, args),
        timeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
        clearTimeout(id) { timers.delete(id); },
      });
      window.panel = panel;
    };
    window.addEventListener('hashchange', window.mount);
    await window.mount();
  });
  await mountHost();
  const theme = async mode => page.evaluate(mode => {
    const doc = document.documentElement;
    doc.dataset.colorMode = mode;
    doc.style.colorScheme = mode;
    const keys = ['paper', 'sheet', 'sheet-2', 'ink', 'ink-soft', 'line', 'accent', 'warn'];
    const values = mode === 'dark'
      ? ['#141916', '#202923', '#2a382f', '#edf4ef', '#c1d0c4', '#405348', '#9ed2ad', '#f4c580']
      : ['#f5f7f3', '#fdfefc', '#edf4ec', '#1e2b23', '#425449', '#d1dfd4', '#356445', '#875014'];
    keys.forEach((key, i) => doc.style.setProperty('--' + key, values[i]));
  }, mode);
  const shot = name => page.screenshot({ path: join(shots, name + '.png') });
  const openIds = () => page.locator(index + ' details[open]').evaluateAll(nodes => nodes.map(n => n.dataset.festivalId).sort());
  const position = selector => page.locator(selector).evaluate(el => el.getBoundingClientRect().top);
  const place = async (selector, top = 18) => page.locator(selector).evaluate((el, top) => {
    document.querySelector('#host').scrollTop += el.getBoundingClientRect().top - top;
  }, top);
  const press = async (sel, key = 'Enter') => {
    const control = page.locator(sel + ' > summary');
    await control.focus();
    await page.keyboard.press(key);
  };
  const waitDay = async day => {
    await page.locator(index + '[data-atlas-day="' + day + '"]').waitFor();
    assert.deepEqual(errors, []);
  };
  const widths = async () => page.evaluate(() => {
    const atlas = document.querySelector('.lf-atlas');
    const bad = [...document.querySelectorAll('html, body, #host, #root, .lf, .lf-atlas, .lf-atlas *, [data-upcoming-fest-recipes], [data-upcoming-fest-recipes] *')]
      .filter(n => n.clientWidth && n.getClientRects().length && n.scrollWidth > n.clientWidth + 1)
      .map(n => [n.className || n.tagName, n.scrollWidth, n.clientWidth, n.textContent.slice(0, 30)]);
    const surface = getComputedStyle(atlas);
    return { width: innerWidth, documentWidth: document.documentElement.scrollWidth, bad, bg: surface.backgroundColor, fg: surface.color };
  });
  const assertKitchen = async () => {
    assert.match(page.url(), /#\/provider\/world%3Alife\/career\?nav=.+/);
    assert.equal(await page.locator('.lf-subcap[data-on="1"]').getAttribute('data-sub-tab'), 'workbenches');
    assert.equal(await page.locator('[data-studio-tab][data-on="1"]').getAttribute('data-studio-tab'), 'cooking');
    assert.ok(await page.locator(index + ' > summary').isVisible());
  };

  await theme('light');
  await page.locator('[data-feature-guide-trigger]').click();
  assert.match(await page.locator('[data-feature-guide-modal]').innerText(), /149 道限定菜/);
  await page.locator('[data-guide-jump="career:workbenches"]').click();
  await waitDay('2026-12-30');
  await assertKitchen();
  assert.equal(await page.locator(index).evaluate(n => n.open), false);
  assert.match(await page.locator(index + ' > summary').innerText(), /23 节 · 149 道/);
  assert.equal(await page.locator(index + ' details[data-festival-id] > summary').count(), 23);
  await shot('guide-landing');
  await press(index, 'Space');
  assert.deepEqual(await openIds(), []);
  await press(festival('new_years_eve'));
  await press(festival('new_year'), 'Space');
  await press(festival('epiphany'));
  await press(festival('epiphany'), 'Space');
  await page.locator(drink).waitFor();
  assert.match(await page.locator(drink).innerText(), /缺料待备[\s\S]*巨峰紫葡萄（差 1）/);
  const ids = ['new_year', 'new_years_eve'];
  assert.deepEqual(await openIds(), ids);
  await page.locator(festival('new_years_eve') + ' > summary').focus();
  await place(drink);
  const before = await position(drink);
  await setDay('2027-01-02');
  await page.evaluate(() => window.poll());
  await waitDay('2027-01-02');
  assert.deepEqual(calls.at(-1), ['career', 'snapshot', [{ passive: true }]]);
  assert.deepEqual(await openIds(), ids);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.atlasKey), 'new_years_eve');
  assert.ok(Math.abs(await position(drink) - before) < 2, '当地日跨年重排仍读同一道菜');
  const closed = await page.locator(festival('new_years_eve') + ' > summary').innerText();
  assert.match(closed, /12-30～01-01 · 本节已闭/);
  assert.match(closed, /跨节共享菜 · 2 道开放中｜组内开放窗口 12-30～01-02/);
  assert.doesNotMatch(closed, /363 天/);
  env.world.state.pantry = pantryForDrink();
  await page.evaluate(() => window.poll());
  await page.locator(drink).getByText('材料齐·可做', { exact: true }).waitFor();
  assert.ok(Math.abs(await position(drink) - before) < 2, '同日更新库存时保持阅读位置');
  assert.match(await page.locator(drink).innerText(), /候选 清凉薄荷×1\(精品×1\)、百花蜜×1\(普通×1\).*默认用 清凉薄荷\[精品\]×1/);
  await page.evaluate(() => document.querySelector('[data-studio-tab="driving"]').click());
  assert.equal(await page.locator(index).count(), 0);
  await page.locator('[data-studio-tab="cooking"]').click();
  await assertKitchen();
  assert.deepEqual(await openIds(), ids);
  assert.ok(Math.abs(await position(drink) - before) < 2, '驾校切回厨房仍读同一道菜');
  await place(festival('new_years_eve'));
  await shot('new-year-shared');
  await place(drink);
  await page.evaluate(() => { location.hash = '#/provider/world%3Alife/now'; });
  await page.locator('[data-fest-jump-cook]').waitFor();
  await page.locator('[data-fest-jump-cook]').click();
  await waitDay('2027-01-02');
  await assertKitchen();
  assert.deepEqual(await openIds(), ids);
  assert.ok(Math.abs(await position(drink) - before) < 2, '跨面板返回后恢复节日和阅读位置');
  await page.reload();
  await mountHost();
  await waitDay('2027-01-02');
  await assertKitchen();
  assert.deepEqual(await openIds(), ids);
  assert.ok(Math.abs(await position(drink) - before) < 2, '整页重载恢复厨房折叠和阅读位置');
  await shot('after-reload');
  // 同一个宿主内第二个根挂载日程。迟返的旧 mount 不得续订，也不能动厨房的锚点。
  const probeSchedule = async (method, args) => {
    assert.ok(['snapshot', 'scheduleSnapshot'].includes(method));
    return env.world.webUi().invoke('now', method, args ?? []);
  };
  await page.exposeFunction('invokeSchedule', probeSchedule);
  const live = await page.evaluate(async () => {
    const { panels } = (await import('/panel.js')).default;
    const root = document.createElement('section');
    root.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--paper)';
    root.id = 'schedule-probe';
    document.body.append(root);
    const timers = new Map();
    const requests = [];
    let seq = 0;
    const ctx = {
      root, pageId: 'world:life', panelId: 'now', initialSubTab: 'schedule', language: 'zh',
      invoke(method, args) {
        requests.push([method, args]);
        return window.invokeSchedule(method, args);
      },
      timeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
      clearTimeout(id) { timers.delete(id); },
    };
    let release;
    const earlier = panels.now.mount({ ...ctx, invoke: () => new Promise(resolve => { release = resolve; }) });
    const dispose = await panels.now.mount(ctx);
    const old = await window.invokeSchedule('snapshot', [{ passive: true }]);
    release(old);
    const disposeEarlier = await earlier;
    disposeEarlier();
    window.probeNow = { dispose, timers, requests, root };
    return [...timers.values()].filter(t => t.ms === 30000).length;
  });
  assert.equal(live, 1);
  const scheduleRoot = page.locator('#schedule-probe');
  await scheduleRoot.locator('.lf-sch-grid').waitFor();
  await page.evaluate(() => window.poll());
  const refreshed = await page.evaluate(async () => {
    const { timers, requests } = window.probeNow;
    const [id, task] = [...timers].find(([, task]) => task.ms === 30000);
    timers.delete(id);
    await task.fn();
    return { last: requests.at(-1), count: [...timers.values()].filter(t => t.ms === 30000).length };
  });
  assert.deepEqual(refreshed, { last: ['scheduleSnapshot', [{ passive: true }]], count: 1 });
  assert.equal(await page.evaluate(() => {
    const { dispose, timers, root } = window.probeNow;
    dispose();
    root.remove();
    delete window.probeNow;
    return timers.size;
  }), 0);
  assert.deepEqual(await openIds(), ids);
  assert.ok(Math.abs(await position(drink) - before) < 2, '并用和卸载日程不打断图鉴阅读');
  await press(festival('new_year'));
  await press(festival('new_years_eve'));
  await press(index);
  await setDay('2027-02-06');
  await page.evaluate(() => window.poll());
  await waitDay('2027-02-06');
  assert.equal(await page.locator(index).evaluate(n => n.open), false);
  await press(index);
  assert.deepEqual(await openIds(), []);
  await press(festival('xiaonian_north'));
  const spring = await page.locator(festival('xiaonian_north') + ' > summary').innerText();
  assert.match(spring, /本节已闭/);
  assert.match(spring, /跨节共享菜 · 4 道开放中/);
  assert.match(spring, /01-29～02-01 \/ 02-03～02-14/);
  assert.match(await page.locator(festival('spring_festival') + ' > summary').innerText(), /本节开放中/);
  await place(index);
  await shot('spring-overlap');
  console.log('OK 首页指南、键盘、真实轮询、跨年重排、同日选料、焦点与锚点、驾校、跨页及整页重载、日程多实例与春节重叠');
  await press(festival('xiaonian_north'));
  for (const [day, id, name] of [
    ['2027-02-20', 'lantern', '金桔桂花酒酿小圆子'], ['2027-12-22', 'winter_solstice', '冬至赤豆甜粥'],
  ]) {
    await setDay(day);
    await page.evaluate(() => window.poll());
    await waitDay(day);
    await press(festival(id));
    await page.locator(festival(id) + ' [data-fest-recipe]').first().waitFor();
    const group = page.locator(festival(id));
    assert.equal(await group.locator('[data-fest-recipe]').count(), 8);
    assert.ok((await group.innerText()).includes(name));
    assert.match(await group.innerText(), /未解锁 · 需要「厨师证」/);
    await place(index);
    await shot(id);
    if (id === 'lantern') await press(festival(id));
  }

  // 逐节开合、检查所有真实菜卡，含重复归属的菜。整页和内容自身都不能依赖裁切掩盖溢出。
  const unique = await page.evaluate(async () => {
    const ids = new Set();
    let rows = 0;
    for (const g of document.querySelectorAll('[data-festival-id]')) {
      if (!g.open) {
        const toggled = new Promise(resolve => g.addEventListener('toggle', resolve, { once: true }));
        g.open = true;
        await toggled;
      }
      const group = [...g.querySelectorAll('[data-fest-recipe]')].map(n => n.dataset.festRecipe);
      if (group.length < 7 || new Set(group).size !== group.length) throw Error(g.dataset.festivalId);
      rows += group.length;
      for (const id of group) ids.add(id);
    }
    return { rows, total: ids.size };
  });
  assert.equal(unique.total, 149);
  assert.ok(unique.rows > unique.total);
  assert.equal(await page.locator(index + ' button').count(), 0);
  assert.doesNotMatch(await page.locator(index).innerText(), /[a-z]{3,}[_:]|undefined|NaN|当前可做|999 天/);
  for (const width of [320, 380, 640, 900, 1280]) {
    await page.setViewportSize({ width, height: 920 });
    for (const mode of ['light', 'dark']) {
      await theme(mode);
      await place(index);
      const result = await widths();
      assert.equal(result.width, width);
      assert.equal(result.documentWidth, width);
      assert.deepEqual(result.bad.slice(0, 8), []);
      assert.equal(result.bg, mode === 'dark' ? 'rgb(32, 41, 35)' : 'rgb(253, 254, 252)');
      assert.equal(result.fg, mode === 'dark' ? 'rgb(237, 244, 239)' : 'rgb(30, 43, 35)');
      await shot('atlas-' + width + '-' + mode);
      console.log('OK', width, mode, JSON.stringify(result), unique);
    }
  }
  assert.deepEqual(errors, []);
  assert.ok(calls.every(([, method]) => method === 'snapshot'));
  console.log('OK 只读调用', calls.length, '截图', shots);
  await page.close();
} finally {
  await browser.close();
  if (env) await env.close();
}
