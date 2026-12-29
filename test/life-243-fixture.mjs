import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

export const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
export const second = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export async function dressingFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'life-dress-'));
  const calls = [], events = [];
  const control = { status: 200, image: png, wait: null };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const type = req.headers['content-type'];
    if (type.startsWith('multipart/')) {
      const form = await new Response(bytes, { headers: { 'content-type': type } }).formData();
      const images = [...form.getAll('image[]'), ...form.getAll('image')];
      calls.push({ path: req.url, prompt: form.get('prompt'),
        image: await Promise.all(images.map(async f => 'data:' + f.type + ';base64,' + Buffer.from(await f.arrayBuffer()).toString('base64'))) });
    } else calls.push({ path: req.url, ...JSON.parse(bytes) });
    if (control.wait) await control.wait;
    res.writeHead(control.status, { 'content-type': 'application/json' });
    res.end(control.status === 200
      ? JSON.stringify({ data: [{ b64_json: control.image.split(',')[1] }] })
      : JSON.stringify({ error: 'image unsupported, too many reference images' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cfg = { ...LIFE_DEFAULTS(), enabled: true, imageEnabled: true, imageUseRefs: true, imageCastChance: 0,
    imagePreset: 'custom', imageProtocol: 'openai', imageApi: 'http://127.0.0.1:' + server.address().port,
    imageKey: 'offline-only', imageModel: 'seedream-local', weatherMode: 'builtin', hubUrl: '', townUrl: '' };
  const now = new Date('2026-12-28T14:20:00+08:00');
  const host = { log: { info() {}, warn() {}, debug() {}, error() {}, trace() {} }, store: {},
    pushEvent: async event => { events.push(event); }, broadcastState() {}, pushDeferred() {}, drainPendingEvents: async () => [] };
  let world;
  async function reload() {
    if (world) await world.stop();
    world = new LifeWorld({ cfg, dataDir: dir, botName: '圆圆', now: () => new Date(now) });
    await world.start(host);
  }
  await reload();
  world.library.saveSettings({ policy: 'off', cooldownMin: 0 });
  const add = (category, id, name, slot, image = png, appearance = name + '外观') =>
    world.library.upsert({ category, id, name, appearance, aliases: ['同名'], tags: ['收藏'], slot, imageDataUrls: image ? [image] : [] });
  const invoke = (method, args = {}) => world.webUi().invoke('extensions', method, [args]);
  const item = (category, id) => {
    const { name, version, slot } = world.library.getForDressing(category, id);
    return { name, version, ...(slot ? { slot } : {}), category, id };
  };
  return { dir, now, cfg, control, calls, events, get world() { return world; }, add, invoke, item, reload,
    async close() {
      control.release?.();
      await world.stop();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    } };
}
