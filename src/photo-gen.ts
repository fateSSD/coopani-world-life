/**
 * 模拟鱼生 —— 云端（OpenAI / 千问）与本地 ComfyUI 生图执行器 + PNG 底部水印裁切。
 */

import { deflateSync, inflateSync } from 'node:zlib';

export const WATERMARK_CROP_RATIO = 0.08;
const QWEN_PATH = '/api/v1/services/aigc/multimodal-generation/generation';
const GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash-image';

const GEMINI_ASPECT_RATIOS: ReadonlyArray<readonly [string, number]> = [
  ['1:1', 1],
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['4:3', 4 / 3],
  ['3:4', 3 / 4],
  ['3:2', 3 / 2],
  ['2:3', 2 / 3],
  ['5:4', 5 / 4],
  ['4:5', 4 / 5],
  ['21:9', 21 / 9],
];

export function geminiAspectRatioOf(size: string | undefined): string {
  const s = String(size ?? '').trim();
  if (!s) return '1:1';
  const rm = /^(\d{1,2})\s*:\s*(\d{1,2})$/.exec(s);
  if (rm) {
    const exact = `${Number(rm[1])}:${Number(rm[2])}`;
    if (GEMINI_ASPECT_RATIOS.some(([k]) => k === exact)) return exact;
  }
  const wh = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(s);
  if (!wh) return '1:1';
  const w = Number(wh[1]);
  const h = Number(wh[2]);
  if (!(w > 0 && h > 0)) return '1:1';
  const target = w / h;
  let best = '1:1';
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const [label, r] of GEMINI_ASPECT_RATIOS) {
    const diff = Math.abs(Math.log(target / r));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = label;
    }
  }
  return best;
}

function buildGeminiGenerateUrl(base: string, model: string): string {
  if (/:generateContent$/i.test(base)) return base;
  const cleanModel = model.replace(/^models\//i, '').trim() || GEMINI_DEFAULT_MODEL;
  const encoded = encodeURIComponent(cleanModel);
  if (/\/v1(beta)?$/i.test(base)) return `${base}/models/${encoded}:generateContent`;
  return `${base}/v1beta/models/${encoded}:generateContent`;
}

function parseDataUriInline(dataUri: string): { mimeType: string; data: string } | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUri);
  if (!m) return null;
  return { mimeType: m[1].toLowerCase(), data: m[2] };
}

export function isGptImageModel(model: string): boolean {
  return /^(gpt-image|chatgpt-image)/i.test(String(model ?? '').trim());
}

export function isOpenAiEditsBackend(api: string, model: string, isQwen = false): boolean {
  if (isQwen) return false;
  const host = String(api ?? '').toLowerCase();
  const mdl = String(model ?? '').trim();
  if (/volces\.com|ark\.cn-beijing/.test(host) || /doubao-seedream|seedream/i.test(mdl)) return false;
  return isGptImageModel(mdl) || (/api\.openai\.com/i.test(host) && !/dall-e/i.test(mdl));
}

function dataUriToBlob(dataUri: string, idx: number): { blob: Blob; filename: string } | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUri);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  const buf = Buffer.from(m[2], 'base64');
  return { blob: new Blob([buf], { type: mime }), filename: `ref-${idx + 1}.${ext}` };
}

/** 判断后端是否会显式尊重 `watermark: false` 或原生无水印（如千问 / Gemini / 豆包方舟 / OpenAI GPT 图像模型）。 */
export function isNoWatermarkLifeBackend(
  backend: { api?: string; model?: string; protocol?: string },
  preset?: string,
): boolean {
  if (/^(qwen|gemini)/i.test(String(backend.protocol ?? ''))) return true;
  const p = String(preset ?? '').trim();
  if (p === 'doubao' || p === 'gemini') return true;
  const host = String(backend.api ?? '').toLowerCase();
  const model = String(backend.model ?? '').toLowerCase();
  if (isGptImageModel(model)) return true;
  return /volces\.com|ark\.cn-beijing|generativelanguage\.googleapis\.com/.test(host) || /doubao-seedream|seedream/.test(model);
}

/**
 * 与环游世界对齐的水印裁切判据：按后端实际是否加水印决定，而非按品牌反裁。
 * 豆包方舟与千问均原生支持关水印，`auto` 下不再白裁掉底部 8% 画面。
 */
export function shouldCropLifeWatermark(
  mode: string | undefined,
  protocol: string,
  noWatermark = false,
): boolean {
  if (mode === 'off') return false;
  if (mode === 'crop') return true;
  if (noWatermark) return false;
  return protocol !== 'comfyui';
}

export interface CloudPhotoRequest {
  protocol: 'openai' | 'qwen' | 'gemini';
  api: string;
  key: string;
  model: string;
  prompt: string;
  size: string;
  refs?: string[];
  allowDropRefs?: boolean;
  /** 换装间严格一次提交，禁止截断参考图或在服务拒绝后自动重试。 */
  strictReferences?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ComfyPhotoRequest {
  api: string;
  key?: string;
  workflow: string;
  prompt: string;
  negative?: string;
  promptNode?: string;
  negativeNode?: string;
  size?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface PhotoBytes {
  bytes: Uint8Array;
  mime: string;
  refsDropped?: boolean;
  imageSeed?: number;
}

export function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function combineSignal(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const to = AbortSignal.timeout(Math.max(5_000, timeoutMs));
  return external ? AbortSignal.any([to, external]) : to;
}

function firstCloudImage(payload: unknown): { b64_json?: string; url?: string } | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (Array.isArray(obj.candidates)) {
    for (const cand of obj.candidates) {
      const parts = (cand as { content?: { parts?: unknown } } | null)?.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (!part || typeof part !== 'object') continue;
        const p = part as Record<string, unknown>;
        const inline = (p.inlineData ?? p.inline_data) as Record<string, unknown> | undefined;
        if (inline && typeof inline.data === 'string' && inline.data) {
          return { b64_json: inline.data };
        }
      }
    }
  }
  if (Array.isArray(obj.data) && obj.data[0] && typeof obj.data[0] === 'object') {
    return obj.data[0] as { b64_json?: string; url?: string };
  }
  const output = obj.output as { choices?: Array<{ message?: { content?: Array<{ image?: unknown }> } }> } | undefined;
  const imgUrl = output?.choices?.[0]?.message?.content?.find((x) => typeof x?.image === 'string')?.image;
  if (typeof imgUrl === 'string' && imgUrl) return { url: imgUrl };
  return null;
}

export function dressingRefLimit(backend: { protocol: string; model: string }): number {
  if (backend.protocol === 'comfyui' || /dall[-_ ]?e/i.test(backend.model)) return 0;
  return backend.protocol === 'gemini' ? 6 : backend.protocol === 'qwen' ? 3 : 4;
}

export async function shootLifePhotoCloud(req: CloudPhotoRequest): Promise<PhotoBytes> {
  if (req.signal?.aborted) throw new Error('生图已取消');
  const base = req.api.trim().replace(/\/+$/, '');
  if (!base) throw new Error('生图服务地址未填写');
  const isQwen = req.protocol === 'qwen';
  const isGemini = req.protocol === 'gemini';
  const timeout = req.timeoutMs ?? 90_000;
  const refs = (req.refs ?? []).filter((u) => typeof u === 'string' && u.startsWith('data:image/'));
  if (req.strictReferences && (!refs.length || refs.length !== req.refs?.length
    || refs.length > dressingRefLimit(req) || refs.some(u => !parseDataUriInline(u)))) {
    throw new Error('无法完整发送搭配参考图，请检查图片格式和张数。');
  }
  const explicitModel = req.model.trim();
  const modelName = explicitModel || (isQwen ? 'qwen-image-3.0-pro' : (isGemini ? GEMINI_DEFAULT_MODEL : 'gpt-image-1'));
  const url = isQwen
    ? (/multimodal-generation\/generation$/.test(base) ? base : `${base}${QWEN_PATH}`)
    : (isGemini ? buildGeminiGenerateUrl(base, modelName) : `${base}/images/generations`);
  const useOpenAiEdits = refs.length > 0 && !isGemini && isOpenAiEditsBackend(base, explicitModel, isQwen);
  let withRefs = refs.length > 0;
  let sizeField: 'size' | 'image_size' | null = 'size';
  let withFormat = true;
  let withN = true;
  let withWatermark = true;
  let withQwenSize = true;
  let withGeminiAspect = true;
  const sizeValue = req.size.trim() || (isQwen || isGemini ? '1024x1024' : '2048x2048');

  const authHeaders: Record<string, string> = {};
  if (req.key.trim()) {
    if (isGemini) authHeaders['x-goog-api-key'] = req.key.trim();
    else authHeaders.authorization = `Bearer ${req.key.trim()}`;
  }
  const headers: Record<string, string> = { 'content-type': 'application/json', ...authHeaders };

  const buildPayload = (): Record<string, unknown> => {
    if (isGemini) {
      const parts: Record<string, unknown>[] = [];
      if (withRefs) {
        for (const u of refs.slice(0, 6)) {
          const inline = parseDataUriInline(u);
          if (inline) parts.push({ inlineData: inline });
        }
      }
      parts.push({ text: req.prompt });
      const generationConfig: Record<string, unknown> = {
        responseModalities: ['TEXT', 'IMAGE'],
      };
      if (withGeminiAspect) {
        generationConfig.imageConfig = { aspectRatio: geminiAspectRatioOf(sizeValue) };
      }
      return {
        contents: [{ role: 'user', parts }],
        generationConfig,
      };
    }
    if (isQwen) {
      const parameters: Record<string, unknown> = {};
      if (withQwenSize) parameters.size = sizeValue.replace(/[×xX]/g, '*');
      const content: Record<string, unknown>[] = withRefs
        ? [...refs.slice(0, 3).map((u) => ({ image: u })), { text: req.prompt }]
        : [{ text: req.prompt }];
      const payload: Record<string, unknown> = {
        model: modelName,
        input: { messages: [{ role: 'user', content }] },
      };
      if (Object.keys(parameters).length) payload.parameters = parameters;
      return payload;
    }
    const payload: Record<string, unknown> = {
      model: modelName,
      prompt: req.prompt,
      ...(withFormat ? { response_format: 'b64_json' } : {}),
      ...(withN ? { n: 1 } : {}),
      ...(withRefs ? { image: refs } : {}),
      ...(withWatermark ? { watermark: false } : {}),
      ...(sizeField ? { [sizeField]: sizeValue } : {}),
    };
    return payload;
  };

  const post = (payload: Record<string, unknown>) => fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: combineSignal(timeout, req.signal),
  });

  const postOpenAiEdits = (): Promise<Response> => {
    const editsBase = base.replace(/\/images\/(generations|edits)$/i, '');
    const editsUrl = `${editsBase}/images/edits`;
    const fd = new FormData();
    fd.append('model', modelName);
    fd.append('prompt', req.prompt);
    if (withN) fd.append('n', '1');
    if (sizeField) fd.append('size', sizeValue);
    const blobs = refs.slice(0, 4)
      .map((u, i) => dataUriToBlob(u, i))
      .filter((x): x is { blob: Blob; filename: string } => x !== null);
    if (blobs.length === 1) {
      fd.append('image', blobs[0].blob, blobs[0].filename);
    } else {
      for (const b of blobs) fd.append('image[]', b.blob, b.filename);
    }
    return fetch(editsUrl, {
      method: 'POST',
      headers: authHeaders,
      body: fd,
      signal: combineSignal(timeout, req.signal),
    });
  };

  const allowDropRefs = req.allowDropRefs !== false;
  let res: Response | null = null;
  if (useOpenAiEdits) {
    res = await postOpenAiEdits();
    for (let i = 0; !req.strictReferences && i < 2 && res.status === 400; i += 1) {
      const peek = (await res.clone().text()).slice(0, 400);
      const snap = `${sizeField}|${withN}`;
      if (sizeField !== null && /(^|[^a-z])size([^a-z]|$)|尺寸|分辨率/i.test(peek)) sizeField = null;
      else if (withN && /(^|[^a-z])n([^a-z]|$)|num_images|batch/i.test(peek)) withN = false;
      if (snap === `${sizeField}|${withN}`) break;
      res = await postOpenAiEdits();
    }
    // center 模式禁止静默去掉参考图回退纯文生图（IPC/1 L5）
    if (!req.strictReferences && !res.ok && (res.status === 400 || res.status === 404)) {
      if (!allowDropRefs) {
        const errTxt = (await res.text().catch(() => '')).slice(0, 260);
        throw new Error(`中心模式禁止在参考图被拒后静默降级无参考重试（/images/edits HTTP ${res.status}${errTxt ? `：${errTxt}` : ''}）`);
      }
      withRefs = false;
      sizeField = 'size';
      withN = true;
      res = null;
    }
  }

  if (!res) {
    res = await post(buildPayload());
    for (let i = 0; !req.strictReferences && i < 3 && res.status === 400; i += 1) {
      const peek = (await res.clone().text()).slice(0, 400);
      const snap = `${sizeField}|${withFormat}|${withWatermark}|${withN}|${withRefs}|${withQwenSize}|${withGeminiAspect}`;
      if (isGemini) {
        if (withGeminiAspect && /imageConfig|image_config|aspectRatio|aspect_ratio|unknown name|invalid json|generationConfig/i.test(peek)) {
          withGeminiAspect = false;
        } else if (withRefs && allowDropRefs) {
          withRefs = false;
        } else if (withGeminiAspect) {
          withGeminiAspect = false;
        }
      } else if (isQwen) {
        if (withQwenSize && /size|尺寸|分辨率|像素|resolution/i.test(peek)) withQwenSize = false;
        else if (withRefs && allowDropRefs && /image|refer|multimodal|编辑|图片|参考/i.test(peek)) withRefs = false;
      } else if (/image_size/i.test(peek) && sizeField !== 'image_size') {
        sizeField = 'image_size';
      } else if (withN && /(^|[^a-z])n([^a-z]|$)|num_images|batch/i.test(peek)) {
        withN = false;
      } else if (/response_format/i.test(peek) && withFormat) {
        withFormat = false;
      } else if (withRefs && allowDropRefs && /image/i.test(peek) && /(too many|invalid|unsupported|not support|exceed|maximum|超出|不支持|无效)/i.test(peek)) {
        withRefs = false;
      } else if (/watermark|水印/i.test(peek) && withWatermark) {
        withWatermark = false;
      } else if (/size|尺寸|分辨率/i.test(peek) && sizeField !== null) {
        sizeField = null;
      }
      if (snap === `${sizeField}|${withFormat}|${withWatermark}|${withN}|${withRefs}|${withQwenSize}|${withGeminiAspect}`) break;
      res = await post(buildPayload());
    }
  }

  if (!res.ok) {
    if (req.strictReferences) throw new Error(`生图服务未接受本次请求（HTTP ${res.status}）。未自动重试，请核对服务设置和多图支持后再拍。`);
    const errTxt = (await res.text().catch(() => '')).slice(0, 260);
    throw new Error(`生图服务返回 HTTP ${res.status}${errTxt ? `：${errTxt}` : ''}`);
  }

  const raw = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('生图服务返回的不是有效 JSON');
  }
  const first = firstCloudImage(parsed);
  if (!first) throw new Error('生图返回中未找到图像字段');
  const refsDropped = refs.length > 0 && !withRefs;

  if (typeof first.b64_json === 'string' && first.b64_json) {
    const bytes = new Uint8Array(Buffer.from(first.b64_json, 'base64'));
    const mime = sniffImageMime(bytes);
    if (!mime) throw new Error('返回的 b64_json 不是有效图像');
    return { bytes, mime, ...(refsDropped ? { refsDropped: true } : {}) };
  }

  if (typeof first.url === 'string' && /^data:image\//i.test(first.url)) {
    const m = /^data:([^;,]+);base64,(.*)$/i.exec(first.url);
    if (m) {
      const bytes = new Uint8Array(Buffer.from(m[2], 'base64'));
      if (req.strictReferences && !sniffImageMime(bytes)) throw new Error('未收到有效成片。');
      const mime = sniffImageMime(bytes) ?? m[1].toLowerCase();
      return { bytes, mime, ...(refsDropped ? { refsDropped: true } : {}) };
    }
  }

  if (typeof first.url === 'string' && /^https?:\/\//.test(first.url)) {
    const dl = await fetch(first.url, { signal: combineSignal(timeout, req.signal) });
    if (!dl.ok) throw new Error(`下载生图结果失败（HTTP ${dl.status}）`);
    const bytes = new Uint8Array(await dl.arrayBuffer());
    if (req.strictReferences && !sniffImageMime(bytes)) throw new Error('未收到有效成片。');
    const mime = sniffImageMime(bytes) ?? 'image/png';
    return { bytes, mime, ...(refsDropped ? { refsDropped: true } : {}) };
  }

  throw new Error('生图返回缺少可用图片数据');
}

export function parseComfyWorkflow(rawText: string): Record<string, unknown> {
  const raw = (rawText ?? '').trim();
  if (!raw) throw new Error('请先粘贴 ComfyUI 的 API Format workflow JSON');
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch (e) {
    throw new Error(`ComfyUI workflow 不是合法 JSON：${(e as Error).message}`);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('ComfyUI workflow 顶层须为节点对象');
  }
  const rec = obj as Record<string, unknown>;
  if (Array.isArray(rec.nodes) && Array.isArray(rec.links)) {
    throw new Error('当前粘贴的是界面格式 workflow，请在 ComfyUI 菜单使用 Export (API Format)');
  }
  return rec;
}

export function prepareComfyPayload(req: ComfyPhotoRequest): Record<string, unknown> {
  const wf = structuredClone(parseComfyWorkflow(req.workflow));
  const ids = Object.keys(wf);

  const hasText = (node: unknown): boolean => {
    const inputs = (node as { inputs?: Record<string, unknown> })?.inputs;
    return Boolean(inputs && typeof inputs.text === 'string');
  };

  let promptId = (req.promptNode ?? '').trim();
  if (promptId) {
    if (!wf[promptId] || !hasText(wf[promptId])) {
      throw new Error(`指定的提示词节点 ${promptId} 不存在或不含文本输入`);
    }
  } else {
    // 顺着采样器 positive 引用找，找不到则回退首个 CLIPTextEncode
    for (const n of Object.values(wf)) {
      const inputs = (n as { inputs?: Record<string, unknown> })?.inputs;
      if (inputs && Array.isArray(inputs.positive) && typeof inputs.positive[0] === 'string') {
        const refId = String(inputs.positive[0]);
        if (hasText(wf[refId])) { promptId = refId; break; }
      }
    }
    if (!promptId) {
      promptId = ids.find((id) => /CLIPTextEncode/i.test(String((wf[id] as { class_type?: string })?.class_type || '')) && hasText(wf[id])) || '';
    }
    if (!promptId) throw new Error('无法在 workflow 中定位正向提示词节点，请手动填写节点 ID');
  }

  ((wf[promptId] as { inputs: Record<string, unknown> }).inputs).text = req.prompt;

  /*
   * 负向注入（IPC/1 L4）。
   *
   * `negative` 一旦传了（包括空串）就执行**替换/清空**语义，不能沿用工作流里
   * 不透明的旧负向词。定位顺序：显式 negativeNode → 采样器 negative 引用 →
   * 另一个 CLIPTextEncode。非空负向找不到节点时明确报错，绝不假装已应用；
   * 空负向找不到节点则视为「本来就没有可清空的」。
   */
  if (req.negative !== undefined) {
    let negId = (req.negativeNode ?? '').trim();
    if (negId) {
      if (negId === promptId) {
        throw new Error(`指定的负向提示词节点 ${negId} 不能与正向提示词节点相同`);
      }
      if (!wf[negId] || !hasText(wf[negId])) {
        throw new Error(`指定的负向提示词节点 ${negId} 不存在或不含文本输入`);
      }
    } else {
      for (const n of Object.values(wf)) {
        const inputs = (n as { inputs?: Record<string, unknown> })?.inputs;
        if (inputs && Array.isArray(inputs.negative) && typeof inputs.negative[0] === 'string') {
          const refId = String(inputs.negative[0]);
          if (refId !== promptId && hasText(wf[refId])) { negId = refId; break; }
        }
      }
      if (!negId) {
        negId = ids.find((id) => id !== promptId
          && /CLIPTextEncode/i.test(String((wf[id] as { class_type?: string })?.class_type || ''))
          && hasText(wf[id])) || '';
      }
      if (!negId && req.negative.trim()) {
        throw new Error('无法在 workflow 中定位负向提示词节点：请填写负向节点 ID，或把中心规则的负向模块关掉');
      }
    }
    if (negId) ((wf[negId] as { inputs: Record<string, unknown> }).inputs).text = req.negative;
  }

  if (req.size?.trim()) {
    const m = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(req.size.trim());
    if (m) {
      const w = Math.max(256, Math.min(4096, Math.round(Number(m[1]) / 8) * 8));
      const h = Math.max(256, Math.min(4096, Math.round(Number(m[2]) / 8) * 8));
      for (const n of Object.values(wf)) {
        const inputs = (n as { inputs?: Record<string, unknown> })?.inputs;
        if (inputs && typeof inputs.width === 'number' && typeof inputs.height === 'number') {
          inputs.width = w;
          inputs.height = h;
        }
      }
    }
  }

  for (const n of Object.values(wf)) {
    const inputs = (n as { inputs?: Record<string, unknown> })?.inputs;
    if (inputs && typeof inputs.seed === 'number') {
      inputs.seed = Math.floor(Math.random() * 2_000_000_000);
    }
  }
  return wf;
}

/** 只读静态探测 ComfyUI 工作流是否真正具备与正向节点不冲突的负向节点。 */
export function probeComfyNegativeNode(
  workflowRaw: string | undefined,
  promptNode?: string,
  negativeNode?: string,
): { ok: boolean; nodeId?: string; existingText?: string; reason?: string } {
  const raw = String(workflowRaw ?? '').trim();
  if (!raw) return { ok: false, reason: '未填写 ComfyUI 工作流 JSON' };
  let wf: Record<string, unknown>;
  try {
    wf = parseComfyWorkflow(raw);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  const hasText = (node: unknown): boolean => {
    const inputs = (node as { inputs?: Record<string, unknown> })?.inputs;
    return Boolean(inputs && typeof inputs.text === 'string');
  };
  const ids = Object.keys(wf);
  let promptId = String(promptNode ?? '').trim();
  if (promptId) {
    if (!wf[promptId] || !hasText(wf[promptId])) {
      return { ok: false, reason: `指定的正向提示词节点 ${promptId} 不存在或不含文本输入` };
    }
  } else {
    for (const n of Object.values(wf)) {
      const inputs = (n as { inputs?: Record<string, unknown> })?.inputs;
      if (inputs && Array.isArray(inputs.positive) && typeof inputs.positive[0] === 'string') {
        const refId = String(inputs.positive[0]);
        if (hasText(wf[refId])) { promptId = refId; break; }
      }
    }
    if (!promptId) {
      promptId = ids.find((id) => /CLIPTextEncode/i.test(String((wf[id] as { class_type?: string })?.class_type || '')) && hasText(wf[id])) || '';
    }
  }
  let negId = String(negativeNode ?? '').trim();
  if (negId) {
    if (promptId && negId === promptId) {
      return { ok: false, reason: `指定的负向提示词节点 ${negId} 与正向节点冲突` };
    }
    if (!wf[negId] || !hasText(wf[negId])) {
      return { ok: false, reason: `指定的负向提示词节点 ${negId} 不存在或不含文本输入` };
    }
    const existingText = String(((wf[negId] as { inputs?: Record<string, unknown> })?.inputs?.text) ?? '');
    return { ok: true, nodeId: negId, existingText };
  }
  for (const n of Object.values(wf)) {
    const inputs = (n as { inputs?: Record<string, unknown> })?.inputs;
    if (inputs && Array.isArray(inputs.negative) && typeof inputs.negative[0] === 'string') {
      const refId = String(inputs.negative[0]);
      if (refId !== promptId && hasText(wf[refId])) {
        const existingText = String(((wf[refId] as { inputs?: Record<string, unknown> })?.inputs?.text) ?? '');
        return { ok: true, nodeId: refId, existingText };
      }
    }
  }
  const fallback = ids.find((id) => id !== promptId
    && /CLIPTextEncode/i.test(String((wf[id] as { class_type?: string })?.class_type || ''))
    && hasText(wf[id]));
  if (fallback) {
    const existingText = String(((wf[fallback] as { inputs?: Record<string, unknown> })?.inputs?.text) ?? '');
    return { ok: true, nodeId: fallback, existingText };
  }
  return { ok: false, reason: '工作流未检测到独立的负向提示词节点' };
}

function extractComfySeed(payload: Record<string, unknown>): number | undefined {
  for (const n of Object.values(payload)) {
    const inputs = (n as { inputs?: Record<string, unknown> })?.inputs;
    if (inputs && typeof inputs.seed === 'number' && Number.isFinite(inputs.seed)) {
      return Math.floor(inputs.seed);
    }
  }
  return undefined;
}

export async function shootLifePhotoComfy(req: ComfyPhotoRequest): Promise<PhotoBytes> {
  if (req.signal?.aborted) throw new Error('生图已取消');
  const base = req.api.trim().replace(/\/+$/, '').replace(/\/prompt$/i, '');
  if (!base) throw new Error('ComfyUI 地址未填写');
  const payload = prepareComfyPayload(req);
  const imageSeed = extractComfySeed(payload);
  const timeout = req.timeoutMs ?? 120_000;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (req.key?.trim()) headers.authorization = `Bearer ${req.key.trim()}`;

  const submitRes = await fetch(`${base}/prompt`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ prompt: payload, client_id: `coopani-life-${Date.now().toString(36)}` }),
    signal: combineSignal(timeout, req.signal),
  });
  if (!submitRes.ok) {
    throw new Error(`ComfyUI 拒绝提交（HTTP ${submitRes.status}）`);
  }
  const ans = (await submitRes.json()) as { prompt_id?: string };
  const promptId = typeof ans?.prompt_id === 'string' ? ans.prompt_id : '';
  if (!promptId) throw new Error('ComfyUI 未返回 prompt_id');

  const deadline = Date.now() + timeout;
  let outputs: Record<string, { images?: Array<{ filename?: string; subfolder?: string; type?: string }> }> | null = null;
  for (;;) {
    if (req.signal?.aborted) throw new Error('生图已取消');
    const histRes = await fetch(`${base}/history/${promptId}`, { signal: combineSignal(15_000, req.signal) });
    if (histRes.ok) {
      const h = (await histRes.json()) as Record<string, { outputs?: typeof outputs; status?: { status_str?: string } }>;
      if (h && h[promptId]) {
        if (h[promptId].status?.status_str === 'error') {
          throw new Error('ComfyUI 节点执行出错');
        }
        outputs = h[promptId].outputs ?? null;
        break;
      }
    }
    if (Date.now() > deadline) throw new Error('等待 ComfyUI 出图超时');
    await new Promise((r) => setTimeout(r, 800));
  }

  let picked: { filename: string; subfolder: string; type: string } | null = null;
  if (outputs) {
    for (const nodeOut of Object.values(outputs)) {
      const img = nodeOut?.images?.[0];
      if (img?.filename) {
        picked = {
          filename: String(img.filename),
          subfolder: String(img.subfolder || ''),
          type: String(img.type || 'output'),
        };
        break;
      }
    }
  }
  if (!picked) throw new Error('ComfyUI 已完成但未找到 SaveImage 输出');

  const q = new URLSearchParams(picked);
  const viewRes = await fetch(`${base}/view?${q.toString()}`, { signal: combineSignal(timeout, req.signal) });
  if (!viewRes.ok) throw new Error(`下载 ComfyUI 图片失败（HTTP ${viewRes.status}）`);
  const bytes = new Uint8Array(await viewRes.arrayBuffer());
  const mime = sniffImageMime(bytes) ?? 'image/png';
  return { bytes, mime, ...(imageSeed !== undefined ? { imageSeed } : {}) };
}

// ---------------------------------------------------------------------------
// 轻量零依赖 PNG 底部裁切（失败时原样返回）
// ---------------------------------------------------------------------------

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = (CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const buf = new Uint8Array(12 + data.length);
  const view = new DataView(buf.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) buf[4 + i] = type.charCodeAt(i);
  buf.set(data, 8);
  view.setUint32(8 + data.length, crc32(buf.subarray(4, 8 + data.length)));
  return buf;
}

function unfilter(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array | null {
  const stride = width * bpp;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const ft = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const prev = dst - stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? out[dst + x - bpp] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = x >= bpp && y > 0 ? out[prev + x - bpp] : 0;
      let pred = 0;
      if (ft === 1) pred = a;
      else if (ft === 2) pred = b;
      else if (ft === 3) pred = (a + b) >> 1;
      else if (ft === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (ft !== 0) {
        return null;
      }
      out[dst + x] = (raw[src + x] + pred) & 0xff;
    }
  }
  return out;
}

export function cropPngBottom(png: Uint8Array, ratio: number): Uint8Array {
  try {
    if (!(ratio > 0 && ratio < 0.5)) return png;
    for (let i = 0; i < 8; i += 1) if (png[i] !== PNG_SIG[i]) return png;
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const chunks: Array<{ type: string; data: Uint8Array }> = [];
    let p = 8;
    while (p + 8 <= png.length) {
      const len = view.getUint32(p);
      if (p + 12 + len > png.length) return png;
      const type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
      chunks.push({ type, data: png.subarray(p + 8, p + 8 + len) });
      p += 12 + len;
      if (type === 'IEND') break;
    }
    const ihdr = chunks.find((c) => c.type === 'IHDR');
    if (!ihdr || ihdr.data.length < 13) return png;
    const iv = new DataView(ihdr.data.buffer, ihdr.data.byteOffset, ihdr.data.byteLength);
    const width = iv.getUint32(0);
    const height = iv.getUint32(4);
    const ch = ihdr.data[8] === 8 && ihdr.data[12] === 0 ? CHANNELS[ihdr.data[9]] : 0;
    if (!ch) return png;

    const idat = chunks.filter((c) => c.type === 'IDAT');
    if (!idat.length) return png;
    const packed = new Uint8Array(idat.reduce((s, c) => s + c.data.length, 0));
    let off = 0;
    for (const c of idat) { packed.set(c.data, off); off += c.data.length; }
    const pixels = unfilter(new Uint8Array(inflateSync(Buffer.from(packed))), width, height, ch);
    if (!pixels) return png;

    const keep = Math.max(1, Math.floor(height * (1 - ratio)));
    if (keep >= height) return png;
    const stride = width * ch;
    const body = new Uint8Array(keep * (stride + 1));
    for (let y = 0; y < keep; y += 1) {
      const row = y * (stride + 1);
      const src = y * stride;
      body[row] = 1;
      for (let x = 0; x < stride; x += 1) {
        const left = x >= ch ? pixels[src + x - ch] : 0;
        body[row + 1 + x] = (pixels[src + x] - left) & 0xff;
      }
    }
    const newIhdr = new Uint8Array(ihdr.data);
    new DataView(newIhdr.buffer, newIhdr.byteOffset, newIhdr.byteLength).setUint32(4, keep);
    const parts: Uint8Array[] = [Uint8Array.from(PNG_SIG), makeChunk('IHDR', newIhdr)];
    for (const c of chunks) {
      if (c.type === 'IHDR' || c.type === 'IDAT' || c.type === 'IEND') continue;
      parts.push(makeChunk(c.type, c.data));
    }
    parts.push(makeChunk('IDAT', new Uint8Array(deflateSync(Buffer.from(body), { level: 9 }))));
    parts.push(makeChunk('IEND', new Uint8Array(0)));
    const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
    let wp = 0;
    for (const x of parts) { out.set(x, wp); wp += x.length; }
    return out;
  } catch {
    return png;
  }
}
