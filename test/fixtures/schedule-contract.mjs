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
    lf: '0937f92e819bb58e2c90e5fdb84579e200679f073a0762a1eb2eded5db6cb8db',
    crlf: 'b8988bbd9adfdbf14aa335db10dbcd9ecb0c51d931f1756b864daf4438291858',
  },
};

export function assertScheduleSnapshot(file, bytes) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, files[file][bytes.includes(13) ? 'crlf' : 'lf'], `${file} 与日程冻结快照有字节差异`);
  if (file === 'ENV_PROMPT.md') {
    assert.ok(Buffer.byteLength(bytes.toString('utf8').replaceAll('\r\n', '\n')) <= 5810, '静态提示不得超过 1a73af5 的 LF 字节数');
  }
}
