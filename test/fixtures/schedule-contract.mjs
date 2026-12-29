import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// 254 在日程版上追加城镇静态原则及事件，复用两个工具的预算。
// LF 与 Windows autocrlf 各固定一个整文件字节摘要，不接受混合换行、空白变化或其他字段漂移。
const files = {
  'ENV_PROMPT.md': {
    lf: 'fc03fcc2d74b3d12c2ef7984d76ee9c847830ecd6c5ae2d74aa93abfbaf14dc1',
    crlf: 'dc0e1e038c3853d6e8031256930c7ac13c8ebbd752dea4b3adebffd72f692f9d',
  },
  'describe.json': {
    lf: '0b94420786539d6afbdbb61377d71d3549a6faa1b5075153d42f080dcb16eb21',
    crlf: '11cbfcbc556b70c682535482c08f76c01fca7582add869abf910a817e357a6f0',
  },
};

// 3.17.0 叠加 3.16.1 的赠礼照说明。先锁合版原始字节，再还原这一处说明，复核城镇版整文件摘要。
const giftDescription = {
  old: '旅行归来（phase=home）自动把带回的纪念品送出去并拍一张赠礼合照；单趟最多 1 张，可在家园「旅行陈列角」手动补拍或重拍。',
  current: '旅行归来后自动用纪念品拍一张赠礼合照。拍照不会送出实物。每趟最多自动拍 1 张，可在家园「旅行陈列角」手动补拍或重拍。',
  lf: '0c487b1eb32f33c10b9a5081031f5f16a2ae184618e73758fe4829f869179931',
  crlf: 'e07bc48ebca34dd60b29032e439cd3c5b928924d23dd75578c6ab5175e361896',
};

export function assertScheduleSnapshot(file, bytes) {
  if (file === 'describe.json') {
    const text = bytes.toString('utf8');
    assert.equal(JSON.parse(text).config['worlds.life.autoSouvenirGiftPhoto'].description, giftDescription.current);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), giftDescription[bytes.includes(13) ? 'crlf' : 'lf']);
    bytes = Buffer.from(text.replace(giftDescription.current, giftDescription.old));
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, files[file][bytes.includes(13) ? 'crlf' : 'lf'], `${file} 与城镇冻结快照有字节差异`);
  if (file === 'ENV_PROMPT.md') {
    assert.ok(Buffer.byteLength(bytes.toString('utf8').replaceAll('\r\n', '\n')) <= 5996, '静态提示不得超过城镇版的 LF 字节数');
  }
  return bytes;
}
