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

export function assertScheduleSnapshot(file, bytes) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, files[file][bytes.includes(13) ? 'crlf' : 'lf'], `${file} 与日程冻结快照有字节差异`);
  if (file === 'ENV_PROMPT.md') {
    assert.ok(Buffer.byteLength(bytes.toString('utf8').replaceAll('\r\n', '\n')) <= 5996, '静态提示不得超过城镇版 的 LF 字节数');
  }
}
