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

// 次卡入口只改 life_growth 的说明。先锁合版字节，再依次还原次卡、赠礼照并复核两份城镇版快照。
const growthCopy = [
  ["成长与进修：考证/续证(cert)、练手艺买装备保养(learn)、报研修班(enroll)或上课(attend)。","灵活次卡班用kind=enroll,action=list 查课；action=enroll 报名（仅自有），kind=attend上课。"],
  ["板块(不填按参数自动识别)。","cert考证/learn培训装备/enroll报班/attend上课"],
  ["cert:list/exam/renew；learn:list/learn/maintain/allocate_knowledge；enroll:list/enroll。","list查询；考证:exam/renew；培训:learn/maintain/allocate_knowledge；次卡:enroll报名"],
  ["证书名或id。","证书全名。"],
  ["培训课/装备/维护项名。","培训课/装备名或id，也可填次卡全名。"],
  ["领域:cooking厨艺/agri农牧/craft手作/music音乐/art艺术/general通识(可中文)","学识领域:cooking厨艺/agri农牧/craft手作/music音乐/art艺术/general通识"],
  ["allocate_knowledge 投入的待分配学识点数（正整数，可分次投入）。","待分配点数(正整数)。"],
  ["研修班次卡档位。","旧次卡搭配domain。"],
  ["在读课程id。","次卡报名/上课填编号或中文全名。"],
];
export function applyGrowthCopy(text, revert = false) {
  for (const [old, current] of growthCopy) {
    const from = JSON.stringify(revert ? current : old);
    assert.equal(text.split(from).length, 2);
    text = text.replace(from, JSON.stringify(revert ? old : current));
  }
  return text;
}

export function assertScheduleSnapshot(file, bytes) {
  if (file === 'describe.json') {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), bytes.includes(13)
      ? '4253bd8f9d9c2812bf71d4a5db86aa4a50f7326958a4d9f0fd6c03a63d225dc3'
      : '6b9e2805e1a53a70883c460ad1b84c2bb2599216d3fc66704c6c455c13af262a');
    const text = applyGrowthCopy(bytes.toString('utf8'), true);
    bytes = Buffer.from(text);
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
