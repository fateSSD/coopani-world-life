/**
 * 模拟鱼生 —— 生图后端解析与密钥读取（复用 Journey 成熟预设，支持共用密钥）。
 */

export type LifeImageProtocol = 'openai' | 'qwen' | 'gemini' | 'comfyui';
export type LifeImagePreset = 'doubao' | 'openai' | 'qwen' | 'gemini' | 'custom';

export const LIFE_IMAGE_KEY_NAME = 'LIFE_IMAGE_KEY';
export const JOURNEY_IMAGE_KEY_NAME = 'JOURNEY_IMAGE_KEY';

export interface LifeImageBackend {
  readonly protocol: LifeImageProtocol;
  readonly api: string;
  readonly model: string;
  readonly size: string;
  readonly note: string;
  readonly sizeNote: string;
}

interface PresetSpec {
  readonly label: string;
  readonly api: string;
  readonly model: string;
  readonly size: string;
  readonly minPixels: number;
}

const PRESETS: Readonly<Record<Exclude<LifeImagePreset, 'custom'>, PresetSpec>> = {
  doubao: {
    label: '豆包 Seedream（火山方舟）',
    api: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seedream-5-0-260128',
    size: '2048x2048',
    minPixels: 3_686_400,
  },
  openai: {
    label: 'OpenAI',
    api: 'https://api.openai.com/v1',
    model: 'gpt-image-1',
    size: '1024x1024',
    minPixels: 0,
  },
  qwen: {
    label: '千问 Qwen-Image（百炼 / Token Plan）',
    api: 'https://dashscope.aliyuncs.com',
    model: 'qwen-image-3.0-pro',
    size: '1024x1024',
    minPixels: 0,
  },
  gemini: {
    label: 'Gemini 图像（Google / 兼容中转）',
    api: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-flash-image',
    size: '1024x1024',
    minPixels: 0,
  },
};

const QWEN_OFFICIAL_APIS: readonly string[] = [
  'https://dashscope.aliyuncs.com',
  'https://token-plan.maas.qianwenaiapi.com',
  'https://dashscope-intl.aliyuncs.com',
  'https://token-plan.ap-southeast-1.maas.aliyuncs.com',
];

function normEndpoint(v: string | undefined): string {
  return (v ?? '').trim().toLowerCase().replace(/\/+$/, '');
}

const PRESET_APIS = Array.from(new Set([
  ...Object.values(PRESETS).map((p) => normEndpoint(p.api)),
  ...QWEN_OFFICIAL_APIS.map((u) => normEndpoint(u)),
]));
const PRESET_MODELS = Object.values(PRESETS).map((p) => normEndpoint(p.model));

function isForeignPresetValue(
  value: string,
  mine: string | readonly string[] | undefined,
  table: readonly string[],
): boolean {
  const v = normEndpoint(value);
  if (!v) return false;
  const ownList = Array.isArray(mine) ? mine : (mine ? [mine] : []);
  if (ownList.some((x) => normEndpoint(x) === v)) return false;
  return table.includes(v);
}

export function presetLabel(preset: string | undefined): string {
  if (preset === 'doubao' || preset === 'openai' || preset === 'qwen' || preset === 'gemini') return PRESETS[preset].label;
  return '自定义';
}

export function presetDefaults(preset: string): {
  api: string;
  model: string;
  size: string;
  minPixels: number;
} | null {
  const raw = (preset ?? '').trim();
  if (raw !== 'doubao' && raw !== 'openai' && raw !== 'qwen' && raw !== 'gemini') return null;
  const p = PRESETS[raw];
  return { api: p.api, model: p.model, size: p.size, minPixels: p.minPixels };
}

function pixelsOf(size: string): number {
  const m = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(size.trim());
  return m ? Number(m[1]) * Number(m[2]) : 0;
}

/**
 * 把 `2048×2048`、`2048*2048`、`2048 X 2048` 这些写法统一成服务商真正认的 `2048x2048`。
 *
 * 2026-12-11 查出来的：解析这一层本来就认全角 `×`（正则里有 `[x×*]`），
 * 可**发出去的还是原样那个全角串** —— 服务商不认，不报错，直接按自己的默认档出图。
 * 现象就是「填了 2048 方图，回来 2496x1664」，白等一轮还不知道为什么。
 * 认不出的写法原样返回，不猜。
 */
export function normalizeSizeText(size: string | undefined): string {
  const raw = String(size ?? '').trim();
  const m = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(raw);
  return m ? `${Number(m[1])}x${Number(m[2])}` : raw;
}

export function liftToMinPixels(size: string, minPixels: number): { size: string; lifted: boolean } {
  if (!minPixels) return { size, lifted: false };
  const px = pixelsOf(size);
  if (!px || px >= minPixels) return { size, lifted: false };
  const m = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(size.trim());
  if (!m) return { size, lifted: false };
  const scale = Math.sqrt(minPixels / px);
  const w = Math.ceil((Number(m[1]) * scale) / 8) * 8;
  const h = Math.ceil((Number(m[2]) * scale) / 8) * 8;
  return { size: `${w}x${h}`, lifted: true };
}

export function resolveImageBackend(cfg: {
  readonly imageProtocol?: string;
  readonly imagePreset?: string;
  readonly imageApi?: string;
  readonly imageModel?: string;
  readonly imageSize?: string;
  readonly imageWorkflow?: string;
}): LifeImageBackend {
  const raw = (cfg.imageProtocol ?? '').trim();
  const isComfy = /^comfy/i.test(raw);
  if (isComfy) {
    const api = (cfg.imageApi ?? '').trim() || 'http://127.0.0.1:8188';
    const wf = (cfg.imageWorkflow ?? '').trim();
    return {
      protocol: 'comfyui',
      api,
      model: '',
      size: normalizeSizeText(cfg.imageSize),
      note: wf
        ? `本地 ComfyUI（${api}，workflow：${wf.split(/[\\/]/).pop() ?? wf}）`
        : `本地 ComfyUI（${api}）—— 尚未选择 workflow`,
      sizeNote: '',
    };
  }

  const presetName = (cfg.imagePreset ?? 'doubao').trim() as LifeImagePreset;
  const preset = presetName === 'doubao' || presetName === 'openai' || presetName === 'qwen' || presetName === 'gemini'
    ? PRESETS[presetName]
    : null;
  const typedApi = (cfg.imageApi ?? '').trim();
  const typedModel = (cfg.imageModel ?? '').trim();
  const isQwen = /^qwen/i.test(raw)
    || presetName === 'qwen'
    || (presetName === 'custom' && /\/services\/aigc\/multimodal-generation\/generation\/?$/i.test(typedApi));
  const isGemini = !isQwen && (
    /^gemini/i.test(raw)
    || presetName === 'gemini'
    || (presetName === 'custom' && (
      /:generateContent\/?$/i.test(typedApi)
      || /generativelanguage\.googleapis\.com/i.test(typedApi)
    ))
  );

  const ownApis = presetName === 'qwen' ? QWEN_OFFICIAL_APIS : preset?.api;
  const staleApi = !!preset && isForeignPresetValue(typedApi, ownApis, PRESET_APIS);
  const staleModel = !!preset && isForeignPresetValue(typedModel, preset.model, PRESET_MODELS);

  const api = (staleApi ? '' : typedApi) || preset?.api || '';
  const model = (staleModel ? '' : typedModel) || preset?.model || '';
  const wantSize = (cfg.imageSize ?? '').trim() || preset?.size || '';
  const fixed = wantSize && preset ? liftToMinPixels(wantSize, preset.minPixels) : { size: wantSize, lifted: false };
  const who = preset ? preset.label : '自定义云端服务';

  return {
    protocol: isQwen ? 'qwen' : (isGemini ? 'gemini' : 'openai'),
    api,
    model,
    size: normalizeSizeText(fixed.size),
    note: api ? `云端 · ${who}（${api}${model ? `，模型 ${model}` : ''}）` : `云端 · ${who}（未填地址）`,
    sizeNote: fixed.lifted ? `尺寸 ${wantSize} 已按最低像素抬升至 ${fixed.size}` : '',
  };
}

export interface SecretPorts {
  read?(name: string): string;
  write?(name: string, value: string): void;
}

/**
 * 解析生图密钥：
 * `LIFE_IMAGE_KEY` > 手填 `cfg.imageKey` > 共享 `JOURNEY_IMAGE_KEY` > 环境变量兜底。
 */
export function resolveLifeImageKey(ports: SecretPorts | undefined, fromConfig = ''): { key: string; source: 'life' | 'config' | 'journey' | 'none' } {
  const lifeSecret = String(ports?.read?.(LIFE_IMAGE_KEY_NAME) ?? process.env[LIFE_IMAGE_KEY_NAME] ?? '').trim();
  if (lifeSecret) return { key: lifeSecret, source: 'life' };
  const cfgKey = String(fromConfig ?? '').trim().replace(/^Bearer\s+/i, '').trim();
  if (cfgKey) return { key: cfgKey, source: 'config' };
  const journeySecret = String(ports?.read?.(JOURNEY_IMAGE_KEY_NAME) ?? process.env[JOURNEY_IMAGE_KEY_NAME] ?? '').trim();
  if (journeySecret) return { key: journeySecret, source: 'journey' };
  return { key: '', source: 'none' };
}

export function adoptLifeImageKey(ports: SecretPorts | undefined, fromConfig: string): string {
  const val = String(fromConfig ?? '').trim().replace(/^Bearer\s+/i, '').trim();
  if (!val || !ports?.write) return fromConfig;
  const stored = String(ports.read?.(LIFE_IMAGE_KEY_NAME) ?? '').trim();
  if (stored === val) return '';
  try {
    ports.write(LIFE_IMAGE_KEY_NAME, val);
    if (String(ports.read?.(LIFE_IMAGE_KEY_NAME) ?? '').trim() === val) return '';
  } catch {
    // 写入失败则保留配置里那份
  }
  return fromConfig;
}
