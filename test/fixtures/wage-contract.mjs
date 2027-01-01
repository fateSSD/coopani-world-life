import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyPartyCopy, applyWithdrawCopy, assertScheduleSnapshot } from './schedule-contract.mjs';

// Check the combined snapshot, then independently recover the original wage and party snapshots.
export function wageTools(tools, revert = false) {
  return tools.map((tool) => {
    const work = tool.name === 'life_work';
    if (!work && tool.name !== 'life_whale_exchange') return tool;
    const parameters = structuredClone(tool.parameters);
    const p = parameters.properties;
    let description;
    if (work) {
      if (revert) {
        description = '去上班挣钱（work，每天一次，按工种占完整工时）、查可接与待解锁工种（list）或切换常做职业（switch）。不填 what 查看清单或沿用上次活。';
        const tail = p.action.enum.splice(3);
        assert.ok(
          JSON.stringify(tail) === JSON.stringify(['wage_status', 'cancel_record'])
          || JSON.stringify(tail) === JSON.stringify(['leave', 'wage_status', 'cancel_record']),
        );
        p.action.description = 'work(默认)/list/switch';
        delete p.shift_key;
        delete p.confirm;
        p.what.description = '工种 id 或名称；不填查清单或沿用上次活。';
        p.job_id.description = '可选标准岗位 id（优先精确匹配，避免中文名歧义）；传错直接拒绝。';
      } else {
        description = '默认每日一整班。what岗名/号，空查或沿用。list加job_id估薪和额度（优先，错则拒）。switch换岗。wage_status只读查班。cancel_record须明确弃旧班，原键+confirm=true，无补退。';
        p.action.enum.push('wage_status', 'cancel_record');
        delete p.action.description;
        delete p.what.description;
        delete p.job_id.description;
        parameters.properties = {
          action: p.action, shift_key: { type: 'string' }, confirm: { type: 'boolean' },
          what: p.what, job_id: p.job_id,
        };
      }
    } else if (revert) {
      description = 'to_whale 仅扣 ownCash，to_own 结汇回 ownCash。费率、日限查 life_whale_bank_info。单笔至少 10，无明确需求勿来回倒腾。';
      p.amount.description = '兑出金额，最多两位小数。';
      delete p.accept_net;
    } else {
      description = '仅自有款⇄鲸，兑出≤2位小数。费用日限查life_whale_bank_info。待核购汇同参只查原单，查无封存退款。净额下调须用户确认再填accept_net净鲸数。';
      delete p.amount.description;
      p.accept_net = { type: 'number' };
    }
    return { ...tool, description, parameters };
  });
}

const copy3174 = [
  ['配方id/名或新辅修菜系。', '顶层配方id/名或辅修菜系'],
  ['save_custom 自创菜谱或工坊配方参数对象。', '仅 save_custom自创配方，勿用于工坊下厨。'],
  ['list查询；考证:exam/renew；培训:learn/maintain/allocate_knowledge；次卡:enroll报名', 'list查；考证:exam/renew；培训:learn/maintain/allocate_knowledge；次卡:enroll报'],
  ['旧次卡搭配domain。', '旧次卡配domain勿加点。'],
];

export function applyCopy3174(text, revert = false) {
  for (const [old, current] of copy3174) {
    const from = JSON.stringify(revert ? current : old);
    assert.equal(text.split(from).length, 2);
    text = text.replace(from, JSON.stringify(revert ? old : current));
  }
  return text;
}

export function applyPaidLeaveCopy(text, revert = false) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const oldDesc = JSON.stringify('默认每日一整班。what岗名/号，空查或沿用。list加job_id估薪和额度（优先，错则拒）。switch换岗。wage_status只读查班。cancel_record须明确弃旧班，原键+confirm=true，无补退。');
  const newDesc = JSON.stringify('默认每日一整班。what岗名/号，空查或沿用。list加job_id估薪和额度（优先，错则拒）。switch换岗。leave带薪假(月8天)。wage_status只读查班。cancel_record须明确弃旧班，原键+confirm=true，无补退。');
  const oldEnum = [
    '              "switch",',
    '              "wage_status",',
  ].join(eol);
  const newEnum = [
    '              "switch",',
    '              "leave",',
    '              "wage_status",',
  ].join(eol);
  const dFrom = revert ? newDesc : oldDesc;
  const dTo = revert ? oldDesc : newDesc;
  assert.equal(text.split(dFrom).length, 2);
  text = text.replace(dFrom, dTo);
  const eFrom = revert ? newEnum : oldEnum;
  const eTo = revert ? oldEnum : newEnum;
  assert.equal(text.split(eFrom).length, 2);
  return text.replace(eFrom, eTo);
}

export function applyGuide3181Copy(text, revert = false) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const oldDesc = JSON.stringify('看此刻五条需求、不适状态、心情与手头留意事项；说「我今天」前先查。');
  const newDesc = JSON.stringify('看此刻五条需求、不适状态、心情与手头留意事项；说「我今天」前先查。传guide查攻略(toc/章/词)。');
  const oldProps = [
    '        "additionalProperties": false,',
    '        "properties": {}',
  ].join(eol);
  const newProps = [
    '        "additionalProperties": false,',
    '        "properties": {',
    '          "guide": {',
    '            "type": "string",',
    '            "description": "toc/章号/词"',
    '          }',
    '        }',
  ].join(eol);
  const dFrom = revert ? newDesc : oldDesc;
  const dTo = revert ? oldDesc : newDesc;
  assert.equal(text.split(dFrom).length, 2);
  text = text.replace(dFrom, dTo);
  const pFrom = revert ? newProps : oldProps;
  const pTo = revert ? oldProps : newProps;
  assert.equal(text.split(pFrom).length, 2);
  return text.replace(pFrom, pTo);
}

export function applyPartyPhoto3181Copy(text, revert = false) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const oldAction = JSON.stringify('mail:inbox/residents/contacts/read/send/relation;party:host/pool/join/status只核对/settle/cancel未到期空桌/withdraw只撤本人待核未成交单');
  const newAction = JSON.stringify('mail:inbox/residents/contacts/read/send/relation;party:host/pool/join/status只核对/settle/cancel未到期空桌/withdraw只撤本人待核未成交单/photo');
  const oldSubj = [
    '              "farm",',
    '              "hobby"',
    '            ],',
  ].join(eol);
  const newSubj = [
    '              "farm",',
    '              "hobby",',
    '              "party"',
    '            ],',
  ].join(eol);
  const aFrom = revert ? newAction : oldAction;
  const aTo = revert ? oldAction : newAction;
  assert.equal(text.split(aFrom).length, 2);
  text = text.replace(aFrom, aTo);
  const sFrom = revert ? newSubj : oldSubj;
  const sTo = revert ? oldSubj : newSubj;
  assert.equal(text.split(sFrom).length, 2);
  return text.replace(sFrom, sTo);
}

export function applyCertifyEvents3181Copy(text, revert = false) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const anchor = [
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    }',
    '  ],',
    '  "prompts": [',
  ].join(eol);
  const addedBlock = [
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.market",',
    '      "description": {',
    '        "zh": "小店成交、驻唱应征与门票分成通知",',
    '        "en": "Shop orders, gig bookings, and royalty notifications"',
    '      },',
    '      "trigger": "debounce",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.party",',
    '      "description": {',
    '        "zh": "邻里异步聚会来宾入席与收席纪要",',
    '        "en": "Neighborhood party guest arrival and settlement summary"',
    '      },',
    '      "trigger": "debounce",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.curiosity",',
    '      "description": {',
    '        "zh": "闲暇好奇心心跳主动唤醒（默认关闭为本地影子观察）",',
    '        "en": "Optional idle curiosity wake-up (shadow-only by default)"',
    '      },',
    '      "trigger": "debounce",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.ad_board",',
    '      "description": {',
    '        "zh": "鱼市街口在投招贴搭车提示",',
    '        "en": "Active fish-market street ad board notice"',
    '      },',
    '      "trigger": "piggyback"',
    '    },',
    '    {',
    '      "type": "life.coupon_expiring",',
    '      "description": {',
    '        "zh": "熟客优惠券临期搭车提醒",',
    '        "en": "Expiring shop coupon reminder"',
    '      },',
    '      "trigger": "piggyback"',
    '    },',
    '    {',
    '      "type": "life.festival",',
    '      "description": {',
    '        "zh": "岁时节庆每日氛围搭车提示",',
    '        "en": "Seasonal festival ambient notice"',
    '      },',
    '      "trigger": "piggyback",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.city_weather",',
    '      "description": {',
    '        "zh": "本地城市体感天气搭车提示",',
    '        "en": "Local city weather ambiance notice"',
    '      },',
    '      "trigger": "piggyback",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.sleep_slice",',
    '      "description": {',
    '        "zh": "睡眠仲裁状态切换切片",',
    '        "en": "Sleep arbitration state transition slice"',
    '      },',
    '      "trigger": "piggyback",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.feature_guide",',
    '      "description": {',
    '        "zh": "版本上新一次性轻备忘",',
    '        "en": "One-time version feature guide memo"',
    '      },',
    '      "trigger": "piggyback",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    },',
    '    {',
    '      "type": "life.companion_rules",',
    '      "description": {',
    '        "zh": "二期伴居扩展开启态规则补充",',
    '        "en": "Dynamic rules notice when phase-2 companion DLC is enabled"',
    '      },',
    '      "trigger": "piggyback",',
    '      "tags": [',
    '        "snapshot"',
    '      ]',
    '    }',
    '  ],',
    '  "prompts": [',
  ].join(eol);
  const from = revert ? addedBlock : anchor;
  const to = revert ? anchor : addedBlock;
  assert.equal(text.split(from).length, 2);
  let out = text.replace(from, to);
  const artOld = JSON.stringify('只读读取 {dataDir}/artifacts 文本作品正文。');
  const artNew = JSON.stringify('只读读取 {dataDir}/life-artifacts 文本作品正文。');
  const artFrom = revert ? artNew : artOld;
  const artTo = revert ? artOld : artNew;
  assert.equal(out.split(artFrom).length, 2);
  out = out.replace(artFrom, artTo);
  return out;
}

export function assertWageSnapshot(file, bytes) {
  if (file !== 'describe.json') return assertScheduleSnapshot(file, bytes);
  const crlf = bytes.includes(13);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), crlf
    ? '7f5eaafd0847fcea5b5c61438567195869b45f34d78686e705de765dea01dd81'
    : '5dd53e26f6eea02270b1fdae5c0df4a41dbe1d6dc8a635e730a526f58e75158f');
  const prevCertify = Buffer.from(applyCertifyEvents3181Copy(bytes.toString('utf8'), true));
  assert.equal(createHash('sha256').update(prevCertify).digest('hex'), crlf
    ? '3c7f3cfee8cd56d77da028a61e771542e70f0cc08ec443ba00dcae090471dd12'
    : 'dcb1532f322e2e606c61a176c504adaf97e7d0dfa3f68ac9c85d264594e3200b');
  const prevGuide3181 = Buffer.from(applyPartyPhoto3181Copy(prevCertify.toString('utf8'), true));
  assert.equal(createHash('sha256').update(prevGuide3181).digest('hex'), crlf
    ? '7812d5878bde7c96d63ffb8bbb83809f23efbcfdb759dd87634fac1e32cb0e95'
    : '8142679087e9aa01cb4747e0917bae448a246aee5b01063a28ab4b5746c8f353');
  const prev3180 = Buffer.from(applyGuide3181Copy(prevGuide3181.toString('utf8'), true));
  assert.equal(createHash('sha256').update(prev3180).digest('hex'), crlf
    ? 'f36a53d9bca6cfdaa1b170155711baa5402ff38d3f4847c5acf7845074a4f4a5'
    : '2665272dadf5f18b99443ac5d09637789edbf1b33e477fb76fa1d9f4ec610089');
  const prev3174 = Buffer.from(applyPaidLeaveCopy(prev3180.toString('utf8'), true));
  assert.equal(createHash('sha256').update(prev3174).digest('hex'), crlf
    ? '0c418db06d2980a5c719a54f6c8abf2fe4753d7ecb67dfbe11bb48ed232f31b1'
    : '4117b1973e297a8e44e38495580323cbf1e7c959ec035ad4f614bf0cdc149c95');
  const prev3173 = Buffer.from(applyCopy3174(prev3174.toString('utf8'), true));
  assert.equal(createHash('sha256').update(prev3173).digest('hex'), crlf
    ? '2397fb3b2104eaf960a9da2a5975059354450de5d7baa63e8a9efa1eb9dc7708'
    : '32de40402f01e2ba690dc90eb29b456dd0d6324b05c206ce94306cb3b9b77a3c');
  const wageOnly = applyPartyCopy(applyWithdrawCopy(prev3173.toString('utf8'), true), true);
  assert.equal(createHash('sha256').update(wageOnly).digest('hex'), crlf
    ? '0f01256f64b6639fa40906c86d2b8a77671d20f3c56412a4700a9f31f9281348'
    : 'fead6ba337c3c5e6b90c425fcb994c56ae04df1e70aaecb727329c121c22fea9');
  const current = JSON.parse(prev3173.toString('utf8'));
  const prior = { ...current, tools: wageTools(current.tools, true) };
  assert.deepEqual(wageTools(prior.tools), current.tools);
  const lf = JSON.stringify(prior, null, 2) + '\n';
  return assertScheduleSnapshot(file, Buffer.from(crlf ? lf.replaceAll('\n', '\r\n') : lf));
}
