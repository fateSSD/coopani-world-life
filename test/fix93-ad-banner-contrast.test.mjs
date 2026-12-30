/**
 * 单 93 ① 深色街口招贴：浅渐变硬编码在暗模式导致正文约 1.15:1；
 * 现统一复用 --featured-grad 主题变量、提示字用 --text-secondary、悬停用 --bg-subtle；
 * 单测覆盖强制明/暗与随系统变量、渐变两端/中点及悬停背景对比度 ≥ 4.5:1，
 * 并校验展开/收起状态切换源码契约（截图由交付脚本另存）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');

function hexToRgb(hex) {
  const h = String(hex).replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
function lum(rgb) {
  const c = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const l1 = lum(a);
  const l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function mixRgb(a, b, t = 0.5) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}
function midpointColor(aHex, bHex) {
  return mixRgb(hexToRgb(aHex), hexToRgb(bHex), 0.5);
}

test('① 主题变量：明/暗强制与随系统均复用 --featured-grad；招贴横幅/金色卡片/提示字/悬停不再硬编码浅底', () => {
  // 基础（明亮）与暗色（随系统 + 强制 dark 选择器）三处主题定义
  assert.match(panelSrc, /:root\s*\{[\s\S]*?--featured-grad:\s*linear-gradient\(135deg, #FCFDFB 0%, var\(--reed-gold-bg\) 100%\);/);
  assert.match(panelSrc, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-color-mode="light"\]\):not\(\[style\*="color-scheme: light"\]\):not\(\[style\*="color-scheme:light"\]\):not\(\[data-theme="light"\]\)\s*\{[\s\S]*?--featured-grad:\s*linear-gradient\(135deg, #1D231E 0%, #2D2618 100%\);/);
  assert.match(panelSrc, /:root\[data-color-mode="dark"\],[\s\S]*?:root\[data-theme="dark"\],\s*\nbody\.dark,\s*\n\.dark\s*\{[\s\S]*?--featured-grad:\s*linear-gradient\(135deg, #1D231E 0%, #2D2618 100%\);/);
  // 强制 light 时不被系统暗色媒体查询覆盖
  assert.match(panelSrc, /:root:not\(\[data-color-mode="light"\]\)/);
  assert.match(panelSrc, /:root\[data-color-mode="dark"\]/);
  assert.match(panelSrc, /:root\[data-theme="dark"\]/);

  const ruleOf = (selector) => {
    const i = panelSrc.indexOf(selector);
    assert.ok(i >= 0, `找不到选择器 ${selector}`);
    const end = panelSrc.indexOf('}', i);
    return panelSrc.slice(i, end + 1);
  };
  const bannerRule = ruleOf('.v31-ad-banner {');
  assert.match(bannerRule, /background:\s*var\(--featured-grad\)/);
  assert.doesNotMatch(bannerRule, /#FCFDFB/);
  const goldRule = ruleOf('.lf .lf-card.v31-ad-card.gold, .lf .lf-card.v31-ad-card.v31-ad-gold {');
  assert.match(goldRule, /background:\s*var\(--featured-grad\)/);
  assert.doesNotMatch(goldRule, /#FCFDFB/);
  assert.match(panelSrc, /\.v31-ad-card \.lf-muted, \.v31-ad-banner \.lf-muted \{ color: var\(--text-secondary\); \}/);
  const hoverRule = ruleOf('.lf .lf-ad-banner-btn:hover {');
  assert.match(hoverRule, /background:\s*var\(--bg-subtle\)/);
});

test('① 对比度：明暗渐变两端/中点正文与提示字、悬停态 ≥ 4.5:1（修复前暗色浅端约 1.15:1）', () => {
  const light = {
    gradStart: '#FCFDFB', gradEnd: '#F7F1E1',
    textPrimary: '#27332A', textSecondary: '#546458',
    hoverBg: '#E9EFE5',
  };
  const dark = {
    gradStart: '#1D231E', gradEnd: '#2D2618',
    textPrimary: '#E8EFE9', textSecondary: '#B2C2B5',
    hoverBg: '#262E27',
  };
  // 修复前 bug 反例：暗色正文 on 浅色起点
  const broken = contrast(hexToRgb(dark.textPrimary), hexToRgb(light.gradStart));
  assert.ok(broken < 2, `修复前浅渐变+暗色文字对比应很低，实际 ${broken.toFixed(2)}`);

  for (const [name, th] of [['明亮/强制light', light], ['随系统暗色/强制dark', dark]]) {
    const bgs = {
      start: hexToRgb(th.gradStart),
      mid: midpointColor(th.gradStart, th.gradEnd),
      end: hexToRgb(th.gradEnd),
      hover: hexToRgb(th.hoverBg),
    };
    for (const [bgName, bg] of Object.entries(bgs)) {
      const cMain = contrast(hexToRgb(th.textPrimary), bg);
      const cHint = contrast(hexToRgb(th.textSecondary), bg);
      assert.ok(cMain >= 4.5, `${name} ${bgName} 正文对比 ${cMain.toFixed(2)} < 4.5`);
      assert.ok(cHint >= 4.5, `${name} ${bgName} 提示字对比 ${cHint.toFixed(2)} < 4.5`);
    }
  }
});

test('① 展开/收起：横幅按钮 aria-expanded 与内联广场 hidden/data-ad-plaza-open 同步，提示字切换', () => {
  assert.match(panelSrc, /jumpBtn\.addEventListener\('click', \(\) => \{\s*adPlazaOpen = !adPlazaOpen;\s*syncAdPlazaInline\(\);\s*\}\);/);
  assert.match(panelSrc, /if \(!adPlazaOpen \|\| !currentAdBoard\) \{\s*adPlazaInline\.hidden = true;[\s\S]*?adPlazaInline\.setAttribute\('data-ad-plaza-open', '0'\);\s*if \(adBannerJumpBtn\) adBannerJumpBtn\.setAttribute\('aria-expanded', 'false'\);/);
  assert.match(panelSrc, /adPlazaInline\.hidden = false;\s*adPlazaInline\.setAttribute\('data-ad-plaza-open', '1'\);\s*if \(adBannerJumpBtn\) adBannerJumpBtn\.setAttribute\('aria-expanded', 'true'\);/);
  assert.match(panelSrc, /点击就地展开「街口招贴广场」/);
  assert.match(panelSrc, /点击收起「街口招贴广场」/);
});

function makeFakeDom() {
  const makeNode = (tagName = 'div') => {
    const attrs = {};
    const node = {
      tagName: String(tagName).toUpperCase(), className: '', id: '', title: '', hidden: false,
      disabled: false, value: '', checked: false, type: '', src: '', alt: '', scrollTop: 0, scrollHeight: 600,
      style: {}, children: [], listeners: {}, attrs, _text: '', _html: '',
      append(...items) {
        for (const it of items) {
          if (typeof it === 'string') this.children.push({ tagName: '#text', children: [], textContent: it });
          else if (it) this.children.push(it);
        }
      },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      click() { for (const fn of (this.listeners.click || [])) fn(); },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] ?? null; },
      scrollIntoView() {},
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = String(v ?? ''); if (!v) this.children = []; this._text = ''; },
      get textContent() {
        if (this.tagName === '#text') return this._text ?? '';
        return (this._text || '') + this.children.map((c) => c.textContent || '').join('');
      },
      set textContent(v) { this.children = []; this._text = String(v ?? ''); },
    };
    node.ownerDocument = null;
    return node;
  };
  const doc = {
    head: makeNode('head'), body: makeNode('body'),
    createElement: (tag) => { const n = makeNode(tag); n.ownerDocument = doc; return n; },
    getElementById: () => null,
  };
  return { doc, makeNode };
}
function walk(root, pred, acc = []) {
  if (!root) return acc;
  if (pred(root)) acc.push(root);
  for (const c of (root.children || [])) walk(c, pred, acc);
  return acc;
}

test('① 面板实测：点击街口招贴横幅就地展开/收起，aria-expanded 与提示字同步且无遥控操作', async () => {
  const { doc, makeNode } = makeFakeDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const mod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?vfix93=${Date.now()}`);
    const root = makeNode('div');
    await mod.default.panels.now.mount({
      root, language: 'zh', timeout: () => 0,
      invoke: async (method) => {
        if (method && !String(method).includes('snapshot')) return {};
        return {
          version: '3.4.1',
          vitals: { energy: 90, food: 85, clean: 90, fun: 80, social: 75 },
          money: { ownCash: 320, allowanceCash: 80, whaleBalance: 80, monthlyRent: 450, dailyRent: 15 },
          home: { tier: 'old', tierLabel: '老小区', room: 'bedroom', rooms: [], street: '前门' },
          town: { id: 'beijing', name: '北京', streets: ['前门'] },
          marketQuote: { currency: 'whale', exchangeRate: 1, marketTaxRate: 0.05, sellFeeRate: 0.1 },
          adBoard: {
            ads: [
              { id: 'ad1', tier: 'headline_global', itemName: '软羊毛针织杯垫', slogan: '今日手作杯垫', currentUnitPrice: 25, currency: 'whale', refPrice: 25, markupPct: 0, remainingMs: 3600000, coveredCap: 3, adCoveredSoldTotal: 0, sellerName: '摊主', isMine: false },
              { id: 'ad2', tier: 'chalkboard', itemName: '早市现做点心', slogan: '现烤点心', currentUnitPrice: 15, currency: 'whale', refPrice: 15, markupPct: 0, remainingMs: 3600000, coveredCap: 3, adCoveredSoldTotal: 0, sellerName: '摊主', isMine: false },
            ],
            coupons: [], couponCount: 1, summary: '招贴 2 张 · 熟客条 1 张',
          },
          uiV2: {
            header: { locationLabel: '北京', currentPlaceLabel: '📍 在主城居家', homeTownLabel: '🏡 主城：北京', inTrip: false, isSleeping: false, activeBuffs: [], ownCash: 320, allowanceCash: 80, whaleBalance: 80 },
            modSlotCards: [],
          },
          recent: [], goals: [],
        };
      },
    });
    const banner = walk(root, (n) => n.attrs && n.attrs['data-ad-banner'] === '1')[0];
    assert.ok(banner, '应渲染街口招贴横幅');
    const btn = walk(banner, (n) => n.tagName === 'BUTTON' && typeof n.className === 'string' && n.className.includes('lf-ad-banner-btn'))[0];
    assert.ok(btn);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    const inline = walk(root, (n) => n.attrs && n.attrs['data-ad-plaza-inline'] === '1')[0];
    assert.ok(inline);
    assert.equal(inline.hidden, true);
    assert.equal(inline.getAttribute('data-ad-plaza-open'), '0');
    assert.match(btn.textContent, /点击就地展开「街口招贴广场」/);

    btn.click();
    assert.equal(inline.hidden, false, '点击后应就地展开广场');
    assert.equal(inline.getAttribute('data-ad-plaza-open'), '1');
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.match(btn.textContent, /点击收起「街口招贴广场」/);
    assert.match(inline.textContent, /街口招贴广场/);

    btn.click();
    assert.equal(inline.hidden, true, '再次点击应收起广场');
    assert.equal(inline.getAttribute('data-ad-plaza-open'), '0');
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    assert.match(btn.textContent, /点击就地展开「街口招贴广场」/);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('① 浅色 12px 熟客条绿 chip 与金色 chip 对比度 ≥ 4.5:1（修复前 3.73/3.78）', () => {
  assert.match(panelSrc, /\.lf-chip\.good \{[^}]*color:\s*var\(--state-ok-text\);/);
  assert.match(panelSrc, /\.lf-chip\.own \{[^}]*color:\s*var\(--chip-yuan-fg\);/);
  assert.match(panelSrc, /\.lf \.lf-chip\.v31-yuan \{[^}]*color:\s*var\(--chip-yuan-fg\);/);
  assert.match(panelSrc, /:root\s*\{[\s\S]*?--chip-yuan-fg:\s*#6F4F16;/);
  // 暗色两处主题块覆盖为 --cash-own
  const darkOverrides = panelSrc.match(/--chip-yuan-fg:\s*var\(--cash-own\);/g) ?? [];
  assert.ok(darkOverrides.length >= 2, `暗色主题块应有两处 chip-yuan 前景覆盖，实际 ${darkOverrides.length}`);

  const lightGoodFg = '#2B593A'; // --state-ok-text
  const lightGoodBg = '#E4EDE3'; // --reed-soft
  const lightGoldFg = '#6F4F16'; // --chip-yuan-fg
  const lightGoldBg = '#F7F1E1'; // --cash-own-bg
  const darkGoodFg = '#9ED5AE'; // dark --state-ok-text
  const darkGoodBg = '#223024'; // dark --reed-soft
  const darkGoldFg = '#E0BA72'; // dark --cash-own
  const darkGoldBg = '#2D2618'; // dark --cash-own-bg
  // 修复前反例（红）：3.73 / 3.78
  assert.ok(contrast(hexToRgb('#4F8260'), hexToRgb(lightGoodBg)) < 4.0);
  assert.ok(contrast(hexToRgb('#9A7434'), hexToRgb(lightGoldBg)) < 4.0);
  // 修复后（绿）：浅色与暗色均 ≥4.5
  const ratios = {
    lightGood: contrast(hexToRgb(lightGoodFg), hexToRgb(lightGoodBg)),
    lightGold: contrast(hexToRgb(lightGoldFg), hexToRgb(lightGoldBg)),
    darkGood: contrast(hexToRgb(darkGoodFg), hexToRgb(darkGoodBg)),
    darkGold: contrast(hexToRgb(darkGoldFg), hexToRgb(darkGoldBg)),
  };
  for (const [name, ratio] of Object.entries(ratios)) {
    assert.ok(ratio >= 4.5, `${name} 对比度 ${ratio.toFixed(2)} < 4.5`);
  }
});
