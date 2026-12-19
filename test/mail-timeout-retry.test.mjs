import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const {
  hubRequest,
  hubListConversations,
  HUB_MAIL_READ_TIMEOUTS,
  HUB_READ_RETRY_COUNT,
} = await import('../src/hub-client.ts');
const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'life-mail-retry-'));
}

function jsonRes(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function abortError(message = 'aborted') {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

function makeWorld(dir, hubUrl = 'https://hub.mail.test') {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: 'lanzhou-reedpond' },
    dataDir: dir,
    botName: '大肥鱼',
  });
  world.hubAuth = {
    schema: 1,
    hubUrl,
    petId: 'pet_self_01',
    token: 'chub_test_token',
    displayName: '大肥鱼',
    updatedAt: new Date().toISOString(),
  };
  world.hubAuthError = '';
  world.hubTownMeta = {
    id: 'lanzhou-reedpond',
    name: '兰州·芦花塘',
    notice: '',
    buffs: {},
    shipping: {},
    metaVersion: 1,
    streetIdByName: { '南滨河路': 'nanbinhe' },
    streetNameById: { nanbinhe: '南滨河路' },
  };
  return world;
}

test('信箱只读超时新默认值高于旧值且保留有限重试', () => {
  assert.ok(HUB_MAIL_READ_TIMEOUTS.conversations > 4000);
  assert.ok(HUB_MAIL_READ_TIMEOUTS.relations > 4000);
  assert.ok(HUB_MAIL_READ_TIMEOUTS.companions > 4000);
  assert.ok(HUB_MAIL_READ_TIMEOUTS.residents > 10_000);
  assert.ok(HUB_MAIL_READ_TIMEOUTS.messages > 10_000);
  assert.ok(HUB_MAIL_READ_TIMEOUTS.inboxSync > 10_000);
  assert.equal(HUB_READ_RETRY_COUNT, 1);
});

test('只读 GET 首次超时后有限重试成功（attempts=2）', async () => {
  const origFetch = globalThis.fetch;
  let hits = 0;
  globalThis.fetch = async (_url, init = {}) => {
    hits += 1;
    if (hits === 1) {
      return new Promise((_resolve, reject) => {
        const signal = init.signal;
        const onAbort = () => reject(abortError());
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    return jsonRes(200, { ok: true, data: { conversations: [{ id: 'conv_ok', unreadCount: 0 }] } });
  };
  try {
    const started = Date.now();
    const res = await hubListConversations('https://hub.mail.test', 'tok', 50, {
      retryDelayMs: 5,
      totalTimeoutMs: 600,
    });
    const elapsed = Date.now() - started;
    assert.equal(res.ok, true);
    assert.equal(res.attempts, 2);
    assert.equal(hits, 2);
    assert.equal(res.conversations[0].id, 'conv_ok');
    assert.ok(elapsed >= 45 && elapsed < 500, `总耗时应有界且包含一次超时：${elapsed}ms`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('只读重试次数有上限且受 totalTimeoutMs 总时长约束', async () => {
  const origFetch = globalThis.fetch;
  let hits = 0;
  globalThis.fetch = async (_url, init = {}) => new Promise((_resolve, reject) => {
    hits += 1;
    const signal = init.signal;
    const onAbort = () => reject(abortError());
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const started = Date.now();
    const bounded = await hubRequest('https://hub.mail.test', '/v1/social/conversations', {
      token: 'tok',
      timeoutMs: 30,
      retries: 2,
      retryDelayMs: 5,
      totalTimeoutMs: 400,
    });
    assert.equal(bounded.ok, false);
    assert.equal(bounded.errorCode, 'TIMEOUT');
    assert.equal(hits, 3, '首次 + 2 次重试为硬上限');
    assert.equal(bounded.attempts, 3);
    assert.ok(Date.now() - started < 300, '达到重试上限即返回，不无限重试');

    hits = 0;
    const started2 = Date.now();
    const capped = await hubRequest('https://hub.mail.test', '/v1/social/conversations', {
      token: 'tok',
      timeoutMs: 40,
      retries: 10,
      retryDelayMs: 15,
      totalTimeoutMs: 100,
    });
    const elapsed2 = Date.now() - started2;
    assert.equal(capped.ok, false);
    assert.equal(capped.errorCode, 'TIMEOUT');
    assert.ok(hits <= 3, `总超时预算应提前截断重试，实际请求 ${hits} 次`);
    assert.ok(elapsed2 < 260, `总等待必须在预算附近有界：${elapsed2}ms`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('4xx/401 不重试，POST 写操作不重试', async () => {
  const origFetch = globalThis.fetch;
  let hits = 0;
  let nextStatus = 404;
  globalThis.fetch = async () => {
    hits += 1;
    return jsonRes(nextStatus, { ok: false, error: { code: nextStatus === 401 ? 'INVALID_TOKEN' : 'NOT_FOUND', message: 'nope' } });
  };
  try {
    const r404 = await hubRequest('https://hub.mail.test', '/v1/social/conversations', {
      token: 'tok', timeoutMs: 100, retries: 2, retryDelayMs: 1,
    });
    assert.equal(hits, 1, '404 不重试');
    assert.equal(r404.ok, false);
    assert.equal(r404.attempts, 1);

    hits = 0;
    nextStatus = 401;
    const r401 = await hubRequest('https://hub.mail.test', '/v1/social/conversations', {
      token: 'tok', timeoutMs: 100, retries: 2, retryDelayMs: 1,
    });
    assert.equal(hits, 1, '401 不重试');
    assert.equal(r401.errorCode, 'INVALID_TOKEN');

    hits = 0;
    nextStatus = 503;
    const postRes = await hubRequest('https://hub.mail.test', '/v1/social/conversations/conv_1/messages', {
      method: 'POST', token: 'tok', body: { body: 'hi' }, timeoutMs: 100, retries: 3, retryDelayMs: 1,
    });
    assert.equal(hits, 1, 'POST 即使传 retries 也绝不自动重试');
    assert.equal(postRes.ok, false);
    assert.equal(postRes.attempts, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('5xx 只读会重试一次，外部 AbortSignal 立即取消不再重试', async () => {
  const origFetch = globalThis.fetch;
  let hits = 0;
  globalThis.fetch = async () => {
    hits += 1;
    return jsonRes(503, { ok: false, error: { code: 'INTERNAL_ERROR', message: 'busy' } });
  };
  try {
    const res = await hubRequest('https://hub.mail.test', '/v1/inbox/sync', {
      token: 'tok', timeoutMs: 100, retries: 1, retryDelayMs: 2,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 503);
    assert.equal(res.attempts, 2);
    assert.equal(hits, 2);

    hits = 0;
    const ctrl = new AbortController();
    globalThis.fetch = async (_url, init = {}) => new Promise((_resolve, reject) => {
      hits += 1;
      const onAbort = () => reject(abortError());
      if (init.signal?.aborted) onAbort();
      else init.signal?.addEventListener('abort', onAbort, { once: true });
      setTimeout(() => ctrl.abort(), 20);
    });
    const started = Date.now();
    const aborted = await hubRequest('https://hub.mail.test', '/v1/social/conversations', {
      token: 'tok', timeoutMs: 5000, retries: 4, retryDelayMs: 10, signal: ctrl.signal,
    });
    assert.equal(aborted.ok, false);
    assert.equal(aborted.errorCode, 'ABORTED');
    assert.equal(hits, 1);
    assert.ok(Date.now() - started < 250, '外部取消必须立即结束，不进入重试/等待');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('收件人查询超时时如实报超时且信未发出，不误报查无此人', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push({ method: init.method || 'GET', path: u.pathname });
    if (u.pathname.includes('/residents')
      || u.pathname === '/v1/social/relations'
      || u.pathname === '/v1/social/companions') {
      throw abortError();
    }
    return jsonRes(200, { ok: true, data: {} });
  };
  try {
    const world = makeWorld(dir);
    const mail = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_social').handler({ kind: 'mail', ...a }) };
    const out = await mail.handler({ action: 'send', peer: '查无此人测试', message: '今晚喝茶吗' });
    assert.match(out.text, /街坊名录查询超时/);
    assert.match(out.text, /已重试 1 次/);
    assert.match(out.text, /信还没发出/);
    assert.doesNotMatch(out.text, /没找着/);
    assert.equal(calls.some((c) => c.method === 'POST' && c.path.includes('/conversations')), false, '查询失败时不得发信/开会话');
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('所有名录查询成功且确无匹配时仍报查无此人', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push({ method: init.method || 'GET', path: u.pathname });
    if (u.pathname.includes('/residents')) return jsonRes(200, { ok: true, data: { residents: [] } });
    if (u.pathname === '/v1/social/relations') return jsonRes(200, { ok: true, data: { relations: [] } });
    if (u.pathname === '/v1/social/companions') return jsonRes(200, { ok: true, data: { companions: [] } });
    return jsonRes(200, { ok: true, data: {} });
  };
  try {
    const world = makeWorld(dir);
    const mail = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_social').handler({ kind: 'mail', ...a }) };
    const out = await mail.handler({ action: 'send', peer: '无名氏', message: '在吗' });
    assert.match(out.text, /没找着名叫「无名氏」的街坊或旅伴/);
    assert.doesNotMatch(out.text, /超时|失败/);
    assert.equal(calls.some((c) => c.method === 'POST'), false);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('工具 residents / inbox 超时如实报错，不显示为空城/空信箱', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  let mode = 'residents-timeout';
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (mode === 'residents-timeout' && u.pathname.includes('/residents')) throw abortError();
    if (mode === 'inbox-timeout' && u.pathname === '/v1/social/conversations') throw abortError();
    if (mode === 'inbox-partial' && u.pathname.includes('/residents')) throw abortError();
    if (u.pathname.includes('/residents')) return jsonRes(200, { ok: true, data: { residents: [] } });
    if (u.pathname === '/v1/social/conversations') {
      return jsonRes(200, {
        ok: true,
        data: {
          conversations: [{
            id: 'conv_1',
            peer: { petId: 'pet_neighbor_1', displayName: '花卷' },
            unreadCount: 1,
            lastMessage: { body: 'hi' },
          }],
        },
      });
    }
    if (u.pathname === '/v1/social/relations') return jsonRes(200, { ok: true, data: { relations: [] } });
    if (u.pathname === '/v1/social/companions') return jsonRes(200, { ok: true, data: { companions: [] } });
    return jsonRes(200, { ok: true, data: {} });
  };
  try {
    const world = makeWorld(dir);
    const mail = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_social').handler({ kind: 'mail', ...a }) };

    const resOut = await mail.handler({ action: 'residents' });
    assert.match(resOut.text, /街坊名录查询超时/);
    assert.match(resOut.text, /已重试 1 次/);
    assert.doesNotMatch(resOut.text, /没有其他活跃街坊|近期活跃街坊/);

    mode = 'inbox-timeout';
    const inboxOut = await mail.handler({ action: 'inbox' });
    assert.match(inboxOut.text, /会话列表查询超时/);
    assert.doesNotMatch(inboxOut.text, /暂时还没有对话|共 0 条未读/);

    mode = 'inbox-partial';
    const partial = await mail.handler({ action: 'inbox' });
    assert.match(partial.text, /花卷/);
    assert.match(partial.text, /街坊名录查询超时/);
    assert.match(partial.text, /不代表城里没有街坊/);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('信箱刷新失败保留旧缓存，snapshot 带 mailError 与 mailUpdatedAt，成功时清空', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  let fail = false;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    const failStatus = fail ? 503 : 200;
    if (u.pathname.includes('/residents')) {
      return jsonRes(failStatus, fail
        ? { ok: false, error: { code: 'INTERNAL_ERROR', message: 'busy' } }
        : {
            ok: true,
            data: {
              residents: [
                { petId: 'pet_neighbor_1', displayName: '花卷', street: 'nanbinhe', avatarTag: '', lastActiveAt: new Date().toISOString() },
                { petId: 'pet_self_01', displayName: '大肥鱼', street: 'nanbinhe', avatarTag: '', lastActiveAt: new Date().toISOString() },
              ],
            },
          });
    }
    if (u.pathname === '/v1/social/conversations') {
      return jsonRes(failStatus, fail
        ? { ok: false, error: { code: 'INTERNAL_ERROR', message: 'busy' } }
        : {
            ok: true,
            data: {
              conversations: [{
                id: 'conv_1',
                peer: { petId: 'pet_neighbor_1', displayName: '花卷' },
                unreadCount: 2,
                lastMessage: { body: '今晚煮茶' },
              }],
            },
          });
    }
    if (u.pathname === '/v1/whale-bank/info') {
      return jsonRes(404, { ok: false, error: { code: 'NOT_FOUND', message: 'legacy' } });
    }
    if (u.pathname === '/v1/inbox/sync') return jsonRes(200, { ok: true, data: { events: [], nextAfterId: 0 } });
    return jsonRes(200, { ok: true, data: {} });
  };
  try {
    const world = makeWorld(dir);
    const ui = world.webUi();
    const okSnap = await ui.invoke('growth', 'mailRefresh');
    assert.equal(okSnap.ok, true);
    assert.equal(okSnap.hub.mailError, '');
    assert.ok(okSnap.hub.mailUpdatedAt > 0);
    assert.equal(okSnap.hub.conversations.length, 1);
    assert.equal(okSnap.hub.conversations[0].peer.displayName, '花卷');
    const prevUpdatedAt = okSnap.hub.mailUpdatedAt;

    fail = true;
    const badSnap = await ui.invoke('growth', 'mailRefresh');
    assert.equal(badSnap.ok, false);
    assert.match(badSnap.hub.mailError, /会话列表查询失败/);
    assert.match(badSnap.hub.mailError, /已重试 1 次/);
    assert.match(badSnap.hub.mailError, /街坊名录查询失败/);
    assert.equal(badSnap.hub.conversations.length, 1, '刷新失败必须保留旧缓存');
    assert.equal(badSnap.hub.conversations[0].peer.displayName, '花卷');
    assert.equal(badSnap.hub.mailUpdatedAt, prevUpdatedAt, '刷新失败不得推进上次成功更新时间');
    assert.match(badSnap.reason, /会话列表查询失败/);

    fail = false;
    const recovered = await ui.invoke('growth', 'mailRefresh');
    assert.equal(recovered.ok, true);
    assert.equal(recovered.hub.mailError, '');
    assert.ok(recovered.hub.mailUpdatedAt >= prevUpdatedAt);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('面板信箱刷新失败显示错误与上次缓存标识，首次失败不显示空信箱', async () => {
  const prevDoc = globalThis.document;
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  class MiniNode {
    constructor(nodeType, tagName) {
      this.nodeType = nodeType;
      this.tagName = String(tagName || '').toUpperCase();
      this.children = [];
      this.attrs = {};
      this.listeners = {};
      this.className = '';
      this.id = '';
      this._text = '';
      this.style = {};
      this.disabled = false;
      this.value = '';
      this.checked = false;
      this.placeholder = '';
      this.title = '';
      this.type = '';
    }
    get textContent() {
      if (this.nodeType === 3) return this._text;
      return this._text + this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get innerHTML() { return ''; }
    set innerHTML(v) { if (!v) { this.children = []; this._text = ''; } }
    append(...nodes) {
      for (const n of nodes) if (n != null) this.children.push(typeof n === 'string' ? new MiniText(n) : n);
    }
    prepend(...nodes) {
      const items = nodes.filter((n) => n != null).map((n) => (typeof n === 'string' ? new MiniText(n) : n));
      this.children = [...items, ...this.children];
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    remove() {}
    focus() {}
    select() {}
    findAll(pred) {
      const out = [];
      const walk = (n) => {
        if (!n || n.nodeType === 3) return;
        if (pred(n)) out.push(n);
        for (const c of n.children || []) walk(c);
      };
      walk(this);
      return out;
    }
  }
  class MiniText {
    constructor(text) { this.nodeType = 3; this._text = String(text ?? ''); }
    get textContent() { return this._text; }
    set textContent(v) { this._text = String(v ?? ''); }
  }
  const doc = {
    head: new MiniNode(1, 'head'),
    body: new MiniNode(1, 'body'),
    createElement: (tag) => new MiniNode(1, tag),
    createTextNode: (txt) => new MiniText(txt),
    getElementById(id) {
      return this.head.findAll((n) => n.id === id)[0] || this.body.findAll((n) => n.id === id)[0] || null;
    },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  globalThis.document = doc;
  try {
    const panelMod = await import(`../${pkg.cortico.webUiClient}?mailfail=${Date.now()}`);
    const updatedAt = Date.parse('2026-12-19T21:40:00+08:00');

    let rejectRefresh = false;
    const snapCached = {
      version: '3.4.1',
      dayPart: '夜里',
      clock: '23:30',
      town: { name: '兰州·芦花塘', source: 'server', notice: '', buffs: {}, shipping: {} },
      hub: {
        enabled: true,
        petId: 'pet_self_01',
        unreadMail: 1,
        residents: [{ petId: 'pet_neighbor_1', displayName: '花卷', street: '南滨河路' }],
        conversations: [{ id: 'conv_1', peer: { petId: 'pet_neighbor_1', displayName: '花卷' }, unreadCount: 1, lastMessage: { body: 'hi' } }],
        mailError: '会话列表查询超时（已重试 1 次）',
        mailUpdatedAt: updatedAt,
      },
      presence: [], gifts: [], journey: { installed: false }, vitals: {}, low: [], goals: [],
      conditions: [], moodlets: [], overdue: [], pending: [], home: {}, job: {},
    };
    const root1 = new MiniNode(1, 'div');
    root1.ownerDocument = doc;
    doc.body.append(root1);
    await panelMod.default.panels.mail.mount({
      root: root1,
      language: 'zh',
      invoke: async (m) => {
        if (m === 'snapshot') return snapCached;
        if (m === 'mailRefresh') {
          if (rejectRefresh) throw new Error('IPC 断开');
          return snapCached;
        }
        if (m === 'mailMessages') return { ok: true, messages: [] };
        return {};
      },
      timeout: () => 0,
    });
    await new Promise((r) => setTimeout(r, 20));
    const txt1 = root1.textContent;
    assert.match(txt1, /信箱刷新失败/);
    assert.match(txt1, /会话列表查询超时/);
    assert.match(txt1, /当前显示的是上次缓存/);
    assert.match(txt1, /上次成功更新/);
    assert.match(txt1, /花卷/);

    rejectRefresh = true;
    const rfBtn = root1.findAll((n) => n.tagName === 'BUTTON' && n.textContent === '刷新信箱')[0];
    assert.ok(rfBtn);
    for (const fn of rfBtn.listeners.click || []) fn();
    await new Promise((r) => setTimeout(r, 30));
    assert.match(root1.textContent, /信箱刷新失败/);
    assert.match(root1.textContent, /IPC 断开/);

    const snapEmpty = {
      ...snapCached,
      hub: {
        enabled: true,
        petId: 'pet_self_01',
        unreadMail: 0,
        residents: [],
        conversations: [],
        mailError: '街坊名录查询超时（已重试 1 次）',
        mailUpdatedAt: 0,
      },
    };
    const root2 = new MiniNode(1, 'div');
    root2.ownerDocument = doc;
    doc.body.append(root2);
    await panelMod.default.panels.mail.mount({
      root: root2,
      language: 'zh',
      invoke: async (m) => (m === 'snapshot' ? snapEmpty : {}),
      timeout: () => 0,
    });
    await new Promise((r) => setTimeout(r, 20));
    const txt2 = root2.textContent;
    assert.match(txt2, /信箱刷新失败/);
    assert.match(txt2, /街坊名录查询超时/);
    assert.match(txt2, /不代表信箱为空/);
    assert.doesNotMatch(txt2, /暂时还没有对话/);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});
