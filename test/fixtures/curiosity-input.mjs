import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 对应 MainLoop.deliverBatch 的两种外部帧。内部正文不属于任何一个 ref。
export function frameRows(at, { events = [{}], format = 'user', prefix = '' } = {}) {
  const ts = new Date(at).toISOString();
  const n = events.length;
  const notice = prefix + `[system] ${n} 条新事件。`;
  let body = format === 'user' ? notice : `[${n} new event${n === 1 ? '' : 's'}]`;
  const refs = events.map(({ text = '今晚吃顿好的', ...event }, i) => {
    const ref = { cursor: i + 1, source: 'desktop-pet', type: 'desktop-pet.message', ts, ...event,
      start: body.length + 1, chars: text.length };
    body += '\n' + text;
    return ref;
  });
  const frame = { events: refs };
  const call_id = 'evf_' + refs.at(-1).cursor;
  const ids = { message: 'msg_', function_call: 'fc_', function_call_output: 'fco_' };
  const row = (item, extra) => JSON.stringify({
    version: 2, item: { id: ids[item.type] + randomUUID(), status: 'completed', ...item }, context: { ts, ...extra },
  }) + '\n';
  const user = text => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
  if (format === 'user') return row(user(body), { frame });
  return row(user(notice))
    + row({ type: 'function_call', name: 'external_event_frame', call_id, arguments: '{}' })
    + row({ type: 'function_call_output', call_id, output: body }, { frame });
}

export function assertConversationOnly(w, at) {
  assert.equal(w.lastHumanSessionMs, +at, '原 user 仍让位');
  assert.ok(w.curiosityInteractionMs() >= +at);
  assert.equal(w.lastDirectInputMs, 0, '缺失可核实的直接来源');
  assert.equal(w.state.curiosityHeartbeat.lastHumanAtMs, undefined);
  assert.equal(w.state.curiosityHeartbeat.idleTurnEndedAtMs, undefined);
  assert.equal(w.lastCuriosityEventMs, 0, '不算 Life/Journey 扩展通知');
}
