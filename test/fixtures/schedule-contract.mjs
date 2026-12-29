import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// 1a73af5 后仅重排分账和日程指引、同步 life_intent 与 prompt。
// LF 与 Windows autocrlf 各固定一个整文件字节摘要，不接受混合换行、空白变化或其他字段漂移。
const files = {
  'ENV_PROMPT.md': {
    lf: 'e710517f95db0b34c83baa276fce5d11ca9c85353321dddeef4d927676f4d92c',
    crlf: '61a0a44c656a69fd3aa08df8d90e210d9f5dd5c66c66d8e23c4165b082d21d6f',
  },
  'describe.json': {
    lf: '37c324c980b37e5a69e637c042fb5d6c607d8f96c8c4e6cd988757d53330cb06',
    crlf: 'f2100990059400901526ee312485ad33648ecdb4e289ee9375ec028062fb19d8',
  },
};

// 3.16.1 仅更正赠礼照的设置说明。先锁新版原始字节，再还原这一处说明，复核旧版整文件摘要。
const giftDescription = {
  old: '旅行归来（phase=home）自动把带回的纪念品送出去并拍一张赠礼合照；单趟最多 1 张，可在家园「旅行陈列角」手动补拍或重拍。',
  current: '旅行归来后自动用纪念品拍一张赠礼合照。拍照不会送出实物。每趟最多自动拍 1 张，可在家园「旅行陈列角」手动补拍或重拍。',
  lf: 'c864cd99d09f2916ea85252352cdcda34e120ce3379e39503a206c6c4037b151',
  crlf: 'e2c689d29a0ac390566a7528d1fcd953fd331e2ac4247a90bfc5ed0cef5a3805',
};

export function assertScheduleSnapshot(file, bytes) {
  if (file === 'describe.json') {
    const text = bytes.toString('utf8');
    assert.equal(JSON.parse(text).config['worlds.life.autoSouvenirGiftPhoto'].description, giftDescription.current);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), giftDescription[bytes.includes(13) ? 'crlf' : 'lf']);
    bytes = Buffer.from(text.replace(giftDescription.current, giftDescription.old));
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, files[file][bytes.includes(13) ? 'crlf' : 'lf'], `${file} 与日程冻结快照有字节差异`);
  if (file === 'ENV_PROMPT.md') {
    assert.ok(Buffer.byteLength(bytes.toString('utf8').replaceAll('\r\n', '\n')) <= 5810, '静态提示不得超过 1a73af5 的 LF 字节数');
  }
  return bytes;
}
