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
// life_buy 仅替换以下指引。新旧整文件均锁字节摘要，保留原次卡和日程链。
const buyCopy = [
  ["早晚市/摊(stall)/跨城小店(shop)买货；ad_board/taste/claim_coupon见action；同名加shop_id。","选货即买。特产buy_specialty买/use_specialty用，空参只查"],
  ["摊位/委托/小店商品 id、菜名、店名或特产名。","source=stall填lst_…/委托号。特产目录号/全名，使用可填背包实例号"],
  ["早晚市商品名。","早晚市全名，source=shop填shi_…"],
  ["招贴编号。","招贴归因"],
  ["摊/小店/早市","摊/店/本地"],
];
export function applyGrowthCopy(text, revert = false) {
  return applyCopy(text, growthCopy, revert);
}
export function applyBuyCopy(text, revert = false) {
  return applyCopy(text, buyCopy, revert);
}
function applyCopy(text, copy, revert) {
  for (const [old, current] of copy) {
    const from = JSON.stringify(revert ? current : old);
    assert.equal(text.split(from).length, 2);
    text = text.replace(from, JSON.stringify(revert ? old : current));
  }
  return text;
}

// 3.17.0 正式版按 Cortico checkDescribe 对齐 describe.json：移除非标准顶层 config 键，prompts[0].content 与 LF ENV_PROMPT.md 逐字同步（含末尾换行）。
const describeAligned3170 = {
  lf: '54d61f614ff3e4266b3cc5c263dd77cf3fe2b89e40ad4556c05bec92f8f99e84',
  crlf: 'f4aec9bdcb0a59d68b697523841a6e4af8b68924c6b565d6a637f4db7c4ed1ee',
  legacyConfigBlock: [
    '  "config": {',
    '    "worlds.life.autoSouvenirGiftPhoto": {',
    '      "type": "boolean",',
    '      "default": true,',
    '      "title": "归途自动拍纪念品赠礼合照",',
    '      "description": "旅行归来后自动用纪念品拍一张赠礼合照。拍照不会送出实物。每趟最多自动拍 1 张，可在家园「旅行陈列角」手动补拍或重拍。"',
    '    }',
    '  },',
  ],
};

export function applyDescribeAlign3170(text, revert = false) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (revert) {
    const parsed = JSON.parse(text);
    assert.deepEqual(Object.keys(parsed), ['tools', 'events', 'prompts']);
    assert.equal(parsed.prompts?.[0]?.content?.endsWith('\n'), true);
    const open = '{' + eol + '  "tools": [';
    assert.equal(text.split(open).length, 2);
    text = text.replace(open, '{' + eol + describeAligned3170.legacyConfigBlock.join(eol) + eol + '  "tools": [');
    const tail = '会被吊销。\\n"';
    assert.equal(text.split(tail).length, 2);
    return text.replace(tail, '会被吊销。"');
  }
  const block = '{' + eol + describeAligned3170.legacyConfigBlock.join(eol) + eol + '  "tools": [';
  assert.equal(text.split(block).length, 2);
  text = text.replace(block, '{' + eol + '  "tools": [');
  const tail = '会被吊销。"';
  assert.equal(text.split(tail).length, 2);
  return text.replace(tail, '会被吊销。\\n"');
}

export function assertScheduleSnapshot(file, bytes) {
  if (file === 'describe.json') {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), bytes.includes(13)
      ? describeAligned3170.crlf
      : describeAligned3170.lf);
    bytes = Buffer.from(applyDescribeAlign3170(bytes.toString('utf8'), true));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), bytes.includes(13)
      ? '79363896910fc0ac752eb37e11ec21f450aee4aef88acee1c64b2475055d2905'
      : '26d91a2f2ce0b4615d2d10bf2c1943d62cf88f2851ca0a4db464d2b87554edd6');
    bytes = Buffer.from(applyBuyCopy(bytes.toString('utf8'), true));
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
